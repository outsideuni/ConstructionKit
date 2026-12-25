'use strict';
/* Runs before every start and build: remembers which GitHub repo the app is built from, so it can look for updates there. */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
let repo = process.env.GITHUB_REPOSITORY || '';
if (!repo)
  try {
    const url = execFileSync('git', ['-C', root, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    repo = /github\.com[/:]([\w.-]+\/[\w.-]+?)(\.git)?\s*$/.exec(url)?.[1] || '';
  } catch {}
fs.writeFileSync(path.join(root, 'src', 'source.json'), JSON.stringify({ repo }) + '\n');
