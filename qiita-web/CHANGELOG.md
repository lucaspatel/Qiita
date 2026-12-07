# Changelog

What changed in qiita-web, newest first. Versions follow [semver](https://semver.org);
before 1.0.0 a minor version may change anything.

## 0.2.0 — unreleased

Post-run QC for the wet lab. Needs the control plane's plate and well fields on the
pool sample list, and a stored QC report per pool for the FastQC columns.

### Added

- **Pool QC page.** One summary line (samples, blanks, median depth, blank share), a
  reads-per-sample plot with blanks apart, and a worst-first Samples table: depth
  (no reads, none pass QC, low, high blank), sequence quality, GC and length, per mate
  or both. Raw or filtered reads.
- **Sample report.** FastQC-style modules from the stored report, opened from the
  table, the plot or the plate. Modules that need more from the backend are listed,
  grayed, at the bottom.
- **Amplicon GC judged against the pool's own range**, not a genome-wide normal curve.
- **Plate view.** The pool on its 96- or 384-well plate, colored and marked by verdict,
  blanks marked, with a row or column that failed called out.
- **Re-prep list.** The samples to prep again, by plate and well, as TSV to copy or
  download.
- **Samples named by tube barcode, plate and well.**
- **Run page reads strip.** Each pool's samples and blanks at a glance, with a line
  saying what needs a look.

### Changed

- The pool page is about QC, not processing.
- Run page pool rows drop ENA counts and the processing badge.
- A principal with no known name reads "unknown user".

### Removed

- The run summary, failure triage, sample QC, plate and re-prep mockups on /demo.

## 0.1.0 — 2026-12-06

The first version.

### Added

- **App shell.** Sign-in by browser token or CLI login, an environment switcher per
  control plane, ⌘K search over studies, samples, runs, pools and jobs, and layouts
  for desktop and phone.
- **Home.** Your jobs, studies and preps in progress, dashboard tiles and jobs per day.
- **Studies.** List, open by handle, create. A study page with overview, details,
  access, samples and lineage.
- **Sample metadata.** A samples grid checked by metameq in the browser, with fixes to
  apply one at a time or to N rows, undo and redo, optional LLM suggestions, and Save.
  Add samples from a CSV or TSV, creating the fields the sheet needs.
- **Lineage.** A study's reads, ASVs and feature tables as one graph, with per-sample
  states and why a sample has no reads or ASVs.
- **Feature tables.** Read from the Arrow stream; grid, taxon and sequence filters,
  classification by a reference, PCoA and PERMANOVA in the browser, color by metadata,
  saved views, and BIOM download.
- **Study export.** A zip built in the browser, with each table filtered by every
  taxonomy reference.
- **Ingestion.** ENA import, and Load a run: a run ID and sheet checked live, then
  registered and loaded and followed to its ASVs.
- **Library prep.** From a box of tubes to a pre-flight: plates, rack scans from any
  scanner export with tube lookup, layout, amplicon and long-read sheets, built with
  kl-run-preflight in the browser.
- **Pre-flight files.** Open, explore and edit in the browser.
- **Sequencing.** Runs list with a QC trend by instrument; run and pool pages with
  read counts and read states.
- **Jobs.** List and job page with steps, retries and logs.
- **References, prep protocols, papers feed** (with accession detection and import),
  **profile** with API tokens, **settings**, and an **admin** console for roles, tokens
  and caps.
- **/demo.** Component and grid galleries, and mockups of proposed features.
