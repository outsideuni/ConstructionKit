'use strict';
const { app, BrowserWindow, ClipboardItem, Menu, clipboard, dialog, ipcMain, net, safeStorage, session, shell } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn, execFile } = require('node:child_process');
const { Store } = require('./store');
const rules = require('./rules');
const claude = require('./claude');
const llm = require('./llm');
const { Providers } = require('./providers');
const launch = require('./launch');
const build = require('./build');
const preview = require('./preview');
const update = require('./update');

const NAME = 'Construction Kit';
const HOME = (!app.isPackaged && process.env.CONSTRUCTION_KIT_HOME) || os.homedir();
const ROOT = path.join(HOME, rules.ROOT);
/* In a test home the PowerShell helpers should work there too, not in the real user folder. */
const HELPER_ENV = HOME === os.homedir() ? process.env : { ...process.env, USERPROFILE: HOME };
const DATA = path.join(ROOT, 'data');
const PAGE = path.join(__dirname, '..', 'app', 'index.html');
const ICON = path.join(__dirname, '..', 'build', 'icon.png');
const SYS32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const PROGRAM = { 'powershell.exe': path.join(SYS32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), 'curl.exe': path.join(SYS32, 'curl.exe') };

let win = null;
let store = null;
let providers = null;
const running = new Map();
const questions = new Map();
const notify = (name, ...a) => {
  if (win && !win.isDestroyed()) win.webContents.send(name, ...a);
};

/* ---------- Services for the interface ---------- */
const denied = (text = 'EPERM: not allowed') => Object.assign(Error(text), { code: 'EPERM' });

function service(name, fn) {
  ipcMain.handle(name, async (e, ...a) => {
    try {
      if (e.senderFrame !== win?.webContents.mainFrame || !e.senderFrame.url.startsWith(pathToFileURL(PAGE).href)) throw denied();
      return { value: await fn(...a) };
    } catch (f) {
      return { error: { code: f.code || 'failed', text: f.message } };
    }
  });
}

service('store:list', (s) => store.list(s));
service('store:set', (s, id, d) => store.set(s, id, d));
service('store:delete', (s, id) => store.delete(s, id));

service('proc:start', (id, cmd, args, opt) => {
  if (!rules.mayStart(HOME, cmd, args)) throw denied();
  const cwd = opt?.cwd && rules.mayWrite(HOME, opt.cwd) ? opt.cwd : os.tmpdir();
  const visible = /Gemini\.exe$/i.test(cmd);
  const p = spawn(PROGRAM[cmd] || cmd, args, { cwd, env: cmd === 'powershell.exe' ? HELPER_ENV : process.env, windowsHide: !visible, detached: visible });
  if (visible) p.unref();
  const important = /install\.ps1$|test-lab\.ps1$/.test(args[4] || '') && !args.includes('status');
  running.set(id, { p, important });
  p.stdout.setEncoding('utf8');
  p.stderr.setEncoding('utf8');
  p.stdout.on('data', (d) => notify('proc:event', id, 'stdout', d));
  p.stderr.on('data', (d) => notify('proc:event', id, 'stderr', d));
  p.stdin.on('error', () => {});
  p.on('error', (e) => {
    running.delete(id);
    notify('proc:event', id, 'error', `${e.code}: ${e.message}`);
  });
  p.on('close', (code) => {
    running.delete(id);
    notify('proc:event', id, 'close', code);
  });
});
service('proc:stdin', (id, text, end) => {
  const p = running.get(id)?.p;
  if (!p) return;
  if (text) p.stdin.write(String(text), 'utf8');
  if (end) p.stdin.end();
});
/* Stop it with all child processes, otherwise a download would keep running, for example. */
const stop = (p) => p.pid && execFile(path.join(SYS32, 'taskkill.exe'), ['/pid', String(p.pid), '/T', '/F'], () => {});
service('proc:kill', (id) => {
  const l = running.get(id);
  if (l) stop(l.p);
});

const allow = (ok) => {
  if (!ok) throw denied();
};
service('fs:mkdir', (d) => {
  allow(rules.mayWrite(HOME, d));
  fs.mkdirSync(d, { recursive: true });
});
service('fs:write', (f, d) => {
  allow(rules.mayWrite(HOME, f));
  fs.writeFileSync(f, typeof d === 'string' ? d : Buffer.from(d));
});
service('fs:rm', (f) => {
  allow(rules.mayDelete(HOME, f));
  fs.rmSync(f, { force: true });
});
service('fs:readdir', (d) => {
  allow(rules.mayRead(HOME, d));
  return fs.readdirSync(d).map((name) => ({ name }));
});

service('fs:read', (f) => {
  allow(rules.mayPreview(HOME, f));
  return fs.readFileSync(f, 'utf8');
});

/* Launch, build, preview */
service('tool:startable', () => launch.startable(HOME, store.collection('tools')));
service('tool:start', async (id) => {
  const f = launch.find(HOME, id, store.collection('tools').get(id));
  if (!f) throw Error('nothing to start');
  const reason = await shell.openPath(f);
  if (reason) throw Error(reason);
});
service('build:start', async (o) => {
  const folder = build.prepare(HOME, o || {});
  const text = 'Read the file BRIEF.md in this folder and follow it. Reply in the language I write in.';
  const result = { folder: path.basename(folder), where: 'app' };
  if (app.getApplicationNameForProtocol('claude://')) await shell.openExternal(build.link(folder, text));
  else {
    claude.startIn(folder, text);
    result.where = 'window';
  }
  return result;
});
service('preview:open', (f, o) => {
  allow(rules.mayPreview(HOME, f) && fs.existsSync(f));
  const clamp = (n, fallback) => (Number.isFinite(n) ? Math.min(2400, Math.max(240, Math.round(n))) : fallback);
  preview.open(f, { width: clamp(o?.width, 1000), height: clamp(o?.height, 700), title: String(o?.title || NAME).slice(0, 120), icon: ICON });
});

service('os:home', () => HOME);
let pcText = null;
service('os:pc', () => (pcText ??= describePc()));
function describePc() {
  const cpu = (os.cpus()[0]?.model || 'unknown processor').replace(/\s+with .*$/i, '').replace(/\((R|TM)\)/gi, '').trim();
  const base = `${os.version().replace(/ (Pro|Home|Enterprise).*$/, '')}, ${cpu}, ${Math.round(os.totalmem() / 2 ** 30)} GB RAM`;
  return new Promise((ok) => {
    execFile(PROGRAM['powershell.exe'], ['-NoProfile', '-Command', '(Get-CimInstance Win32_VideoController).Name'], { timeout: 20000, windowsHide: true }, (e, out) => {
      const card = rules.graphicsCard(String(out || '').split(/\r?\n/));
      ok(base + (e ? '' : card ? `, graphics card ${card}` : ', no dedicated graphics card'));
    });
  });
}

service('shell:show', (f) => {
  allow(rules.mayShow(HOME, f));
  shell.showItemInFolder(path.resolve(f));
});
const open = (u) => /^https:\/\//.test(u) && shell.openExternal(u);
service('shell:open', (u) => {
  allow(open(u));
});
service('clip:image', (d) => clipboard.write([new ClipboardItem({ 'image/png': new Blob([d], { type: 'image/png' }) })]));
service('clip:text', (t) => clipboard.writeText(String(t)));

service('claude:ask', async (id, text, opt) => {
  const c = new AbortController();
  questions.set(id, c);
  const cwd = path.join(ROOT, 'chat');
  fs.mkdirSync(cwd, { recursive: true });
  try {
    return await claude.ask(String(text), { model: opt?.model, effort: opt?.effort, system: claude.SYSTEM, cwd, signal: c.signal, onText: (t) => notify('claude:text', id, t) });
  } finally {
    questions.delete(id);
  }
});
service('claude:stop', (id) => questions.get(id)?.abort());
service('claude:login', () => claude.signIn());
service('claude:status', () => claude.isSignedIn());

/* Your own models. The interface names a provider and never sees its key. */
const web = (u, o) => net.fetch(u, o);
service('llm:list', () => providers.list());
service('llm:save', (p) => providers.save({ id: p?.id, name: p?.name, url: p?.url, key: p?.key, models: p?.models }));
service('llm:delete', (id) => providers.delete(String(id)));
service('llm:models', async (p) => {
  const saved = p?.id ? await providers.get(String(p.id)) : null;
  const key = typeof p?.key === 'string' && p.key.trim() ? p.key.trim() : saved && llm.sameHost(saved.url, llm.address(p.url)) ? saved.key : '';
  return llm.models(p?.url, key, { fetch: web });
});
service('llm:local', () => llm.findLocal({ fetch: web }));
service('llm:ask', async (id, provider, model, messages) => {
  const p = await providers.get(String(provider));
  if (!p.models.includes(model)) throw Object.assign(Error('no_model'), { code: 'no_model' });
  const c = new AbortController();
  questions.set(id, c);
  try {
    const list = [].concat(messages).slice(0, 40).map((m) => ({ role: m?.role === 'assistant' ? 'assistant' : m?.role === 'system' ? 'system' : 'user', content: String(m?.content ?? '') }));
    return await llm.ask(list, { url: p.url, key: p.key, model, signal: c.signal, fetch: web, onText: (t) => notify('claude:text', id, t) });
  } finally {
    questions.delete(id);
  }
});

/* Context menu: the interface sends labels and gets back the number of the chosen item. */
service('menu:popup', (items) =>
  new Promise((ok) => {
    const template = [].concat(items).slice(0, 40).map((p, i) => {
      if (p === '-') return { type: 'separator' };
      if (['cut', 'copy', 'paste', 'selectAll'].includes(p.role)) return { role: p.role, label: String(p.text) };
      return { label: String(p.text).replace(/&/g, '&&'), enabled: p.enabled !== false, click: () => ok(i) };
    });
    Menu.buildFromTemplate(template).popup({ window: win, callback: () => setTimeout(() => ok(null), 200) });
  }));
service('dialog:confirm', async (text, button) => {
  const r = await dialog.showMessageBox(win, { type: 'question', title: NAME, message: String(text), buttons: [String(button || 'OK'), 'Cancel'], defaultId: 1, cancelId: 1, noLink: true });
  return r.response === 0;
});

/* ---------- Menu bar ---------- */
let ready = false;
const waiting = [];
const command = (b) => (ready ? notify('app:command', b) : waiting.push(b));
service('app:ready', () => {
  ready = true;
  for (const b of waiting.splice(0)) command(b);
});

const BACKUP_FILE = [{ name: 'Construction Kit backup', extensions: ['json'] }];
async function saveBackup() {
  const date = new Date().toLocaleDateString('sv-SE');
  const r = await dialog.showSaveDialog(win, { title: 'Save backup', defaultPath: path.join(app.getPath('documents'), `Construction Kit backup ${date}.json`), filters: BACKUP_FILE });
  if (r.canceled || !r.filePath) return;
  try {
    fs.writeFileSync(r.filePath, JSON.stringify(store.export(), null, 1), 'utf8');
    shell.showItemInFolder(r.filePath);
  } catch (e) {
    dialog.showErrorBox(NAME, 'The backup could not be saved.\n\n' + e.message);
  }
}
async function restore() {
  const r = await dialog.showOpenDialog(win, { title: 'Load backup', filters: BACKUP_FILE, properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return;
  try {
    const backup = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8').replace(/^\uFEFF/, ''));
    const w = await dialog.showMessageBox(win, {
      type: 'question', title: NAME, noLink: true, defaultId: 0, cancelId: 2,
      message: 'What should happen to entries that already exist here?',
      detail: 'New entries from the backup are added in any case. Nothing is deleted.',
      buttons: ['Keep them as they are here', 'Replace them with the backup', 'Cancel'],
    });
    if (w.response === 2) return;
    const e = store.import(backup, { overwrite: w.response === 1 });
    for (const s of store.data.keys()) notify('store:changed', s);
    dialog.showMessageBox(win, { type: 'info', title: NAME, message: `Done: ${e.added} new, ${e.replaced} replaced, ${e.unchanged} unchanged.` });
  } catch (e) {
    dialog.showErrorBox(NAME, 'This file could not be loaded.\n\n' + e.message);
  }
}

function menuBar() {
  const b = (label, name, accelerator) => ({ label, accelerator, click: () => command(name) });
  const r = (label, role, accelerator) => ({ label, role, accelerator, registerAccelerator: false });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: '&File', submenu: [
      b('New project', 'new', 'Ctrl+N'), b('Add tool …', 'tool', 'Ctrl+T'), b('Your own AI models …', 'models'), { type: 'separator' },
      { label: 'Save backup …', click: saveBackup }, { label: 'Load backup …', click: restore },
      { label: 'Open the folder with my data', click: () => shell.openPath(DATA) }, { type: 'separator' },
      { label: 'Quit', role: 'quit', accelerator: 'Alt+F4', registerAccelerator: false }] },
    { label: '&Edit', submenu: [
      { label: 'Undo', accelerator: 'Ctrl+Z', registerAccelerator: false, click: () => command('undo') }, { type: 'separator' },
      r('Cut', 'cut', 'Ctrl+X'), r('Copy', 'copy', 'Ctrl+C'), r('Paste', 'paste', 'Ctrl+V'), r('Select all', 'selectAll', 'Ctrl+A')] },
    { label: '&Go to', submenu: [
      b('Whiteboard', 'board', 'Ctrl+1'), b('Draw app sketch', 'draw', 'Ctrl+2'), b('Finds', 'finds', 'Ctrl+3'), b('Memory', 'mem', 'Ctrl+4'), b('Test lab', 'lab', 'Ctrl+5'),
      { type: 'separator' }, b('Search tools', 'search', 'Ctrl+F')] },
    { label: '&View', submenu: [
      { label: 'Larger text', role: 'zoomIn', accelerator: 'Ctrl+Plus' }, { label: 'Smaller text', role: 'zoomOut', accelerator: 'Ctrl+-' }, { label: 'Normal size', role: 'resetZoom', accelerator: 'Ctrl+0' },
      { type: 'separator' }, { label: 'Full screen', role: 'togglefullscreen', accelerator: 'F11' }, { label: 'Developer tools', role: 'toggleDevTools', accelerator: 'F12' }] },
    { label: '&Help', submenu: [
      { label: 'Load examples', click: loadExamples }, { label: 'Check for updates', click: () => findUpdate(true) }, { type: 'separator' },
      { label: `Version ${app.getVersion()} · © Unimotions`, enabled: false }] },
  ]));
}

/* ---------- Examples, updates ---------- */
/* Two example projects and the first tools. Existing entries stay as they are. */
function addExamples() {
  const backup = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples.json'), 'utf8'));
  let n = Date.now();
  for (const s of ['tools', 'projects', 'drafts']) for (const d of Object.values(backup.data[s] || {})) d.at = n++;
  return store.import(backup);
}
function loadExamples() {
  const e = addExamples();
  for (const s of store.data.keys()) notify('store:changed', s);
  dialog.showMessageBox(win, { type: 'info', title: NAME, message: e.added ? 'The examples are here. You will find them on the left under Projects.' : 'The examples are all here already.' });
}

let found = null;
async function findUpdate(manual) {
  const say = (message, detail) => manual && win && dialog.showMessageBox(win, { type: 'info', title: NAME, message, detail });
  try {
    found = await update.check(app.getVersion(), { get: (u, o) => net.fetch(u, o) });
    if (found) notify('app:update', found.version);
    if (!found) say(`You have the latest version (${app.getVersion()}).`);
    else if (manual && (await dialog.showMessageBox(win, { type: 'info', title: NAME, message: `Version ${found.version} is available.`, buttons: ['Go to download', 'Later'], defaultId: 0, cancelId: 1, noLink: true })).response === 0) open(found.url);
  } catch (e) {
    if (e.code === 'no-address') say('This version does not know an address for updates yet.', 'The address is filled in when the app is built from a GitHub repo.');
    else say('GitHub cannot be reached right now.', 'Please try again later.');
  }
}
service('update:open', () => {
  if (found) open(found.url);
});

/* ---------- Window ---------- */
const busy = () => [...running.values()].some((l) => l.important);
const sizeFile = path.join(app.getPath('userData'), 'window.json');
function lastSize() {
  try {
    const g = JSON.parse(fs.readFileSync(sizeFile, 'utf8'));
    const { screen } = require('electron');
    const a = screen.getDisplayMatching(g).workArea;
    const fits = g.x < a.x + a.width - 100 && g.x + g.width > a.x + 100 && g.y >= a.y - 10 && g.y < a.y + a.height - 100;
    return { width: g.width, height: g.height, ...(fits ? { x: g.x, y: g.y } : {}), maximized: g.maximized };
  } catch {
    return { width: 1440, height: 900, maximized: true };
  }
}

function openWindow() {
  const { maximized, ...g } = lastSize();
  win = new BrowserWindow({
    ...g, minWidth: 760, minHeight: 560, title: NAME, icon: ICON, show: false, backgroundColor: '#e3f4f8',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  const w = win.webContents;
  w.setWindowOpenHandler(({ url }) => {
    open(url);
    return { action: 'deny' };
  });
  w.on('will-navigate', (e) => e.preventDefault());
  /* Right-click in text fields and on selected text. Everything else brings its own menu from app.js. */
  w.on('context-menu', (_e, p) => {
    const l = p.dictionarySuggestions.slice(0, 5).map((s) => ({ label: s, click: () => w.replaceMisspelling(s) }));
    if (l.length) l.push({ type: 'separator' });
    if (p.isEditable) l.push({ label: 'Cut', role: 'cut', enabled: p.editFlags.canCut });
    if (p.isEditable || p.selectionText) l.push({ label: 'Copy', role: 'copy', enabled: p.editFlags.canCopy });
    if (p.isEditable) l.push({ label: 'Paste', role: 'paste', enabled: p.editFlags.canPaste }, { type: 'separator' }, { label: 'Select all', role: 'selectAll' });
    if (/^https:/.test(p.linkURL)) l.push({ label: 'Open link in browser', click: () => open(p.linkURL) }, { label: 'Copy link', click: () => clipboard.writeText(p.linkURL) });
    if (l.length) Menu.buildFromTemplate(l).popup({ window: win });
  });
  win.once('ready-to-show', () => {
    if (maximized) win.maximize();
    win.show();
  });
  /* Finds can also come from outside: read them again when the window gets focus. */
  win.on('focus', () => {
    if (store.reload('finds')) notify('store:changed', 'finds');
  });
  win.on('close', (e) => {
    if (busy()) {
      const r = dialog.showMessageBoxSync(win, { type: 'warning', title: NAME, noLink: true, defaultId: 0, cancelId: 0, message: 'Something is still being installed or checked.', detail: 'If you close now, it will be cancelled.', buttons: ['Keep open', 'Close anyway'] });
      if (r === 0) return e.preventDefault();
    }
    try {
      fs.writeFileSync(sizeFile, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
    } catch {}
  });
  win.on('closed', () => {
    win = null;
    preview.closeAll();
    for (const { p } of running.values()) if (!p.spawnfile.endsWith('Gemini.exe')) stop(p);
    for (const c of questions.values()) c.abort();
  });
  w.on('did-start-loading', () => (ready = false));
  w.on('did-finish-load', () => found && notify('app:update', found.version));
  win.loadFile(PAGE);
}

/* Put the helpers for installing and the test lab in place, matching this version. */
function installHelpers() {
  const from = app.isPackaged ? path.join(process.resourcesPath, 'helpers') : path.join(__dirname, '..', 'helpers');
  const to = path.join(ROOT, 'helpers');
  fs.mkdirSync(to, { recursive: true });
  for (const f of rules.SCRIPTS) {
    const fresh = fs.readFileSync(path.join(from, f));
    const target = path.join(to, f);
    if (!fs.existsSync(target) || !fs.readFileSync(target).equals(fresh)) fs.writeFileSync(target, fresh);
  }
}

app.setAppUserModelId('app.unimotions.constructionkit' + (HOME === os.homedir() ? '' : '.test'));
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_w, permission, ok) => ok(permission === 'clipboard-sanitized-write'));
    try {
      store = new Store(DATA);
      providers = new Providers(path.join(app.getPath('userData'), 'providers.json'), {
        lock: async (t) => {
          if (!(await safeStorage.isAsyncEncryptionAvailable())) throw Object.assign(Error('This PC cannot store the key safely.'), { code: 'no_lock' });
          return (await safeStorage.encryptStringAsync(t)).toString('base64');
        },
        unlock: async (t) => (await safeStorage.decryptStringAsync(Buffer.from(t, 'base64'))).result,
      });
      const marker = path.join(DATA, 'initialized');
      const hasData = [...store.data.values()].some((m) => m.size) || store.broken.length > 0;
      installHelpers();
      /* Only on the very first start. Whoever deletes everything does not get the examples back unasked. */
      if (!hasData && !fs.existsSync(marker)) addExamples();
      if (!fs.existsSync(marker)) fs.writeFileSync(marker, '');
    } catch (e) {
      dialog.showErrorBox(NAME, 'The folder for your data could not be opened:\n' + DATA + '\n\n' + e.message);
      return app.quit();
    }
    if (store.broken.length)
      dialog.showMessageBox({ type: 'warning', title: NAME, message: 'Part of your data cannot be read and is skipped.', detail: store.broken.slice(0, 10).join('\n') });
    menuBar();
    openWindow();
    if (!process.env.CONSTRUCTION_KIT_HOME) {
      setTimeout(findUpdate, 5000);
      setInterval(findUpdate, 24 * 3600e3);
    }
  });
}
