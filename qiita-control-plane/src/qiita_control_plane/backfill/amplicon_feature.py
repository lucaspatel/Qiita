"""Write qiita.amplicon_feature for amplicon tickets that completed before the
finalize claimed its run's ASVs.

**Re-reads the scratch file the step left, and nothing else.** The ticket's COMPLETED
`work_ticket_step` row for `denoise` gives the attempt, and that attempt's
`output/manifest.json` names the file bound to `asv_counts`. The read and the write are
the finalize's own (`actions.library.read_asv_counts`,
`repositories.amplicon.claim_amplicon_features`), so a backfilled claim and a
workflow-written one cannot differ.

A ticket that cannot be claimed is listed with the reason and left alone: one with no
recorded run, no completed denoise step, no manifest or no file, and one with an ASV
whose feature a reference delete already removed. A re-run is the only repair for any
of them.

Contract per this package: dry-run by default, and idempotent — a ticket whose ASVs
are all claimed is done.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

import asyncpg
from qiita_common.actions import AMPLICON_ACTION_ID
from qiita_common.models import StepProgressState, WorkTicketState

from ..actions.library import read_asv_counts
from ..repositories.amplicon import claim_amplicon_features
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

# Every completed amplicon ticket, its run, and the attempt its `denoise` step
# completed on (NULL when there is none — residue). Ordered so the report lists the
# tickets the same way on every run.
_TICKETS_SQL = """
SELECT wt.work_ticket_idx, wt.processing_idx, s.attempt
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

# Of a run's ASV hashes, how many name no feature, and how many name one the run
# does not claim yet.
_UNCLAIMED_SQL = """
SELECT count(*) FILTER (WHERE f.feature_idx IS NULL) AS missing,
       count(*) FILTER (WHERE f.feature_idx IS NOT NULL AND af.feature_idx IS NULL)
         AS unclaimed
  FROM unnest($2::uuid[]) AS h(sequence_hash)
  LEFT JOIN qiita.feature f ON f.sequence_hash = h.sequence_hash
  LEFT JOIN qiita.amplicon_feature af
    ON af.processing_idx = $1 AND af.feature_idx = f.feature_idx
"""


@dataclass(frozen=True, slots=True)
class Ticket:
    """One completed amplicon ticket: `reason` says why it cannot be claimed, and is None
    when `asv_counts_path` can be; `unclaimed` counts the ASVs not yet claimed."""

    work_ticket_idx: int
    processing_idx: int | None
    asv_counts_path: Path | None
    reason: str | None
    unclaimed: int = 0


@dataclass(frozen=True, slots=True)
class BackfillPlan:
    tickets: list[Ticket] = field(default_factory=list)

    def writable(self) -> list[Ticket]:
        return [t for t in self.tickets if t.reason is None and t.unclaimed]

    def done(self) -> list[Ticket]:
        return [t for t in self.tickets if t.reason is None and not t.unclaimed]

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
    ticket, run = row["work_ticket_idx"], row["processing_idx"]
    if run is None:
        return Ticket(ticket, run, None, "the ticket records no run")
    if row["attempt"] is None:
        return Ticket(ticket, run, None, f"no completed {_DENOISE_STEP!r} step")
    path, reason = _asv_counts_from_manifest(
        step_attempt_dir(ticket_workspace(ticket_root, ticket), _DENOISE_STEP, row["attempt"])
    )
    if path is None:
        return Ticket(ticket, run, None, reason)
    _, hashes = read_asv_counts(path)
    counts = await pool.fetchrow(_UNCLAIMED_SQL, run, hashes)
    if counts["missing"]:
        return Ticket(
            ticket,
            run,
            path,
            f"{counts['missing']} of its {len(hashes)} ASVs have no feature row; re-run it",
        )
    return Ticket(ticket, run, path, None, unclaimed=counts["unclaimed"])


async def plan_backfill(pool: asyncpg.Pool, *, ticket_root: Path) -> BackfillPlan:
    """Read-only: every completed amplicon ticket, resolved to its claims to write or a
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
    """Claim every writable ticket's ASVs; return the tickets written. One transaction
    per ticket, so an interrupted run leaves whole tickets written."""
    for ticket in plan.writable():
        async with pool.acquire() as conn, conn.transaction():
            _, hashes = read_asv_counts(ticket.asv_counts_path)
            await claim_amplicon_features(
                conn, processing_idx=ticket.processing_idx, sequence_hashes=hashes
            )
    return len(plan.writable())
