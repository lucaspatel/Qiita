// Names production's principals are known by before a browser has seen anything, read
// from `people.local.json` beside this file when there is one. That file is
// gitignored: the names stay on the machine that has them. Production only: the same
// idx is someone else, or no one, on another deployment.
import type { Person } from './people.svelte';

const files = import.meta.glob<Record<string, Person>>('./people.local.json', { eager: true, import: 'default' });

export const KNOWN_PEOPLE: Record<string, Person> = Object.values(files)[0] ?? {};
