"""Mint the ASVs' QF handles for amplicon tickets that completed before the finalize
minted them.

**Re-reads the scratch file the step left, and nothing else.** The ticket's COMPLETED
`work_ticket_step` row for `denoise` gives the attempt, and that attempt's
`output/manifest.json` names the file bound to `asv_counts`. The read, the feature
lookup and the mint are the finalize's own (`actions.library.read_asv_counts`,
`repositories.amplicon.asv_feature_idxs`,
`repositories.exported_feature.mint_observed_features_on`), minted for the ticket's
originator as the finalize mints them, so a backfilled handle and a workflow-minted
one cannot differ.

A ticket that cannot be minted for is listed with the reason and left alone: one with
no completed denoise step, no manifest or no file, and one with an ASV whose feature a
reference delete already removed. A re-run is the only repair for any of them.

Contract per this package: dry-run by default, and idempotent — a ticket whose ASVs all
have a live handle is done.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

import asyncpg
from qiita_common.actions import AMPLICON_ACTION_ID
from qiita_common.models import StepProgressState, WorkTicketState

from ..actions.library import read_asv_counts
from ..repositories.amplicon import asv_feature_idxs
from ..repositories.exported_feature import OBSERVED_FEATURE_KIND, mint_observed_features_on
from ..workspace import (
    STEP_MANIFEST_FILENAME,
    step_attempt_dir,
    step_output_dir,
    ticket_workspace,
)

# The amplicon entry that writes the counts, and the output binding it writes them
# under — the names in workflows/amplicon/<version>.yaml.
_DENOISE_STEP = "denoise"
_ASV_COUNTS_BINDING = "asv_counts"

# Every completed amplicon ticket, its originator, and the attempt its `denoise` step
# completed on (NULL when there is none — residue). Ordered so the report lists the
# tickets the same way on every run.
_TICKETS_SQL = """
SELECT wt.work_ticket_idx, wt.originator_principal_idx, s.attempt
  FROM qiita.work_ticket wt
  LEFT JOIN LATERAL (
        SELECT wts.attempt
          FROM qiita.work_ticket_step wts
         WHERE wts.work_ticket_idx = wt.work_ticket_idx
           AND wts.step_name = $3
           AND wts.state = $4
         ORDER BY wts.attempt DESC
         LIMIT 1
       ) s ON true
 WHERE wt.action_id = $1 AND wt.state = $2::qiita.work_ticket_state
 ORDER BY wt.work_ticket_idx
"""

# Of a ticket's ASV hashes, how many name no feature, and how many name one with no
# live handle yet.
_UNNAMED_SQL = f"""
SELECT count(*) FILTER (WHERE f.feature_idx IS NULL) AS missing,
       count(*) FILTER (WHERE f.feature_idx IS NOT NULL AND ef.feature_idx IS NULL)
         AS unnamed
  FROM unnest($1::uuid[]) AS h(sequence_hash)
  LEFT JOIN qiita.feature f ON f.sequence_hash = h.sequence_hash
  LEFT JOIN qiita.exported_feature ef
    ON ef.feature_idx = f.feature_idx
   AND ef.entity_kind = '{OBSERVED_FEATURE_KIND}' AND NOT ef.retired
"""


@dataclass(frozen=True, slots=True)
class Ticket:
    """One completed amplicon ticket: `reason` says why it cannot be minted for, and is
    None when `asv_counts_path` can be; `unnamed` counts its ASVs with no live handle."""

    work_ticket_idx: int
    originator_idx: int
    asv_counts_path: Path | None
    reason: str | None
    unnamed: int = 0


@dataclass(frozen=True, slots=True)
class BackfillPlan:
    tickets: list[Ticket] = field(default_factory=list)

    def writable(self) -> list[Ticket]:
        return [t for t in self.tickets if t.reason is None and t.unnamed]

    def done(self) -> list[Ticket]:
        return [t for t in self.tickets if t.reason is None and not t.unnamed]

    def residue(self) -> list[Ticket]:
        return [t for t in self.tickets if t.reason is not None]


def _exists(path: Path) -> bool:
    """Whether `path` exists. Only absence reads as False: a path this account cannot
    look at raises, rather than being reported missing."""
    try:
        path.stat()
    except FileNotFoundError:
        return False
    return True


def _asv_counts_from_manifest(attempt_dir: Path) -> tuple[Path | None, str | None]:
    """The file the attempt's manifest binds to `asv_counts`, or why it cannot be had."""
    manifest = step_output_dir(attempt_dir) / STEP_MANIFEST_FILENAME
    if not _exists(manifest):
        return None, f"no manifest at {manifest}"
    relative = json.loads(manifest.read_text()).get("outputs", {}).get(_ASV_COUNTS_BINDING)
    if relative is None:
        return None, f"{manifest} binds no {_ASV_COUNTS_BINDING!r} output"
    path = step_output_dir(attempt_dir) / relative
    if not _exists(path):
        return None, f"{path} is gone"
    return path, None


async def _resolve(pool: asyncpg.Pool, row: asyncpg.Record, ticket_root: Path) -> Ticket:
    ticket, originator = row["work_ticket_idx"], row["originator_principal_idx"]
    if row["attempt"] is None:
        return Ticket(ticket, originator, None, f"no completed {_DENOISE_STEP!r} step")
    path, reason = _asv_counts_from_manifest(
        step_attempt_dir(ticket_workspace(ticket_root, ticket), _DENOISE_STEP, row["attempt"])
    )
    if path is None:
        return Ticket(ticket, originator, None, reason)
    _, hashes = read_asv_counts(path)
    counts = await pool.fetchrow(_UNNAMED_SQL, hashes)
    if counts["missing"]:
        return Ticket(
            ticket,
            originator,
            path,
            f"{counts['missing']} of its {len(hashes)} ASVs have no feature row; re-run it",
        )
    return Ticket(ticket, originator, path, None, unnamed=counts["unnamed"])


async def plan_backfill(pool: asyncpg.Pool, *, ticket_root: Path) -> BackfillPlan:
    """Read-only: every completed amplicon ticket, resolved to its handles to mint or a
    reason. `ticket_root` is the per-ticket workspace root (`PATH_SCRATCH/ticket`)."""
    rows = await pool.fetch(
        _TICKETS_SQL,
        AMPLICON_ACTION_ID,
        WorkTicketState.COMPLETED.value,
        _DENOISE_STEP,
        StepProgressState.COMPLETED.value,
    )
    return BackfillPlan(tickets=[await _resolve(pool, r, ticket_root) for r in rows])


async def apply_backfill(pool: asyncpg.Pool, plan: BackfillPlan) -> int:
    """Mint every writable ticket's handles; return the tickets written. One transaction
    per ticket, so an interrupted run leaves whole tickets written."""
    for ticket in plan.writable():
        _, hashes = read_asv_counts(ticket.asv_counts_path)
        async with pool.acquire() as conn, conn.transaction():
            await mint_observed_features_on(
                conn,
                feature_idx=await asv_feature_idxs(conn, hashes),
                created_by_idx=ticket.originator_idx,
            )
    return len(plan.writable())
