# Deploy checklist

Operator-facing deploy instructions — **not** a "what changed" log (that's the changelog, see [`CHANGELOG.md`](CHANGELOG.md); the git log is the authoritative record). `## Pending deploy` is the single consolidated checklist for the next deploy; past deploys are archived one file each under [`docs/deploy-archive/`](docs/deploy-archive/).

- **Deploying?** Follow [`docs/runbooks/redeploy.md`](docs/runbooks/redeploy.md) — it is the source of truth for the procedure (bucket order, `[admin]`/`[operator]` labels, the migration guard, archiving).
- **Adding to a PR?** Fold your operator steps into the `## Pending deploy` buckets with `/deploy-note`; don't add a standalone entry. The authoring rules are in CLAUDE.md ("Operator-facing changes").

Substitute your host's FQDN for the `qiita-miint.ucsd.edu` examples and `<scratch>` for the scratch root chosen at first deploy.

---

## Pending deploy

Everything merged but not yet deployed, folded in by each PR as it merges. Run buckets 1→6 in order; buckets 1–3 must precede the bucket-4 restart, and bucket 6 (irreversible cleanup — anything that burns the rollback path) must not run until bucket 5 is green. Each step carries its source `(#N)` tag.

### 1. Env vars — set BEFORE the deploy (most are `from_env()` fail-fast; a missing one keeps the unit down)

_None yet._

### 2. One-time host setup

- **[operator] Before the restart, review the `public` studies that no ENA import created (#972).** This deploy opens every `public`-default study's data (reads, alignments, assemblies, data tickets) to every signed-in user; until now `public` published only the study's record. ENA-created studies hold only ENA data (`20261120000000_ena_imported_studies_public.sql` checked that). For each study listed, confirm with its owner that its data may be open; if not, stop the deploy (no route lowers a study's `default_tier`).
  ```bash
  set -a; . /etc/qiita/control-plane.env; set +a
  psql "$DATABASE_URL" -c "SELECT s.idx, s.title, s.owner_idx, s.created_at FROM qiita.study s WHERE s.default_tier = 'public' AND NOT EXISTS (SELECT 1 FROM qiita.ena_import_batch_item i WHERE i.study_idx = s.idx AND i.study_created) ORDER BY s.idx"
  ```

### 3. Migrations

- `20261204000000_exported_feature_observed_no_accession` adds a CHECK that an
  `observed_feature` row carries no accession, and corrects two comments (#N). Adding the
  CHECK fails the migration if a row breaks it; before `make migrate`, this must print 0:
  ```
  set -a; . /etc/qiita/control-plane.env; set +a
  psql "$DATABASE_URL" -tAc "SELECT count(*) FROM qiita.exported_feature WHERE entity_kind = 'observed_feature' AND accession IS NOT NULL"
  ```
- `20261204000001_amplicon_feature` creates `qiita.amplicon_feature`, an amplicon run's claim
  on the features of its ASVs; `dbmate` applies it. Bucket 6 fills it for runs that already
  finished (#N).

### 4. Deploy

- **Before the restart: no `assembly-placement` or `long-read-assembly` ticket unfinished** (#995).
  Each dispatch mints the ticket's placement processing with the restarted control plane's
  `JEST_VERSION`, and `njoin_place` and `placement_load` refuse what an earlier step recorded
  under 0.3.2, so a ticket past `contig_place` that is dispatched again after the restart fails.
  A `long-read-assembly` run that fails there is not `completed`, so the backfill does not pick
  it up. Must print 0; wait for them to finish:
  ```
  set -a; . /etc/qiita/control-plane.env; set +a
  psql "$DATABASE_URL" -tAc "SELECT count(*) FROM qiita.work_ticket WHERE action_id IN ('assembly-placement', 'long-read-assembly') AND state IN ('pending', 'queued', 'processing')"
  ```

### 5. Verify

- No processing run names a reference that no longer exists (#N): a feature table over such
  a run now fails as a server fault. Must print nothing; deprecate each run it lists
  (`PATCH /api/v1/processing/{processing_idx}/status`):
  ```
  psql "$DATABASE_URL" -tAc "SELECT p.processing_idx FROM qiita.processing p, jsonb_each(p.params) s WHERE p.status = 'active' AND right(s.key, 13) = 'reference_idx' AND NOT EXISTS (SELECT 1 FROM qiita.reference r WHERE to_jsonb(r.reference_idx) = s.value)"
  ```

- The JEST 0.3.3 image was built and holds 0.3.3 (#995):
  ```
  set -a; . /etc/qiita/compute-orchestrator.env; set +a
  cd /tmp && sudo -u qiita-orch apptainer exec --no-home "$PATH_DERIVED/images/assembly-placement-jest-0.3.3.sif" cat /opt/qiita/jest.pins   # Version: 0.3.3
  ```

### 6. After the deploy verifies green

- Placements made with JEST 0.3.2 are no longer current, since `jest_version` is part of the
  placement processing; the dry run counts them as writable again. Re-run the placement backfill
  ([krepp-index runbook](docs/runbooks/krepp-index.md) §4) (#995):
  ```
  qiita-admin backfill assembly-placement             # dry run
  qiita-admin backfill assembly-placement --execute
  ```
- Claim the ASVs of the amplicon tickets that finished before this deploy (#N), with
  `DATABASE_URL` and `PATH_SCRATCH` sourced from `control-plane.env`. **Delete no reference
  until it has run**: until then a reference delete can drop the feature of an ASV no table
  has published. It lists, and exits 1 on, each ticket it cannot claim (its scratch is
  gone, or a reference delete already took its features); a re-run of that ticket repairs it:
  ```
  qiita-admin backfill amplicon-feature             # dry run
  qiita-admin backfill amplicon-feature --execute
  ```

### Notes (no host action)

- `assembly-placement-jest-0.3.3.sif` is new and builds automatically at the deploy from the
  jest-phylo 0.3.3 wheel (PyPI, checked by sha256); `assembly-placement` 1.0.0 and
  `long-read-assembly` 1.0.3 change to it in place, at the same versions (#995).
- A study whose `default_tier` is `public` now admits every signed-in caller to every read gated at `viewer` and to the data-ticket and `QM`/`QP` handle mints; writes keep their floor. Rule: `docs/architecture/data-model.md`, "Who reads a study's data" (#972).
- `POST /feature-table` serves one processing run's values: a cohort that more than one
  matching run processed is now a 409 naming each run by the settings that differ, a
  reference setting is sent and returned as `{name, version}` under the key without `_idx`
  (a raw `*_reference_idx` is a 422), and the answer adds `left_out`. A client that relied
  on runs merging names one run in `parameters`. The 413 cap now counts a study's every live
  prep_sample, processed or not (#N).
- `DELETE /reference/{idx}` is refused (409), even with `force`, for a reference that any
  processing run, active or deprecated, holds in a setting (an amplicon run's
  `sortmerna_reference_idx`) (#N).

## Deployed history

Past deploys live one file each in [`docs/deploy-archive/`](docs/deploy-archive/) — newest
first in its [index](docs/deploy-archive/README.md). `/deploy-archive` writes the next one
there when a deploy closes out.

(This heading has no content under it by design, and is not dead weight: it terminates the
`sed` range that prints `## Pending deploy` for the operator and for `/deploy-note`. See
`test_deployed_history_heading_pins_the_live_section_boundary`.)
