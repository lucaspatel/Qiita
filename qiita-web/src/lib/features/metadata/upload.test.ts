import { describe, expect, it } from 'vitest';
import { readSheet } from './upload';

describe('readSheet', () => {
  it('drops the empty column a trailing tab on each line makes', () => {
    expect(readSheet('sample_name\tph\t\na\t7\t\n')).toEqual({ headers: ['sample_name', 'ph'], cells: [['a', '7']] });
  });
  it('reads a quoted CSV value holding a comma as one cell', () => {
    expect(readSheet('sample_name,collector,ph\na,"Smith, J",7\n')).toEqual({ headers: ['sample_name', 'collector', 'ph'], cells: [['a', 'Smith, J', '7']] });
  });
  it('pads a short row and drops blank lines', () => {
    expect(readSheet('sample_name\tph\n\na\n\t\n')).toEqual({ headers: ['sample_name', 'ph'], cells: [['a', '']] });
  });
  it('refuses a column with values but no name, naming it', () => {
    expect(readSheet('sample_name\t\tph\na\tx\t7\n')).toEqual({ error: expect.stringMatching(/^Column 2 has values \(from line 2\) but no name/) });
  });
  it('refuses values past the last named column', () => {
    expect(readSheet('sample_name\tph\na\t7\textra\n')).toEqual({ error: expect.stringMatching(/^Line 2 has more values than the header names columns/) });
  });
  it('refuses a repeated column name', () => {
    expect(readSheet('sample_name,ph,ph\na,1,2')).toEqual({ error: expect.stringContaining('names ph more than once') });
  });
  it('refuses a quote never closed', () => {
    expect(readSheet('sample_name,notes\na,"open\n')).toEqual({ error: expect.stringContaining('line 2 is never closed') });
  });
  it('says an empty file is empty', () => {
    expect(readSheet('\n\t\n')).toEqual({ error: 'The file is empty.' });
  });
});
