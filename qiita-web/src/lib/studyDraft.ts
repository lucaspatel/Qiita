// A study being created, as its form holds it, and the POST /study body it becomes.
// Shared by the Studies page and, for a pre-flight project no study matches, by
// Load a run.
import type { StudyCreate, Tier } from './api';
import { LEGACY_RANGE_END } from './registerRun';

export type StudyDraft = {
  title: string;
  alias: string;
  description: string;
  abstract: string;
  bioproject_accession: string;
  ena_study_accession: string;
  /** The PI, by email; resolved to a principal when the study is created. */
  pi_email: string;
  default_tier: Tier;
  /** The study's id in legacy Qiita, recorded as `old_qiita_study_id`. */
  legacy_id: string;
  /** Create the study at its legacy id (system_admin; below the reserved ceiling). */
  at_legacy_id: boolean;
};

export const emptyDraft = (): StudyDraft => ({
  title: '',
  alias: '',
  description: '',
  abstract: '',
  bioproject_accession: '',
  ena_study_accession: '',
  pi_email: '',
  default_tier: 'member',
  legacy_id: '',
  at_legacy_id: false
});

/** Why the draft cannot be created yet, or null. */
export function draftProblem(d: StudyDraft): string | null {
  if (!d.title.trim()) return 'a title';
  const id = d.legacy_id.trim();
  if (id && !/^\d+$/.test(id)) return 'a Qiita ID that is a number';
  if (d.at_legacy_id && !(id && Number(id) > 0 && Number(id) < LEGACY_RANGE_END))
    return `a Qiita ID below ${LEGACY_RANGE_END} to create the study at`;
  return null;
}

/** The POST /study body; blank fields are left out. */
export function draftToCreate(d: StudyDraft, piIdx: number | null): StudyCreate {
  const text = (v: string) => (v.trim() ? v.trim() : undefined);
  const legacy = d.legacy_id.trim();
  return {
    title: d.title.trim(),
    alias: text(d.alias),
    description: text(d.description),
    abstract: text(d.abstract),
    bioproject_accession: text(d.bioproject_accession),
    ena_study_accession: text(d.ena_study_accession),
    default_tier: d.default_tier,
    ...(piIdx != null ? { principal_investigator_idx: piIdx } : {}),
    ...(legacy ? { extra_metadata: { old_qiita_study_id: legacy } } : {}),
    ...(legacy && d.at_legacy_id ? { study_idx: Number(legacy) } : {})
  };
}
