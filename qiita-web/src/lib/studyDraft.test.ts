import { describe, expect, it } from 'vitest';
import { draftProblem, draftToCreate, emptyDraft } from './studyDraft';

describe('study draft', () => {
  it('needs a title, and a legacy id in range to create at', () => {
    expect(draftProblem(emptyDraft())).toBe('a title');
    const d = { ...emptyDraft(), title: 'Mice', legacy_id: '16541', at_legacy_id: true };
    expect(draftProblem(d)).toBeNull();
    expect(draftProblem({ ...d, legacy_id: '30000' })).toMatch(/below 25000/);
    expect(draftProblem({ ...d, legacy_id: 'x1' })).toMatch(/number/);
  });
  it('sends only what is filled in', () => {
    expect(draftToCreate({ ...emptyDraft(), title: ' Mice ', alias: ' ' }, null)).toEqual({
      title: 'Mice',
      alias: undefined,
      description: undefined,
      abstract: undefined,
      bioproject_accession: undefined,
      ena_study_accession: undefined,
      default_tier: 'member'
    });
  });
  it('records a legacy id, and creates at it only when asked', () => {
    const d = { ...emptyDraft(), title: 'Mice', legacy_id: '16541' };
    expect(draftToCreate(d, 7)).toMatchObject({
      principal_investigator_idx: 7,
      extra_metadata: { old_qiita_study_id: '16541' }
    });
    expect(draftToCreate(d, null)).not.toHaveProperty('study_idx');
    expect(draftToCreate({ ...d, at_legacy_id: true }, null)).toMatchObject({ study_idx: 16541 });
  });
});
