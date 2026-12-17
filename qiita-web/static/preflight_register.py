"""Read a run pre-flight for registration, in the browser, with kl-run-preflight
itself (the wheel Qiita pins; see static/wheels/).

A legacy sheet (a sectioned sample sheet or a flat amplicon prep template) is
converted to the SQLite pre-flight; a SQLite file is read as given and its bytes
are kept unchanged, since the server keys a pool on the pre-flight's content.
Each sample's pool item id is its id on the sheet (`illumina_sample_idx`,
`pacbio_sample_idx` or `prepped_sample_idx`), the id the CLI ingest gestures
register it under, so a later ingest of the same pre-flight reuses the samples.

Each sample carries every identifier the pre-flight holds for its biosample and
studies (`refs`, shaped as POST /biosample/resolve-roster takes them, as the CLI's
`preflight.sample_refs` builds them). A legacy sheet holds none, only sample
names: its samples are still listed, `problem` holds the strict reader's refusal,
and `set_studies` writes each project's study with kl-run-preflight's own audited
setter, keyed by `project_idx`, as the CLI's `convert-legacy` does. Presubmit
(POST /biosample/presubmit-preflight) fills in the biosamples.
"""

import ast
import os
import re
import tempfile
import warnings

from run_preflight import (
    get_amplicon_sample_info,
    get_illumina_sample_info,
    get_input_sample_identities,
    get_pacbio_sample_info,
    get_project_identities,
    load_db_bytes,
    load_legacy_csv,
    load_legacy_csv_text,
    set_project_identifier,
)
from run_preflight.amplicon_spec import COLUMNS as AMPLICON_COLUMNS
from run_preflight.amplicon_spec import GROUP_KEYS as AMPLICON_GROUP_KEYS
from run_preflight.constants import SAMPLE_TYPE_STANDARD
from run_preflight.db import create_db, get_run_legacy_format, get_run_projects, get_single_run_idx
from run_preflight.file_io import dump_db_bytes
from run_preflight.protocol_spec import grain_violations

SQLITE_MAGIC = b"SQLite format 3\x00"

# kind -> (strict accessor, run view, the view's per-sample id column, what loads the
# sample's reads: its PacBio BAM's barcode, or its Golay barcode and orientation)
KINDS = {
    "illumina": (
        get_illumina_sample_info,
        "run_illumina_sample",
        "illumina_sample_idx",
        "NULL, NULL",
    ),
    "pacbio": (
        get_pacbio_sample_info,
        "run_pacbio_sample",
        "pacbio_sample_idx",
        "barcode_id, NULL",
    ),
    "amplicon": (
        get_amplicon_sample_info,
        "run_amplicon_sample",
        "prepped_sample_idx",
        "barcode, barcodes_are_rc",
    ),
}


def _open(data: bytes, name: str):
    if data[: len(SQLITE_MAGIC)] == SQLITE_MAGIC:
        return load_db_bytes(data), data, False
    # Through a file, so the sheet is decoded by the loader's own rules.
    fd, path = tempfile.mkstemp(suffix=os.path.splitext(name)[1] or ".csv")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
        conn = load_legacy_csv(path)
    finally:
        os.unlink(path)
    return conn, dump_db_bytes(conn), True


# kl-run-preflight's identifier records, renamed to the API's refs (the CLI's
# `preflight._RECORD_FIELD_RENAMES`).
RENAMES = {
    "biosample_export_entity_id": "export_entity_id",
    "study_export_entity_id": "export_entity_id",
}


def _ref(record) -> dict:
    return {RENAMES.get(k, k): v for k, v in record._asdict().items() if v is not None}


def _describe(conn, blob: bytes, converted: bool) -> dict:
    run_idx = get_single_run_idx(conn)
    fmt = get_run_legacy_format(conn.cursor(), run_idx)
    sheet_type = fmt[1] if fmt else None
    if sheet_type == "amplicon":
        kind = "amplicon"
    elif sheet_type and sheet_type.startswith("pacbio"):
        kind = "pacbio"
    else:
        kind = "illumina"
    accessor, view, idx_col, barcode_cols = KINDS[kind]
    run = conn.execute(
        "SELECT r.experiment_name, r.run_date, r.instrument_type, r.external_run_id,"
        " p.name, a.name FROM processing_run r"
        " JOIN sequencing_platform p ON p.platform_idx = r.platform_idx"
        " JOIN assay_type a ON a.assay_type_idx = r.assay_type_idx"
        " WHERE r.run_idx = ?",
        (run_idx,),
    ).fetchone()
    # The pairing of each pool item with its input sample and barcode, read from the
    # run view: the only accessor that gives it is the strict read, which refuses a
    # sheet whose samples presubmit has not named yet.
    items = conn.execute(
        f"SELECT {idx_col}, input_sample_idx, {barcode_cols} FROM {view}"
        f" WHERE run_idx = ? AND do_not_use = 0 ORDER BY {idx_col}",
        (run_idx,),
    ).fetchall()
    # Do-not-use samples too: presubmit names them by locator in its warnings.
    identities = get_input_sample_identities(conn, include_do_not_use=True)
    samples = {i.input_sample_idx: i for i in identities}
    projects = get_project_identities(conn)
    external_ids = dict(get_run_projects(conn, run_idx))
    # The strict read is what registration and the CLI use; its refusal is shown.
    problem, refs = None, {}
    try:
        for i in accessor(conn):
            refs[str(i.sample_idx)] = {
                "biosample": _ref(i.biosample),
                "primary_project": _ref(i.primary_project),
                "secondary_projects": [_ref(p) for p in i.secondary_projects],
            }
    except ValueError as exc:
        problem = str(exc)
    return {
        "blob": blob,
        "converted": converted,
        "kind": kind,
        "sheet_type": sheet_type,
        # The registered layout the sheet was read as: "amplicon v2".
        "layout": f"{fmt[1]} v{fmt[2]}" if fmt else None,
        "problem": problem,
        "run": {
            "experiment_name": run[0],
            "run_date": run[1],
            "instrument_type": run[2],
            "external_run_id": run[3],
            "platform": run[4],
            "assay": run[5],
        },
        "projects": [
            {
                "project_idx": p.project_idx,
                "name": p.project_name,
                "external_project_id": external_ids[p.project_name],
                "bioproject_accession": p.identifiers.bioproject_accession,
                "export_entity_id": p.identifiers.study_export_entity_id,
            }
            for p in projects.values()
        ],
        "inputs": [
            {
                "locator": i.locator,
                "input_sample_idx": i.input_sample_idx,
                "sample_name": i.sample_name,
                "is_control": i.sample_type != SAMPLE_TYPE_STANDARD,
                "export_entity_id": i.biosample.biosample_export_entity_id,
            }
            for i in identities
        ],
        "samples": [
            {
                "item_id": str(item),
                "input_sample_idx": idx,
                "sample_name": samples[idx].sample_name,
                "biosample_accession": samples[idx].biosample.biosample_accession,
                "matrix_tube_id": samples[idx].biosample.matrix_tube_id,
                "sample_type": samples[idx].sample_type,
                "project_idx": samples[idx].primary_project_idx,
                "export_entity_id": samples[idx].biosample.biosample_export_entity_id,
                "refs": refs.get(str(item)),
                "barcode": barcode,
                "barcodes_are_rc": None if rc is None else bool(rc),
            }
            for item, idx, barcode, rc in items
        ],
    }


# The loader's refusal of an amplicon header no format matches, naming the header.
NO_FORMAT = re.compile(r"No registered amplicon format matches .*columns were: (\[.*\])", re.S)

# Header spellings that name one registered column by another name: kl-metapool's
# amplicon prep has written the 384 well as `well_id_384` since Aug 2023, while the
# registered narrow layout (amplicon v2) spells it `well_id`. Tried only when no
# layout matches the sheet as written.
SPELLINGS = {"well_id_384": "well_id"}

# Columns every amplicon layout takes but none requires (the schema's amplicon views).
AMPLICON_OPTIONAL = {"Kathseq_RackID", "number_of_cells"}


def _amplicon_layouts() -> dict:
    """Each registered amplicon layout's required columns, by version, from the schema."""
    conn = create_db(":memory:")
    try:
        rows = conn.execute(
            "SELECT legacy_version FROM legacy_samplesheet_format"
            " WHERE legacy_sheet_type = 'amplicon'"
        ).fetchall()
        out = {}
        for (version,) in rows:
            cols = [c[1] for c in conn.execute(f"PRAGMA table_info(amplicon_v{version}_data)")]
            out[version] = [
                c for c in cols if c not in {"run_idx", "prepped_sample_idx"} | AMPLICON_OPTIONAL
            ]
        return out
    finally:
        conn.close()


def _respelled(data: bytes, header: set) -> tuple[bytes, dict] | None:
    """The sheet with each known other spelling in its header renamed, or None."""
    renamed = {a: b for a, b in SPELLINGS.items() if a in header and b not in header}
    if not renamed:
        return None
    first, sep, rest = data.partition(b"\n")
    cells = first.split(b"\t")
    cells = [
        renamed.get(c.decode().strip(), c.decode().strip()).encode() if c.strip() else c
        for c in cells
    ]
    return b"\t".join(cells) + sep + rest, renamed


def read_preflight(data, name: str) -> dict:
    data = bytes(data)
    renamed = {}
    try:
        conn, blob, converted = _open(data, name)
    except ValueError as exc:
        m = NO_FORMAT.search(str(exc))
        if not m:
            raise
        header = set(ast.literal_eval(m.group(1)))
        again = _respelled(data, header)
        conn = None
        if again:
            try:
                conn, blob, converted = _open(again[0], name)
                renamed = again[1]
            except ValueError:
                pass
        if conn is None:
            # Say which layout comes closest and what it lacks, not every column any layout
            # takes; a column under another known spelling is not missing.
            header |= {SPELLINGS[c] for c in header if c in SPELLINGS}
            version, cols = min(
                _amplicon_layouts().items(), key=lambda kv: len(set(kv[1]) - header)
            )
            missing = [c for c in cols if c not in header]
            raise ValueError(
                f"missing required column(s): {', '.join(missing)} (closest: amplicon v{version})"
            ) from exc
    try:
        out = _describe(conn, blob, converted)
        out["renamed"] = renamed
        return out
    finally:
        conn.close()


def set_studies(data, projects, reason: str) -> dict:
    """Write each project's study into the pre-flight: `projects` is
    [project_idx, study_export_entity_id]. Each edit is logged in the
    pre-flight's change log with `reason`."""
    conn = load_db_bytes(bytes(data))
    try:
        for idx, value in projects:
            set_project_identifier(
                conn, "study_export_entity_id", value, project_idx=idx, reason=reason
            )
        conn.commit()
        return _describe(conn, dump_db_bytes(conn), True)
    finally:
        conn.close()


def build_amplicon(texts) -> dict:
    """The run's pre-flight from the library-prep flow's sheets (one per study, one
    header): kl-run-preflight's own loader builds it, as it would from the files. Also
    names each value that breaks its column's grain (one value per run, project, plate
    or sample). A sheet the loader refuses raises its reason."""
    texts = list(texts)
    header = texts[0].split("\n", 1)[0]
    body = [ln for t in texts for ln in t.split("\n")[1:] if ln]
    text = "\n".join([header, *body]) + "\n"
    with warnings.catch_warnings():
        # The columns the schema doesn't type yet are carried through; expected here.
        warnings.simplefilter("ignore")
        conn = load_legacy_csv_text(text)
    try:
        out = _describe(conn, dump_db_bytes(conn), True)
    finally:
        conn.close()
    names = header.split("\t")
    rows = [dict(zip(names, ln.split("\t"))) for ln in body]
    out["grain_problems"] = [
        list(v) for v in grain_violations(AMPLICON_COLUMNS, rows, AMPLICON_GROUP_KEYS)
    ]
    return out
