"""metameq's findings as one issue per cell, in plain language.

`run_metameq_validation` (validation.py) does the validating; this only restates its
output so a person can act on it:

  * one issue per (sample, field) — metameq reports an `anyof` failure twice, and
    its messages are Cerberus internals;
  * a kind: `error` (the value breaks the field's rule) or `type` (the row's host or
    sample type is unknown, so metameq skipped the row: fixing it can reveal more);
  * a message naming what the field's rule allows, and, when the value is not one
    of a list, the list (`allowed`).

metameq is the only authority: nothing here judges a value or proposes one. What
metameq would fill in is its extended metadata, which the page reads directly.
"""

from collections import defaultdict

import pandas as pd
from metameq import (
    HOSTTYPE_SHORTHAND_KEY,
    SAMPLE_NAME_KEY,
    SAMPLETYPE_SHORTHAND_KEY,
    extract_config_dict,
)


def _rule_parts(rule: dict) -> tuple[list[str], list[str], bool, str]:
    """(allowed values, missing-value terms, is a date, description) of a field rule.

    An `anyof` rule is a value rule OR a list of missing-value terms; the value rule
    may be a date (a `date_not_in_future` check / date regex) or an allowed list.
    Allowed values come back as strings: metameq's YAML lists numbers as numbers."""
    allowed: list[str] = [str(a) for a in rule.get("allowed") or []]
    terms: list[str] = []
    is_date = False
    for alt in rule.get("anyof") or []:
        if alt.get("check_with") == "date_not_in_future" or "regex" in alt:
            is_date = True
        alt_allowed = alt.get("allowed") or []
        if alt_allowed and all(
            isinstance(a, str) and a.startswith(("not ", "restricted", "missing:"))
            for a in alt_allowed
        ):
            terms = list(alt_allowed)
        elif alt_allowed:
            allowed += [str(a) for a in alt_allowed]
    return allowed, terms, is_date, str(rule.get("field_desc") or "")


class Config:
    """The flattened metameq config, indexed for lookups."""

    def __init__(self, path: str):
        raw = extract_config_dict(path)
        self.hosts = raw["host_type_specific_metadata"]
        self.host_column = (raw.get("hosttype_column_options") or [HOSTTYPE_SHORTHAND_KEY])[0]
        self.sample_column = (raw.get("sampletype_column_options") or [SAMPLETYPE_SHORTHAND_KEY])[0]

    def rule(self, host: str, sample_type: str, field: str) -> dict:
        h = self.hosts.get(host) or {}
        st = (h.get("sample_type_specific_metadata") or {}).get(sample_type) or {}
        return (
            (st.get("metadata_fields") or {}).get(field)
            or (h.get("metadata_fields") or {}).get(field)
            or {}
        )


def _message(value, raw_msgs: list[str], rule: dict, kind: str) -> tuple[str, list[str]]:
    """The finding in plain language, and the values the field takes when the finding
    is that the value is not one of them (else none)."""
    allowed, terms, is_date, desc = _rule_parts(rule)
    v = "" if value is None else str(value)
    if kind == "type":
        which = "host type" if "host_type" in " ".join(raw_msgs) else "sample type"
        msg = f"Unknown {which} '{v}': metameq has no rules for it, so this row was not checked."
        return msg, []
    tail = f" Or one of: {', '.join(terms)}." if terms else ""
    # An empty cell first: metameq checked what it filled in, not the blank, so
    # the value-shaped messages below would describe a value the cell doesn't hold.
    if not v.strip():
        if is_date:
            want = "a date (YYYY-MM-DD)"
        elif allowed:
            want = "one of: " + ", ".join(allowed[:5]) + ("…" if len(allowed) > 5 else "")
        elif any("number" in m for m in raw_msgs):
            want = "a number"
        else:
            want = ""
        need = f" Needs {want}.{tail}" if want else (f" {desc}" if desc else "")
        return f"Required, but empty.{need}", []
    if is_date:
        return f"'{v}' is not a date. Use YYYY-MM-DD, optionally with HH:MM.{tail}", []
    if any("number" in m for m in raw_msgs):
        return f"'{v}' is not a number.{tail}", []
    if any("unallowed value" in m for m in raw_msgs):
        shown = ", ".join(allowed[:5]) + ("…" if len(allowed) > 5 else "")
        return f"'{v}' is not an allowed value. Allowed: {shown}.{tail}", allowed + terms
    return (
        "; ".join(dict.fromkeys(m for m in raw_msgs if m != "no definitions validate"))
        or "Invalid value."
    ), []


def review(validation_result: dict, data_path: str, config_path: str, file_ext: str) -> dict:
    """Turn `run_metameq_validation`'s result into one issue per cell."""
    r = validation_result
    out = {"processed": r.get("processed", False), "errors": r.get("errors", []), "issues": []}
    if not r.get("processed"):
        return out
    cfg = Config(config_path)
    sep = "," if file_ext == ".csv" else "\t"
    raw = pd.read_csv(data_path, sep=sep, dtype=str, keep_default_na=False)
    # A repeated sample name is the page's to refuse; here its first row stands for it,
    # so a lookup by name is always one row.
    rows = raw.drop_duplicates(SAMPLE_NAME_KEY).set_index(SAMPLE_NAME_KEY, drop=False)

    by_cell: dict[tuple[str, str], list[str]] = defaultdict(list)
    for m in r.get("validationErrors") or []:
        by_cell[(m["sample_name"], m["field_name"])].append(str(m["error_message"]))

    for (sample, field), msgs in by_cell.items():
        row = rows.loc[sample] if sample in rows.index else {}
        value = row.get(field) if hasattr(row, "get") else None
        rule = cfg.rule(row.get(cfg.host_column), row.get(cfg.sample_column), field)
        kind = "type" if any(x.startswith("invalid ") for x in msgs) else "error"
        message, allowed = _message(value, msgs, rule, kind)
        out["issues"].append(
            {
                "sample": sample,
                "field": field,
                "value": value,
                "kind": kind,
                "message": message,
                "allowed": allowed,
                "suggestions": [],
            }
        )
    out["issues"].sort(key=lambda i: (i["field"], str(i["value"]), i["sample"]))
    out["hostColumn"], out["sampleTypeColumn"] = cfg.host_column, cfg.sample_column
    return out
