"""
METAMEQ validation runner for Pyodide environment.
Direct API calls — skips file I/O round-trip used by write_validator_metadata.

metameq validation is host-type- and sample-type-driven: every row needs a
`hosttype_shorthand` and a `sampletype_shorthand`, which metameq infers from a
`host_common_name` and a `sample_type` column (the config's
`hosttype_column_options` / `sampletype_column_options`). Arbitrary metadata often
has neither, so before validating we RESOLVE each axis:

  1. an explicit `resolution` from the caller: a named column to read, or one value
     to apply to every row, plus per-row types for rows the first can't type;
  2. failing that, inference — the column whose values are mostly valid types, a
     known column name winning a tie;
  3. failing that, we return `needsTypeResolution` with the config's type taxonomy
     and the columns that could hold each type, so the caller can ask.

A column's values are read as types through the config itself: a host type also
answers to its own `host_common_name`, `host_scientific_name` and `host_taxid`
defaults (so a column of NCBI taxon ids such as 10090 reads as "mouse").

Whatever resolves each axis is written into the config's standard column
(`host_common_name` / `sample_type`) and persisted to `data_path`, so the review
pass (metadata_review.py), which re-reads the file, sees the same thing.
"""

import io
import sys
import traceback

import pandas as pd
from metameq import (
    HOSTTYPE_SHORTHAND_KEY,
    QC_NOTE_KEY,
    SAMPLE_NAME_KEY,
    SAMPLETYPE_SHORTHAND_KEY,
    extract_config_dict,
    get_qc_failures,
)
from metameq.src.metadata_extender import _extend_metadata_from_full_flat_config

# Only an empty cell is missing. pandas' default also reads "NA", "null", "n/a" and
# the like as NaN, which metameq then fills with a default and never reports, while
# the cell itself would upload as typed.
_ONLY_EMPTY_IS_NA = {"keep_default_na": False, "na_values": [""]}


# Map QC note strings to the internal column key they relate to
_QC_NOTE_TO_INTERNAL_KEY = {
    "invalid host_type": HOSTTYPE_SHORTHAND_KEY,
    "invalid sample_type": SAMPLETYPE_SHORTHAND_KEY,
}

# Column names (besides the config's own options) that commonly hold the host or
# sample type. A name match wins a tie, but its values must still pass the sniff.
_HOST_COL_SYNONYMS = (
    "host_common_name",
    "host_type",
    "hosttype",
    "common_name",
    "host_taxon_id",
    "host_scientific_name",
    "host_organism",
    "host_species",
)
_SAMPLE_COL_SYNONYMS = ("sample_type", "sampletype", "sample_substance")

# Values that mean "blank/unknown", excluded from the value sniff's denominator.
_MISSINGISH = {
    "",
    "na",
    "n/a",
    "nan",
    "none",
    "null",
    "unknown",
    "not provided",
    "not applicable",
    "tbd",
    "?",
    "-",
    "--",
}

# A column is taken as holding a type if at least this fraction of its non-blank
# values are valid host/sample types. High enough that an incidental match (a free
# text column with one "human" in it) does not hijack the axis.
_SNIFF_THRESHOLD = 0.6


# TODO: delete once metameq accepts the INSDC missing-value terms itself. Qiita
# stores INSDC's 2023 vocabulary; metameq's standards allow only the four terms
# before it, so a stored "missing: control sample" fails every field it is in.
_INSDC_MISSING_TERMS = (
    "missing: control sample",
    "missing: sample group",
    "missing: synthetic construct",
    "missing: lab stock",
    "missing: third party data",
    "missing: data agreement established pre-2023",
    "missing: endangered species",
    "missing: human-identifiable",
)


def _with_insdc_missing_terms(config):
    """`config` with the INSDC terms added to every allowed list that takes metameq's
    own missing-value terms. Mutates and returns it."""
    if isinstance(config, dict):
        allowed = config.get("allowed")
        if isinstance(allowed, list) and "not provided" in allowed:
            config["allowed"] = allowed + [t for t in _INSDC_MISSING_TERMS if t not in allowed]
        for v in config.values():
            _with_insdc_missing_terms(v)
    elif isinstance(config, list):
        for v in config:
            _with_insdc_missing_terms(v)
    return config


def _with_sample_type_maps(config: dict) -> dict:
    """`config` with an empty sample type map on every host type that has none. A host
    type such as "control" defines no sample types, and metameq's extension raises
    KeyError on its rows rather than reporting their sample type as unknown. Mutates
    and returns it."""
    for cfg in (config.get("host_type_specific_metadata") or {}).values():
        cfg.setdefault("sample_type_specific_metadata", {})
    return config


# The date fields metameq's own date transformer reformats, which its standards leave
# off: a value it can't parse is left as it is, for validation to report.
_DATE_FIELDS = ("collection_date", "collection_timestamp")


def _with_date_transformers(config: dict) -> dict:
    """`config` with metameq's date transformer on each date field that has none, so a
    date written another way (11/18/24) is offered in the standard form. Mutates and
    returns it."""
    pre = config.setdefault("metadata_transformers", {}).setdefault("pre_transformers", {})
    for field in _DATE_FIELDS:
        pre.setdefault(
            field,
            {
                "function": "transform_date_to_formatted_date",
                "overwrite_non_nans": True,
                "sources": [field],
            },
        )
    return config


def _type_taxonomy(config: dict) -> dict:
    """The config's host/sample type vocabulary, for the resolution modal: the
    valid host types, the valid sample types under each, the reverse map (which
    hosts define a sample type), and the columns metameq reads each from."""
    hosts = config.get("host_type_specific_metadata") or {}
    sample_types_by_host = {
        host: sorted((cfg.get("sample_type_specific_metadata") or {}).keys())
        for host, cfg in hosts.items()
    }
    host_of_sample_type: dict[str, list[str]] = {}
    for host, sample_types in sample_types_by_host.items():
        for st in sample_types:
            host_of_sample_type.setdefault(st, []).append(host)
    return {
        "hostTypes": sorted(hosts.keys()),
        "sampleTypesByHost": sample_types_by_host,
        "hostOfSampleType": host_of_sample_type,
        "hostColumn": (config.get("hosttype_column_options") or [HOSTTYPE_SHORTHAND_KEY])[0],
        "sampleColumn": (config.get("sampletype_column_options") or [SAMPLETYPE_SHORTHAND_KEY])[0],
    }


def _type_names(config: dict, axis: str, taxonomy: dict) -> dict[str, str]:
    """Every spelling the config gives a type, lower-cased, to the type itself. A
    host type answers to its name and its host_common_name, host_scientific_name and
    host_taxid defaults; a sample type to its name."""
    if axis == "sample":
        return {s.lower(): s for s in taxonomy["hostOfSampleType"]}
    names: dict[str, str] = {}
    for host, cfg in (config.get("host_type_specific_metadata") or {}).items():
        fields = cfg.get("metadata_fields") or {}
        names[host.lower()] = host
        for key in ("host_common_name", "host_scientific_name", "host_taxid"):
            default = (fields.get(key) or {}).get("default")
            if default not in (None, ""):
                names.setdefault(str(default).strip().lower(), host)
    return names


def _as_types(values, names: dict[str, str]) -> list[str | None]:
    """Each value as a type, or None when it names none."""
    return [names.get(str(v).strip().lower()) for v in values]


def _column_matches(raw_df: pd.DataFrame, names: dict[str, str]) -> list[dict]:
    """Columns with at least one value that names a type: how many of the column's
    non-blank values do, best first."""
    out = []
    for col in raw_df.columns:
        if col == SAMPLE_NAME_KEY:
            continue
        values = [v for v in raw_df[col].tolist() if str(v).strip().lower() not in _MISSINGISH]
        recognized = sum(t is not None for t in _as_types(values, names))
        if recognized:
            out.append({"column": col, "recognized": recognized, "total": len(raw_df)})
    out.sort(key=lambda m: -m["recognized"])
    return out


def _infer_type_column(
    raw_df: pd.DataFrame, config: dict, axis: str, matches: list[dict]
) -> str | None:
    """The column holding this axis's type: the best match whose non-blank values are
    mostly types, a known column name (config option or synonym) winning a tie.
    None when no column passes."""
    options = config.get(f"{'host' if axis == 'host' else 'sample'}type_column_options") or []
    known = {
        str(c).strip().lower()
        for c in [*options, *(_HOST_COL_SYNONYMS if axis == "host" else _SAMPLE_COL_SYNONYMS)]
    }
    best, best_key = None, None
    for m in matches:
        filled = [
            v for v in raw_df[m["column"]].tolist() if str(v).strip().lower() not in _MISSINGISH
        ]
        frac = m["recognized"] / len(filled) if filled else 0.0
        if frac < _SNIFF_THRESHOLD:
            continue
        key = (frac, str(m["column"]).strip().lower() in known)
        if best_key is None or key > best_key:
            best, best_key = m["column"], key
    return best


def _resolved_series(
    raw_df: pd.DataFrame,
    axis: str,
    axis_resolution: dict | None,
    names: dict[str, str],
    matches: list[dict],
    config: dict,
) -> tuple[list[str] | None, dict | None]:
    """Every row's type and how it was resolved, or (None, None) when the axis needs
    asking. A row whose value names no type keeps its value (metameq then reports it)
    and is listed in the context's `unrecognized`, by sample name.

    `axis_resolution` wins: `{"value": v}` types every row, `{"column": c}` reads a
    column, and `{"rows": {sample_name: type}}` types single rows over either."""
    axis_resolution = axis_resolution or {}
    samples = [str(s) for s in raw_df[SAMPLE_NAME_KEY].tolist()]
    value = axis_resolution.get("value")
    column = axis_resolution.get("column")
    if value:
        series: list[str | None] = [value] * len(raw_df)
        raw = series
        ctx = {"mode": "value", "value": value}
    else:
        if column:
            if column not in raw_df.columns:
                raise ValueError(f"resolution named {axis} column {column!r}, not in the metadata")
            ctx = {"mode": "column", "column": column}
        else:
            internal_key = HOSTTYPE_SHORTHAND_KEY if axis == "host" else SAMPLETYPE_SHORTHAND_KEY
            if internal_key in raw_df.columns:
                column, ctx = internal_key, {"mode": "present", "column": internal_key}
            else:
                column = _infer_type_column(raw_df, config, axis, matches)
                if column is None:
                    return None, None
                ctx = {"mode": "inferred", "column": column}
        raw = [str(v) if pd.notna(v) else "" for v in raw_df[column].tolist()]
        series = _as_types(raw, names)
    rows = axis_resolution.get("rows") or {}
    out, unrecognized = [], []
    for sample, typed, original in zip(samples, series, raw):
        typed = rows.get(sample) or typed
        if typed is None:
            unrecognized.append(sample)
        out.append(typed if typed is not None else original)
    ctx["unrecognized"] = unrecognized
    if rows:
        ctx["rows"] = {s: t for s, t in rows.items() if s in samples}
    return out, ctx


def run_metameq_validation(
    data_path: str,
    config_path: str,
    file_ext: str,
    resolution: dict | None = None,
    types_only: bool = False,
):
    """
    Run METAMEQ validation on the provided data file.

    `resolution` (optional) is the type-resolution modal's answer, shaped
    ``{"host": {"column"|"value": ...}, "sample": {"column"|"value": ...}}``. When an
    axis cannot be resolved from it or by inference, the result carries
    ``needsTypeResolution`` with the data's columns and the config taxonomy instead
    of a hard "missing required columns" error. `types_only` stops once each axis is
    resolved (or not), before anything is checked.
    """
    old_stdout, old_stderr = sys.stdout, sys.stderr
    sys.stdout, sys.stderr = io.StringIO(), io.StringIO()

    result = {
        "success": False,
        "processed": False,
        "errors": [],
        "extendedMetadata": None,
        "validationErrors": None,
        "originalColumns": None,
        "needsTypeResolution": False,
        "unresolved": [],
        "taxonomy": None,
        "typeColumns": None,
        "resolvedContext": None,
        "transformedFields": [],
        "stdout": "",
        "stderr": "",
        "summary": {"totalRows": 0, "validRows": 0, "errorCount": 0},
    }

    try:
        # 1. Load metadata — read headers from raw file to preserve blanks
        #    (pandas renames empty headers to "Unnamed: X")
        if file_ext in (".xlsx",):
            raw_df = pd.read_excel(data_path, dtype=str, **_ONLY_EMPTY_IS_NA)
        else:
            sep = "," if file_ext == ".csv" else "\t"
            raw_df = pd.read_csv(data_path, sep=sep, dtype=str, header=0, **_ONLY_EMPTY_IS_NA)
            with open(data_path) as f:
                real_headers = f.readline().rstrip("\r\n").split(sep)
            if len(real_headers) == len(raw_df.columns):
                raw_df.columns = real_headers

        # 2. Capture original columns before resolution / metameq extension
        original_columns = list(raw_df.columns)
        result["originalColumns"] = original_columns

        # 3. Load config and its type taxonomy, and the columns that could hold
        #    each type (what the caller offers to pick from)
        config = _with_date_transformers(
            _with_sample_type_maps(_with_insdc_missing_terms(extract_config_dict(config_path)))
        )
        taxonomy = _type_taxonomy(config)
        result["taxonomy"] = taxonomy
        # The fields metameq rewrites before it checks them: a value it rewrote is
        # valid only in its rewritten form, which the page offers.
        result["transformedFields"] = sorted(
            (config.get("metadata_transformers") or {}).get("pre_transformers") or {}
        )
        names = {axis: _type_names(config, axis, taxonomy) for axis in ("host", "sample")}
        matches = {axis: _column_matches(raw_df, names[axis]) for axis in ("host", "sample")}
        result["typeColumns"] = matches

        # 4. Resolve the host and sample type for every row — from `resolution`,
        #    else by inference. An axis that resolves to neither needs asking.
        host_series, host_ctx = _resolved_series(
            raw_df, "host", (resolution or {}).get("host"), names["host"], matches["host"], config
        )
        sample_series, sample_ctx = _resolved_series(
            raw_df,
            "sample",
            (resolution or {}).get("sample"),
            names["sample"],
            matches["sample"],
            config,
        )
        # A sample type only counts when the row's host has it: feces on a water
        # blank is as untyped as no sample type at all.
        if host_series is not None and sample_series is not None:
            hosts = set(taxonomy["sampleTypesByHost"])
            for sample, host, st in zip(
                raw_df[SAMPLE_NAME_KEY].astype(str), host_series, sample_series
            ):
                if (
                    host in hosts
                    and st not in taxonomy["sampleTypesByHost"][host]
                    and sample not in sample_ctx["unrecognized"]
                ):
                    sample_ctx["unrecognized"].append(sample)
        result["resolvedContext"] = {"host": host_ctx, "sample": sample_ctx}
        if types_only:
            return result

        unresolved = [
            axis
            for axis, series in (("host", host_series), ("sample", sample_series))
            if series is None
        ]
        if unresolved:
            result["needsTypeResolution"] = True
            result["unresolved"] = unresolved
            return result

        # 5. Write the resolved types into the config's standard columns and
        #    persist, so the review pass (which re-reads data_path) agrees.
        raw_df[taxonomy["hostColumn"]] = list(host_series)
        raw_df[taxonomy["sampleColumn"]] = list(sample_series)
        if file_ext in (".xlsx",):
            raw_df.to_excel(data_path, index=False)
        else:
            raw_df.to_csv(data_path, sep=("," if file_ext == ".csv" else "\t"), index=False)

        # 6. Extend metadata (metameq infers the shorthands from the standard columns)
        metadata_df, validation_msgs_df, col_name_mapping = _extend_metadata_from_full_flat_config(
            raw_df, config, None, None, None
        )

        result["processed"] = True

        # 7. Convert QC failures to validation message records
        qc_failures_df = get_qc_failures(metadata_df)
        qc_records = []
        for _, row in qc_failures_df.iterrows():
            qc_note = row[QC_NOTE_KEY]
            internal_key = _QC_NOTE_TO_INTERNAL_KEY.get(qc_note)
            if internal_key is not None:
                field_name = col_name_mapping.get(internal_key, internal_key)
                field_value = row[internal_key]
            else:
                field_name = qc_note
                field_value = None
            qc_records.append(
                {
                    SAMPLE_NAME_KEY: row[SAMPLE_NAME_KEY],
                    "field_name": field_name,
                    "field_value": field_value,
                    "error_message": qc_note,
                }
            )

        qc_msgs_df = pd.DataFrame(
            qc_records,
            columns=[SAMPLE_NAME_KEY, "field_name", "field_value", "error_message"],
        )

        # 8. Combine cerberus errors + QC messages, sort
        combined_df = pd.concat([validation_msgs_df, qc_msgs_df], ignore_index=True)
        combined_df.sort_values(by=[SAMPLE_NAME_KEY, "field_name", "error_message"], inplace=True)
        combined_df.reset_index(drop=True, inplace=True)

        # 9. A row metameq skipped (unknown host or sample type) keeps its own values:
        #    metameq fills its blanks with the global default all the same, but it knows
        #    nothing of which fields apply to it, so those are not defaults to offer.
        skipped = metadata_df[QC_NOTE_KEY] != ""
        if skipped.any():
            raw_by_name = raw_df.drop_duplicates(SAMPLE_NAME_KEY).set_index(SAMPLE_NAME_KEY)
            names = metadata_df.loc[skipped, SAMPLE_NAME_KEY]
            for col in metadata_df.columns:
                if col in raw_by_name.columns:
                    metadata_df.loc[skipped, col] = names.map(raw_by_name[col])
                elif col not in (SAMPLE_NAME_KEY, QC_NOTE_KEY):
                    metadata_df.loc[skipped, col] = None

        # 10. Drop internal columns from metadata
        internal_cols = [HOSTTYPE_SHORTHAND_KEY, SAMPLETYPE_SHORTHAND_KEY, QC_NOTE_KEY]
        metadata_df = metadata_df.drop(columns=internal_cols)

        # Convert to result dicts
        metadata_df = metadata_df.where(metadata_df.notna(), None)
        result["extendedMetadata"] = metadata_df.astype(object).to_dict(orient="records")

        if len(combined_df) > 0:
            combined_df = combined_df.where(combined_df.notna(), None)
            result["validationErrors"] = combined_df.astype(object).to_dict(orient="records")

        # Derive summary — count unique failing samples, not individual errors
        total = len(result["extendedMetadata"])
        error_count = len(result["validationErrors"]) if result["validationErrors"] else 0

        if result["validationErrors"]:
            failing_samples = set(
                r[SAMPLE_NAME_KEY]
                for r in result["validationErrors"]
                if r.get(SAMPLE_NAME_KEY) is not None
            )
            valid_rows = total - len(failing_samples)
        else:
            valid_rows = total

        result["summary"]["totalRows"] = total
        result["summary"]["validRows"] = valid_rows
        result["summary"]["errorCount"] = error_count
        result["success"] = error_count == 0

    except Exception as e:
        tb = traceback.format_exc()
        result["errors"].append({"message": f"{str(e)}\n\nTraceback:\n{tb}", "severity": "error"})

    finally:
        result["stdout"] = sys.stdout.getvalue()
        result["stderr"] = sys.stderr.getvalue()
        sys.stdout, sys.stderr = old_stdout, old_stderr

    return result
