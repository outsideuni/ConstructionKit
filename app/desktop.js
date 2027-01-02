/* Provides the services app.js needs: db (storage), sample (Claude) and desktop (programs, files, menus). */
(() => {
  const b = window.bridge;
  if (!b) return;
  const unwrap = (r) => {
    if (r?.error) throw Object.assign(Error(r.error.text || r.error.code), { code: r.error.code });
    return r?.value;
  };
  const call = async (...a) => unwrap(await b.call(...a));
  const newId = () => Math.random().toString(36).slice(2);

  /* Storage */
  const listeners = new Map();
  const notify = async (name) => {
    const docs = (await call('store:list', name)).map(({ id, data }) => ({ id, exists: true, data: () => data }));
    for (const f of listeners.get(name) || []) f({ docs, metadata: { fromCache: false } });
  };
  b.on('store:changed', (name) => notify(name).catch(() => {}));
  const db = {
    doc(path) {
      const [name, id] = path.split('/');
      return { set: (d) => call('store:set', name, id, d), delete: () => call('store:delete', name, id) };
    },
    collection: (name) => ({
      onSnapshot(f, error) {
        listeners.set(name, [...(listeners.get(name) || []), f]);
        notify(name).catch((e) => error?.(e));
      },
    }),
  };

  /* Programs */
  const running = new Map();
  b.on('proc:event', (id, type, value) => {
    const p = running.get(id);
    if (!p) return;
    for (const f of p[type] || []) f(type === 'error' ? Error(value) : value);
    if (type === 'close' || type === 'error') running.delete(id);
  });
  const spawn = (cmd, args, opt = {}) => {
    const id = newId();
    const p = { stdout: [], stderr: [], close: [], error: [] };
    running.set(id, p);
    const started = call('proc:start', id, cmd, args, { cwd: opt.cwd }).catch((e) => {
      for (const f of p.error) f(e);
      running.delete(id);
      throw e;
    });
    started.catch(() => {});
    return {
      stdout: { on: (_, f) => p.stdout.push(f) },
      stderr: { on: (_, f) => p.stderr.push(f) },
      stdin: { write: (t) => started.then(() => call('proc:stdin', id, t, false)), end: () => started.then(() => call('proc:stdin', id, '', true)) },
      on: (type, f) => p[type]?.push(f),
      kill: () => started.then(() => call('proc:kill', id)),
    };
  };

  /* One question to an AI. With functions, agent.js carries out what the AI writes at the end of its answer.
     o.own: one of your own models. o.via(text): another program that answers, such as ChatGPT. Otherwise Claude. */
  const streams = new Map();
  b.on('claude:text', (id, t) => streams.get(id)?.(t));
  const sample = async (input, o = {}) => {
    const turns = Array.isArray(input) ? input : [{ role: 'user', content: input }];
    const talk = turns.length > 1 ? '\n\nCONVERSATION (answer the user\'s last message):\n' + turns.slice(1).map((m) => (m.role === 'user' ? 'User: ' : 'You: ') + m.content).join('\n\n') : '';
    let live = '';
    const ask = async (text, onText) => {
      if (o.signal?.aborted) throw Object.assign(Error('cancelled'), { code: 'cancelled' });
      if (o.via) return { text: await o.via(text), model: o.model };
      const id = newId();
      const stop = () => b.call('claude:stop', id);
      streams.set(id, (t) => onText?.(t));
      o.signal?.addEventListener('abort', stop, { once: true });
      try {
        return o.own ? await call('llm:ask', id, o.own.provider, o.own.model, [{ role: 'user', content: text }]) : await call('claude:ask', id, text, { model: o.model, effort: o.effort });
      } finally {
        streams.delete(id);
        o.signal?.removeEventListener('abort', stop);
      }
    };
    try {
      const r = await window.agent.run({
        ask, text: turns[0].content, talk, tools: o.tools, signal: o.signal,
        onText: (t, isStatus) => {
          live = isStatus ? '' : t;
          o.onText?.({ text: t, delta: '' });
        },
      });
      return { text: r.text, truncated: false, modelApplied: o.own || o.via || r.model?.startsWith(o.model) ? o.model : r.model || o.model };
    } catch (e) {
      if (e.code === 'cancelled' && live) e.text = live;
      throw e;
    }
  };
  sample.limits = async () => ({ tools: true });

  const desktop = {
    childProcess: { spawn },
    fs: {
      mkdir: (d) => call('fs:mkdir', d),
      writeFile: (f, d) => call('fs:write', f, d),
      rm: (f) => call('fs:rm', f),
      readFile: (f) => call('fs:read', f),
      readdir: (d) => call('fs:readdir', d),
    },
    os: { homedir: () => call('os:home'), pc: () => call('os:pc') },
    shell: { showItemInFolder: (f) => call('shell:show', f), openExternal: (u) => call('shell:open', u) },
    clipboard: { writeImage: (d) => call('clip:image', d), writeText: (t) => call('clip:text', t) },
    tools: { startable: () => call('tool:startable'), start: (id) => call('tool:start', id) },
    build: (o) => call('build:start', o),
    preview: (f, o) => call('preview:open', f, o),
    onUpdate: (f) => b.on('app:update', f),
    openUpdate: () => call('update:open'),
    claudeLogin: () => call('claude:login'),
    claudeStatus: () => call('claude:status'),
    /* Your own providers: the key goes in and never comes back out */
    llm: { list: () => call('llm:list'), save: (p) => call('llm:save', p), delete: (id) => call('llm:delete', id), models: (p) => call('llm:models', p), local: () => call('llm:local') },
    confirm: (text, button) => call('dialog:confirm', text, button),
    /* menu([['Text', action, enabled?], '-', …]) opens a native context menu */
    async menu(items) {
      const l = items.filter(Boolean);
      const i = await call('menu:popup', l.map((p) => (p === '-' ? '-' : { text: p[0], enabled: p[2] !== false, role: typeof p[1] === 'string' ? p[1] : undefined })));
      if (typeof l[i]?.[1] === 'function') await l[i][1]();
    },
    onCommand: (f) => {
      b.on('app:command', f);
      call('app:ready').catch(() => {});
    },
  };
  const services = { db, sample, desktop };
  window.claude = { use: async (n) => services[n] || null };
})();
