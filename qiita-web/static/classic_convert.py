"""Reconcile Qiita-classic sample metadata with amplicon pre-prep sheets.

Takes the classic metadata files and the pre-prep sheets of one load and returns fixed
copies of each, plus an audit of every change and of what it could not fix. Controls
move out of the metadata (presubmit creates them from the pre-prep, with their tube
codes, linked to every study on their plate); real samples get their tube code from
the pre-prep. Edits are cell-level on the original text, so an unchanged cell keeps
its exact bytes. Standard library and kl-run-preflight only, so it runs as-is in
Pyodide (the /preflight page's Convert tab).
"""

from __future__ import annotations

import io
import re
import zipfile
from dataclasses import dataclass, field

from run_preflight.constants import (
    COL_KATHAROSEQ_NUMBER_OF_CELLS,
    COL_KATHAROSEQ_RACK_ID,
    CONTEXT_TYPE_CONTROL_BLANK,
    CONTEXT_TYPE_CONTROL_KATHAROSEQ,
)
from run_preflight.legacy.parser import control_context_type_for
from run_preflight.legacy.validate import CONTROL_DESCRIPTION_FOR_CONTEXT_TYPE

TUBE_COLUMN = re.compile(r"^(matrix_)?tube_?(id|code)$|^tubecode$", re.I)
CONTROL_TYPE = re.compile(r"blank|control", re.I)
CONTROL_NAME = re.compile(r"blank|katharo", re.I)
META_CELL_COUNT = "katharoseq_cell_count"
# Any other katharoseq metadata column (strain, aliquot volume, batch) has no pre-flight
# column of its own; carried onto the pre-prep, it lands verbatim in the pre-flight's
# legacy_extra_column, so nothing about a control is lost.
META_KATHAROSEQ = re.compile(r"^katharoseq_", re.I)
PLACEHOLDER = re.compile(
    r"^(|not applicable|not provided|not collected|control sample|tbd|na|n/a|none|missing:.*)$",
    re.I,
)
# Fields a reader of the study needs; each is the first of its spellings the file has
KEY_FIELDS = {
    "sample type": ("sample_type",),
    "collection date": ("collection_timestamp", "collection_date"),
    "place": ("geo_loc_name", "country"),
    "latitude / longitude": ("latitude",),
    "taxon": ("taxon_id",),
    "host": ("host_subject_id",),
    "tube code": ("tube_id", "matrix_tube_id", "tubecode"),
}
NEW_TUBE_COLUMN = "tube_id"
TUBE_DIGITS = 10


@dataclass
class Sheet:
    """A tab-separated file as rows of cells, keeping its line ending."""

    name: str
    header: list[str]
    rows: list[list[str]]
    eol: str

    @classmethod
    def parse(cls, name: str, data: bytes) -> Sheet:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise ValueError(
                f"{name}: not a text file (save it as UTF-8 tab-separated text)"
            ) from None
        eol = "\r\n" if "\r\n" in text else "\n"
        lines = [ln for ln in text.split(eol) if ln.strip()]
        if len(lines) < 2 or "\t" not in lines[0]:
            raise ValueError(f"{name}: not a tab-separated sheet with a header and rows")
        header = lines[0].split("\t")
        rows = [ln.split("\t") + [""] * (len(header) - ln.count("\t") - 1) for ln in lines[1:]]
        return cls(name, header, rows, eol)

    def col(self, name: str) -> int | None:
        return self.header.index(name) if name in self.header else None

    def require(self, *names: str) -> None:
        missing = [n for n in names if n not in self.header]
        if missing:
            raise ValueError(f"{self.name}: no {', '.join(missing)} column")

    def dump(self) -> bytes:
        return (self.eol.join("\t".join(r) for r in [self.header, *self.rows]) + self.eol).encode()


@dataclass
class Audit:
    changes: list[tuple] = field(default_factory=list)  # file, line, sample, column, old, new, rule
    flags: list[tuple] = field(default_factory=list)  # file, line, sample, problem

    def change(self, sheet, i, sample, column, old, new, rule):
        self.changes.append((sheet.name, i + 2, sample, column, old, new, rule))

    def flag(self, sheet, i, sample, problem):
        self.flags.append((sheet.name, "" if i is None else i + 2, sample, problem))


def _study_of_project(project_name: str) -> str | None:
    m = re.search(r"_(\d+)$", project_name.strip())
    return m.group(1) if m else None


def _pad(tube: str) -> str:
    t = tube.strip()
    return t.zfill(TUBE_DIGITS) if t.isdigit() and len(t) < TUBE_DIGITS else t


def _carry_katharoseq_extras(p: Sheet, i: int, name: str, hit, audit) -> None:
    """Copy a katharoseq control's other katharoseq metadata (`META_KATHAROSEQ`, the cell
    count aside) onto its pre-prep row, under the metadata's column names."""
    m, j = hit
    for col in m.header:
        if not META_KATHAROSEQ.match(col) or col.lower() == META_CELL_COUNT:
            continue
        value = m.rows[j][m.col(col)].strip()
        if not value:
            continue
        if p.col(col) is None:
            p.header.append(col)
            for r in p.rows:
                r.append("")
            audit.changes.append(
                (
                    p.name,
                    1,
                    "",
                    col,
                    "",
                    "(new column)",
                    "katharoseq metadata, kept as an extra column",
                )
            )
        c = p.col(col)
        if not p.rows[i][c].strip():
            audit.change(p, i, name, col, "", value, "katharoseq metadata, kept as an extra column")
            p.rows[i][c] = value


def _same_tube(a: str, b: str) -> bool:
    return a.strip().lstrip("0") == b.strip().lstrip("0") and a.strip().isdigit()


class Metadata:
    """Every metadata row, by (study id, sample name without the study prefix), and
    by (study id, tube code) for sheets that name samples by tube."""

    def __init__(self, sheets: list[Sheet]):
        self.sheets = sheets
        self.rows: dict[tuple[str, str], tuple[Sheet, int]] = {}
        self.key_of: dict[tuple[int, int], tuple[str, str]] = {}
        self.by_tube: dict[tuple[str, str], tuple[Sheet, int]] = {}
        for s in sheets:
            name_c, study_c = s.col("sample_name"), s.col("qiita_study_id")
            for i, r in enumerate(s.rows):
                full = r[name_c]
                prefix = re.match(r"^(\d+)\.", full)
                study = (
                    r[study_c]
                    if study_c is not None and r[study_c]
                    else (prefix and prefix.group(1))
                )
                short = full[len(prefix.group(0)) :] if prefix else full
                self.rows[(str(study), short)] = (s, i)
                self.key_of[(id(s), i)] = (str(study), short)
                tube_c = self.tube_col(s)
                if tube_c is not None and r[tube_c].strip().isdigit():
                    self.by_tube[(str(study), r[tube_c].strip().lstrip("0"))] = (s, i)

    def get(self, study, name):
        return self.rows.get((study, name))

    def sample_type(self, hit) -> str:
        s, i = hit
        c = s.col("sample_type")
        return s.rows[i][c] if c is not None else ""

    def tube_col(self, s: Sheet) -> int | None:
        return next((i for i, h in enumerate(s.header) if TUBE_COLUMN.match(h)), None)


def convert(metadata_files: dict[str, bytes], preprep_files: dict[str, bytes]) -> dict:
    """Fix the files together; return fixed bytes per file and the audit."""
    audit = Audit()
    meta_sheets = [Sheet.parse(n, d) for n, d in metadata_files.items()]
    for s in meta_sheets:
        s.require("sample_name")
    meta = Metadata(meta_sheets)
    preps = [Sheet.parse(n, d) for n, d in preprep_files.items()]
    for p in preps:
        p.require("sample_name", "project_name")
    is_control: dict[tuple[str, str], bool] = {}  # metadata key -> the pre-prep row is a control
    pre_tubes: dict[tuple[str, str], set[str]] = {}
    control_tubes: list[tuple[Sheet, int, str, str]] = []

    matched: dict[str, int] = {}
    for p in preps:
        name_c, proj_c = p.col("sample_name"), p.col("project_name")
        plate_c, well_c = p.col("sample_plate"), p.col("well_id_96")
        if p.col("TubeCode") is None:
            p.header.append("TubeCode")
            for r in p.rows:
                r.append("")
            audit.changes.append((p.name, 1, "", "TubeCode", "", "(new column)", "no tube column"))
        tube_c, desc_c = p.col("TubeCode"), p.col("control_description")
        katharo = [
            i
            for i, r in enumerate(p.rows)
            if control_context_type_for(r[name_c]) == CONTEXT_TYPE_CONTROL_KATHAROSEQ
        ]
        if katharo and p.col(COL_KATHAROSEQ_NUMBER_OF_CELLS) is None:
            for col in (COL_KATHAROSEQ_RACK_ID, COL_KATHAROSEQ_NUMBER_OF_CELLS):
                if p.col(col) is None:
                    p.header.append(col)
                    for r in p.rows:
                        r.append("")
                    audit.changes.append(
                        (
                            p.name,
                            1,
                            "",
                            col,
                            "",
                            "(new column)",
                            "katharoseq controls: the loader reads cell counts from it",
                        )
                    )
        cells_c = p.col(COL_KATHAROSEQ_NUMBER_OF_CELLS)

        # A plate name used by two projects whose wells collide is two plates
        if plate_c is not None and well_c is not None:
            seen: dict[tuple[str, str], str] = {}
            clash = set()
            for r in p.rows:
                key = (r[plate_c], r[well_c])
                if key in seen and seen[key] != r[proj_c]:
                    clash.add(r[plate_c])
                seen.setdefault(key, r[proj_c])
            for i, r in enumerate(p.rows):
                if r[plate_c] in clash:
                    new = f"{r[plate_c]}_{r[proj_c]}"
                    audit.change(
                        p,
                        i,
                        r[name_c],
                        "sample_plate",
                        r[plate_c],
                        new,
                        "plate name shared by two projects with the same wells",
                    )
                    r[plate_c] = new

        for i, r in enumerate(p.rows):
            name, study = r[name_c], _study_of_project(r[proj_c])
            hit = meta.get(study, name)
            if hit is None and tube_c is not None and r[tube_c].strip().isdigit():
                hit = meta.by_tube.get((study, r[tube_c].strip().lstrip("0")))
            if hit is None:
                audit.flag(p, i, name, f"not in the metadata given (study {study})")
            else:
                matched[p.name] = matched.get(p.name, 0) + 1
                mt = meta.tube_col(hit[0])
                tube = hit[0].rows[hit[1]][mt].strip() if mt is not None else ""
                if not r[tube_c].strip() and tube.isdigit():
                    audit.change(p, i, name, "TubeCode", "", tube, "tube code from the metadata")
                    r[tube_c] = tube
            context = control_context_type_for(name)
            name_blank = context == CONTEXT_TYPE_CONTROL_BLANK
            is_katharo = context == CONTEXT_TYPE_CONTROL_KATHAROSEQ

            # Katharoseq: the cell count goes on the pre-prep, where the pre-flight keeps it
            if is_katharo:
                cells = ""
                if hit is not None and hit[0].col(META_CELL_COUNT) is not None:
                    cells = hit[0].rows[hit[1]][hit[0].col(META_CELL_COUNT)].strip()
                if cells and not r[cells_c].strip():
                    audit.change(
                        p,
                        i,
                        name,
                        COL_KATHAROSEQ_NUMBER_OF_CELLS,
                        "",
                        cells,
                        "katharoseq cell count from the metadata",
                    )
                    r[cells_c] = cells
                elif not r[cells_c].strip():
                    audit.flag(p, i, name, "katharoseq control with no cell count")
                if hit is not None:
                    _carry_katharoseq_extras(p, i, name, hit, audit)

            # Names are never changed: the loader types controls by a 'BLANK.' or
            # 'KATHARO.' prefix only, so a control named otherwise loads as a real
            # sample and stays in the metadata
            meta_type = meta.sample_type(hit) if hit is not None else ""
            if not (name_blank or is_katharo):
                why = []
                if CONTROL_NAME.search(name):
                    why.append("the name")
                if CONTROL_TYPE.search(meta_type):
                    why.append(f"metadata sample_type {meta_type!r}")
                if desc_c is not None and r[desc_c].strip():
                    why.append(f"control_description {r[desc_c]!r}")
                if why:
                    audit.flag(
                        p,
                        i,
                        name,
                        f"looks like a control ({', '.join(why)}), but the name has no "
                        "'BLANK.' or 'KATHARO.' prefix: loaded as a real sample, "
                        "kept in the metadata",
                    )
            elif name_blank and hit is not None and not CONTROL_TYPE.search(meta_type):
                audit.flag(
                    p,
                    i,
                    name,
                    f"name says blank, metadata says {meta_type!r}; left as blank",
                )

            if desc_c is not None:
                want = CONTROL_DESCRIPTION_FOR_CONTEXT_TYPE[control_context_type_for(name)]
                if r[desc_c] != want:
                    audit.change(
                        p,
                        i,
                        name,
                        "control_description",
                        r[desc_c],
                        want,
                        "must agree with the name",
                    )
                    r[desc_c] = want
            if hit is not None:
                key = meta.key_of[(id(hit[0]), hit[1])]
                is_control[key] = name_blank or is_katharo
                if tube_c is not None and r[tube_c].strip():
                    pre_tubes.setdefault(key, set()).add(r[tube_c].strip().lstrip("0"))
            if name_blank and tube_c is not None and r[tube_c].strip():
                control_tubes.append((p, i, name, r[tube_c].strip().lstrip("0")))

    # Metadata: drop controls the pre-prep holds; give real samples their tube code
    kept: list[tuple[tuple[str, str], Sheet, int, list[str]]] = []
    for s in meta.sheets:
        tube_c = meta.tube_col(s)
        if tube_c is None:
            s.header.append(NEW_TUBE_COLUMN)
            for r in s.rows:
                r.append("")
            tube_c = len(s.header) - 1
            audit.changes.append(
                (s.name, 1, "", NEW_TUBE_COLUMN, "", "(new column)", "no tube column")
            )
        keep = []
        for i, r in enumerate(s.rows):
            key = meta.key_of[(id(s), i)]
            name = s.rows[i][s.col("sample_name")]
            if is_control.get(key):
                audit.change(
                    s,
                    i,
                    name,
                    "(row)",
                    "present",
                    "removed",
                    "control: presubmit creates it from the pre-prep, with its tube code",
                )
                continue
            if CONTROL_TYPE.search(meta.sample_type((s, i))) and key not in is_control:
                audit.flag(s, i, name, "control with no pre-prep row; kept")
            tube, pres = r[tube_c], pre_tubes.get(key, set())
            pre = next(iter(pres)) if len(pres) == 1 else None
            if len(pres) > 1:
                audit.flag(
                    s,
                    i,
                    name,
                    f"pre-preps give this sample {len(pres)} tubes"
                    f" ({', '.join(sorted(pres))}); not filled",
                )
            if pre and not _same_tube(tube, pre):
                if tube.strip().isdigit():
                    audit.flag(s, i, name, f"tube {tube} differs from pre-prep {pre}; kept")
                else:
                    audit.change(
                        s, i, name, s.header[tube_c], tube, _pad(pre), "tube code from the pre-prep"
                    )
                    r[tube_c] = _pad(pre)
                    tube = r[tube_c]
            if tube.strip().isdigit() and _pad(tube) != tube:
                audit.change(
                    s, i, name, s.header[tube_c], tube, _pad(tube), "leading zeros restored"
                )
                r[tube_c] = _pad(tube)
            keep.append(r)
            kept.append((key, s, i, r))
        s.rows = keep

    # A control whose tube is a real sample's tube: presubmit would link it to that sample
    real = {}
    for s in meta.sheets:
        c = meta.tube_col(s)
        for i, r in enumerate(s.rows):
            if r[c].strip().isdigit():
                real[r[c].strip().lstrip("0")] = r[s.col("sample_name")]
    for key, ts in pre_tubes.items():
        if not is_control.get(key):
            for t in ts:
                real.setdefault(t, key[1])
    by_tube: dict[tuple[str, str], list[str]] = {}
    for p, i, name, t in control_tubes:
        by_tube.setdefault((p.name, t), []).append(name)
    for p, i, name, t in control_tubes:
        others = [n for n in by_tube[(p.name, t)] if n != name]
        if others:
            audit.flag(
                p,
                i,
                name,
                f"blank shares tube {t} with {', '.join(others)}: presubmit refuses the sheet",
            )
        if t in real:
            audit.flag(p, i, name, f"blank's tube {t} is real sample {real[t]}'s tube")

    out_meta = _one_file_per_study(meta.sheets, kept, audit)
    return {
        "metadata": out_meta,
        "preprep": {p.name: p.dump() for p in preps},
        "audit": audit,
        "completeness": _completeness(
            [Sheet.parse(n, d) for n, d in out_meta.items()], preps, matched
        ),
    }


def _filled(sheet: Sheet, col: str | None) -> int:
    c = sheet.col(col) if col else None
    return 0 if c is None else sum(1 for r in sheet.rows if not PLACEHOLDER.match(r[c].strip()))


def _completeness(metas: list[Sheet], preps: list[Sheet], matched: dict[str, int]) -> list[tuple]:
    """How full each fixed file is: (file, what, filled, total), filled counting a
    value that is not empty or a placeholder such as 'not provided'."""
    rows = []
    for m in metas:
        n = len(m.rows)
        lower = {h.lower(): h for h in m.header}
        for label, spellings in KEY_FIELDS.items():
            col = next((lower[x] for x in spellings if x in lower), None)
            rows.append((m.name, label, _filled(m, col), n))
        empty = sum(1 for h in m.header if _filled(m, h) == 0)
        rows.append((m.name, "columns with any value", len(m.header) - empty, len(m.header)))
    for p in preps:
        n = len(p.rows)
        rows.append((p.name, "rows in the metadata", matched.get(p.name, 0), n))
        for label, col in (
            ("tube code", "TubeCode"),
            ("barcode", "barcode"),
            ("run id", "runid"),
            ("instrument", "instrument_model"),
        ):
            rows.append((p.name, label, _filled(p, col), n))
        dc = p.col("run_date")
        iso = 0 if dc is None else sum(1 for r in p.rows if re.match(r"^\d{4}-\d{2}-\d{2}", r[dc]))
        rows.append((p.name, "run date as YYYY-MM-DD", iso, n))
    return rows


def _one_file_per_study(sheets, kept, audit) -> dict[str, bytes]:
    """Combine a study's metadata files into one; a sample in several files becomes one
    row, filling empty cells from the later file and flagging cells that disagree."""
    studies: dict[str, list[Sheet]] = {}
    for key, s, _, _ in kept:
        if s not in studies.setdefault(key[0], []):
            studies[key[0]].append(s)
    out = {}
    for study, files in studies.items():
        if len(files) == 1:
            out[files[0].name] = files[0].dump()
            continue
        header = list(dict.fromkeys(h for f in files for h in f.header))
        merged: dict[tuple[str, str], dict[str, str]] = {}
        for key, s, i, r in kept:
            if key[0] != study:
                continue
            row = dict(zip(s.header, r))
            name = row["sample_name"]
            first = merged.get(key)
            if first is None:
                merged[key] = row
                continue
            audit.change(
                s, i, name, "(row)", "repeated", "combined", "same sample in another metadata file"
            )
            for col, val in row.items():
                if not first.get(col, "").strip():
                    first[col] = val
                elif val.strip() and val != first[col]:
                    audit.flag(
                        s,
                        i,
                        name,
                        f"{col}: {val!r} here, {first[col]!r} in an earlier file; kept the earlier",
                    )
        name = f"{study}_metadata_combined.tsv"
        for f in files:
            audit.changes.append(
                (f.name, "", "", "(file)", "separate", name, "one metadata file per study")
            )
        out[name] = Sheet(
            name, header, [[m.get(h, "") for h in header] for m in merged.values()], files[0].eol
        ).dump()
    return out


def to_zip(originals: dict[str, bytes], result: dict, summary: str) -> bytes:
    """original/, fixed/, audit/changes.tsv, audit/flags.tsv and a README."""
    audit: Audit = result["audit"]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for n, d in originals.items():
            z.writestr(f"original/{n}", d)
        for n, d in {**result["metadata"], **result["preprep"]}.items():
            z.writestr(f"fixed/{n}", d)
        rows = ["file\tline\tsample\tcolumn\told\tnew\trule"]
        rows += ["\t".join(map(str, c)) for c in audit.changes]
        z.writestr("audit/changes.tsv", "\n".join(rows) + "\n")
        rows = ["file\tline\tsample\tproblem"] + ["\t".join(map(str, f)) for f in audit.flags]
        z.writestr("audit/flags.tsv", "\n".join(rows) + "\n")
        rows = ["file\twhat\tfilled\ttotal"] + [
            "\t".join(map(str, c)) for c in result["completeness"]
        ]
        z.writestr("audit/completeness.tsv", "\n".join(rows) + "\n")
        z.writestr("README.md", summary)
    return buf.getvalue()


def kind_of(name: str, data: bytes) -> str:
    """'preprep' for a sheet with barcode and project_name columns, else 'metadata'."""
    header = Sheet.parse(name, data).header
    return "preprep" if {"barcode", "project_name"} <= set(header) else "metadata"


def convert_to_zip(files: dict[str, bytes]) -> dict:
    """Sort `files` into metadata and pre-preps by header, fix them, and zip the result."""
    kinds = {n: kind_of(n, d) for n, d in files.items()}
    meta = {n: d for n, d in files.items() if kinds[n] == "metadata"}
    preps = {n: d for n, d in files.items() if kinds[n] == "preprep"}
    if not meta or not preps:
        raise ValueError(
            "Need at least one metadata file and one pre-prep sheet "
            "(a pre-prep has barcode and project_name columns)"
        )
    result = convert(meta, preps)
    audit: Audit = result["audit"]
    counts: dict[str, int] = {}
    for c in audit.changes:
        counts[c[6]] = counts.get(c[6], 0) + 1
    studies = set()
    for n, d in preps.items():
        s = Sheet.parse(n, d)
        studies |= {_study_of_project(r[s.col("project_name")]) for r in s.rows}
    studies = sorted(s for s in studies if s)
    lines = [f"- {v} {k}" for k, v in counts.items()]
    summary = (
        f"# Classic import fix: {', '.join(studies)}\n\n"
        f"Metadata: {', '.join(meta)}\n\nPre-prep: {', '.join(preps)}\n\n"
        f"- Changes: {len(audit.changes)} (audit/changes.tsv)\n"
        f"- Not fixed, needs a look: {len(audit.flags)} (audit/flags.tsv)\n\n"
        f"## Changes by rule\n\n" + "\n".join(lines) + "\n\n"
        "## How complete (audit/completeness.tsv)\n\n| File | What | Filled |\n|---|---|---|\n"
        + "".join(f"| {f} | {w} | {n}/{t} |\n" for f, w, n, t in result["completeness"])
        + "\n"
        "Load the files in fixed/ as usual: the metadata through Add samples, then each "
        "pre-prep through Load a run.\n"
    )
    return {
        "zip": to_zip(dict(files), result, summary),
        "kinds": kinds,
        "studies": studies,
        "counts": counts,
        "changes": [list(c) for c in audit.changes],
        "flags": [list(f) for f in audit.flags],
        "completeness": [list(c) for c in result["completeness"]],
    }
