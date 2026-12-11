# qiita-web changelog

## Version 0.2.0

### Features

* Added post-run QC to the pool page. It summarizes the pool in one line (samples, blanks, median depth and the blanks' share of reads), plots reads per sample with blanks apart, and lists samples worst first by depth (no reads, none pass QC, low, high blank), sequence quality, GC and length, per mate or both, on raw or filtered reads.
* Added a FastQC-style report per sample, read from the pool's stored QC report and opened from the samples table, the reads plot or the plate. Modules the stored report cannot yet supply are listed, grayed, at the bottom.
* Added a plate view, which lays the pool out on its 96- or 384-well library plate, marks each well by its verdict and its blanks, and names a row or column that failed while the rest of the plate did not.
* Added a re-prep list: the samples to prep again, by plate and well, copied or downloaded as TSV.
* Samples are named by tube barcode, plate and well. Plate and well need the control plane's `input_plate`, `input_well` and `prepped_well` on the pool's sample list.
* Each pool on the run page shows its samples' and blanks' reads in a strip, with a line saying what needs a look.
* An amplicon sample's GC is judged against the pool's own range rather than a genome-wide normal curve.
* Added a sample page, opened from ⌘K, listing the studies a sample is in, with Add to study. A study link opens its Samples tab with the sample's row highlighted.
* Added Link samples on a study's Samples tab: paste handles, accessions or tube IDs and link them in one go.
* Library prep works across several studies on one run: looked-up studies get their project facts, study and blank choices can be changed, and file names use public IDs.
* Add samples shows the import's report of how each column will be used before anything is created, and uploads once it is approved. A column that would become a new field can be renamed to an existing field the report suggests, shown with that field's type and description; Undo takes the rename back.
* Load a run prepares the sheet in Qiita before it registers anything: Prepare samples links the controls to their studies, makes biosamples for extraction blanks, and finds a legacy sheet's samples by name. The run is registered from the file Qiita returns. A refused sheet lists every problem, and a refused user sees Qiita's reason.

### Miscellaneous

* The run page's pool rows no longer show ENA counts or a processing state.
* A principal with no known name reads "unknown user", with its ID on hover.
* A study's feature tables are drawn and exported one per SortMeRNA reference, since the server no longer merges amplicon runs over different references. An exported table no longer has a `left_out.tsv` or a run version, which the server's answer no longer carries.
* Removed the run summary, failure triage, sample QC, plate and re-prep mockups from /demo.
* Add samples no longer creates fields itself: the import creates each new column's field, as text, once its report is approved. A column of numbers is no longer created as a numeric field, and a column named by a global field's internal name is no longer linked to that field.
* Load a run no longer matches a legacy sheet's samples to biosamples in the browser, and no longer checks the role and token scopes before Qiita does.

## Version 0.1.0

### Features

* Added the app shell: sign-in by browser token or CLI login, a switcher between control planes, ⌘K search over studies, samples, runs, pools and jobs, and layouts for desktop and phone.
* Added Home, with your jobs, studies and preps in progress, dashboard tiles and jobs per day.
* Added studies: a list, opening one by its handle, creating one, and a study page with its overview, details, access, samples and lineage.
* Added sample metadata editing, checked by metameq in the browser, with fixes applied one at a time or to N rows, undo and redo, optional LLM suggestions, and Save. Samples can be added from a CSV or TSV, which creates the study fields the sheet needs.
* Added a study's lineage: its reads, ASVs and feature tables as one graph, with each sample's state and why a sample has no reads or ASVs.
* Added feature tables, read from the Arrow stream, with a grid filtered by taxon, sequence or ID, classification by a reference, PCoA and PERMANOVA in the browser colored by metadata, saved views, and BIOM download.
* Added study export, a zip built in the browser with each table filtered by every taxonomy reference.
* Added ingestion: ENA import, and Load a run, which checks a run and its sheet live, registers and loads it, and follows it to its ASVs.
* Added library prep, from a box of tubes to a pre-flight: rack scans from any scanner export with tube lookup, amplicon and long-read sheets built with kl-run-preflight in the browser, and pre-flight files opened, explored and edited in the browser.
* Added sequencing: a runs list with a QC trend by instrument, and run and pool pages with read counts.
* Added jobs: a list, and a job page with its steps, retries and logs.
* Added references, prep protocols, and a papers feed that finds accessions in each paper and imports them.
* Added a profile with API tokens, settings, and an admin console for roles, tokens and caps.
