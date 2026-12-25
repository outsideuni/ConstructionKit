'use strict';
/* Creates a separate folder with the brief for a project, so Claude can open in it. */
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, isInside } = require('./rules');

const projectsDir = (home) => path.join(home, ROOT, 'projects');
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

function folderName(name) {
  const n = String(name || '').replace(/[^\p{L}\p{N} _-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 50).trim();
  return !n || RESERVED.test(n) ? 'Project' : n;
}

/* A remembered folder stays. Otherwise a new name is used, so another folder is never touched. */
function folderFor(home, name, remembered) {
  const w = projectsDir(home);
  if (typeof remembered === 'string' && remembered && path.basename(remembered) === remembered && folderName(remembered) === remembered) return path.join(w, remembered);
  const n = folderName(name);
  for (let i = 1; ; i++) {
    const d = path.join(w, i === 1 ? n : `${n} ${i}`);
    if (!fs.existsSync(d)) return d;
  }
}

/* Writes BRIEF.md and puts pictures and the preview into the subfolder "sketch". */
function prepare(home, { name, folder, brief, files = [] }) {
  const target = folderFor(home, name, folder);
  const source = path.join(home, ROOT, 'sketches');
  fs.mkdirSync(target, { recursive: true });
  let text = String(brief);
  for (const f of [].concat(files).slice(0, 60)) {
    if (typeof f !== 'string' || !isInside(f, source) || !/\.(png|html)$/i.test(f) || !fs.existsSync(f)) continue;
    fs.mkdirSync(path.join(target, 'sketch'), { recursive: true });
    fs.copyFileSync(f, path.join(target, 'sketch', path.basename(f)));
    text = text.split(f).join('sketch\\' + path.basename(f));
  }
  fs.writeFileSync(path.join(target, 'BRIEF.md'), text, 'utf8');
  return target;
}

/* Official link into the Code tab of the Claude app: folder and first message are filled in, the user sends it. */
const link = (folder, text) => `claude://code/new?q=${encodeURIComponent(text)}&folder=${encodeURIComponent(folder)}`;

module.exports = { prepare, folderFor, folderName, link, projectsDir };
