'use strict';
/* The first start for new users: empty folder, examples, every area opened once.
   Run: npm run test:first-start (CONSTRUCTION_KIT_PICTURES=folder saves screenshots) */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'construction-kit-start-'));
process.env.CONSTRUCTION_KIT_HOME = HOME;
const { app, Menu, dialog } = require('electron');
/* Run at normal speed behind other windows too, otherwise Chromium slows down the timers in the test */
for (const s of ['disable-renderer-backgrounding', 'disable-background-timer-throttling', 'disable-backgrounding-occluded-windows']) app.commandLine.appendSwitch(s);
app.setPath('userData', path.join(HOME, 'profile'));
require('./hidden-windows');
const ROOT = path.join(HOME, 'Construction Kit');
const PICTURES = process.env.CONSTRUCTION_KIT_PICTURES;

let message = '';
dialog.showMessageBox = async (_w, o) => ((message = o.message), { response: 1 });
Object.assign(require('../src/claude'), { isSignedIn: async () => true });
require('../src/main');

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const count = (s) => fs.readdirSync(path.join(ROOT, 'data', s)).filter((f) => f.endsWith('.json')).length;
let passed = 0;
const failed = [];
const check = (name, ok, more = '') => (ok ? passed++ : failed.push(name + ': ' + JSON.stringify(more)));

app.once('browser-window-created', (_e, w) => w.webContents.once('did-finish-load', () => run(w).catch((e) => failed.push('Stopped: ' + e.stack)).finally(() => {
  console.log(`${passed} passed, ${failed.length} failed`);
  for (const s of failed) console.log('FAILED ' + s);
  app.exit(failed.length ? 1 : 0);
})));

async function run(w) {
  const c = w.webContents;
  const js = (t) => c.executeJavaScript(t, true);
  const errors = [];
  c.on('console-message', (e) => /error/i.test(String(e.level)) && !/fonts\.g/.test(e.message) && errors.push(e.message));
  const picture = async (n) => {
    if (!PICTURES) return;
    await wait(300);
    await c.capturePage(); // the first picture may still show the state before
    await wait(150);
    fs.writeFileSync(path.join(PICTURES, n + '.png'), (await c.capturePage()).toPNG());
  };
  /* Everything that can be read: texts, labels and placeholders. Must be plain English without technical leftovers. */
  const readable = () => js(`[document.body.innerText,...[...document.querySelectorAll('[title],[aria-label],[placeholder]')].filter(e=>e.offsetParent).flatMap(e=>[e.title,e.getAttribute('aria-label'),e.placeholder])].filter(Boolean).join('\\n')`);
  const texts = async (where) => {
    const t = await readable();
    const bad = t.split('\n').filter((l) => /[\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f]|undefined|\bnull\b|NaN|\[object/.test(l));
    check('Texts: ' + where, t.length > 50 && !bad.length, bad.slice(0, 8));
  };
  await wait(1800);
  w.setContentSize(1440, 900);
  await wait(400);
  check('Name of the window', w.getTitle() === 'Construction Kit', w.getTitle());
  check('13 tools', count('tools') === 13 && (await js(`document.querySelectorAll('#tools .tool').length`)) === 13, count('tools'));
  check('2 example projects', count('projects') === 2 && (await js(`document.querySelectorAll('#projs [data-p]').length`)) === 2);
  for (const p of ['example-explainer-video', 'example-whiteboard']) {
    await js(`document.querySelector('[data-p=${p}]').click()`);
    await wait(300);
    await js(`document.getElementById('zf').click()`);
    check(p + ' is drawn', (await js(`document.querySelectorAll('#world .node').length`)) >= 7);
    await picture(p);
    await texts(p);
    if (PICTURES) {
      await js(`document.getElementById('cmin').click();document.getElementById('zf').click()`);
      await picture(p + '-large');
      await js(`document.getElementById('cmin').click()`);
    }
  }
  await js(`document.getElementById('gopaint').click()`);
  await wait(500);
  await picture('sketch');
  await texts('app sketch');
  await js(`document.getElementById('dclick').click()`);
  await picture('clickable');
  await texts('make it clickable');
  await js(`document.getElementById('dlg').close();document.getElementById('dbuild').click()`);
  await wait(1200);
  await picture('build');
  await texts('build it');
  const brief = await js(`document.getElementById('b-text').value`);
  check('Brief is complete', brief.includes('Ollama') && brief.includes('GB RAM') && !/undefined|\bNaN\b/.test(brief), brief);
  await js(`document.getElementById('dlg').close();document.getElementById('dback').click()`);
  await js(`document.querySelector('#tools .tool[data-t=surge-xt]').click()`);
  await picture('tool');
  await texts('tool');
  await js(`document.querySelector('[data-a=edit]').click()`);
  await texts('edit tool');
  await js(`document.getElementById('dlg').close();document.getElementById('gaps').click()`);
  await texts('what is missing');
  await js(`document.getElementById('dlg').close()`);
  for (const v of ['compact', 'list', 'cards']) {
    await js(`(()=>{const e=document.getElementById('sview');e.value='${v}';e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await wait(150);
    check('Tool view: ' + v, (await js(`document.getElementById('tools').dataset.v`)) === v);
    await picture('view-' + v);
  }
  for (const b of ['finds', 'mem', 'lab']) {
    c.send('app:command', b);
    await wait(b === 'lab' ? 5000 : 400);
    await picture(b);
    await texts(b);
  }
  const labels = (m) => m.items.flatMap((i) => [i.label, ...(i.submenu ? labels(i.submenu) : [])]);
  const all = labels(Menu.getApplicationMenu()).filter(Boolean);
  check('Menu bar', all.length > 20 && all.includes('&File') && !all.some((l) => /[\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f]/.test(l)), all);
  const entry = (l) => Menu.getApplicationMenu().items.flatMap((i) => i.submenu?.items || []).find((i) => i.label === l);
  entry('Load examples').click();
  await wait(300);
  check('Examples are not added twice', count('tools') === 13 && count('projects') === 2 && /all here/.test(message), message);
  message = '';
  entry('Check for updates').click();
  for (let i = 0; i < 240 && !message; i++) await wait(250);
  check('Updates: clear message', /^(This version|You have|GitHub|Version)/.test(message), message);
  check('Helpers are in place', ['install.ps1', 'test-lab.ps1', 'enable-sandbox.ps1'].every((f) => fs.existsSync(path.join(ROOT, 'helpers', f))));
  check('Only known folders', fs.readdirSync(ROOT).every((f) => ['cache', 'chat', 'data', 'helpers', 'projects', 'sketches', 'start', 'test-lab', 'tools'].includes(f)), fs.readdirSync(ROOT));
  check('No errors in the console', !errors.length, errors);
}
