"""A feature table of stored values: a selection over a cohort, answered as sparse COO.

Unlike `feature-table build`, which computes its table from the whole cohort, this one
selects values the lake already stores, one per (processed sample, feature), from one
processing run of a method in `SOURCES`. Each feature is one row, named by its
exported-feature handle; the sequences sidecar maps that handle to its sequence and md5.

A table is one processing run's values. A run is one distinct set of result-affecting
settings fleet-wide (`qiita.processing`), so values from two runs differ in something
that made them, and which differences still compare is not the server's to guess: a
cohort two runs processed is refused, listing what differs, and the caller narrows by
`parameters`.

The caller names a method, its parameters and a cohort, never a run. The steps, each
testable alone:
  * `source_of` checks the method, `resolve_scope` looks up the study or biosamples the
    request names by any of their identifiers and their live prep_samples, and
    `resolve_cohort` keeps the processed samples among them only when one run holds them
    all, each a column under its QM;
  * `open_table` streams their values, or their features' sequences, under one signed
    scope, into a `StagedTable`;
  * when the request names a reference, `open_taxonomy` streams its lineage for the
    table's features into the same `StagedTable`;
  * `mint_feature_labels` names each feature, and `StagedTable.relabel` relabels the
    reads on `ft.FEATURE_AXIS` into public handles only, through `stage_values` /
    `stage_features`, before `StagedTable.chunks` streams the answer.

Nothing is made dense. Internal idxs are join keys and never reach the output
(`REFERENCE_SETTING_SUFFIX`).
"""

from __future__ import annotations

import contextlib
import json
from collections.abc import Awaitable, Callable, Iterable, Iterator
from dataclasses import dataclass, field

import asyncpg
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.flight as flight
from qiita_common import analytic as ft
from qiita_common.amplicon_constants import (
    AMPLICON_MEMBERSHIP_VISIBLE_TABLE,
    AMPLICON_SEQUENCE_TABLE,
)
from qiita_common.duckdb_relation import registered
from qiita_common.feature_table_stream import ipc_chunks, stream_schema
from qiita_common.flight_stream import counted_doget
from qiita_common.models import MAX_COHORT_PREP_SAMPLE_IDX
from qiita_common.models.feature_table import (
    FeatureTableLeftOut,
    FeatureTableLeftOutReason,
    FeatureTableParameter,
    FeatureTableRequest,
    FeatureTableSample,
    FeatureTableSamples,
    FeatureTableSetting,
    FeatureTableValueKind,
)
from qiita_common.models.processing import ProcessingStatus
from qiita_common.models.reference import ReferenceHandle
from qiita_common.taxonomy import RANK_COLUMNS, TAXONOMY_SOURCE_TABLE, quote_rank

from .auth.tickets import sign_ticket
from .miint import duckdb_connect
from .repositories.biosample import fetch_biosample_idxs_by_identifier
from .repositories.exported_feature import mint_observed_features
from .repositories.prep_sample import fetch_live_prep_sample_idxs_by_biosample
from .repositories.study import fetch_study_idxs_by_natural_key
from .sample_names import BIOSAMPLE_NAME_JOIN, BIOSAMPLE_NAME_SQL


@dataclass(frozen=True)
class Source:
    """Where a method's runs keep their values."""

    method: str
    value_kind: FeatureTableValueKind
    values_table: str
    # The values table's column holding a cell's value.
    value_column: str
    # The table holding each feature's sequence, keyed by feature_idx.
    sequences_table: str
    # What a feature id is, for the bundle manifest.
    feature_id_note: str
    # The exported-feature mint that names this method's features
    # (`repositories.exported_feature`), returning `feature_idx -> handle`.
    mint: Callable[..., Awaitable[dict[int, str]]]


# The registry of methods `/feature-table` can answer. A method belongs here when its
# values are a persisted per-cell COO — one stored value per (sample, feature); the
# metagenomic OGU table is cohort-pooled compute (served separately by
# `feature-table build`), so it is not one here. Keyed on the `processing.workflow`
# value, so a key is a workflow name.
SOURCES: dict[str, Source] = {
    "amplicon": Source(
        method="amplicon",
        value_kind="count",
        values_table=AMPLICON_MEMBERSHIP_VISIBLE_TABLE,
        value_column="count",
        sequences_table=AMPLICON_SEQUENCE_TABLE,
        feature_id_note="exported-feature handle (QF); the sequence companion maps it to md5",
        mint=mint_observed_features,
    ),
}

# Rows per streamed batch.
STREAM_BATCH_ROWS = 65_536


class CohortError(Exception):
    """A request the cohort cannot answer; `status` is the HTTP status it maps to."""

    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        self.detail = detail


@dataclass(frozen=True)
class ProcessedSample:
    processing_idx: int
    prep_sample_idx: int
    column: FeatureTableSample


@dataclass(frozen=True)
class Cohort:
    source: Source
    # The one processing run whose values the table is.
    processing_idx: int
    # Its settings as a caller sees them (`FeatureTableSamples.parameters`).
    parameters: dict[str, FeatureTableSetting | None]
    samples: list[ProcessedSample]
    # The reference to classify the features against, when the request named one.
    taxonomy: ReferenceHandle | None = None
    # The cohort's live prep_samples with no column (`FeatureTableSamples.left_out`).
    left_out: list[FeatureTableLeftOut] = field(default_factory=list)

    @property
    def prep_sample_idxs(self) -> list[int]:
        return sorted({s.prep_sample_idx for s in self.samples})


@dataclass(frozen=True)
class CohortScope:
    """The cohort a request names, as internal keys: a study or named biosamples, and
    their live prep_samples, which the route authorizes and every later read keeps to."""

    study_idx: int | None = None
    # Each named biosample's value, as the caller sent it, to its biosample_idx.
    biosample_idx: dict[str, int] | None = None
    prep_sample_idxs: list[int] = field(default_factory=list)


async def resolve_scope(pool: asyncpg.Pool, request: FeatureTableRequest) -> CohortScope:
    """The study, or the biosamples and their live prep_samples, that `request` names.

    A value that names no study is a 404. Values that name no live biosample refuse the
    request together, with a 422 listing each, as a bulk biosample link does.
    """
    if request.study is not None:
        key, value = request.study.key, request.study.value
        found = await fetch_study_idxs_by_natural_key(pool, key=key, values=[value])
        if value not in found:
            raise CohortError(404, f"no study has {key} {value!r}")
        prep_samples = await pool.fetch(
            "SELECT ps.idx FROM qiita.prep_sample ps"
            "  JOIN qiita.biosample b ON b.idx = ps.biosample_idx"
            "  JOIN qiita.prep_sample_to_study pst ON pst.prep_sample_idx = ps.idx"
            " WHERE pst.study_idx = $1 AND NOT pst.retired AND NOT ps.retired"
            "   AND NOT b.retired",
            found[value],
        )
        return CohortScope(
            study_idx=found[value], prep_sample_idxs=sorted(r["idx"] for r in prep_samples)
        )

    named = request.biosample
    biosample_idx = await fetch_biosample_idxs_by_identifier(
        pool, key=named.key, values=named.values
    )
    live = await fetch_live_prep_sample_idxs_by_biosample(pool, biosample_idx.values())
    unnamed = [v for v in named.values if biosample_idx.get(v) not in live]
    if unnamed:
        raise CohortError(422, f"these {named.key} values name no biosample: {unnamed}")
    return CohortScope(
        biosample_idx=biosample_idx,
        prep_sample_idxs=[ps for prep_samples in live.values() for ps in prep_samples],
    )


# A run setting whose key ends here holds a qiita.reference idx. A caller sees it, and
# names it in `parameters`, as the reference's `(name, version)` under the key without
# `_idx`, so no reference idx crosses the boundary. A suffix rather than a list of keys,
# so a reference any workflow is parameterized by is handled the same way.
REFERENCE_SETTING_SUFFIX = "reference_idx"
_PUBLIC_REFERENCE_SUFFIX = REFERENCE_SETTING_SUFFIX.removesuffix("_idx")

# Run settings a table does not report: the method already names the workflow (the key
# `runner._processing._build_processing_params` writes).
_UNREPORTED_SETTINGS = frozenset({"workflow"})


def _check_settings(parameters: dict[str, FeatureTableSetting]) -> None:
    """Refuse (422) a raw reference idx, a reference setting given anything but a
    `(name, version)`, and a `(name, version)` under a key that is not a reference's."""
    for key, value in parameters.items():
        if key.endswith(REFERENCE_SETTING_SUFFIX):
            raise CohortError(
                422,
                f"name the reference by its name and version under"
                f" {key.removesuffix('_idx')!r}, not by {key}",
            )
        is_reference = key.endswith(_PUBLIC_REFERENCE_SUFFIX)
        if is_reference != isinstance(value, ReferenceHandle):
            raise CohortError(
                422,
                f"{key!r} takes a reference's name and version"
                if is_reference
                else f"{key!r} is not a reference setting, so it takes no name and version",
            )


async def fetch_reference(pool: asyncpg.Pool, handle: ReferenceHandle) -> asyncpg.Record:
    """The reference `handle` names (`reference_idx, status, kind, is_host`); 404 when
    none does."""
    row = await pool.fetchrow(
        "SELECT reference_idx, status, kind, is_host FROM qiita.reference"
        " WHERE name = $1 AND version = $2",
        handle.name,
        handle.version,
    )
    if row is None:
        raise CohortError(404, f"no reference named ({handle.name!r}, {handle.version!r})")
    return row


async def stored_parameters(
    pool: asyncpg.Pool, parameters: dict[str, FeatureTableSetting]
) -> dict[str, FeatureTableParameter]:
    """`parameters` (checked by `_check_settings`) as runs store them
    (`REFERENCE_SETTING_SUFFIX`)."""
    stored: dict[str, FeatureTableParameter] = {}
    for key, value in parameters.items():
        if not isinstance(value, ReferenceHandle):
            stored[key] = value
            continue
        stored[f"{key}_idx"] = (await fetch_reference(pool, value))["reference_idx"]
    return stored


async def public_settings(
    pool: asyncpg.Pool, params: list[dict]
) -> list[dict[str, FeatureTableSetting | None]]:
    """Each run's stored params as a caller sees them (`REFERENCE_SETTING_SUFFIX`), None
    for a reference since deleted. Any other `_idx` setting is a server fault, raised
    before anything is shown."""
    unnamed = sorted(
        {
            k
            for p in params
            for k in p
            if k.endswith("_idx") and not k.endswith(REFERENCE_SETTING_SUFFIX)
        }
    )
    if unnamed:
        raise RuntimeError(f"run settings {unnamed} hold an internal idx with no public name")
    references = await pool.fetch(
        "SELECT reference_idx, name, version FROM qiita.reference"
        " WHERE reference_idx = ANY($1::bigint[])",
        sorted({v for p in params for k, v in p.items() if k.endswith(REFERENCE_SETTING_SUFFIX)}),
    )
    handles = {
        r["reference_idx"]: ReferenceHandle(name=r["name"], version=r["version"])
        for r in references
    }
    return [
        {
            (k.removesuffix("_idx") if k.endswith(REFERENCE_SETTING_SUFFIX) else k): (
                handles.get(v) if k.endswith(REFERENCE_SETTING_SUFFIX) else v
            )
            for k, v in p.items()
            if k not in _UNREPORTED_SETTINGS
        }
        for p in params
    ]


def _shown(key: str, value: FeatureTableSetting | None) -> str:
    if isinstance(value, ReferenceHandle):
        return f"{value.name} {value.version}"
    if value is None:
        return "a deleted reference" if key.endswith(_PUBLIC_REFERENCE_SUFFIX) else "unset"
    return json.dumps(value)


def source_of(request: FeatureTableRequest) -> Source:
    """The method `request` names, refusing (422) one not in `SOURCES`, or a setting
    whose shape is wrong (`_check_settings`). Reads only the request, so it runs before
    any lookup."""
    source = SOURCES.get(request.method)
    if source is None:
        raise CohortError(
            422,
            f"a feature table of stored values serves {', '.join(sorted(SOURCES))},"
            f" not {request.method!r}",
        )
    _check_settings(request.parameters)
    return source


def _one_run(source: Source, processed: list[asyncpg.Record], settings: dict[int, dict]) -> int:
    """The one run that holds every processed sample, or a refusal (409) listing each
    run by the settings in which the runs differ, which the caller names in
    `parameters` to choose one."""
    if len(settings) == 1:
        return next(iter(settings))
    differ = sorted(
        {k for s in settings.values() for k in s}
        - {
            k
            for k in set.intersection(*(set(s) for s in settings.values()))
            if len({_shown(k, s[k]) for s in settings.values()}) == 1
        }
    )
    columns = {run: 0 for run in settings}
    for r in processed:
        columns[r["processing_idx"]] += 1
    choices = "; ".join(
        sorted(
            ", ".join(f"{k}={_shown(k, s[k]) if k in s else 'unset'}" for k in differ)
            + f" ({columns[run]} processed sample(s))"
            for run, s in settings.items()
        )
    )
    raise CohortError(
        409,
        f"the cohort's prep_samples were processed by {len(settings)} {source.method} runs"
        f" whose settings differ, and a table is one run's values; name one in parameters:"
        f" {choices}",
    )


async def resolve_cohort(
    pool: asyncpg.Pool, source: Source, request: FeatureTableRequest, scope: CohortScope
) -> Cohort:
    """The cohort as one run's table: its columns, the run's settings as a caller sees
    them, and the cohort's live prep_samples it holds no column for.

    A processed sample is a live QM (`exported_identifier`) of an active run of the
    method whose params contain the request's parameters (as JSON compares them), whose
    prep_sample is in `scope`, and whose run ENA still makes available (`ena_status`
    NULL). A named biosample that no matching run processed is refused rather than
    trimmed, and so is a cohort that more than one run processed (`_one_run`).
    """
    # The route reads the cohort under one signed ticket and stages it whole, and the
    # answer names every prep_sample it leaves out, so refuse a cohort too large for one
    # ticket rather than stage an unbounded table. Narrowing is the caller's to do, since
    # the table's meaning is the whole cohort.
    if len(scope.prep_sample_idxs) > MAX_COHORT_PREP_SAMPLE_IDX:
        raise CohortError(
            413,
            f"this cohort spans {len(scope.prep_sample_idxs)} prep_samples, over the"
            f" {MAX_COHORT_PREP_SAMPLE_IDX} a single request serves; name fewer"
            " biosamples, or a smaller study.",
        )
    parameters = await stored_parameters(pool, request.parameters)
    # Ordered so the columns' order is the same on every request.
    rows = await pool.fetch(
        "SELECT ei.processing_idx, ei.prep_sample_idx, ps.biosample_idx, ei.export_id, p.params,"
        f"      {BIOSAMPLE_NAME_SQL} AS biosample, ss.ena_status"
        "  FROM qiita.exported_identifier ei"
        "  JOIN qiita.processing p ON p.processing_idx = ei.processing_idx"
        "  JOIN qiita.prep_sample ps ON ps.idx = ei.prep_sample_idx"
        "  JOIN qiita.biosample b ON b.idx = ps.biosample_idx"
        f" {BIOSAMPLE_NAME_JOIN}"
        "  LEFT JOIN qiita.sequenced_sample ss ON ss.prep_sample_idx = ps.idx"
        " WHERE p.workflow = $2 AND p.status = $4 AND p.params @> $3::jsonb"
        "   AND NOT ei.retired AND ps.idx = ANY($1::bigint[])"
        " ORDER BY ei.prep_sample_idx, ei.processing_idx",
        scope.prep_sample_idxs,
        source.method,
        json.dumps(parameters),
        ProcessingStatus.ACTIVE,
    )
    # Read with the ENA-withdrawn rows, to tell them from unprocessed ones.
    withdrawn = [r for r in rows if r["ena_status"] is not None]
    processed = [r for r in rows if r["ena_status"] is None]
    if scope.biosample_idx is not None:
        processed_biosamples = {r["biosample_idx"] for r in processed}
        withdrawn_biosamples = {r["biosample_idx"] for r in withdrawn}
        missing = {v: b for v, b in scope.biosample_idx.items() if b not in processed_biosamples}
        unprocessed = [v for v, b in missing.items() if b not in withdrawn_biosamples]
        unavailable = [v for v, b in missing.items() if b in withdrawn_biosamples]
        if missing:
            reasons = []
            if unprocessed:
                reasons.append(
                    f"{len(unprocessed)} have no prep_sample a matching {source.method} run"
                    f" processed: {unprocessed[:5]}"
                )
            if unavailable:
                reasons.append(
                    f"{len(unavailable)} have processed prep_samples only whose sequencing"
                    f" data ENA no longer makes available: {unavailable[:5]}"
                )
            raise CohortError(
                404, f"{len(missing)} named biosample(s) cannot be served: {'; '.join(reasons)}"
            )
    if not processed:
        raise CohortError(
            404, f"no matching {source.method} run processed any of the cohort's prep_samples"
        )
    if any(r["biosample"] is None for r in processed):
        raise RuntimeError("a processed sample's biosample has no accession and no QB")

    params = {r["processing_idx"]: json.loads(r["params"]) for r in processed}
    shown = dict(zip(params, await public_settings(pool, list(params.values())), strict=True))
    processing_idx = _one_run(source, processed, shown)

    served = {r["prep_sample_idx"] for r in processed}
    # Withdrawn only where the run processed it.
    withdrawn_here = {
        r["prep_sample_idx"] for r in withdrawn if r["processing_idx"] == processing_idx
    }
    left_out = await pool.fetch(
        f"SELECT ps.idx, {BIOSAMPLE_NAME_SQL} AS biosample FROM qiita.prep_sample ps"
        "  JOIN qiita.biosample b ON b.idx = ps.biosample_idx"
        f" {BIOSAMPLE_NAME_JOIN}"
        " WHERE ps.idx = ANY($1::bigint[])"
        " ORDER BY 2, 1",  # so `left_out` is the same on every request
        sorted(set(scope.prep_sample_idxs) - served),
    )
    if any(r["biosample"] is None for r in left_out):
        raise RuntimeError("a left-out prep_sample's biosample has no accession and no QB")
    return Cohort(
        source=source,
        processing_idx=processing_idx,
        parameters=shown[processing_idx],
        samples=[
            ProcessedSample(
                processing_idx=r["processing_idx"],
                prep_sample_idx=r["prep_sample_idx"],
                column=FeatureTableSample(export_id=r["export_id"], biosample=r["biosample"]),
            )
            for r in processed
        ],
        taxonomy=request.taxonomy,
        left_out=[
            FeatureTableLeftOut(
                biosample=r["biosample"],
                reason=FeatureTableLeftOutReason.WITHDRAWN_FROM_ENA
                if r["idx"] in withdrawn_here
                else FeatureTableLeftOutReason.NOT_PROCESSED,
            )
            for r in left_out
        ],
    )


@contextlib.contextmanager
def open_table(
    *, data_plane_url: str, signing_key: bytes, cohort: Cohort, table: str
) -> Iterator[pa.RecordBatchReader]:
    """Stream `table` over the cohort's run and prep_samples, the two keys the data
    plane scopes these tables by. The row count is checked when the block exits, so
    read the reader to its end inside it. Blocking (Flight is synchronous); callers
    run it off the event loop."""
    scope = {"processing_idx": [cohort.processing_idx], "prep_sample_idx": cohort.prep_sample_idxs}
    ticket = sign_ticket(table=table, filter=scope, secret=signing_key)
    with (
        flight.FlightClient(data_plane_url) as client,
        counted_doget(client, ticket, name=table) as reader,
    ):
        yield reader


@contextlib.contextmanager
def open_taxonomy(
    *, data_plane_url: str, signing_key: bytes, reference_idx: int, feature_idxs: list[int]
) -> Iterator[pa.RecordBatchReader]:
    """Stream the reference's taxonomy rows for `feature_idxs`, under a ticket scoped to
    both, as `open_table` streams a table."""
    ticket = sign_ticket(
        table=TAXONOMY_SOURCE_TABLE,
        filter={"reference_idx": [reference_idx], "feature_idx": feature_idxs},
        secret=signing_key,
    )
    with (
        flight.FlightClient(data_plane_url) as client,
        counted_doget(client, ticket, name=TAXONOMY_SOURCE_TABLE) as reader,
    ):
        yield reader


# The relation `stage_values` creates on the caller's connection (`stage_features`
# creates `ft.FEATURE_SEQUENCE_TABLE`).
VALUE_RELATION = "stored_value"


async def mint_feature_labels(
    pool: asyncpg.Pool, *, source: Source, created_by_idx: int, feature_idx: list[int]
) -> pa.Table:
    """`source`'s mint response as Arrow `(feature_idx, export_feature_id)`, minting any
    handle that is absent; the relabel reads the result as the feature label."""
    handles = await source.mint(pool, feature_idx=feature_idx, created_by_idx=created_by_idx)
    return pa.table(
        {
            "feature_idx": pa.array(list(handles), pa.int64()),
            "export_feature_id": pa.array(list(handles.values()), pa.string()),
        }
    )


class ReadSkewError(Exception):
    """The values and the sequences were read at different lake states: a value names a
    feature the sequences read did not return. Retrying reads both again."""


class StoredDataError(ValueError):
    """The stored rows break an invariant their writers keep, so a retry fails the same
    way."""


class ReferenceTaxonomyError(ValueError):
    """The named reference's stored taxonomy breaks an invariant its loader keeps, so a
    retry fails the same way."""


def stage_cohort_values(con, *, source: Source, names: str, values: str) -> list[int]:
    """Stage the cohort's values into `ft.FEATURE_OUTPUT_TABLE` and return the features
    they name, the ones the mint must name.

    The ticket names exactly the cohort's run and prep_samples, so a row outside the
    cohort's pairs is a fault, refused rather than dropped. A repeated
    `(processed sample, feature)` value is refused, not summed: the values table holds
    one per pair (it is replace-keyed on run and prep_sample, and a QM is one such pair),
    so a repeat is a fault upstream, and a sum would double a count silently."""
    [(strangers,)] = con.execute(
        f"SELECT count(*) FROM {values} v ANTI JOIN {names} n"
        " USING (processing_idx, prep_sample_idx)"
    ).fetchall()
    if strangers:
        raise StoredDataError(
            f"{strangers} value(s) read for the cohort name a processed sample outside it"
        )
    con.execute(
        f"CREATE TABLE {ft.FEATURE_OUTPUT_TABLE} AS "
        f"SELECT v.processing_idx, v.prep_sample_idx, v.feature_idx, "
        f"v.{source.value_column} AS value FROM {values} v"
    )
    [(repeated,)] = con.execute(
        "SELECT count(*) - count(DISTINCT (processing_idx, prep_sample_idx, feature_idx))"
        f" FROM {ft.FEATURE_OUTPUT_TABLE}"
    ).fetchall()
    if repeated:
        raise StoredDataError(
            f"{repeated} stored value(s) repeat a processed sample and feature already"
            f" valued; {source.values_table} holds one value per pair"
        )
    return [
        f
        for (f,) in con.execute(
            f"SELECT DISTINCT feature_idx FROM {ft.FEATURE_OUTPUT_TABLE}"
        ).fetchall()
    ]


def check_cohort_sequences(con, *, sequences: str) -> None:
    """Refuse the staged values unless each of their features has exactly one sequence
    row, before anything is minted, through the sequences sidecar's own check on
    internal keys. A missing row means the two reads saw different lake states
    (`ReadSkewError`); a repeated row, or one holding no sequence, is a stored-data fault
    (`StoredDataError`)."""
    cur = con.execute(
        ft.sequences_diagnostics_sql(
            ft.FEATURE_OUTPUT_TABLE, "feature_idx", sequences, "feature_idx"
        )
    )
    [row] = cur.fetchall()
    diagnostics = dict(zip((c[0] for c in cur.description), row, strict=True))
    try:
        ft.check_sequences_diagnostics(**diagnostics)
    except ValueError as exc:
        if diagnostics["unsequenced_features"]:
            raise ReadSkewError(str(exc)) from exc
        raise StoredDataError(str(exc)) from exc


def stage_features(con, *, sequences: str) -> None:
    """Create `ft.FEATURE_SEQUENCE_TABLE` (feature_idx, feature, sequence, length, md5): each
    feature the table names, under its minted handle (the feature labels `stage_values`
    staged), with the sequence and its md5 — the companion that maps the published handle
    back to a reproducible, sequence-derived id."""
    con.execute(
        f"CREATE TEMP TABLE {ft.FEATURE_SEQUENCE_TABLE} AS"
        " SELECT s.feature_idx, l.feature_id AS feature, s.sequence,"
        "        s.sequence_length_bp::INTEGER AS length, md5(s.sequence) AS md5"
        f" FROM {sequences} s JOIN {ft.FEATURE_LABEL_TABLE} l USING (feature_idx)"
    )


def _clear_relabel(con) -> ft.LabelClearance:
    """The shared relabel diagnostics, returning the clearance `labeled_relation_sql`
    requires — the check that refuses a value whose sample has no QM or feature no handle."""
    cur = con.execute(ft.relabel_diagnostics_sql(ft.FEATURE_AXIS))
    [row] = cur.fetchall()
    row = dict(zip((column[0] for column in cur.description), row, strict=True))
    return ft.check_relabel_diagnostics(**row, axis=ft.FEATURE_AXIS)


def stage_values(con, *, names: str, labels: str) -> None:
    """Relabel the staged cohort values (`stage_cohort_values`) to public names into
    `VALUE_RELATION` (sample, feature, value) through the shared `analytic/label.py`
    relabel: the feature labels (`labels`, the mint response) and the sample labels
    (`names`, each processed sample's QM) feed `labeled_relation_sql` on
    `ft.FEATURE_AXIS`, held to the same `check_relabel_diagnostics` invariants as the
    OGU table."""
    con.execute(ft.feature_label_table_sql(labels, ft.FEATURE_AXIS))
    con.execute(ft.sample_label_table_sql(names, ft.FEATURE_AXIS))
    con.execute(ft.labeled_relation_sql(clearance=_clear_relabel(con), axis=ft.FEATURE_AXIS))
    con.execute(
        f"CREATE TEMP TABLE {VALUE_RELATION} AS"
        " SELECT sample_id AS sample, feature_id AS feature, value::DOUBLE AS value"
        f" FROM {ft.LABELED_RELATION}"
    )


def names_table(cohort: Cohort) -> pa.Table:
    """(processing_idx, prep_sample_idx, export_id): each processed sample's QM, in the
    shape of the exported-identifier mint's response."""
    return pa.table(
        {
            "processing_idx": pa.array([s.processing_idx for s in cohort.samples], pa.int64()),
            "prep_sample_idx": pa.array([s.prep_sample_idx for s in cohort.samples], pa.int64()),
            "export_id": pa.array([s.column.export_id for s in cohort.samples], pa.string()),
        }
    )


# The relations `StagedTable` stages the two reads into.
_STAGED_VALUES = "staged_values"
_STAGED_SEQUENCES = "staged_sequences"
_SAMPLE_CODE = "sample_code"
_FEATURE_CODE = "feature_code"


class StagedTable:
    """One cohort's table, staged in its own DuckDB connection: read and checked, then
    relabeled, then streamed. The caller runs each step off the event loop on `con`
    (`miint.run_on_connection`) and mints between them (`mint_feature_labels`).
    `chunks` closes the connection when the stream ends, and `close` does when a step
    fails first."""

    def __init__(self, cohort: Cohort) -> None:
        self.cohort = cohort
        self.con = duckdb_connect()
        self._dictionaries: pa.Table | None = None
        self.rows = 0
        # Whether a lineage was asked for; `read_taxonomy` stages it.
        self.lineage_requested = cohort.taxonomy is not None
        self._taxonomy_staged = False

    def close(self) -> None:
        self.con.close()

    def read(self, values: pa.RecordBatchReader, sequences: pa.RecordBatchReader) -> list[int]:
        """Stage both reads and refuse what no relabel can fix, so nothing is minted for
        a refused request; return the features the mint must name."""
        con = self.con
        for name, reader in ((_STAGED_VALUES, values), (_STAGED_SEQUENCES, sequences)):
            with registered(con, f"{name}_stream", reader):
                con.execute(f"CREATE TABLE {name} AS SELECT * FROM {name}_stream")
        with registered(con, "names", names_table(self.cohort)):
            features = stage_cohort_values(
                con, source=self.cohort.source, names="names", values=_STAGED_VALUES
            )
        con.execute(f"DROP TABLE {_STAGED_VALUES}")
        check_cohort_sequences(con, sequences=_STAGED_SEQUENCES)
        return features

    def read_taxonomy(
        self, reads: Iterable[contextlib.AbstractContextManager[pa.RecordBatchReader]]
    ) -> None:
        """Stage the named reference's lineage for the table's features, from one read
        per chunk of them, refusing a reference that holds two rows for one feature
        before anything is minted."""
        con = self.con
        i = -1
        for i, read in enumerate(reads):
            with read as taxonomy, registered(con, "taxonomy_stream", taxonomy):
                if i == 0:
                    con.execute(ft.taxonomy_table_sql("taxonomy_stream"))
                else:
                    con.execute(ft.taxonomy_append_sql("taxonomy_stream"))
        if i < 0:
            # No reads: the table names no feature, and a ticket cannot name none, so its
            # rank columns come back empty.
            return
        [(repeated,)] = con.execute(ft.repeated_features_sql()).fetchall()
        try:
            ft.refuse_repeated_features(repeated)
        except ValueError as exc:
            raise ReferenceTaxonomyError(str(exc)) from exc
        self._taxonomy_staged = True

    def relabel(self, labels: pa.Table) -> None:
        """Relabel the staged values and features, and code them for streaming."""
        con, cohort = self.con, self.cohort
        with registered(con, "names", names_table(cohort)), registered(con, "labels", labels):
            stage_values(con, names="names", labels="labels")
            stage_features(con, sequences=_STAGED_SEQUENCES)
            if self._taxonomy_staged:
                con.execute(ft.feature_taxonomy_sidecar_sql())
        # Only the relabeled relations are streamed; the rest would be held until the
        # client has read the whole answer.
        con.execute(f"DROP VIEW {ft.LABELED_RELATION}")
        con.execute(f"DROP TABLE {ft.FEATURE_OUTPUT_TABLE}")
        con.execute(f"DROP TABLE {_STAGED_SEQUENCES}")
        samples = pa.table(
            {
                "sample": pa.array([s.column.export_id for s in cohort.samples], pa.string()),
                "code": pa.array(range(len(cohort.samples)), pa.int32()),
            }
        )
        with registered(con, "samples", samples):
            con.execute(f"CREATE TEMP TABLE {_SAMPLE_CODE} AS SELECT * FROM samples")
        ranks, lineage = "", ""
        if self._taxonomy_staged:
            # A feature the reference does not classify keeps its row, with NULL ranks. A
            # blocked feature does not get here: the values view drops it through the same
            # blocklist that hides its taxonomy. The two are read apart, so a feature
            # blocked between the reads would read as unclassified in this one answer.
            ranks = "".join(f", t.{quote_rank(r)}" for r in RANK_COLUMNS)
            lineage = f" LEFT JOIN {ft.TAXONOMY_SIDECAR_RELATION} t ON t.feature_id = f.feature"
        elif self.lineage_requested:
            # A lineage was asked for, but the table names no feature, so `read_taxonomy`
            # read none.
            ranks = "".join(f", NULL::VARCHAR AS {quote_rank(r)}" for r in RANK_COLUMNS)
        con.execute(
            f"CREATE TEMP TABLE {_FEATURE_CODE} AS"
            f" SELECT f.feature, f.sequence, f.length, f.md5{ranks},"
            "        (row_number() OVER () - 1)::INTEGER AS code"
            f" FROM {ft.FEATURE_SEQUENCE_TABLE} f{lineage}"
        )
        if self._taxonomy_staged:
            con.execute(f"DROP VIEW {ft.TAXONOMY_SIDECAR_RELATION}")
            con.execute(f"DROP TABLE {ft.TAXONOMY_TABLE}")
        con.execute(f"DROP TABLE {ft.FEATURE_SEQUENCE_TABLE}")
        # Ordered by code because `batches` reads a feature's dictionary entries by
        # position: entry i must be the feature coded i.
        self._dictionaries = con.sql(
            f"SELECT * EXCLUDE (code) FROM {_FEATURE_CODE} ORDER BY code"
        ).to_arrow_table()
        [(self.rows,)] = con.execute(f"SELECT count(*) FROM {VALUE_RELATION}").fetchall()

    def batches(self) -> Iterator[pa.RecordBatch]:
        """The relabeled values as `STREAM_SCHEMA` batches, each row coded against
        dictionaries fixed for the whole stream, so each is sent once."""
        if self._dictionaries is None:
            raise RuntimeError("relabel the staged table before streaming it")
        features = self._dictionaries
        sample_names = pa.array([s.column.export_id for s in self.cohort.samples], pa.string())
        feature_names, sequences, lengths, md5s = (
            features.column(c).combine_chunks() for c in ("feature", "sequence", "length", "md5")
        )
        reader = self.con.sql(
            "SELECT s.code AS sample, f.code AS feature, v.value"
            f" FROM {VALUE_RELATION} v"
            f" JOIN {_SAMPLE_CODE} s ON s.sample = v.sample"
            f" JOIN {_FEATURE_CODE} f ON f.feature = v.feature"
        ).to_arrow_reader(STREAM_BATCH_ROWS)
        rank_names = [
            features.column(r).combine_chunks() for r in RANK_COLUMNS if self.lineage_requested
        ]
        schema = stream_schema(_samples(self.cohort), self.rows)
        for batch in reader:
            samples, codes = batch.column("sample"), batch.column("feature")
            yield pa.RecordBatch.from_arrays(
                [
                    pa.DictionaryArray.from_arrays(samples, sample_names),
                    pa.DictionaryArray.from_arrays(codes, feature_names),
                    batch.column("value"),
                    pa.DictionaryArray.from_arrays(codes, sequences),
                    lengths.take(codes),
                    pa.DictionaryArray.from_arrays(codes, md5s),
                    *(_coded(codes, names) for names in rank_names),
                ],
                schema=schema,
            )

    def chunks(self) -> Iterator[bytes]:
        """The answer's bytes, for a streamed response; closes the connection."""
        try:
            yield from ipc_chunks(stream_schema(_samples(self.cohort), self.rows), self.batches())
        finally:
            self.close()


def _coded(codes: pa.Array, names: pa.Array) -> pa.DictionaryArray:
    """`codes` against `names`, NULL where the coded feature's entry in `names` is NULL:
    a rank that the reference does not classify."""
    unclassified = names.is_null().take(codes)
    return pa.DictionaryArray.from_arrays(
        pc.if_else(unclassified, pa.scalar(None, codes.type), codes), names.fill_null("")
    )


def _samples(cohort: Cohort) -> FeatureTableSamples:
    """The table's columns, as the answer's metadata carries them."""
    return FeatureTableSamples(
        method=cohort.source.method,
        value_kind=cohort.source.value_kind,
        parameters=cohort.parameters,
        taxonomy=cohort.taxonomy,
        samples=[s.column for s in cohort.samples],
        left_out=cohort.left_out,
    )
