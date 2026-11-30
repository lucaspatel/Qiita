import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accessionsFor, fetchRecentPapers, fullTextAccessions, JOURNAL_FILTERS, normJournal, richText } from './europepmc';

describe('richText', () => {
  it('keeps the inline markup titles use', () => {
    expect(richText('<i>Bacteroides</i> CO<sub>2</sub> and x<sup>2</sup>')).toBe('<i>Bacteroides</i> CO<sub>2</sub> and x<sup>2</sup>');
  });

  it('escapes every other tag, and any tag carrying attributes', () => {
    for (const evil of [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      '<i onmouseover="alert(1)">x</i>',
      '<a href="javascript:alert(1)">x</a>',
      '<svg/onload=alert(1)>',
      '<<i>script>alert(1)<</i>/script>'
    ]) {
      const out = richText(evil);
      expect(out, evil).not.toMatch(/<(?!\/?(i|em|sup|sub|b|strong|u)>)/i);
    }
  });

  it('escapes ampersands so entities cannot be smuggled in', () => {
    expect(richText('&lt;script&gt;')).toBe('&amp;lt;script&amp;gt;');
  });
});

describe('normJournal', () => {
  it('lowercases, spells out &, and turns punctuation runs into single spaces', () => {
    expect(normJournal('  Cell Host & Microbe. ')).toBe('cell host and microbe');
    expect(normJournal('Nat. Microbiol.')).toBe('nat microbiol');
  });
});

describe('JOURNAL_FILTERS', () => {
  const matches = (journal: string) => JOURNAL_FILTERS.filter((f) => f.test(normJournal(journal))).map((f) => f.label);

  it('matches the Nature family by full name and by ISO abbreviation', () => {
    expect(matches('Nature Microbiology')).toEqual(['Nature Microbiology']);
    expect(matches('Nat Microbiol')).toEqual(['Nature Microbiology']);
    expect(matches('Nat Commun')).toEqual(['Nature Communications']);
    expect(matches('Nat Med')).toEqual(['Nature Medicine']);
    expect(matches('Nat Ecol Evol')).toEqual(['Nature Ecology & Evolution']);
  });

  it('matches Nature itself only exactly, not every Nature title', () => {
    expect(matches('Nature')).toEqual(['Nature']);
    expect(matches('Nature Methods')).not.toContain('Nature');
  });

  it('does not take a non-Nature journal that shares a keyword for a Nature title', () => {
    expect(matches('Frontiers in Microbiology')).toEqual([]);
    expect(matches('BMC Medicine')).toEqual([]);
  });

  it('matches the other venues by their abbreviations', () => {
    expect(matches('ISME J')).toEqual(['ISME J']);
    expect(matches('Genome Biol')).toEqual(['Genome Biology']);
    expect(matches('mSystems')).toEqual(['mSystems']);
    expect(matches('Nucleic Acids Res')).toEqual(['Nucleic Acids Research']);
    expect(matches('Cell Host Microbe')).toEqual(['Cell Host & Microbe']);
    expect(matches('Gut')).toEqual(['Gut']);
    expect(matches('Gut Microbes')).toEqual([]);
  });
});

// --- the network side: Europe PMC stubbed, storage in memory, time frozen ---

const store = new Map<string, string>();
const memoryStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear()
};
const NOW = new Date('2026-05-20T12:00:00Z');

const search = (result: Record<string, unknown>[]) =>
  new Response(JSON.stringify({ resultList: { result } }), { status: 200, headers: { 'Content-Type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  store.clear();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('localStorage', memoryStorage);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('fetchRecentPapers', () => {
  it('asks Europe PMC for the window ending today, the largest page, newest first', async () => {
    fetchMock.mockResolvedValue(search([]));
    await fetchRecentPapers(7);
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.origin + url.pathname).toBe('https://www.ebi.ac.uk/europepmc/webservices/rest/search');
    expect(url.searchParams.get('query')).toContain('FIRST_IDATE:[2026-05-13 TO 2026-05-20]');
    expect(url.searchParams.get('pageSize')).toBe('1000');
    expect(url.searchParams.get('resultType')).toBe('core');
  });

  it('shapes a full record into a paper', async () => {
    fetchMock.mockResolvedValue(
      search([
        {
          id: '123',
          source: 'MED',
          pmid: '123',
          pmcid: 'PMC9',
          doi: '10.1/x',
          title: 'Gut <i>Bacteroides</i> in mice.',
          authorString: 'A, B.',
          abstractText: 'Reads are at PRJEB12345 and ERP123456; see PRJEB12345 again.',
          journalInfo: { journal: { title: 'Nature Microbiology', isoabbreviation: 'Nat Microbiol' } },
          firstIndexDate: '2026-05-19',
          firstPublicationDate: '2026-05-01',
          isOpenAccess: 'Y',
          hasData: 'Y'
        }
      ])
    );
    const [p] = await fetchRecentPapers(7);
    expect(p).toEqual({
      id: '123',
      source: 'MED',
      pmid: '123',
      pmcid: 'PMC9',
      doi: '10.1/x',
      title: 'Gut <i>Bacteroides</i> in mice',
      authors: 'A, B.',
      abstract: 'Reads are at PRJEB12345 and ERP123456; see PRJEB12345 again.',
      journal: 'Nature Microbiology',
      journalNorm: 'nature microbiology',
      date: '2026-05-19',
      isOpenAccess: true,
      isPreprint: false,
      hasData: true,
      accessions: ['PRJEB12345', 'ERP123456'],
      url: 'https://doi.org/10.1/x'
    });
  });

  it('fills a sparse preprint with safe defaults and a Europe PMC link', async () => {
    fetchMock.mockResolvedValue(search([{ id: 'PPR1', source: 'PPR', title: 'A preprint', firstPublicationDate: '2026-05-02' }]));
    const [p] = await fetchRecentPapers(7);
    expect(p).toMatchObject({
      journal: 'Preprint',
      isPreprint: true,
      isOpenAccess: false,
      hasData: false,
      authors: '',
      abstract: '',
      accessions: [],
      date: '2026-05-02',
      url: 'https://europepmc.org/article/PPR/PPR1'
    });
    expect(p.doi).toBeUndefined();
  });

  it('falls back through the journal abbreviations, then a dash', async () => {
    fetchMock.mockResolvedValue(
      search([
        { id: '1', source: 'MED', title: 'a', journalInfo: { journal: { isoabbreviation: 'ISME J' } } },
        { id: '2', source: 'MED', title: 'b', journalInfo: { journal: { medlineAbbreviation: 'Gut' } } },
        { id: '3', source: 'MED', title: 'c' }
      ])
    );
    expect((await fetchRecentPapers(7)).map((p) => p.journal).sort()).toEqual(['Gut', 'ISME J', '—']);
  });

  it('links a paper with a PMID but no DOI to its PubMed record on Europe PMC', async () => {
    fetchMock.mockResolvedValue(search([{ id: '77', source: 'MED', pmid: '77', title: 't' }]));
    expect((await fetchRecentPapers(7))[0].url).toBe('https://europepmc.org/article/MED/77');
  });

  it('finds BioProject and ENA study accessions but not run accessions or short ERPs', async () => {
    fetchMock.mockResolvedValue(
      search([{ id: '1', source: 'MED', title: 'PRJNA42 study', abstractText: 'runs SRR1234567, ERP12345, DRP000001, xPRJDB9' }])
    );
    expect((await fetchRecentPapers(7))[0].accessions).toEqual(['PRJNA42', 'DRP000001']);
  });

  it('drops untitled records and sorts the rest newest first', async () => {
    fetchMock.mockResolvedValue(
      search([
        { id: '1', source: 'MED', title: 'old', firstIndexDate: '2026-05-14' },
        { id: '2', source: 'MED', title: '', firstIndexDate: '2026-05-20' },
        { id: '3', source: 'MED', title: 'new', firstIndexDate: '2026-05-19' }
      ])
    );
    expect((await fetchRecentPapers(7)).map((p) => p.title)).toEqual(['new', 'old']);
  });

  // Each load also asks for a first page to show early; these count the full asks.
  const fullAsks = () => fetchMock.mock.calls.filter((c) => new URL(String(c[0])).searchParams.get('pageSize') === '1000').length;

  it('answers from the cache within the hour, and asks again after it or when forced', async () => {
    fetchMock.mockImplementation(async () => search([{ id: '1', source: 'MED', title: 't' }]));
    await fetchRecentPapers(7);
    await fetchRecentPapers(7);
    expect(fullAsks()).toBe(1);
    await fetchRecentPapers(7, true);
    expect(fullAsks()).toBe(2);
    vi.setSystemTime(NOW.getTime() + 61 * 60 * 1000);
    await fetchRecentPapers(7);
    expect(fullAsks()).toBe(3);
  });

  it('keys the cache by window, so a 30-day ask does not get the 7-day answer', async () => {
    fetchMock.mockImplementation(async () => search([]));
    await fetchRecentPapers(7);
    await fetchRecentPapers(30);
    expect(fullAsks()).toBe(2);
  });

  it('shows the first page while the full list loads, and the last list seen before either', async () => {
    let finish: (r: Response) => void = () => {};
    fetchMock.mockImplementation((url: string) =>
      new URL(url).searchParams.get('pageSize') === '1000'
        ? new Promise<Response>((r) => (finish = r))
        : Promise.resolve(search([{ id: 'f', source: 'MED', title: 'first page' }]))
    );
    const seen: string[][] = [];
    const load = fetchRecentPapers(7, false, (ps) => seen.push(ps.map((p) => p.title)));
    await vi.waitFor(() => expect(seen).toEqual([['first page']]));
    finish(search([{ id: 'a', source: 'MED', title: 'all' }]));
    expect((await load).map((p) => p.title)).toEqual(['all']);

    // A day later the dated cache misses, but the last list shows at once.
    vi.setSystemTime(NOW.getTime() + 25 * 60 * 60 * 1000);
    seen.length = 0;
    const again = fetchRecentPapers(7, false, (ps) => seen.push(ps.map((p) => p.title)));
    expect(seen).toEqual([['all']]);
    finish(search([]));
    await again;
  });

  it('throws on an HTTP error and caches nothing', async () => {
    fetchMock.mockResolvedValue(new Response('busy', { status: 503 }));
    await expect(fetchRecentPapers(7)).rejects.toThrow('Europe PMC HTTP 503');
    expect(store.size).toBe(0);
  });
});

describe('accessionsFor', () => {
  const annotations = (arts: unknown) => new Response(JSON.stringify(arts), { status: 200 });

  it('gives every paper an entry, with the study accessions text-mined for it', async () => {
    fetchMock.mockResolvedValue(
      annotations([{ source: 'MED', extId: '1', annotations: [{ exact: 'PRJEB111' }, { exact: 'SRR999' }, { exact: 'PRJEB111' }] }])
    );
    const out = await accessionsFor([
      { source: 'MED', id: '1' },
      { source: 'MED', id: '2' }
    ]);
    expect(out).toEqual({ '1': ['PRJEB111'], '2': [] });
  });

  it('asks in batches of at most eight ids', async () => {
    fetchMock.mockImplementation(async () => annotations([]));
    await accessionsFor(Array.from({ length: 17 }, (_, i) => ({ source: 'MED', id: String(i) })));
    const sizes = fetchMock.mock.calls.map((c) => (String(c[0]).match(/articleIds=/g) ?? []).length);
    expect(sizes.sort()).toEqual([1, 8, 8]);
  });

  it('answers cached ids without the network, for a week', async () => {
    fetchMock.mockImplementation(async () => annotations([{ extId: '1', annotations: [{ exact: 'ERP123456' }] }]));
    await accessionsFor([{ source: 'MED', id: '1' }]);
    expect(await accessionsFor([{ source: 'MED', id: '1' }])).toEqual({ '1': ['ERP123456'] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(NOW.getTime() + 8 * 24 * 60 * 60 * 1000);
    await accessionsFor([{ source: 'MED', id: '1' }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('marks a batch checked with no accessions when the request fails', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'));
    expect(await accessionsFor([{ source: 'PPR', id: 'P1' }])).toEqual({ P1: [] });
  });

  it('does not cache the "none" a failed request answered, so the next ask retries', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    fetchMock.mockResolvedValueOnce(new Response('busy', { status: 503 }));
    fetchMock.mockResolvedValueOnce(annotations([{ extId: 'P1', annotations: [{ exact: 'PRJNA5' }] }]));
    await accessionsFor([{ source: 'PPR', id: 'P1' }]);
    await accessionsFor([{ source: 'PPR', id: 'P1' }]);
    expect(await accessionsFor([{ source: 'PPR', id: 'P1' }])).toEqual({ P1: ['PRJNA5'] });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('fullTextAccessions', () => {
  const refs = '<ref-list><ref>Smith 2020, PRJNA999</ref></ref-list>';

  it('reads the data-availability section, not the citations', () => {
    const xml = `<body><sec><title>Methods</title><p>see PRJEB5</p></sec><sec sec-type="data-availability"><title>Data availability</title><p>Deposited under Bioproject PRJNA1356315.</p></sec></body>${refs}`;
    expect(fullTextAccessions(xml)).toEqual(['PRJNA1356315']);
  });

  it('falls back to the text outside the reference list when there is no such section', () => {
    expect(fullTextAccessions(`<body><p>Reads are at ERP123456.</p></body>${refs}`)).toEqual(['ERP123456']);
  });
});

describe('accessionsFor, with a full text', () => {
  it('merges what the full text states with what was text-mined', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      /efetch|fullTextXML/.test(String(url))
        ? new Response('<article><sec><title>Data availability</title><p>PRJNA7</p></sec></article>', { status: 200 })
        : new Response(JSON.stringify([{ extId: '1', annotations: [{ exact: '10.1/doi' }, { exact: 'PRJEB3' }] }]), { status: 200 })
    );
    expect(await accessionsFor([{ source: 'MED', id: '1', pmcid: 'PMC1' }])).toEqual({ '1': ['PRJEB3', 'PRJNA7'] });
  });

  it('does not cache a paper whose full text could not be read', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      /efetch|fullTextXML/.test(String(url)) ? new Response('', { status: 500 }) : new Response('[]', { status: 200 })
    );
    await accessionsFor([{ source: 'MED', id: '1', pmcid: 'PMC1' }]);
    await accessionsFor([{ source: 'MED', id: '1', pmcid: 'PMC1' }]);
    // each check asks both full-text sources
    expect(fetchMock.mock.calls.filter((c) => /efetch|fullTextXML/.test(String(c[0])))).toHaveLength(4);
  });
});
