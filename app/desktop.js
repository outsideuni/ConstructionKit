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

  /* Claude writes changes to the board as a block at the end of its answer. They are carried out here. */
  const streams = new Map();
  b.on('claude:text', (id, t) => streams.get(id)?.(t));
  const OPEN = '<board>';
  const visible = (t) => {
    const i = t.indexOf(OPEN);
    if (i >= 0) return t.slice(0, i).trimEnd();
    for (let n = OPEN.length - 1; n > 0; n--) if (t.endsWith(OPEN.slice(0, n))) return t.slice(0, -n);
    return t;
  };
  const sample = async (input, o = {}) => {
    const tools = o.tools || [];
    let text = typeof input === 'string' ? input : input[0].content;
    if (tools.length)
      text += `\n\nYOUR FUNCTIONS FOR THE BOARD:\n${tools.map((w) => `- ${w.name}: ${w.description} Input: ${JSON.stringify(w.inputSchema)}`).join('\n')}\nIf you want to use a function, first write your answer and then, at the very end, a block in exactly this form, with nothing after it:\n${OPEN}[{"name":"add_tool","input":{"name":"…"}}]</board>\nThe functions run one after the other. Leave the block out if nothing changes. Do not mention the block.`;
    if (Array.isArray(input) && input.length > 1)
      text += '\n\nCONVERSATION (answer the user\'s last message):\n' + input.slice(1).map((m) => (m.role === 'user' ? 'User: ' : 'You: ') + m.content).join('\n\n');
    const id = newId();
    let live = '';
    streams.set(id, (t) => {
      live = visible(t);
      o.onText?.({ text: live, delta: '' });
    });
    const stop = () => b.call('claude:stop', id);
    if (o.signal?.aborted) throw Object.assign(Error('cancelled'), { code: 'cancelled' });
    o.signal?.addEventListener('abort', stop, { once: true });
    try {
      const r = await call('claude:ask', id, text, { model: o.model, effort: o.effort });
      let answer = tools.length ? visible(r.text) : r.text;
      const block = tools.length && r.text.match(/<board>([\s\S]*?)(<\/board>|$)/);
      if (block) {
        const failed = [];
        let calls = [];
        try {
          calls = JSON.parse(block[1].trim());
        } catch {
          failed.push('The change to the board was incomplete.');
        }
        for (const x of [].concat(calls).slice(0, 40)) {
          try {
            const w = tools.find((w) => w.name === x?.name);
            if (!w) throw Error('Unknown function');
            await w.execute(x.input || {});
          } catch (e) {
            failed.push(e.message);
          }
        }
        if (failed.length) answer += `\n\nNot everything worked: ${failed.join('; ')}`;
        answer = answer.trim() || 'Done.';
      }
      return { text: answer, truncated: false, modelApplied: r.model?.startsWith(o.model) ? o.model : r.model || o.model };
    } catch (e) {
      if (e.code === 'cancelled' && live) e.text = live;
      throw e;
    } finally {
      streams.delete(id);
      o.signal?.removeEventListener('abort', stop);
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
