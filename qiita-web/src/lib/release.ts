import { dev, version as build } from '$app/environment';

// This client's version and CHANGELOG.md, read at build time.
export const version: string = __QIITA_WEB_VERSION__;
export const changelog: string = __QIITA_WEB_CHANGELOG__;

// SvelteKit names each build by its timestamp, and the bundle is deployed as built,
// so a build's date stands in for its deploy. A dev server has no deploy.
export function running(): string {
  const built = Number(build);
  if (dev || !Number.isFinite(built)) return `Running ${version} on a dev server`;
  const date = new Date(built).toLocaleDateString(undefined, { dateStyle: 'medium' });
  return `Running ${version} since ${date}`;
}
