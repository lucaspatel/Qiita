// The long-read amplicon methods a prep can pick: each sets the Details step's
// protocol facts and the method columns of the run-prep sheet together.

import { PROTOCOL_KARST_5KB, type Protocol } from './longRead';
import { KARST_5KB_METHOD, type LongReadMethod } from './longReadSheet';

export type LongReadMethodPreset = { label: string; details: Protocol; method: LongReadMethod };

/** The Karst UMI rRNA-operon chemistry with the 23S reverse primer at 130R instead
 *  of 2490R: 16S–ITS and the start of 23S, ~2.5 Kbp. */
const REV_130R = 'GGGTTBCCCCATTCRG';

export const LONGREAD_METHODS = {
  rrna_operon_5kb: {
    label: 'rRNA operon · 16S 8F / 23S 2490R (Karst UMI, ~5 Kbp)',
    details: PROTOCOL_KARST_5KB,
    method: KARST_5KB_METHOD
  },
  rrna_operon_2_5kb: {
    label: 'rRNA operon · 16S 8F / 23S 130R (Karst UMI, ~2.5 Kbp)',
    details: { ...PROTOCOL_KARST_5KB, rev_primer: REV_130R, target_subfragment: '16S–ITS–23S 5′ end, ~2.5 Kbp' },
    method: { ...KARST_5KB_METHOD, amplicon_type: '2.5 Kbp', PCR1_primer_rev: 'lu_23S_130R', PCR1_primer_rev_locus: REV_130R }
  }
} satisfies Record<string, LongReadMethodPreset>;

export type LongReadMethodId = keyof typeof LONGREAD_METHODS;
export const DEFAULT_LONGREAD_METHOD: LongReadMethodId = 'rrna_operon_5kb';

export const isLongReadMethod = (id: unknown): id is LongReadMethodId => typeof id === 'string' && id in LONGREAD_METHODS;
