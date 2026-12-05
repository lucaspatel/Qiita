import { describe, expect, it } from 'vitest';
import { sheetChecks } from './sheetChecks';
import { metameqInput, type Sheet } from './validate';

const sheet = (rows: Record<string, string>[]): Sheet => ({ names: rows.map((_, i) => `s${i + 1}`), columns: Object.keys(rows[0]), rows });

describe('sheetChecks', () => {
  it('finds columns that repeat each other, exactly or but for case', () => {
    const s = sheet([
      { sex: 'F', gender: 'F', Sex2: 'f', host: 'human' },
      { sex: 'M', gender: 'M', Sex2: 'm', host: 'human' },
      { sex: 'F', gender: 'F', Sex2: 'f', host: 'human' }
    ]);
    expect(sheetChecks(metameqInput(s)).map((p) => p.message)).toEqual(['sex, gender: identical columns', 'sex, Sex2: identical but for case', 'gender, Sex2: identical but for case']);
  });

  it('leaves alone constant columns, and columns too sparse to compare', () => {
    const s = sheet([
      { a: 'human', b: 'human', c: '1', d: '1' },
      { a: 'human', b: 'human', c: '2', d: '2' }
    ]);
    expect(sheetChecks(metameqInput(s))).toEqual([]);
  });

  it('flags a PII-named column once, and PII-shaped values on their cells', () => {
    const s = sheet([
      { patient_name: 'x', contact: '(858) 534-2230', note: 'ok' },
      { patient_name: 'y', contact: 'a@b.org', note: 'call 858-534-2230' }
    ]);
    expect(sheetChecks(metameqInput(s))).toEqual([
      { level: 'warning', message: 'patient_name: may identify a person (by its name)' },
      { level: 'warning', message: 'may identify a person (phone-like)', at: { row: 0, column: 'contact', label: 's1', value: '(858) 534-2230' } },
      { level: 'warning', message: 'may identify a person (email-like)', at: { row: 1, column: 'contact', label: 's2', value: 'a@b.org' } },
      { level: 'warning', message: 'may identify a person (phone-like)', at: { row: 1, column: 'note', label: 's2', value: 'call 858-534-2230' } }
    ]);
  });

  it('does not flag a subject code as a name', () => {
    expect(sheetChecks(metameqInput(sheet([{ patient_id: 'P1' }, { patient_id: 'P2' }])))).toEqual([]);
  });
});
