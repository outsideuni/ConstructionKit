'use strict';
/* The list of your own providers. It lives outside the data folder, so keys never end up in a backup.
   Keys are encrypted with the Windows account and never handed to the interface. */
const fs = require('node:fs');
const path = require('node:path');
const { address, sameHost, MODEL } = require('./llm');

const ID = /^[a-z0-9]{4,24}$/;
const failure = (code, text) => Object.assign(Error(text || code), { code });

class Providers {
  /* lock(text) -> string and unlock(string) -> text, both may take a moment; lock is null if this PC cannot encrypt */
  constructor(file, { lock, unlock }) {
    Object.assign(this, { file, lock, unlock });
    this.all = new Map();
    try {
      for (const p of JSON.parse(fs.readFileSync(file, 'utf8')).providers) if (ID.test(p?.id)) this.all.set(p.id, p);
    } catch {}
  }

  /* What the interface may see */
  list() {
    return [...this.all.values()].map(({ id, name, url, key, models }) => ({ id, name, url, hasKey: !!key, models }));
  }

  /* For a request: address and readable key */
  async get(id) {
    const p = this.all.get(id);
    if (!p) throw failure('no_provider');
    let key = '';
    try {
      key = p.key ? await this.unlock(p.key) : '';
    } catch {
      throw failure('bad_key', 'The saved key cannot be read on this PC any more. Please enter it again.');
    }
    return { ...p, key };
  }

  /* key: text sets a new one, '' removes it, undefined keeps the old one, but only for the same address */
  async save({ id, name, url, key, models }) {
    const old = this.all.get(id);
    if (id !== undefined && !old) throw failure('no_provider');
    url = address(url);
    const p = {
      id: old ? id : Math.random().toString(36).slice(2, 12).padEnd(4, '0'),
      name: String(name || '').trim().slice(0, 40) || new URL(url).hostname,
      url,
      key: old && key === undefined && sameHost(old.url, url) ? old.key : '',
      models: [...new Set([].concat(models || []).map(String).filter((m) => MODEL.test(m)))].slice(0, 60),
    };
    if (typeof key === 'string' && key.trim()) {
      if (!this.lock) throw failure('no_lock', 'This PC cannot store the key safely.');
      p.key = await this.lock(key.trim().slice(0, 500));
    }
    this.all.set(p.id, p);
    this.write();
    return p.id;
  }

  delete(id) {
    this.all.delete(id);
    this.write();
  }

  write() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const fresh = this.file + '.new';
    fs.writeFileSync(fresh, JSON.stringify({ providers: [...this.all.values()] }, null, 1), 'utf8');
    fs.renameSync(fresh, this.file);
  }
}

module.exports = { Providers };
