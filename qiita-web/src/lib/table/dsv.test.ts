import { describe, expect, it } from 'vitest';
import { DsvQuoteError, parseDsv, sniffDelimiter } from './dsv';

describe('parseDsv', () => {
  it('keeps a quoted comma in its cell', () => {
    expect(parseDsv('a,b,c\n1,"Smith, J",3\n', ',')).toEqual([
      ['a', 'b', 'c'],
      ['1', 'Smith, J', '3']
    ]);
  });
  it('reads a doubled quote inside a quoted cell as one quote', () => {
    expect(parseDsv('"say ""hi""",x', ',')).toEqual([['say "hi"', 'x']]);
  });
  it('keeps a line break inside a quoted cell', () => {
    expect(parseDsv('a\tb\r\n"low\r\nvolume"\t7\r\n', '\t')).toEqual([
      ['a', 'b'],
      ['low\r\nvolume', '7']
    ]);
  });
  it('reads a quote inside an unquoted cell as itself', () => {
    expect(parseDsv('5" core,x', ',')).toEqual([['5" core', 'x']]);
  });
  it('keeps an empty quoted cell and trailing empty cells', () => {
    expect(parseDsv('"",a,\n', ',')).toEqual([['', 'a', '']]);
  });
  it('drops a byte-order mark and reads a lone CR as a line end', () => {
    expect(parseDsv('\uFEFFa\rb', ',')).toEqual([['a'], ['b']]);
  });
  it('refuses a quote that never closes, naming its line', () => {
    expect(() => parseDsv('a\n"open,b\nc', ',')).toThrow(DsvQuoteError);
    expect(() => parseDsv('a\n"open,b\nc', ',')).toThrow('line 2');
  });
});

describe('sniffDelimiter', () => {
  it('takes a tab in the first line for TSV, else a comma', () => {
    expect(sniffDelimiter('a\tb\nc,d')).toBe('\t');
    expect(sniffDelimiter('a,b\nc\td')).toBe(',');
  });
});
