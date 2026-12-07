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

- **App shell**
  - Sign-in by browser token or CLI login
  - An environment switcher per control plane
  - ⌘K search over studies, samples, runs, pools and jobs
  - Desktop and phone layouts
- **Home**
  - Your jobs, studies and preps in progress
  - Dashboard tiles and jobs per day
- **Studies**
  - List, open by handle, create
  - Overview, details, access, samples and lineage
- **Sample metadata**
  - Checked by metameq in the browser
  - Fixes one at a time or to N rows, with undo and redo
  - Optional LLM suggestions
  - Edit and save
  - Add samples from a CSV or TSV, creating the fields the sheet needs
- **Lineage**
  - Reads, ASVs and feature tables as one graph
  - Per-sample states, and why a sample has no reads or ASVs
- **Feature tables**
  - Grid with taxon, sequence and ID filters
  - Classify by a reference
  - PCoA and PERMANOVA in the browser, colored by metadata
  - Saved views and BIOM download
- **Study export**
  - A zip built in the browser, each table filtered by every taxonomy reference
- **Ingestion**
  - ENA import
  - Load a run: checked live, registered, loaded and followed to its ASVs
- **Library prep**
  - From a box of tubes to a pre-flight
  - Rack scans from any scanner export, with tube lookup
  - Amplicon and long-read sheets, built with kl-run-preflight in the browser
  - Pre-flight files opened, explored and edited in the browser
- **Sequencing**
  - Runs list with a QC trend by instrument
  - Run and pool pages with read counts
- **Jobs**
  - List, and a job page with steps, retries and logs
- **References, prep protocols and papers**
  - Papers feed with accession detection and import
- **Profile, settings and admin**
  - API tokens
  - Roles, tokens and caps
