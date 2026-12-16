// A ticket's scope target by name: the run a pool is in, the study a sample is
// in, the reference's name. One request per distinct target, kept for the page's
// life; until it answers (or if it can't), the target reads as its idxs.
import { api, type ScopeTarget } from './api';
import { studyHref } from './studyRef';

export type TargetName = { label: string; href?: string };

const key = (t: ScopeTarget) => JSON.stringify(t);

async function study(study_idx: number): Promise<TargetName | null> {
  const r = await api.studyRecord(study_idx);
  return r.ok ? { label: r.data.alias || r.data.title, href: studyHref(r.data) } : null;
}

async function resolve(t: ScopeTarget): Promise<TargetName | null> {
  switch (t.kind) {
    case 'reference': {
      const r = await api.reference(t.reference_idx);
      return r.ok ? { label: `${r.data.name} ${r.data.version}`, href: `/references/${t.reference_idx}` } : null;
    }
    case 'sequenced_pool': {
      const r = await api.sequencingRun(t.sequencing_run_idx);
      return r.ok
        ? { label: r.data.instrument_run_id, href: `/sequencing/pool/${t.sequencing_run_idx}/${t.sequenced_pool_idx}` }
        : null;
    }
    case 'prep_sample': {
      const r = await api.prepSampleStudies(t.prep_sample_idx);
      const s = r.ok ? r.data.studies[0] : undefined;
      return s && 'study_idx' in s ? study(s.study_idx) : null;
    }
    case 'study_prep':
      return study(t.study_idx);
    default:
      return null;
  }
}

// Names land in batches, so a table's rows swap together rather than one by one:
// a batch publishes when every lookup in it has answered, or BATCH_WAIT after its
// first answer, whichever is sooner. One that answers within INSTANT of being
// asked lands without animating.
const BATCH_WAIT = 700;
const INSTANT = 100;

class TicketTargets {
  #names = $state<Record<string, TargetName | null>>({});
  /** Whether the last batch to land should animate in. */
  animate = $state(false);
  // Not state: written while rendering, which state may not be.
  #asked = new Set<string>();
  #pending: Record<string, TargetName | null> = {};
  #inflight = 0;
  #since = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  /** The target's name, asking for it the first time: undefined while asking,
   *  null when it has none (or the lookup failed). */
  name(t: ScopeTarget): TargetName | null | undefined {
    const k = key(t);
    if (!this.#asked.has(k)) {
      this.#asked.add(k);
      if (!this.#inflight && !this.#timer) this.#since = performance.now();
      this.#inflight++;
      resolve(t)
        .catch(() => null)
        .then((n) => this.#landed(k, n));
    }
    return this.#names[k];
  }

  #landed(k: string, n: TargetName | null) {
    this.#pending[k] = n;
    this.#inflight--;
    if (!this.#inflight) this.#flush();
    else this.#timer ??= setTimeout(() => this.#flush(), BATCH_WAIT);
  }

  #flush() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.animate = performance.now() - this.#since > INSTANT;
    Object.assign(this.#names, this.#pending);
    this.#pending = {};
    this.#since = performance.now();
  }
}

export const ticketTargets = new TicketTargets();
