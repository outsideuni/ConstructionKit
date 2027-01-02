'use strict';
/* What the interface may do on the PC. The main process refuses everything else. */
const path = require('node:path');

/* Everything the app stores lives in this folder in the user's home folder. */
const ROOT = 'Construction Kit';
const SCRIPTS = ['install.ps1', 'test-lab.ps1', 'enable-sandbox.ps1'];
const CODEX_ARGS = ['exec', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--sandbox', 'read-only', '-'];
const GROK_ARGS = '--output-format plain --no-auto-update --no-subagents --no-plan --max-turns 8 --tools web_search,web_fetch';
const CURL = /^(-sSL?|--fail|--compressed|--proto|--proto-redir|=https|--max-filesize|-m|\d{1,8}|-A|curl|Mozilla\/5\.0)$/;

const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

function isInside(file, folder) {
  const r = path.relative(path.resolve(folder), path.resolve(file));
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}

function mayStart(home, cmd, args) {
  if (typeof cmd !== 'string' || !Array.isArray(args) || !args.every((a) => typeof a === 'string')) return false;
  if (cmd === 'powershell.exe') {
    const [a, b, c, d, file] = args;
    return (
      [a, b, c, d].join(' ') === '-NoProfile -ExecutionPolicy Bypass -File' &&
      typeof file === 'string' &&
      SCRIPTS.some((s) => same(file, path.join(home, ROOT, 'helpers', s)))
    );
  }
  if (cmd === 'curl.exe') return args.length > 1 && /^https:\/\//.test(args.at(-1)) && args.slice(0, -1).every((a) => CURL.test(a));
  const local = path.join(home, 'AppData', 'Local');
  if (same(cmd, path.join(local, 'Google', 'Gemini', 'Gemini.exe'))) return args.length === 0;
  const packages = path.join(local, 'Microsoft', 'WinGet', 'Packages');
  if (!isInside(cmd, packages)) return false;
  const parts = path.relative(packages, path.resolve(cmd)).split(path.sep);
  if (parts.length !== 2) return false;
  if (args.length === 1 && args[0] === 'login') return /^(OpenAI\.Codex|xAI\.GrokBuild)_/.test(parts[0]);
  if (/^OpenAI\.Codex_/.test(parts[0])) return /^codex.*\.exe$/i.test(parts[1]) && args.join('\n') === CODEX_ARGS.join('\n');
  if (/^xAI\.GrokBuild_/.test(parts[0]))
    return /^grok.*\.exe$/i.test(parts[1]) && args[0] === '--prompt-file' && isInside(args[1] || '', path.join(home, ROOT, 'chat')) && args.slice(2).join(' ') === GROK_ARGS;
  return false;
}

const mayWrite = (home, file) =>
  typeof file === 'string' && ['chat', 'sketches'].some((o) => isInside(file, path.join(home, ROOT, o)));
const mayDelete = (home, file) =>
  typeof file === 'string' && /^question-\w+\.txt$/.test(path.basename(file)) && same(path.dirname(file), path.join(home, ROOT, 'chat'));
const mayRead = (home, folder) =>
  typeof folder === 'string' && isInside(folder, path.join(home, 'AppData', 'Local', 'Microsoft', 'WinGet', 'Packages'));
/* Finished previews: only HTML files from the sketches folder */
const mayPreview = (home, file) =>
  typeof file === 'string' && /\.html$/i.test(file) && isInside(file, path.join(home, ROOT, 'sketches'));
const mayShow = (home, file) => typeof file === 'string' && path.isAbsolute(file) && isInside(file, home);

/* The dedicated graphics card among the names Windows reports, otherwise null. Graphics built into the processor do not count. */
const graphicsCard = (names) =>
  names.map((n) => n.replace(/\((R|TM)\)/gi, '').replace(/\s+/g, ' ').trim())
    .find((n) => /NVIDIA|\b(RTX|GTX|Quadro)\b|Radeon (RX|Pro|VII|R[579])\b|\bArc (Pro )?[AB]\d/i.test(n) && !/Radeon (RX )?(Vega \d+|R[579]) Graphics|Radeon \d+M\b/i.test(n)) || null;

module.exports = { ROOT, graphicsCard, SCRIPTS, mayStart, mayWrite, mayDelete, mayRead, mayPreview, mayShow, isInside };
