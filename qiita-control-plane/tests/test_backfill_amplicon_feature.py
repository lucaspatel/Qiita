"""DB tests for `qiita-admin backfill amplicon-feature`.

The plan resolves each completed amplicon ticket to the `asv_counts` file its `denoise`
step left in scratch — completed step row → attempt → `output/manifest.json` → the file
bound to `asv_counts` — or to a reason it cannot, and the apply claims those ASVs
through the finalize's own writer. The plan scans the whole database, so every
assertion here is about this test's own tickets.
"""

import json
import uuid

import duckdb
import pytest
import pytest_asyncio
from qiita_common.actions import AMPLICON_ACTION_ID
from qiita_common.models import StepProgressState, WorkTicketState

from qiita_control_plane.backfill.amplicon_feature import apply_backfill, plan_backfill
from qiita_control_plane.testing.db_seeds import (
    delete_action_if_created,
    seed_action_if_absent,
    seed_user_principal,
)
from qiita_control_plane.testing.db_teardown import delete_principal

pytestmark = pytest.mark.db

_VERSION = "1.1.0"


@pytest_asyncio.fixture
async def world(postgres_pool, tmp_path):
    pool = postgres_pool
    created = await seed_action_if_absent(
        pool, action_id=AMPLICON_ACTION_ID, version=_VERSION, target_kind="sequenced_pool"
    )
    owner = await seed_user_principal(pool, prefix="amp-bf", suffix=str(uuid.uuid4())[:8])
    sequencing_run = await pool.fetchval(
        "INSERT INTO qiita.sequencing_run (instrument_run_id, platform, created_by_idx)"
        " VALUES ($1, 'illumina'::qiita.platform, $2) RETURNING idx",
        f"amp-bf-{uuid.uuid4()}",
        owner,
    )
    sequenced_pool = await pool.fetchval(
        "INSERT INTO qiita.sequenced_pool (sequencing_run_idx, created_by_idx)"
        " VALUES ($1, $2) RETURNING idx",
        sequencing_run,
        owner,
    )
    runs: list[int] = []
    tickets: list[int] = []
    features: list[int] = []

    async def ticket(*, asvs: int = 0, minted: int | None = None, run: bool = True, step=True):
        """A completed amplicon ticket whose denoise step wrote `asvs` ASVs, of which the
        first `minted` (all by default) have a feature row. Returns (ticket, run)."""
        processing = None
        if run:
            processing = await pool.fetchval(
                "INSERT INTO qiita.processing (params_hash, workflow, version, params)"
                " VALUES ($1, $2, $3, '{}'::jsonb) RETURNING processing_idx",
                uuid.uuid4().bytes + uuid.uuid4().bytes,
                AMPLICON_ACTION_ID,
                _VERSION,
            )
            runs.append(processing)
        ticket_idx = await pool.fetchval(
            "INSERT INTO qiita.work_ticket (action_id, action_version, originator_principal_idx,"
            "  scope_target_kind, sequenced_pool_idx, processing_idx, state)"
            " VALUES ($1, $2, $3, 'sequenced_pool', $4, $5, $6::qiita.work_ticket_state)"
            " RETURNING work_ticket_idx",
            AMPLICON_ACTION_ID,
            _VERSION,
            owner,
            sequenced_pool,
            processing,
            WorkTicketState.COMPLETED.value,
        )
        tickets.append(ticket_idx)
        if not step:
            return ticket_idx, processing
        await pool.execute(
            "INSERT INTO qiita.work_ticket_step"
            " (work_ticket_idx, step_index, attempt, step_name, compute_target, state)"
            " VALUES ($1, 0, 1, 'denoise', 'local', $2)",
            ticket_idx,
            StepProgressState.COMPLETED.value,
        )
        if asvs:
            hashes = [uuid.uuid4() for _ in range(asvs)]
            for h in hashes[: asvs if minted is None else minted]:
                features.append(
                    await pool.fetchval(
                        "INSERT INTO qiita.feature (sequence_hash) VALUES ($1)"
                        " RETURNING feature_idx",
                        h,
                    )
                )
            output = tmp_path / str(ticket_idx) / "denoise" / "attempt-1" / "output"
            output.mkdir(parents=True)
            rows = ", ".join(f"(1::BIGINT, '{h}'::UUID, 3::BIGINT)" for h in hashes)
            duckdb.sql(
                f"COPY (SELECT * FROM (VALUES {rows}) t(prep_sample_idx, sequence_hash, count))"
                f" TO '{output / 'asv_counts.parquet'}' (FORMAT parquet)"
            )
            (output / "manifest.json").write_text(
                json.dumps({"files": [], "outputs": {"asv_counts": "asv_counts.parquet"}})
            )
        return ticket_idx, processing

    yield {"pool": pool, "ticket_root": tmp_path, "ticket": ticket}

    await pool.execute(
        "DELETE FROM qiita.work_ticket WHERE work_ticket_idx = ANY($1::bigint[])", tickets
    )
    await pool.execute(
        "DELETE FROM qiita.amplicon_feature WHERE processing_idx = ANY($1::bigint[])", runs
    )
    await pool.execute(
        "DELETE FROM qiita.processing WHERE processing_idx = ANY($1::bigint[])", runs
    )
    await pool.execute("DELETE FROM qiita.feature WHERE feature_idx = ANY($1::bigint[])", features)
    await pool.execute("DELETE FROM qiita.sequenced_pool WHERE idx = $1", sequenced_pool)
    await pool.execute("DELETE FROM qiita.sequencing_run WHERE idx = $1", sequencing_run)
    await delete_principal(pool, [owner])
    await delete_action_if_created(
        pool, action_id=AMPLICON_ACTION_ID, version=_VERSION, created=created
    )


def _mine(plan, tickets):
    return {t.work_ticket_idx: t for t in plan.tickets if t.work_ticket_idx in tickets}


async def test_plans_each_ticket_to_its_claims_or_a_reason_and_applies(world):
    pool = world["pool"]
    ok, ok_run = await world["ticket"](asvs=3)
    no_run, _ = await world["ticket"](run=False)
    no_step, _ = await world["ticket"](step=False)
    no_file, _ = await world["ticket"]()
    taken, _ = await world["ticket"](asvs=2, minted=1)
    mine = {ok, no_run, no_step, no_file, taken}

    plan = await plan_backfill(pool, ticket_root=world["ticket_root"])
    planned = _mine(plan, mine)
    assert planned[ok].reason is None and planned[ok].unclaimed == 3
    assert "records no run" in planned[no_run].reason
    assert "no completed 'denoise' step" in planned[no_step].reason
    assert "no manifest" in planned[no_file].reason
    assert "1 of its 2 ASVs have no feature row" in planned[taken].reason

    await apply_backfill(pool, plan)
    assert (
        await pool.fetchval(
            "SELECT count(*) FROM qiita.amplicon_feature WHERE processing_idx = $1", ok_run
        )
        == 3
    )

    # Idempotent: the claimed ticket is done; the residue stays.
    again = await plan_backfill(pool, ticket_root=world["ticket_root"])
    assert ok in {t.work_ticket_idx for t in again.done()}
    assert set(_mine(again, mine)) - {ok} == {t.work_ticket_idx for t in again.residue()} & mine


async def test_a_scratch_tree_it_cannot_look_at_stops_the_plan(world):
    """A path the operator cannot traverse is not reported as missing."""
    ticket, _ = await world["ticket"](asvs=1)
    attempt = world["ticket_root"] / str(ticket) / "denoise" / "attempt-1"
    attempt.chmod(0o000)
    try:
        with pytest.raises(PermissionError):
            await plan_backfill(world["pool"], ticket_root=world["ticket_root"])
    finally:
        attempt.chmod(0o700)
