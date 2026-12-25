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
