import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { demoBox } from '../mock/mock';
import { WELLS_96 } from './plate';
import { parseVisionMate, toVisionMate, type Rack } from './visionmate';

const HEADER = 'TubeCode\tLocationCell\tLocationColumn\tLocationRow\tRackID\tTime\tDate';

describe('parseVisionMate', () => {
  it('round-trips a rack through toVisionMate', () => {
    for (const rack of demoBox().racks) {
      const back = parseVisionMate(rack.fileName, toVisionMate(rack));
      expect(back.problems).toEqual([]);
      expect(back.tubes).toEqual(rack.tubes);
      expect(back.rackId).toBe(rack.rackId);
    }
  });

  it('pads tube codes to 10 digits, as a spreadsheet may have eaten the zeroes', () => {
    const rack = parseVisionMate('r.tsv', `${HEADER}\n363157924\tA1\t1\tA\tSC1\t1\t1`);
    expect(rack.tubes[0].tube).toBe('0363157924');
  });

  it('skips empty positions but refuses anything that is not a tube code', () => {
    const rack = parseVisionMate('r.tsv', `${HEADER}\nNo Read\tA1\t1\tA\tSC1\t1\t1\nABC\tA2\t2\tA\tSC1\t1\t1\n1\tA3\t3\tA\tSC1\t1\t1`);
    expect(rack.tubes.map((t) => t.well)).toEqual(['A3']);
    expect(rack.problems).toEqual(['A2: "ABC" is not a tube code']);
  });

  it('refuses a file that is not a VisionMate export, naming the missing columns', () => {
    expect(parseVisionMate('x.tsv', 'a\tb\n1\t2').problems[0]).toMatch(/not a VisionMate scan: no TubeCode/);
  });

  it('refuses a well off the rack, a row/column that disagrees with its well, and two racks in one file', () => {
    const rack = parseVisionMate(
      'r.tsv',
      `${HEADER}\n1\tZ9\t9\tZ\tSC1\t1\t1\n2\tA1\t2\tA\tSC1\t1\t1\n3\tA2\t2\tA\tSC2\t1\t1`
    );
    expect(rack.problems).toEqual([
      expect.stringMatching(/Z9 well is not on a 96-well rack/),
      'A1: its row and column say A2',
      'rows name 2 racks: SC1, SC2'
    ]);
  });

  it('reads Windows line endings and blank lines', () => {
    expect(parseVisionMate('r.tsv', `${HEADER}\r\n1\tA1\t1\tA\tSC1\t1\t1\r\n\r\n`).tubes).toHaveLength(1);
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
        const back = parseVisionMate(r.fileName, toVisionMate(r));
        expect(back.problems).toEqual([]);
        expect(back.rackId).toBe(r.rackId);
        expect(back.tubes).toEqual(r.tubes);
      })
    );
  });

  it('any file read and written back reads the same again', () => {
    fc.assert(
      fc.property(rack, (r) => {
        const once = parseVisionMate(r.fileName, toVisionMate(r));
        expect(parseVisionMate(r.fileName, toVisionMate(once))).toEqual(once);
      })
    );
  });

  it('reading any text never throws: what it cannot read comes back as problems', () => {
    const unit = fc.constantFrom('A', '1', '0', ' ', '\t', '\n', '\r', '=', 'é', 'TubeCode', 'LocationCell');
    fc.assert(
      fc.property(fc.string({ unit, maxLength: 60 }), (text) => {
        const r = parseVisionMate('x.tsv', text);
        expect(Array.isArray(r.tubes)).toBe(true);
        if (!r.tubes.length) expect(r.problems.length).toBeGreaterThan(0);
      })
    );
  });

  it('a tube code starting with = is refused, not read as a tube', () => {
    const r = parseVisionMate('r.tsv', `${HEADER}\n=1+1\tA1\t1\tA\tSC1\t1\t1\n2\tA2\t2\tA\tSC1\t1\t1`);
    expect(r.tubes.map((t) => t.well)).toEqual(['A2']);
    expect(r.problems).toEqual(['A1: "=1+1" is not a tube code']);
  });
});
