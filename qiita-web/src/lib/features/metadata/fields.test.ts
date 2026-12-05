import { describe, expect, it } from 'vitest';
import type { BiosampleStudyField } from '$lib/api';
import { fieldsToCreate, sniffType, type GlobalField } from './fields';

const studyField = (display_name: string) => ({ display_name }) as BiosampleStudyField;
const globalField = (idx: number, internal_name: string, display_name: string) =>
  ({ biosample_global_field_idx: idx, internal_name, display_name }) as GlobalField;

describe('sniffType', () => {
  it('reads numbers, ignoring blanks and missing-value markers', () => {
    expect(sniffType(['7.1', '', 'not provided', 'missing: control sample', '-3'])).toBe('numeric');
  });
  it('reads anything else, or nothing at all, as text', () => {
    expect(sniffType(['7.1', 'high'])).toBe('text');
    expect(sniffType(['', 'not collected'])).toBe('text');
  });
});

describe('fieldsToCreate', () => {
  const globals = [globalField(4, 'host_common_name', 'Host common name'), globalField(5, 'ph', 'pH')];
  const col = (name: string, values: string[] = ['x']) => ({ name, values });

  it('creates nothing for a name the study or a global field already answers to', () => {
    expect(fieldsToCreate([col('diet'), col('pH')], [studyField('diet')], globals)).toEqual([]);
  });
  it("links a global field's internal name and types a new local field from its values", () => {
    expect(fieldsToCreate([col('host_common_name'), col('ph', ['7']), col('depth_m', ['1', '2']), col('notes')], [], globals)).toEqual([
      { display_name: 'host_common_name', biosample_global_field_idx: 4 },
      { display_name: 'ph', biosample_global_field_idx: 5 },
      { display_name: 'depth_m', data_type: 'numeric' },
      { display_name: 'notes', data_type: 'text' }
    ]);
  });
});
