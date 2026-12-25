'use strict';
/* Storage: one JSON file per document at <folder>/<collection>/<id>.json */
const fs = require('node:fs');
const path = require('node:path');

const COLLECTIONS = ['projects', 'tools', 'finds', 'memory', 'drafts'];
const ID = /^[\w-]{1,120}$/;

class Store {
  constructor(folder) {
    this.folder = folder;
    this.data = new Map();
    this.broken = [];
    for (const s of COLLECTIONS) {
      fs.mkdirSync(path.join(folder, s), { recursive: true });
      this.data.set(s, this.read(s, this.broken));
    }
  }

  read(s, broken = []) {
    const dir = path.join(this.folder, s);
    const m = new Map();
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      const id = f.slice(0, -5);
      if (!ID.test(id)) continue;
      try {
        const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, ''));
        if (!isObject(d)) throw Error('not an object');
        m.set(id, d);
      } catch {
        broken.push(path.join(dir, f));
      }
    }
    return m;
  }

  /* Reads a collection again and says whether something changed from outside. */
  reload(s) {
    const text = (m) => JSON.stringify([...m].sort(([a], [b]) => (a < b ? -1 : 1)));
    const fresh = this.read(s);
    if (text(fresh) === text(this.collection(s))) return false;
    this.data.set(s, fresh);
    return true;
  }

  collection(s) {
    const m = this.data.get(s);
    if (!m) throw Error('Unknown collection: ' + s);
    return m;
  }

  list(s) {
    return [...this.collection(s)].map(([id, data]) => ({ id, data }));
  }

  file(s, id) {
    this.collection(s);
    if (!ID.test(id)) throw Error('Invalid id');
    return path.join(this.folder, s, id + '.json');
  }

  /* Write next to it first, then rename: the old file stays intact if the app crashes. */
  set(s, id, data) {
    if (!isObject(data)) throw Error('Not a document');
    const target = this.file(s, id);
    const fresh = target + '.new';
    fs.writeFileSync(fresh, JSON.stringify(data, null, 1), 'utf8');
    fs.renameSync(fresh, target);
    this.collection(s).set(id, data);
  }

  delete(s, id) {
    fs.rmSync(this.file(s, id), { force: true });
    this.collection(s).delete(id);
  }

  export() {
    const data = {};
    for (const s of COLLECTIONS) data[s] = Object.fromEntries(this.collection(s));
    return { format: 'construction-kit', version: 1, at: new Date().toISOString(), data };
  }

  /* Adds only what does not exist yet, or replaces entries with the same id if asked to. Never deletes. */
  import(backup, { overwrite = false } = {}) {
    if (backup?.format !== 'construction-kit' || !isObject(backup.data)) throw Error('This is not a Construction Kit backup.');
    let added = 0;
    let replaced = 0;
    let unchanged = 0;
    for (const s of COLLECTIONS) {
      for (const [id, data] of Object.entries(backup.data[s] || {})) {
        if (!ID.test(id) || !isObject(data)) continue;
        const exists = this.collection(s).has(id);
        if (exists && !overwrite) {
          unchanged++;
          continue;
        }
        this.set(s, id, data);
        if (exists) replaced++;
        else added++;
      }
    }
    return { added, replaced, unchanged };
  }
}

const isObject = (d) => !!d && typeof d === 'object' && !Array.isArray(d);

module.exports = { Store, COLLECTIONS };
