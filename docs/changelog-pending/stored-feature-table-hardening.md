### Added

- **`qiita-admin backfill amplicon-handle` (#N).** Mints the ASVs' QF handles of amplicon
  runs that finished before the finalize minted them (see Changed), from each ticket's
  denoise output in scratch. Dry-run by default; lists each ticket it cannot mint for.

### Changed

- **A stored-value feature table is one processing run's values (#N).** `POST /feature-table`
  no longer merges runs it judged comparable: a cohort that more than one matching run
  processed is a 409 naming each run by the settings in which they differ, and the caller
  picks one with `parameters`. Runs over different SortMeRNA references, primers or trim
  lengths therefore never land in one table. A run setting that names a reference is shown
  and accepted as `{name, version}` under the key without `_idx` (`sortmerna_reference`);
  a raw `*_reference_idx` parameter is a 422. The answer's metadata reports every setting of
  the run, and `left_out` lists the cohort's prep_samples that the table holds no column
  for, by biosample, with `reason` `not_processed` or `unavailable_at_ena`. A study cohort is now
  authorized over every live prep_sample in it, not only the processed ones, and the 413
  cap counts those too. `qiita feature-table select` records both in its manifest.
- **A reference that a processing run holds in a setting cannot be deleted (#N),** with or
  without `force`, whether the run is active or deprecated: `DELETE /reference/{idx}` is a
  409. The reference is part of the run's identity, so deleting it would leave runs no
  caller could choose between or read back.

- **An amplicon run mints its ASVs' QF handles when it finishes (#N),** in the
  transaction that closes its per-prep_sample gate, not when a feature table first
  exposes them. A finalize whose ASV lost its feature to a reference delete fails and
  closes nothing; a re-run mints it again.

### Fixed

- **Deleting a reference keeps the feature of an ASV that shares it (#N).** The delete
  keeps a feature that a live ASV handle names, and every finished amplicon run's ASVs now
  have one. Before, deleting a reference could remove the feature of an ASV identical to
  one of its sequences, and a later feature table over that run failed.
- **A reference delete no longer races a claim being written (#N).** It locks the features
  it is about to delete and reads their claims again, so an ASV handle minted while it
  runs is no longer retired at once, and a run finalized meanwhile keeps its features. A
  run minted while it runs is waited for too, so the delete refuses rather than leave the
  run naming a reference that is gone.
- **A feature whose stored sequence is empty is refused (#N),** by `POST /feature-table`
  and `feature-table select`, instead of publishing a feature with no sequence and no md5.
- **An observed feature (an ASV) cannot carry an accession (#N):** a CHECK on
  `qiita.exported_feature` holds what the published-namespace index already assumed.
