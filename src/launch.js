'use strict';
/* Finds what can be started with a click for an installed tool.
   The interface only names the id of the tool, this file always decides the path. */
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, isInside } = require('./rules');

const NOT_THE_PROGRAM = /uninst|remove|setup|install|update|readme|help|manual|website|license|crash|helper|report/i;

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const isFile = (f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile() === true;

function filesIn(folder, extension, depth) {
  let l = [];
  try {
    l = fs.readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  return l.flatMap((e) => {
    const f = path.join(folder, e.name);
    if (e.isDirectory()) return depth > 0 ? filesIn(f, extension, depth - 1) : [];
    return e.isFile() && e.name.toLowerCase().endsWith(extension) ? [f] : [];
  });
}

const startMenu = (env = process.env) =>
  [env.APPDATA, env.ProgramData].filter(Boolean).flatMap((d) => filesIn(path.join(d, 'Microsoft', 'Windows', 'Start Menu', 'Programs'), '.lnk', 3));

/* The same name first, otherwise the shortest one starting with it: "Surge XT" also finds "Surge XT 1.3" */
function bestMatch(name, list) {
  const n = norm(name);
  if (n.length < 3) return null;
  const l = list.map((f) => [f, norm(path.basename(f, path.extname(f)))]).filter(([f]) => !NOT_THE_PROGRAM.test(path.basename(f)));
  const same = l.find(([, m]) => m === n);
  if (same) return same[0];
  return l.filter(([, m]) => n.length > 3 && m.startsWith(n)).sort((a, b) => a[1].length - b[1].length)[0]?.[0] || null;
}

function find(home, id, tool, menu) {
  if (!tool?.installed) return null;
  const root = path.join(home, ROOT);
  /* A script of the user's own: start\<tool id>.cmd */
  if (/^[\w-]+$/.test(id)) {
    const f = path.join(root, 'start', id + '.cmd');
    if (isFile(f)) return f;
  }
  const inst = tool.inst;
  if (!inst || !['winget', 'file'].includes(inst.type)) return null;
  const folder = String(inst.path || '').replace(/^%USERPROFILE%/i, home);
  if (inst.type === 'file' && folder && isInside(folder, path.join(root, 'tools'))) {
    const l = filesIn(folder, '.exe', 2).filter((f) => !NOT_THE_PROGRAM.test(path.basename(f)));
    const f = bestMatch(tool.name, l) || (l.length === 1 ? l[0] : null);
    if (f) return f;
  }
  return bestMatch(tool.name, menu || startMenu());
}

/* Ids of all tools that can be started right now */
function startable(home, tools) {
  const installed = [...tools].filter(([, t]) => t.installed);
  const menu = installed.some(([, t]) => t.inst) ? startMenu() : [];
  return installed.filter(([id, t]) => find(home, id, t, menu)).map(([id]) => id);
}

module.exports = { find, startable, bestMatch };
