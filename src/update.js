'use strict';
/* Looks on GitHub for a newer version. It only reports it, nothing is downloaded or installed.
   build/source.js writes the address of the repo into source.json. */
const REPO = /^[\w.-]+\/[\w.-]+$/;

function source() {
  try {
    const r = require('./source.json').repo;
    return REPO.test(r) ? r : null;
  } catch {
    return null;
  }
}

const numbers = (v) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v).trim())?.slice(1).map(Number) || null;

function isNewer(a, b) {
  const x = numbers(a);
  const y = numbers(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/* Returns {version, url} for a newer version, null if everything is up to date. Throws if GitHub does not answer. */
async function check(version, { repo = source(), get = fetch } = {}) {
  if (!repo) throw Object.assign(Error('no address'), { code: 'no-address' });
  const r = await get(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'construction-kit' } });
  if (r.status === 404) return null;
  if (!r.ok) throw Error('GitHub: ' + r.status);
  const j = await r.json();
  if (j.draft || j.prerelease || !isNewer(j.tag_name, version)) return null;
  return { version: numbers(j.tag_name).join('.'), url: `https://github.com/${repo}/releases/tag/${encodeURIComponent(j.tag_name)}` };
}

module.exports = { check, isNewer, source };
