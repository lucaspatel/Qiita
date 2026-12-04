"""`qiita-admin backfill amplicon-handle`: mint the ASVs' QF handles of amplicon tickets
that completed before the finalize minted them. The planner and the write are
`backfill/amplicon_handle.py`; this is the operator's view of them.

A one-off, kept in its own module so its removal touches `cli/admin/__init__.py` only
at the two lines that register the parser.
"""

from __future__ import annotations

import argparse
import asyncio
import os
import sys
from pathlib import Path

from ...backfill.amplicon_handle import BackfillPlan, apply_backfill, plan_backfill
from ...workspace import WORK_TICKET_SUBDIR
from ._helpers import EXIT_PRECONDITION_FAILED, open_admin_pool


def add_amplicon_handle_parser(backfill_sub: argparse._SubParsersAction) -> None:
    p = backfill_sub.add_parser(
        "amplicon-handle",
        help="Mint the ASV handles of amplicon runs that finished before runs minted them",
        description=(
            "For every completed amplicon ticket, read the ASVs its denoise step wrote in"
            " the ticket's scratch workspace and mint each one's QF handle, which keeps its"
            " feature through a reference delete. A ticket whose file is gone, or with an"
            " ASV whose feature a reference delete already removed, is listed and"
            " skipped; a re-run is then its only repair. Idempotent; dry-run by default."
            " Needs DATABASE_URL and PATH_SCRATCH."
        ),
    )
    p.add_argument(
        "--execute",
        action="store_true",
        help="Mint the handles (default: dry-run, report only, no writes).",
    )
    p.set_defaults(handler=_handle)


async def _run(database_url: str, *, ticket_root: Path, execute: bool) -> tuple[BackfillPlan, int]:
    pool = await open_admin_pool(database_url)
    try:
        plan = await plan_backfill(pool, ticket_root=ticket_root)
        return plan, (await apply_backfill(pool, plan) if execute else 0)
    finally:
        await pool.close()


def _handle(args: argparse.Namespace, parser: argparse.ArgumentParser) -> int:
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        print("error: DATABASE_URL not set", file=sys.stderr)
        return EXIT_PRECONDITION_FAILED
    scratch = os.environ.get("PATH_SCRATCH")
    if not scratch or not Path(scratch).is_absolute():
        print("error: PATH_SCRATCH must be set to an absolute path", file=sys.stderr)
        return EXIT_PRECONDITION_FAILED
    try:
        plan, written = asyncio.run(
            _run(database_url, ticket_root=Path(scratch) / WORK_TICKET_SUBDIR, execute=args.execute)
        )
    except (RuntimeError, ValueError, OSError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    residue = plan.residue()
    print(f"completed amplicon tickets : {len(plan.tickets)}")
    print(f"to mint                    : {len(plan.writable())}")
    print(f"already minted             : {len(plan.done())}")
    print(f"residue                    : {len(residue)}")
    for ticket in residue:
        print(f"  ticket {ticket.work_ticket_idx}: {ticket.reason}")
    if args.execute:
        print(f"\nminted the ASV handles of {written} ticket(s)")
    elif plan.writable():
        print("\nDRY RUN — nothing written. Pass --execute to mint the handles.")
    return 1 if residue else 0
