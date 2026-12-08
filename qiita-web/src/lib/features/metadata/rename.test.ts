import { describe, expect, it } from 'vitest';
import { offers, refusal, sentAs, withRename, type Rename } from './rename';

const NAMES = ['sample_name', 'Sample Type', 'Host', 'sex', 'Sex'];

describe('withRename', () => {
  it('sends a column under the picked name', () => {
    const r = withRename([], NAMES, 'Sample Type', 'sample type');
    expect(r).toEqual([{ from: 'Sample Type', to: 'sample type' }]);
    expect(sentAs(r as Rename[], 'Sample Type')).toBe('sample type');
    expect(sentAs(r as Rename[], 'Host')).toBe('Host');
  });

  it('refuses a name another column already has, exactly', () => {
    expect(withRename([], NAMES, 'Sex', 'sex')).toEqual({ refused: 'Another column is already named sex' });
    expect(withRename([], NAMES, 'Host', 'sample_name')).toEqual({ refused: 'Another column is already named sample_name' });
  });

  it('allows a case-only rename: a column does not collide with itself', () => {
    expect(withRename([], ['sample_name', 'PH'], 'PH', 'ph')).toEqual([{ from: 'PH', to: 'ph' }]);
    expect(refusal(['PH'], 'PH', 'PH')).toBe('PH is already named PH');
  });

  it('reads two names that differ only in case as two columns, as the import does', () => {
    expect(refusal(NAMES, 'Host', 'SEX')).toBeNull();
  });

  it('refuses a column that is not sent', () => {
    expect(refusal(NAMES, 'Nope', 'nope')).toBe('No column Nope');
  });

  it('frees a name once its column is renamed away', () => {
    const first = withRename([], ['a', 'b'], 'a', 'c') as Rename[];
    const names = ['a', 'b'].map((k) => sentAs(first, k));
    expect(withRename(first, names, 'b', 'a')).toEqual([...first, { from: 'b', to: 'a' }]);
  });
});

describe('undo', () => {
  const steps: [string, string][] = [
    ['Sample Type', 'sample_type'],
    ['sample_type', 'sample type'],
    ['Host', 'host']
  ];
  const all = steps.reduce<Rename[]>((acc, [from, to]) => {
    const names = NAMES.map((k) => sentAs(acc, k));
    const next = withRename(acc, names, from, to);
    if ('refused' in next) throw new Error(next.refused);
    return next;
  }, []);

  it('chains renames of one column', () => {
    expect(sentAs(all, 'Sample Type')).toBe('sample type');
  });

  it('dropping the last rename restores the names before it', () => {
    const undone = all.slice(0, -1);
    expect(sentAs(undone, 'Host')).toBe('Host');
    expect(sentAs(undone, 'Sample Type')).toBe('sample type');
    expect(sentAs(undone.slice(0, -1), 'Sample Type')).toBe('sample_type');
    expect(sentAs([], 'Sample Type')).toBe('Sample Type');
  });
});

describe('offers', () => {
  it("offers display names once each, not a global's internal name, which would name no field", () => {
    expect(
      offers([
        { name: 'sample type', source: 'global', name_kind: 'display_name' },
        { name: 'sample_type', source: 'global', name_kind: 'internal_name' },
        { name: 'sample type', source: 'study', name_kind: 'display_name' },
        { name: 'sample_types', source: 'study', name_kind: 'display_name' }
      ])
    ).toEqual(['sample type', 'sample_types']);
    expect(offers([])).toEqual([]);
  });
});
