import { describe, expect, it, vi } from 'vitest';

// As on production, whatever this machine's CLI config names as current.
vi.mock('./environment', () => ({ isProduction: () => true, scopedKey: (k: string) => k }));
vi.mock('./knownPeople', () => ({
  KNOWN_PEOPLE: { 2: { display_name: 'Ada Lovelace' }, 4: { display_name: 'Ada Lovelace', email: 'ada@example.org' }, 6: { display_name: 'Grace Hopper', email: 'grace@example.org' } }
}));

import { isPrincipalField, people, principalFieldLabel } from './people.svelte';

describe('people', () => {
  it("names an idx by the viewer's label, else the display name, else the email", () => {
    people.learn(9007, { email: 'a@x.org' });
    expect(people.name(9007)).toBe('a@x.org');
    people.learn(9007, { display_name: 'Amanda' });
    expect(people.name(9007)).toBe('Amanda');
    people.setAlias(9007, 'AB');
    expect(people.name(9007)).toBe('AB');
    // What the API says later does not displace the label.
    people.learn(9007, { email: 'b@x.org' });
    expect(people.name(9007)).toBe('AB');
    expect(people.all[9007].email).toBe('b@x.org');
    people.setAlias(9007, '  ');
    expect(people.name(9007)).toBe('Amanda');
    people.forget(9007);
    expect(people.name(9007)).toBeNull();
  });

  it('drops a label-only entry once its label is cleared', () => {
    people.setAlias(9009, 'Lab robot');
    people.setAlias(9009, '');
    expect(9009 in people.all).toBe(false);
  });

  it("starts production from its known names, under what this browser learns", () => {
    expect(people.name(4)).toBe('Ada Lovelace');
    expect(people.name(2)).toBe('Ada Lovelace');
    expect(people.all[4].email).toBe('ada@example.org');
    people.learn(6, { email: 'd@x.org' });
    expect(people.name(6)).toBe('Grace Hopper');
    expect(people.all[6].email).toBe('d@x.org');
    // A label clears back to the known name, not to nothing.
    people.setAlias(6, 'DM');
    people.setAlias(6, '');
    expect(people.name(6)).toBe('Grace Hopper');
  });

  it('knows a principal field by its name', () => {
    for (const k of ['owner_idx', 'created_by_idx', 'granted_by_idx', 'principal_idx', 'actor_principal_idx', 'principal_investigator_idx'])
      expect(isPrincipalField(k)).toBe(true);
    for (const k of ['study_idx', 'biosample_idx', 'mask_idx']) expect(isPrincipalField(k)).toBe(false);
    expect(principalFieldLabel('created_by_idx')).toBe('created_by');
  });
});
