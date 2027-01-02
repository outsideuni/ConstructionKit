'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { Store } = require('../src/store');
const rules = require('../src/rules');
const claude = require('../src/claude');
const update = require('../src/update');
const launch = require('../src/launch');
const build = require('../src/build');

const newFolder = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'construction-kit-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};

test('Store: write, open again, delete', (t) => {
  const d = newFolder(t);
  const s = new Store(d);
  s.set('projects', 'a1', { name: 'Size “A” → ✓' });
  assert.equal(new Store(d).list('projects')[0].data.name, 'Size “A” → ✓');
  s.delete('projects', 'a1');
  assert.equal(new Store(d).list('projects').length, 0);
});

test('Store: accepts no foreign paths and no unknown collections', (t) => {
  const s = new Store(newFolder(t));
  assert.throws(() => s.set('projects', '../x', {}));
  assert.throws(() => s.set('other', 'x', {}));
  assert.throws(() => s.set('projects', 'x', 'text'));
});

test('Store: a broken file does not affect the others', (t) => {
  const d = newFolder(t);
  new Store(d).set('tools', 'good', { name: 'good' });
  fs.writeFileSync(path.join(d, 'tools', 'broken.json'), '{"na');
  const s = new Store(d);
  assert.deepEqual(s.list('tools').map((x) => x.id), ['good']);
  assert.equal(s.broken.length, 1);
});

test('Store: finds added from outside are noticed', (t) => {
  const d = newFolder(t);
  const s = new Store(d);
  assert.equal(s.reload('finds'), false);
  fs.writeFileSync(path.join(d, 'finds', 'new.json'), '\uFEFF{"name":"New"}');
  assert.equal(s.reload('finds'), true);
  assert.equal(s.list('finds')[0].data.name, 'New');
});

test('Backup: there and back without losing anything', (t) => {
  const a = new Store(newFolder(t));
  a.set('tools', 'x', { name: 'old' });
  a.set('memory', 'm', { text: 'remember' });
  const backup = JSON.parse(JSON.stringify(a.export()));
  const b = new Store(newFolder(t));
  b.set('tools', 'x', { name: 'here' });
  assert.deepEqual(b.import(backup), { added: 1, replaced: 0, unchanged: 1 });
  assert.equal(b.collection('tools').get('x').name, 'here');
  assert.deepEqual(b.import(backup, { overwrite: true }), { added: 0, replaced: 2, unchanged: 0 });
  assert.equal(b.collection('tools').get('x').name, 'old');
  assert.throws(() => b.import({ foo: 1 }));
});

test('Rules: only known programs may start', () => {
  const h = 'C:\\Users\\test';
  const ps = (f) => ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f, '-Action', 'status'];
  const ok = (c, a) => rules.mayStart(h, c, a);
  assert.ok(ok('powershell.exe', ps(h + '\\Construction Kit\\helpers\\test-lab.ps1')));
  assert.ok(!ok('powershell.exe', ps(h + '\\Downloads\\test-lab.ps1')));
  assert.ok(!ok('powershell.exe', ps(h + '\\Construction Kit\\helpers\\..\\evil.ps1')));
  assert.ok(!ok('powershell.exe', ['-Command', 'dir']));
  assert.ok(ok('curl.exe', ['-sSL', '--fail', '--proto', '=https', '-m', '25', 'https://example.com']));
  assert.ok(ok('curl.exe', ['-sS', '--fail', '--compressed', '--proto', '=https', '-m', '40', 'https://example.com']));
  assert.ok(!ok('curl.exe', ['-o', 'C:\\x.exe', 'https://example.com']));
  assert.ok(!ok('curl.exe', ['-sS', 'file:///C:/x']));
  assert.ok(!ok('cmd.exe', ['/c', 'dir']));
  const codex = h + '\\AppData\\Local\\Microsoft\\WinGet\\Packages\\OpenAI.Codex_x\\codex.exe';
  assert.ok(ok(codex, ['login']));
  assert.ok(ok(codex, ['exec', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--sandbox', 'read-only', '-']));
  assert.ok(!ok(codex, ['exec', '--sandbox', 'danger-full-access', '-']));
});

test('Rules: files only in the app\'s own folders', () => {
  const h = 'C:\\Users\\test';
  assert.ok(rules.mayWrite(h, h + '\\Construction Kit\\sketches\\App\\Page.png'));
  assert.ok(!rules.mayWrite(h, h + '\\Construction Kit\\sketches\\..\\helpers\\install.ps1'));
  assert.ok(rules.mayDelete(h, h + '\\Construction Kit\\chat\\question-abc.txt'));
  assert.ok(!rules.mayDelete(h, h + '\\Construction Kit\\chat'));
  assert.ok(!rules.mayShow(h, 'C:\\Windows'));
});

test('Rules: previews are only HTML files from the sketches folder', () => {
  const h = 'C:\\Users\\x';
  assert.ok(rules.mayPreview(h, h + '\\Construction Kit\\sketches\\a\\Preview.html'));
  assert.ok(!rules.mayPreview(h, h + '\\Construction Kit\\sketches\\..\\data\\x.html'));
  assert.ok(!rules.mayPreview(h, h + '\\Construction Kit\\sketches\\a\\x.png'));
});

function fakeProcess(lines, code = 0) {
  return () => {
    const p = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: () => p.emit('close', 1) });
    setImmediate(() => {
      for (const l of lines) p.stdout.write(JSON.stringify(l) + '\n');
      p.stdout.end();
      p.stdout.on('end', () => p.emit('close', code));
    });
    return p;
  };
}

test('Claude: reads answer, progress and model', async () => {
  const live = [];
  const r = await claude.ask('Hello', {
    exe: 'x', onText: (t) => live.push(t),
    start: fakeProcess([
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Go' } } },
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'od' } } },
      { type: 'assistant', message: { model: 'claude-x' } },
      { type: 'result', is_error: false, result: 'Good morning' },
    ]),
  });
  assert.deepEqual(r, { text: 'Good morning', model: 'claude-x' });
  assert.deepEqual(live, ['Go', 'Good']);
});

test('Claude: errors get a clear reason', async () => {
  const fail = (result) => claude.ask('x', { exe: 'x', start: fakeProcess([{ type: 'result', is_error: true, result }], 1) });
  await assert.rejects(fail('Not logged in · Please run /login'), { code: 'session_expired' });
  await assert.rejects(fail("You've hit your session limit"), { code: 'rate_limited' });
  await assert.rejects(fail('broken'), { code: 'failed' });
  await assert.rejects(claude.ask('x', { exe: null }), { code: 'none' });
});

test('Updates: notices newer versions and stays quiet otherwise', async () => {
  assert.ok(update.isNewer('v1.10.0', '1.9.9'));
  assert.ok(!update.isNewer('1.1.0', '1.1.0'));
  assert.ok(!update.isNewer('nonsense', '1.0.0'));
  const get = (status, j) => async () => ({ status, ok: status === 200, json: async () => j });
  const r = await update.check('1.0.0', { repo: 'a/b', get: get(200, { tag_name: 'v1.2.0' }) });
  assert.deepEqual(r, { version: '1.2.0', url: 'https://github.com/a/b/releases/tag/v1.2.0' });
  assert.equal(await update.check('1.2.0', { repo: 'a/b', get: get(200, { tag_name: 'v1.2.0' }) }), null);
  assert.equal(await update.check('1.0.0', { repo: 'a/b', get: get(404) }), null);
  await assert.rejects(update.check('1.0.0', { repo: 'a/b', get: get(500) }));
  await assert.rejects(update.check('1.0.0', { repo: null }), { code: 'no-address' });
});

test('Launch: finds only real programs of installed tools', (t) => {
  const h = newFolder(t);
  const b = path.join(h, 'Construction Kit');
  const file = (...p) => (fs.mkdirSync(path.dirname(path.join(b, ...p)), { recursive: true }), fs.writeFileSync(path.join(b, ...p), ''), path.join(b, ...p));
  const cmd = file('start', 'demucs.cmd');
  const exe = file('tools', 'odin', 'src', 'Odin.exe');
  file('tools', 'odin', 'src', 'Uninstall Odin.exe');
  assert.equal(launch.find(h, 'demucs', { installed: true, name: 'Demucs' }, []), cmd);
  assert.equal(launch.find(h, 'demucs', { name: 'Demucs' }, []), null);
  assert.equal(launch.find(h, '..\\start\\demucs', { installed: true, name: 'Demucs' }, []), null);
  assert.equal(launch.find(h, 'odin', { installed: true, name: 'Odin', inst: { type: 'file', path: path.join(b, 'tools', 'odin') } }, []), exe);
  assert.equal(launch.find(h, 'x', { installed: true, name: 'cmd', inst: { type: 'file', path: 'C:\\Windows\\System32' } }, []), null);
  assert.equal(launch.find(h, 'ffmpeg', { installed: true, name: 'FFmpeg' }, ['C:\\m\\FFmpeg.lnk']), null);
  assert.equal(launch.bestMatch('Surge XT', ['C:\\m\\Uninstall Surge XT.lnk', 'C:\\m\\Surge XT 1.3.lnk']), 'C:\\m\\Surge XT 1.3.lnk');
});

test('Build: separate folder, brief and pictures, never another folder', (t) => {
  const h = newFolder(t);
  const picture = path.join(h, 'Construction Kit', 'sketches', 'a', 'Page.png');
  fs.mkdirSync(path.dirname(picture), { recursive: true });
  fs.writeFileSync(picture, 'x');
  const secret = path.join(h, 'secret.png');
  fs.writeFileSync(secret, 'x');
  const d = build.prepare(h, { name: '..\\My: Thing?', brief: 'Look at ' + picture, files: [picture, secret] });
  assert.equal(d, path.join(h, 'Construction Kit', 'projects', 'My Thing'));
  assert.equal(fs.readFileSync(path.join(d, 'BRIEF.md'), 'utf8'), 'Look at sketch\\Page.png');
  assert.deepEqual(fs.readdirSync(path.join(d, 'sketch')), ['Page.png']);
  assert.equal(build.prepare(h, { name: 'New', folder: 'My Thing', brief: '' }), d);
  assert.equal(path.basename(build.prepare(h, { name: 'My Thing', brief: '' })), 'My Thing 2');
  assert.equal(path.dirname(build.prepare(h, { name: 'a', folder: '..\\..', brief: '' })), build.projectsDir(h));
  assert.equal(build.folderName('CON'), 'Project');
  assert.equal(new URL(build.link('C:\\a & b', 'x&y')).searchParams.get('folder'), 'C:\\a & b');
});

test('Examples: complete and valid', (t) => {
  const p = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples.json'), 'utf8'));
  assert.deepEqual(new Store(newFolder(t)).import(p), { added: 17, replaced: 0, unchanged: 0 });
  for (const pr of Object.values(p.data.projects)) {
    const ids = pr.nodes.map((n) => n.id);
    assert.ok(pr.edges.every((e) => ids.includes(e.a) && ids.includes(e.b)));
    assert.ok(pr.nodes.every((n) => n.type === 'note' || p.data.tools[n.tool]));
  }
  for (const d of Object.values(p.data.drafts)) assert.ok(p.data.projects[d.pid] && JSON.parse(d.items).length);
});

test('Interface: every element and category in the examples is known to the app', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app', 'app.js'), 'utf8');
  const p = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples.json'), 'utf8'));
  const kinds = new Set(Object.values(p.data.tools).map((t) => t.kind));
  const elements = new Set(Object.values(p.data.drafts).flatMap((d) => JSON.parse(d.items)).filter((o) => o.t === 'ui').map((o) => o.k));
  const icons = app.slice(app.indexOf('const ICON='), app.indexOf('const icon='));
  const kit = app.slice(app.indexOf('const KIT='), app.indexOf('const cv='));
  for (const k of kinds) assert.match(icons, new RegExp(`\\b${k}'?:`), k);
  for (const k of elements) {
    assert.match(kit, new RegExp(`\\b${k}:`), k);
    assert.ok(app.includes(`o.k==='${k}'`), k);
  }
});

test('Graphics card: a dedicated card is found, built-in graphics are not', () => {
  const { graphicsCard } = rules;
  for (const n of ['NVIDIA GeForce RTX 4070', 'NVIDIA GeForce GT 1030', 'NVIDIA T600 Laptop GPU', 'AMD Radeon RX 7800 XT', 'AMD Radeon RX Vega', 'Intel(R) Arc(TM) A770 Graphics']) assert.ok(graphicsCard(['Intel(R) UHD Graphics 770', n, '']), n);
  for (const n of ['AMD Radeon(TM) Graphics', 'AMD Radeon(TM) RX Vega 11 Graphics', 'AMD Radeon 780M Graphics', 'Intel(R) Iris(R) Xe Graphics', 'Intel(R) Arc(TM) Graphics', 'Microsoft Basic Display Adapter']) assert.equal(graphicsCard([n, '']), null, n);
});

/* ---------- Your own models ---------- */
const http = require('node:http');
const llm = require('../src/llm');
const { Providers } = require('../src/providers');

/* A small provider on this PC: answers like Google (model names with "models/") */
async function provider(t, answer) {
  const seen = [];
  const s = http.createServer((q, r) => {
    let body = '';
    q.on('data', (d) => (body += d));
    q.on('end', () => {
      seen.push({ url: q.url, key: q.headers.authorization, body: body && JSON.parse(body) });
      answer(q, r, seen.at(-1));
    });
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => s.close());
  return { url: `http://127.0.0.1:${s.address().port}/v1`, seen };
}
const stream = (r, parts) => {
  r.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const p of parts) r.write('data: ' + JSON.stringify(p) + '\n\n');
  r.end('data: [DONE]\n\n');
};

test('Own models: the address must be https, http only on this PC', () => {
  assert.equal(llm.address(' https://openrouter.ai/api/v1/ '), 'https://openrouter.ai/api/v1');
  assert.equal(llm.address('http://127.0.0.1:1234/v1'), 'http://127.0.0.1:1234/v1');
  for (const u of ['http://example.com/v1', 'file:///c:/x', 'https://user:pw@example.com', 'https://example.com/v1?key=1', 'nonsense', ''])
    assert.throws(() => llm.address(u), { code: 'bad_address' }, u);
});

test('Own models: reads the model list, also in Google form', async (t) => {
  const p = await provider(t, (_q, r) => r.end(JSON.stringify({ data: [{ id: 'models/gemini-b' }, { id: 'a/model:free' }, { id: 'models/gemini-b' }, { id: 'bad name' }] })));
  assert.deepEqual(await llm.models(p.url, 'KEY'), ['a/model:free', 'gemini-b']);
  assert.equal(p.seen[0].url, '/v1/models');
  assert.equal(p.seen[0].key, 'Bearer KEY');
});

test('Own models: says clearly what went wrong', async (t) => {
  const codes = { 401: 'bad_key', 403: 'bad_key', 404: 'no_address', 429: 'rate_limited', 402: 'no_credit', 500: 'failed' };
  const p = await provider(t, (q, r) => {
    r.statusCode = +q.url.split('/')[1];
    r.end(JSON.stringify({ error: { message: 'because' } }));
  });
  for (const [status, code] of Object.entries(codes)) await assert.rejects(llm.models(p.url.replace('/v1', '/' + status), 'k'), { code }, status);
  assert.equal(llm.classify(400, '[{"error":{"message":"API key not valid."}}]').code, 'bad_key');
  await assert.rejects(llm.models('http://127.0.0.1:9/v1', ''), { code: 'offline' });
});

test('Own models: the answer arrives piece by piece', async (t) => {
  const p = await provider(t, (_q, r) => stream(r, [{ model: 'models/m1', choices: [{ delta: { role: 'assistant' } }] }, { choices: [{ delta: { content: 'Hel' } }] }, { choices: [{ delta: { reasoning_content: 'thinking' } }] }, { choices: [{ delta: { content: 'lo ✓' } }] }]));
  const live = [];
  const r = await llm.ask([{ role: 'user', content: 'Hi' }], { url: p.url, key: 'KEY', model: 'm1', onText: (x) => live.push(x) });
  assert.deepEqual(r, { text: 'Hello ✓', model: 'm1' });
  assert.deepEqual(live, ['Hel', 'Hello ✓']);
  assert.deepEqual(p.seen[0].body, { model: 'm1', messages: [{ role: 'user', content: 'Hi' }], stream: true });
  assert.equal(p.seen[0].url, '/v1/chat/completions');
});

test('Own models: a plain answer without streaming, errors, empty answers and stopping', async (t) => {
  const plain = await provider(t, (_q, r) => r.end(JSON.stringify({ choices: [{ message: { content: 'Whole' } }] })));
  assert.equal((await llm.ask([], { url: plain.url, model: 'm' })).text, 'Whole');
  const limit = await provider(t, (_q, r) => {
    r.statusCode = 429;
    r.end('{"error":{"message":"slow down"}}');
  });
  await assert.rejects(llm.ask([], { url: limit.url, model: 'm' }), { code: 'rate_limited', message: 'slow down' });
  const empty = await provider(t, (_q, r) => stream(r, [{ choices: [{ delta: {} }] }]));
  await assert.rejects(llm.ask([], { url: empty.url, model: 'm' }), { code: 'empty' });
  const late = await provider(t, (_q, r) => stream(r, [{ error: { message: 'quota exceeded' } }]));
  await assert.rejects(llm.ask([], { url: late.url, model: 'm' }), { code: 'rate_limited' });
  await assert.rejects(llm.ask([], { url: plain.url, model: 'bad name' }), { code: 'no_model' });
  const slow = await provider(t, (_q, r) => {
    r.writeHead(200, { 'Content-Type': 'text/event-stream' });
    r.write('data: {"choices":[{"delta":{"content":"a"}}]}\n\n');
    t.after(() => r.end());
  });
  const c = new AbortController();
  await assert.rejects(llm.ask([], { url: slow.url, model: 'm', signal: c.signal, onText: () => c.abort() }), { code: 'cancelled' });
});

test('Own models: finds programs on this PC', async (t) => {
  const p = await provider(t, (_q, r) => r.end('{"data":[{"id":"qwen"}]}'));
  assert.deepEqual(await llm.findLocal({ places: [['Here', p.url], ['Gone', 'http://127.0.0.1:9/v1']] }), [{ name: 'Here', url: p.url, models: ['qwen'] }]);
});

test('Providers: the key is stored locked and never shown', async (t) => {
  const file = path.join(newFolder(t), 'sub', 'providers.json');
  const safe = { lock: async (x) => 'LOCKED' + Buffer.from(x).toString('hex'), unlock: async (x) => Buffer.from(x.slice(6), 'hex').toString() };
  const a = new Providers(file, safe);
  const id = await a.save({ name: ' Router ', url: 'https://openrouter.ai/api/v1/', key: ' sk-secret ', models: ['x/y:free', 'x/y:free', 'bad name'] });
  assert.deepEqual(a.list(), [{ id, name: 'Router', url: 'https://openrouter.ai/api/v1', hasKey: true, models: ['x/y:free'] }]);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('sk-secret'));
  const b = new Providers(file, safe);
  assert.equal((await b.get(id)).key, 'sk-secret');
  await b.save({ id, name: 'Router', url: 'https://openrouter.ai/api/v2', models: ['m'] });
  assert.equal((await b.get(id)).key, 'sk-secret', 'same host keeps the key');
  await b.save({ id, name: 'Router', url: 'https://elsewhere.example/v1', models: ['m'] });
  assert.equal((await b.get(id)).key, '', 'a new host never gets the old key');
  await assert.rejects(b.save({ id: 'zzzz', url: 'https://a.example' }), { code: 'no_provider' });
  await assert.rejects(b.save({ url: 'http://a.example' }), { code: 'bad_address' });
  await assert.rejects(new Providers(file, { lock: null }).save({ url: 'https://a.example', key: 'k' }), { code: 'no_lock' });
  assert.equal((await b.save({ url: 'http://127.0.0.1:1234/v1', models: ['q'] })).length >= 4, true);
  b.delete(id);
  await assert.rejects(b.get(id), { code: 'no_provider' });
});

test('Backup: providers and keys are not part of it', () => {
  assert.ok(!require('../src/store').COLLECTIONS.some((c) => /provider|key|model/i.test(c)));
});

/* ---------- Functions for every AI ---------- */
const agent = require('../app/agent');
const NAMES = ['add_tool', 'create_variant', 'search_tools'];
const one = { name: 'add_tool', input: { name: 'Demucs' } };

test('Functions: the block and its common relatives are understood', () => {
  const forms = [
    'Ok.\n<board>[{"name":"add_tool","input":{"name":"Demucs"}}]</board>',
    'Ok.\n<board>[{"name":"add_tool","input":{"name":"Demucs"}}]',
    'Ok.\n<board>\n```json\n[{"name":"add_tool","input":{"name":"Demucs"},}]\n```\n</board>',
    'Ok.\n<board>[{"name":"add_tool","input":{"name":"Demucs"}]</board>',
    'Ok.\n<board>[{"name":"add_tool","input":{"name":"Demucs"}"</board>',
    'Ok.\n<board>[{"name":"add_tool","input":{"name":"Demucs"</board>',
    'Ok.\n<board>{"name":"add_tool","arguments":"{\\"name\\":\\"Demucs\\"}"}</board>',
    'Ok.\n```json\n{"tool":"add_tool","name":"Demucs"}\n```',
    'Ok.\n<tool_call>{"name":"add_tool","arguments":{"name":"Demucs"}}</tool_call>',
    'Ok.\n{"tool_calls":[{"type":"function","function":{"name":"add_tool","arguments":{"name":"Demucs"}}}]}',
  ];
  for (const f of forms) assert.deepEqual(agent.read(f, NAMES), { text: 'Ok.', calls: [one], broken: false }, f);
});

test('Functions: slips inside long lists are repaired, every call is kept', () => {
  const finds = { name: 'search_tools', input: { finds: [{ a: '1, ]} "x"' }, { b: '2' }] } };
  const start = '<board>[{"name":"search_tools","input":{"finds":[{"a":"1, ]} \\"x\\""},{"b":"2"';
  for (const end of ['}]}"</board>', ']}]}}]</board>', '}]}]}</board>', '}]}</board>', '}]}}}]}</board>']) assert.deepEqual(agent.read(start + end, NAMES), { text: '', calls: [finds], broken: false }, end);
  for (const mid of ['}]}"},', '}]},', ']}},', '}]}]},', '}]}}],']) assert.deepEqual(agent.read(start + mid + '{"name":"add_tool","input":{"name":"Demucs"}}]</board>', NAMES), { text: '', calls: [finds, one], broken: false }, mid);
  const extra = agent.read(start + '}]}], "required": ["finds"]}}]</board>', NAMES);
  assert.deepEqual([extra.broken, extra.calls[0].input], [false, finds.input]);
  for (const end of ['', '}', '}]</boa']) assert.equal(agent.read(start + end, NAMES).broken, true, 'cut off: ' + end);
  assert.equal(agent.read('<board>[{"name":"add_tool","input":{"name":"Demucs"}}] and more</board>', NAMES).broken, true);
});

test('Functions: normal answers stay untouched, broken calls are noticed', () => {
  for (const t of ['Use Demucs [the best one] and {this}.', 'Config:\n```json\n{"name":"my-app","type":"module"}\n```', 'You could add_tool later.', 'Brackets [ never close { here'])
    assert.deepEqual(agent.read(t, NAMES), { text: t, calls: [], broken: false }, t);
  for (const t of ['Ok.\n<board>[{"name":"add_to', 'Ok.\n<board>[{"name":"add_tool","input":{"name":"Dem</board>', 'Ok.\n```json\n{"tool": "add_tool", "name": "Dem', 'Ok.\n<tool_call>\n<function=add_tool>\n<parameter=name>Demucs', 'Ok.\nadd_tool("Demucs")'])
    assert.deepEqual(agent.read(t, NAMES), { text: 'Ok.', calls: [], broken: true }, t);
  assert.deepEqual(agent.read('Ok.\n<board>[]</board>', NAMES), { text: 'Ok.', calls: [], broken: false });
  assert.equal(agent.visible('Hello\n<boa'), 'Hello\n');
  assert.equal(agent.visible('Hello\n{ "tool"'), 'Hello');
  assert.equal(agent.visible('Hello [a] {b}'), 'Hello [a] {b}');
});

/* Plays back answers and remembers what was asked */
const play = (...answers) => {
  const asked = [];
  return { asked, ask: async (t) => (asked.push(t), { text: answers[Math.min(asked.length, answers.length) - 1], model: 'm' }) };
};
const block = (...calls) => `<board>${JSON.stringify(calls)}</board>`;

test('Functions: results come back, mistakes are corrected once, nothing runs twice', async () => {
  const ran = [];
  const tools = [
    { name: 'add_tool', description: '', inputSchema: {}, execute: (i) => { if (i.name === 'Nope') throw Error('Not there: Nope'); ran.push(i.name); } },
    { name: 'search_tools', reads: true, description: '', inputSchema: {}, execute: async () => 'HITS: a, b' },
    { name: 'remember', once: true, description: '', inputSchema: {}, execute: () => ran.push('remembered') },
  ];
  const go = (p, more) => agent.run({ ask: p.ask, text: 'Task', talk: ' Talk', tools, ...more });

  let p = play('Plain answer');
  assert.equal((await go(p)).text, 'Plain answer');
  assert.equal(p.asked.length, 1);

  p = play('Searching.' + block({ name: 'search_tools', input: {} }), 'Found a.' + block({ name: 'add_tool', input: { name: 'a' } }, { name: 'remember', input: {} }), 'x' + block());
  let r = await go(p);
  assert.match(p.asked[1], /HITS: a, b/);
  assert.equal(r.text, 'Found a.\n\nNot everything worked: Not possible together with a search');
  assert.deepEqual(ran.splice(0), ['a']);

  p = play('Done.' + block({ name: 'add_tool', input: { name: 'A' } }, { name: 'add_tool', input: { name: 'Nope' } }), block({ name: 'add_tool', input: { name: 'A' } }, { name: 'add_tool', input: { name: 'B' } }));
  r = await go(p);
  assert.equal(r.text, 'Done.');
  assert.deepEqual(ran.splice(0), ['A', 'B']);

  p = play('Done.' + block({ name: 'add_tool', input: { name: 'Nope' } }), block());
  assert.equal((await go(p)).text, 'Done.\n\nNot everything worked: Not there: Nope');
  assert.equal(p.asked.length, 2);

  p = play('{"tool":"add_tool", oops');
  assert.equal((await go(p)).text, agent.UNREADABLE);
  assert.equal(p.asked.length, 2);

  p = play('Again.' + block({ name: 'search_tools', input: {} }), 'Again.' + block({ name: 'search_tools', input: { q: 2 } }), 'Again.' + block({ name: 'search_tools', input: { q: 3 } }));
  await go(p);
  assert.ok(p.asked.length <= 4, 'an AI that only searches comes to an end');
  assert.match(p.asked[2], /no more searches/);

  const search = (q) => block({ name: 'search_tools', input: { q } });
  p = play(search(1), search(2), search(3), 'This is it.');
  assert.equal((await go(p)).text, 'This is it.');
  p = play(search(1), search(1), 'This is it.');
  assert.equal((await go(p)).text, 'This is it.');
  p = play(search(1), search(2), search(3), search(4));
  assert.match((await go(p)).text, /^The search brought nothing/);

  const c = new AbortController();
  await assert.rejects(go({ ask: async () => (c.abort(), { text: block({ name: 'add_tool', input: { name: 'C' } }) }) }, { signal: c.signal }), { code: 'cancelled' });
  assert.deepEqual(ran, []);
});
