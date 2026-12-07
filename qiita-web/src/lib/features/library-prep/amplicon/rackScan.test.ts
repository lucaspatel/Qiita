import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { demoBox } from '../mock/mock';
import { WELLS_96 } from './plate';
import { parseRackScan, toVisionMate, type Rack } from './rackScan';

const HEADER = 'TubeCode\tLocationCell\tLocationColumn\tLocationRow\tRackID\tTime\tDate';

describe('parseRackScan: VisionMate', () => {
  it('round-trips a rack through toVisionMate', () => {
    for (const rack of demoBox().racks) {
      const back = parseRackScan(rack.fileName, toVisionMate(rack));
      expect(back.problems).toEqual([]);
      expect(back.tubes).toEqual(rack.tubes);
      expect(back.rackId).toBe(rack.rackId);
    }
  });

  it('pads tube codes to 10 digits, as a spreadsheet may have eaten the zeroes', () => {
    const rack = parseRackScan('r.tsv', `${HEADER}\n363157924\tA1\t1\tA\tSC1\t1\t1`);
    expect(rack.tubes[0].tube).toBe('0363157924');
  });

  it('skips empty positions, keeps unread ones to settle, and refuses anything that is not a tube code', () => {
    const rack = parseRackScan(
      'r.tsv',
      `${HEADER}\nNo Tube\tA4\t4\tA\tSC1\t1\t1\nNo Read\tA1\t1\tA\tSC1\t1\t1\nABC\tA2\t2\tA\tSC1\t1\t1\n1\tA3\t3\tA\tSC1\t1\t1`
    );
    expect(rack.tubes.map((t) => t.well)).toEqual(['A3']);
    expect(rack.unread).toEqual(['A1']);
    expect(rack.problems).toEqual(['A2: "ABC" is not a 10-digit tube code']);
  });

  it('refuses a file that is not a rack scan, saying what it looks for', () => {
    expect(parseRackScan('x.tsv', 'a\tb\n1\t2').problems).toEqual([expect.stringMatching(/^not a rack scan: no position and tube columns/)]);
  });

  it('refuses a well off the rack, a row/column that disagrees with its well, and two racks in one file', () => {
    const rack = parseRackScan(
      'r.tsv',
      `${HEADER}\n1\tZ9\t9\tZ\tSC1\t1\t1\n2\tA1\t2\tA\tSC1\t1\t1\n3\tA2\t2\tA\tSC2\t1\t1`
    );
    expect(rack.problems).toEqual([
      '"Z9" is not a rack position',
      'A1: its row and column say A2',
      'rows name 2 racks: SC1, SC2'
    ]);
  });

  it('reads Windows line endings and blank lines', () => {
    expect(parseRackScan('r.tsv', `${HEADER}\r\n1\tA1\t1\tA\tSC1\t1\t1\r\n\r\n`).tubes).toHaveLength(1);
  });
});

describe('VisionMate files, for any rack', () => {
  const rackId = fc.stringMatching(/^[A-Za-z0-9=+@\-_.]{1,12}$/);
  const rack = fc
    .tuple(
      rackId,
      fc.uniqueArray(fc.constantFrom(...WELLS_96), { minLength: 1, maxLength: 96 }),
      fc.array(fc.stringMatching(/^\d{10}$/), { minLength: 96, maxLength: 96 })
    )
    .map(([id, wells, codes]): Rack => ({
      fileName: `${id}.tsv`,
      rackId: id,
      tubes: wells.map((well, i) => ({ well, tube: codes[i], rackId: id })),
      problems: []
    }));

  it('any rack survives being written as a VisionMate file and read back', () => {
    fc.assert(
      fc.property(rack, (r) => {
        const back = parseRackScan(r.fileName, toVisionMate(r));
        expect(back.problems).toEqual([]);
        expect(back.rackId).toBe(r.rackId);
        expect(back.tubes).toEqual(r.tubes);
      })
    );
  });

  it('any file read and written back reads the same again', () => {
    fc.assert(
      fc.property(rack, (r) => {
        const once = parseRackScan(r.fileName, toVisionMate(r));
        expect(parseRackScan(r.fileName, toVisionMate(once))).toEqual(once);
      })
    );
  });

  it('reading any text never throws: what it cannot read comes back as problems', () => {
    const unit = fc.constantFrom('A', '1', '0', ' ', '\t', '\n', '\r', '=', 'é', 'TubeCode', 'LocationCell');
    fc.assert(
      fc.property(fc.string({ unit, maxLength: 60 }), (text) => {
        const r = parseRackScan('x.tsv', text);
        expect(Array.isArray(r.tubes)).toBe(true);
        if (!r.tubes.length) expect(r.problems.length).toBeGreaterThan(0);
      })
    );
  });

  it('a tube code starting with = is refused, not read as a tube', () => {
    const r = parseRackScan('r.tsv', `${HEADER}\n=1+1\tA1\t1\tA\tSC1\t1\t1\n2\tA2\t2\tA\tSC1\t1\t1`);
    expect(r.tubes.map((t) => t.well)).toEqual(['A2']);
    expect(r.problems).toEqual(['A1: "=1+1" is not a 10-digit tube code']);
  });
});

describe('parseRackScan: other scanners', () => {
  const wells = (r: Rack) => r.tubes.map((t) => `${t.well}=${t.tube}`);

  it('reads a plain Position,TubeBarcode CSV with a BOM, zero-padded wells and quotes', () => {
    const r = parseRackScan('RS-0412.csv', '\uFEFFPosition,TubeBarcode\r\n"A01","0363829110"\r\nB01,363829111\r\n');
    expect(r.problems).toEqual([]);
    expect(r.rackId).toBe('RS-0412');
    expect(wells(r)).toEqual(['A1=0363829110', 'B1=0363829111']);
  });

  it('reads a Ziath-style export: a preamble naming the rack, then the table', () => {
    const r = parseRackScan(
      'scan.csv',
      ['Rack Barcode: SC0412', 'Scan Date,2026-12-04 14:02', '', 'Tube Position,Tube Barcode,Status', 'A01,0363829110,OK', 'A02,NO READ,Error', 'A03,No Tube,'].join('\n')
    );
    expect(r.problems).toEqual([]);
    expect(r.rackId).toBe('SC0412');
    expect(wells(r)).toEqual(['A1=0363829110']);
    expect(r.unread).toEqual(['A2']);
  });

  it('reads a semicolon-separated BioMicroLab-style file with a rack column', () => {
    const r = parseRackScan('x.txt', 'Rack;Well;Barcode\nBML7;A1;0363829110\nBML7;H12;NOREAD');
    expect(r.problems).toEqual([]);
    expect(r.rackId).toBe('BML7');
    expect(r.unread).toEqual(['H12']);
  });

  it('reads a headerless file, position and code in either order', () => {
    expect(wells(parseRackScan('r.csv', 'A01, 0363829110\nA02, 0363829111'))).toEqual(['A1=0363829110', 'A2=0363829111']);
    expect(wells(parseRackScan('r.csv', '0363829110,A01'))).toEqual(['A1=0363829110']);
  });

  it('unwraps an Excel-forced text cell but refuses a code a spreadsheet rounded', () => {
    const r = parseRackScan('r.csv', 'Position,Barcode\nA1,="0363829110"\nA2,3.63829E+08\nA3,03638291101');
    expect(wells(r)).toEqual(['A1=0363829110']);
    expect(r.problems).toEqual([
      'A2: "3.63829E+08" was rounded by a spreadsheet; export the scan again as text',
      'A3: "03638291101" has more than 10 digits'
    ]);
  });

  it('refuses a 384-well scan, a numbered position, and a well listed twice', () => {
    expect(parseRackScan('r.csv', 'Well,Barcode\nA1,1\nI13,2\nP24,3').problems).toEqual([
      '384-well positions (I13, P24); a plate takes one 96-tube rack'
    ]);
    expect(parseRackScan('r.csv', 'Position,Barcode\n5,1').problems).toEqual(['position "5" is a number; export with well names (A1)']);
    expect(parseRackScan('r.csv', 'Position,Barcode\nA1,1\nA01,2').problems).toEqual(['A1 is listed twice']);
  });

  it('ignores a footer line, but not a tube with no position', () => {
    expect(parseRackScan('r.csv', 'Position,Barcode\nA1,1\n,\nTotal,').problems).toEqual(['"Total" is not a rack position']);
    expect(parseRackScan('r.csv', 'Position,Barcode\nA1,1\n,\n').problems).toEqual([]);
    expect(parseRackScan('r.csv', 'Position,Barcode\nA1,1\n,0363829110').problems).toEqual(['tube 0363829110 has no position']);
  });

  it('a rack of only unreadable tubes, or of none, is refused', () => {
    expect(parseRackScan('r.csv', 'Position,Barcode\nA1,NO READ').problems).toEqual(['no readable tubes; rescan']);
    expect(parseRackScan('r.csv', 'Position,Barcode\nA1,No Tube').problems).toEqual(['no tubes']);
  });
});
