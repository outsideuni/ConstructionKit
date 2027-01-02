'use strict';
/* Uses the real app in a throwaway folder. Run: npm run test:app
   With CONSTRUCTION_KIT_CLAUDE=1 it checks the chat with the real Claude instead.
   Context menus and questions are intercepted and answered by label. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'construction-kit-app-'));
process.env.CONSTRUCTION_KIT_HOME = HOME;
const { app, BrowserWindow, Menu, dialog, clipboard, shell } = require('electron');
/* Run at normal speed behind other windows too, otherwise Chromium slows down the timers in the test */
for (const s of ['disable-renderer-backgrounding', 'disable-background-timer-throttling', 'disable-backgrounding-occluded-windows']) app.commandLine.appendSwitch(s);
app.setPath('userData', path.join(HOME, 'profile'));
require('./hidden-windows');
const ROOT = path.join(HOME, 'Construction Kit');
const DATA = path.join(ROOT, 'data');
const PICTURES = process.env.CONSTRUCTION_KIT_PICTURES;
/* board or models runs one half, so both can run at the same time */
const PART = process.env.CONSTRUCTION_KIT_PART;
const REAL_CLAUDE = process.env.CONSTRUCTION_KIT_CLAUDE === '1';

const put = (s, id, d) => {
  fs.mkdirSync(path.join(DATA, s), { recursive: true });
  fs.writeFileSync(path.join(DATA, s, id + '.json'), JSON.stringify(d));
};
const read = (s) => Object.fromEntries(fs.readdirSync(path.join(DATA, s)).filter((f) => f.endsWith('.json')).map((f) => [f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(DATA, s, f), 'utf8'))]));
put('tools', 'demucs', { installed: true, name: 'Demucs', kind: 'Music', desc: 'Splits songs into tracks.', in: 'Song', out: 'Tracks', url: 'https://github.com/facebookresearch/demucs', at: 1 });
put('tools', 'whisper', { name: 'Whisper', kind: 'Text', desc: 'Turns speech into text.', in: 'Audio', out: 'Text', url: 'https://github.com/openai/whisper', at: 2 });
put('projects', 'p1', { name: 'Test Project', nodes: [{ id: 'n1', type: 'tool', tool: 'demucs', name: 'Demucs', x: 60, y: 60 }, { id: 'n2', type: 'tool', tool: 'whisper', name: 'Whisper', x: 400, y: 60 }, { id: 'n3', type: 'note', text: 'My note', x: 60, y: 300 }], edges: [{ id: 'e1', a: 'n1', b: 'n2', label: '' }], chat: [], at: 1 });
put('finds', 'find1', { name: 'Find', kind: 'Image', desc: 'A find.', url: 'https://github.com/x/y', fit: 'yes', at: 5 });

const START = path.join(ROOT, 'start');
fs.mkdirSync(START, { recursive: true });
fs.writeFileSync(path.join(START, 'demucs.cmd'), '@echo yes> "%~dp0ran.txt"\r\n@exit\r\n');
/* Nothing may really open outside the app */
const opened = [];
const redirect = async (u) => void opened.push(u);
shell.openExternal = redirect;
app.getApplicationNameForProtocol = () => 'Claude';
Object.assign(require('../src/update'), { check: async () => ({ version: '9.9.9', url: 'https://github.com/x/y/releases/tag/v9.9.9' }) });

let choice = null;
let shown = null;
Menu.prototype.popup = function (o) {
  shown = this.items.filter((i) => i.type !== 'separator').map((i) => i.label);
  const i = this.items.find((x) => x.label === choice);
  choice = null;
  if (i && !i.role) i.click();
  o.callback?.();
};
let response = 0;
dialog.showMessageBox = async () => ({ response });

let asked = '';
/* GitHub and Hugging Face answer from here, so the test needs no internet */
const cp = require('node:child_process');
const realSpawn = cp.spawn;
const searches = [];
let gitHubDown = false;
let hubDown = false;
const HUB = {
  models: [
    { id: 'lab/voice-notes', downloads: 5000, likes: 9, lastModified: '2026-11-01T00:00:00Z', gated: 'auto', tags: ['audio-to-midi', 'license:cc-by-nc-4.0', 'region:us'], pipeline_tag: 'audio-to-audio' },
    { id: '../../evil', tags: [] },
  ],
  datasets: [{ id: 'lab/drum-hits', downloads: 70, likes: 2, lastModified: '2026-10-01T00:00:00Z', gated: false, tags: ['license:cc0-1.0'], description: '\n\t<b>1000</b> drum hits' }],
  spaces: [
    { id: 'lab/broken-app', likes: 500, runtime: { stage: 'RUNTIME_ERROR' }, tags: [] },
    { id: 'lab/midi-app', likes: 5, runtime: { stage: 'RUNNING' }, cardData: { title: 'Midi App', license: 'mit' }, tags: ['gradio'] },
  ],
};
const repo = (name, extra = {}) => ({ html_url: 'https://github.com/lab/' + name, full_name: 'lab/' + name, name, description: 'Turns melodies into notes <b>fast</b>', stargazers_count: 900, forks_count: 80, license: { spdx_id: 'MIT' }, pushed_at: '2026-11-01T00:00:00Z', created_at: '2022-01-01T00:00:00Z', owner: { type: 'Organization' }, ...extra });
cp.spawn = (cmd, args, opt) => {
  if (!/curl\.exe$/i.test(cmd)) return realSpawn(cmd, args, opt);
  searches.push(decodeURIComponent(args.at(-1)));
  const hub = /^https:\/\/huggingface\.co\/api\/(\w+)\?/.exec(args.at(-1));
  const out = hub ? (hubDown ? '' : JSON.stringify(/search=melody%20extraction|filter=/.test(args.at(-1)) ? HUB[hub[1]] : [])) : gitHubDown ? '' : JSON.stringify({ items: [repo('melody-finder'), repo('note-maker', { license: null })] });
  return realSpawn(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', out], { ...opt, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
};
/* What a small model really sends: its own idea of the form, without the block */
const MODEL_ANSWERS = [
  [/LOOK FOR A TOOL[\s\S]*HITS FOR/, 'I **found** two.\n<board>[{"name":"show_finds","input":{"finds":[{"url":"https://github.com/lab/melody-finder","name":"Melody Finder","kind":"Music","desc":"Finds the melody.","why":"Fits your song idea.","fit":"yes"},{"url":"https://github.com/lab/note-maker","name":"Note Maker","kind":"Nonsense","desc":"<b>x</b>","why":"y"},{"url":"https://huggingface.co/lab/voice-notes","name":"Voice Notes","kind":"Music","desc":"x","why":"y","hint":"Own hint."},{"url":"https://github.com/evil/other","name":"Made up","kind":"Music","desc":"x","why":"y"}]}}]</board>'],
  [/LOOK FOR A TOOL/, 'I am searching.\n<board>[{"name":"search_tools","input":{"queries":["melody extraction","audio to midi"]}}]</board>'],
  [/BUILD NUMBER 4[\s\S]*did not work: tools is missing/, '<board>[{"name":"create_variant","input":{"name":"Song to pictures","tools":["Demucs","Whisper"],"note":"The idea"}}]</board>'],
  [/BUILD NUMBER 4/, '{\n "tool": "create_variant",\n "name": "Song to pictures",\n "nodes": [{"id":"a","toolName":"Demucs"}]\n}'],
  [/NONSENSE PLEASE/, 'Here you go:\n```json\n{"tool": "create_variant", "name": "Broken", "tools": ["Demucs"\n```'],
];
/* “What is missing?” asks twice: for the gaps, then for the best hits */
const GAP_ANSWERS = [
  [/^You are reviewing a project/, '{"gaps":[{"title":"No drums","why":"They are missing.","have":[],"search":["melody extraction"]}]}'],
  [/^For each gap in a project/, '{"finds":[{"gap":0,"url":"https://huggingface.co/datasets/lab/drum-hits","name":"Drum Hits","kind":"Music","desc":"Hits.","why":"Fits.","license":"CC0","fit":"yes"}]}'],
];
/* A provider on this PC for “Your own models”: lists models like Google and answers as a stream */
const ownSeen = [];
const ownServer = require('node:http').createServer((q, r) => {
  let body = '';
  q.on('data', (d) => (body += d));
  q.on('end', () => {
    ownSeen.push({ url: q.url, key: q.headers.authorization, body });
    if (q.url.endsWith('/models')) return r.end(JSON.stringify({ data: [{ id: 'models/gemini-mock' }, { id: 'a/free-model:free' }] }));
    if (body.includes('BADKEY')) {
      r.statusCode = 401;
      return r.end('{"error":{"message":"no"}}');
    }
    r.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const talk = JSON.parse(body).messages[0].content;
    const last = talk.slice(talk.lastIndexOf('\n\nUser: '));
    const scripted = MODEL_ANSWERS.find(([when]) => when.test(last)) || GAP_ANSWERS.find(([when]) => when.test(talk));
    if (scripted) return r.end(`data: ${JSON.stringify({ choices: [{ delta: { content: scripted[1] } }] })}\n\ndata: [DONE]\n\n`);
    r.write('data: {"choices":[{"delta":{"content":"Answer from "}}]}\n\n');
    setTimeout(() => r.end('data: {"choices":[{"delta":{"content":"the mock."}}]}\n\ndata: [DONE]\n\n'), 300);
  });
});
ownServer.listen(0, '127.0.0.1');
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
if (!REAL_CLAUDE)
  Object.assign(require('../src/claude'), {
    isSignedIn: async () => false,
    async ask(text, { onText }) {
      asked = text;
      if (/clickable preview/i.test(text) && !/add_note/.test(text)) return { text: 'Here:\n```html\n<!doctype html><html><body><button id="k" onclick="this.textContent=\'clicked\'">Go</button></body></html>\n```', model: 'claude-opus-5-6' };
      onText('I am adding a note.\n<boa');
      await wait(600);
      return { text: 'I am adding a note.\n<board>[{"name":"add_note","input":{"text":"FROM THE CHAT"}},{"name":"connect","input":{"from":"Demucs","to":"Does not exist"}}]</board>', model: 'claude-opus-5-6' };
    },
  });
require('../src/main');

let passed = 0;
const failed = [];
const check = (name, ok, more = '') => {
  if (ok) passed++;
  else failed.push(name + (more === '' ? '' : ': ' + JSON.stringify(more)));
};

app.once('browser-window-created', (_e, w) => w.webContents.once('did-finish-load', () => run(w).catch((e) => failed.push('Stopped: ' + e.stack)).finally(async () => {
  console.log(`${passed} passed, ${failed.length} failed`);
  for (const s of failed) console.log('FAILED ' + s);
  console.log('Folder: ' + HOME);
  app.exit(failed.length ? 1 : 0);
})));

async function run(w) {
  const c = w.webContents;
  const js = (t) => c.executeJavaScript(t, true);
  const errors = [];
  c.on('console-message', (e) => /error/i.test(String(e.level)) && !/fonts\.g/.test(e.message) && errors.push(e.message));
  const picture = async (n) => PICTURES && fs.writeFileSync(path.join(PICTURES, n + '.png'), (await c.capturePage()).toPNG());
  const center = (s) => js(`(()=>{const e=document.querySelector(${JSON.stringify(s)});if(!e)return null;const r=e.getBoundingClientRect();return[Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()`);
  const click = async ([x, y], button = 'left') => {
    c.sendInputEvent({ type: 'mouseMove', x, y });
    c.sendInputEvent({ type: 'mouseDown', x, y, button, clickCount: 1 });
    c.sendInputEvent({ type: 'mouseUp', x, y, button, clickCount: 1 });
    await wait(250);
  };
  const rightClick = async (where, item) => {
    shown = null;
    choice = item || null;
    const p = typeof where === 'string' ? await center(where) : where;
    if (!p) throw Error('Not found: ' + where);
    await click(p, 'right');
    await wait(350);
    return shown;
  };
  const key = async (keyCode, modifiers = []) => {
    c.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    c.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await wait(250);
  };
  /* Waits until the AI is done and the chat is saved */
  const answered = async () => {
    for (let i = 0; i < 100 && (await js(`document.getElementById('send').textContent`)) === 'Stop'; i++) await wait(100);
    await wait(700);
  };
  const clipboardBefore = await clipboard.readText().catch(() => '');
  await wait(1500);
  w.focus();

  check('Start: tools', (await js(`document.querySelectorAll('#tools .tool').length`)) === 2);
  check('Start: board', (await js(`document.querySelectorAll('#world .node').length`)) === 3);
  check('Start: no access to Node', (await js(`typeof require+typeof process`)) === 'undefinedundefined');
  await picture('1-board');

  if (REAL_CLAUDE) {
    c.send('app:command', 'board');
    await wait(300);
    await js(`document.getElementById('model').value='claude-haiku-5-5';document.getElementById('msg').value='Write a new note with exactly the text TESTNOTE on the board and answer with one short sentence.';document.getElementById('form').requestSubmit()`);
    for (let i = 0; i < 90 && (await js(`document.getElementById('send').textContent`)) === 'Stop'; i++) await wait(1000);
    await wait(900);
    const p = read('projects').p1;
    console.log('Chat: ' + JSON.stringify(p.chat.slice(1)));
    check('Claude answers', p.chat.at(-1).role === 'assistant', p.chat.slice(1));
    check('Claude changes the board', p.nodes.some((n) => /TESTNOTE/.test(n.text)));
    check('Answer without technical leftovers', !/<board>|add_note/.test(p.chat.at(-1).text));
    await picture('5-chat');
    return;
  }

  let m;
  if (PART !== 'models') {
    m = await rightClick('.node[data-n=n1]', 'Duplicate');
    check('Card menu', m?.includes('Take off the whiteboard') && m.includes('Open project page'), m);
    await wait(900);
    check('Card duplicated and saved', read('projects').p1.nodes.length === 4);
    await key('Z', ['control']);
    await wait(800);
    check('Ctrl+Z on the board', read('projects').p1.nodes.length === 3);
    m = await rightClick('.node[data-n=n3] textarea');
    check('Note menu', m?.includes('Delete note') && m.includes('Paste'), m);
    const edge = await js(`(()=>{const p=document.querySelector('path.hit'),q=p.getPointAtLength(p.getTotalLength()/2).matrixTransform(p.getScreenCTM());return[Math.round(q.x),Math.round(q.y)]})()`);
    m = await rightClick(edge, 'Add label …');
    check('Connection menu', m?.includes('Reverse direction'), m);
    await js(`document.getElementById('ft-w').value='Tracks';document.getElementById('ft').requestSubmit()`);
    await wait(800);
    check('Connection labelled', read('projects').p1.edges[0].label === 'Tracks');
    const empty = await js(`(()=>{const r=document.getElementById('board').getBoundingClientRect();for(let y=r.bottom-30;y>r.top+90;y-=15)for(let x=r.right-60;x>r.left+30;x-=25)if(['board','world'].includes(document.elementFromPoint(x,y)?.id))return[Math.round(x),Math.round(y)]})()`);
    m = await rightClick(empty, 'Add note here');
    check('Whiteboard menu', m?.includes('Draw app sketch'), m);
    await wait(800);
    check('Note by right-click', read('projects').p1.nodes.length === 4);
    m = await rightClick('#msg');
    check('Text field menu', m?.includes('Paste') && m.includes('Select all'), m);
    m = await rightClick('#tools .tool[data-t=whisper]', 'Copy link');
    check('Tool menu', m?.includes('Remove from the bar') && m.includes('Install'), m);
    check('Link copied', (await clipboard.readText()) === 'https://github.com/openai/whisper');
    m = await rightClick('#projs [data-p=p1]', 'Rename …');
    check('Project menu', m?.includes('Delete project'), m);
    await js(`document.getElementById('ft-w').value='My new app';document.getElementById('ft').requestSubmit()`);
    await wait(800);
    check('Project renamed', read('projects').p1.name === 'My new app');

    c.send('app:command', 'draw');
    await wait(400);
    await click(await center('#dnew [data-f=pc]'));
    await wait(400);
    await click(await center('[data-t="ui:button"]'));
    const cv = await js(`(()=>{const r=document.getElementById('dcv').getBoundingClientRect();return[Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})()`);
    await click(cv);
    await wait(800);
    const items = () => JSON.parse(Object.values(read('drafts'))[0].items);
    check('Element placed', items().length === 1 && items()[0].k === 'button');
    m = await rightClick(cv, 'Duplicate');
    check('Sketch menu', m?.includes('Send to back') && m.includes('Fill with the selected color'), m);
    await wait(800);
    check('Element duplicated', items().length === 2);
    await rightClick(cv, 'Copy');
    const beside = [cv[0] - 150, cv[1] - 100];
    m = await rightClick(beside, 'Paste');
    check('Empty page menu', m?.includes('Copy picture'), m);
    await wait(800);
    check('Element pasted at the spot', items().length === 3 && items()[2].x < items()[0].x - 50, items().map((o) => o.x));
    clipboard.clear();
    await rightClick([cv[0] - 200, cv[1] + 120], 'Copy picture');
    await wait(700);
    check('Picture in the clipboard', await clipboard.has('image/png'));
    await clipboard.writeText(clipboardBefore);
    await picture('2-sketch');
    await js(`document.getElementById('dbuild').click()`);
    await wait(1500);
    const brief = await js(`document.getElementById('b-text').value`);
    const png = path.join(ROOT, 'sketches');
    const pngs = fs.existsSync(png) ? fs.readdirSync(png, { recursive: true }).filter((f) => f.endsWith('.png')) : [];
    check('Picture named after the first two words', pngs.length === 1 && path.basename(pngs[0]) === 'My new.png', pngs);
    check('Brief names exactly this PC', brief.includes(Math.round(os.totalmem() / 2 ** 30) + ' GB RAM') && brief.includes(os.cpus()[0].model.replace(/\s+with .*$/i, '').replace(/\((R|TM)\)/gi, '').trim()), brief.slice(-1500));
    check('Brief names the picture', brief.includes('My new.png'), brief.slice(-700));

    /* The brief can be edited, and the changes stay */
    const text = () => js(`document.getElementById('b-text').value`);
    await js(`(()=>{const t=document.getElementById('b-text');t.focus();const i=t.value.indexOf('Tools on the board:');t.setSelectionRange(i,i)})()`);
    await c.insertText('MY OWN SENTENCE.\n');
    await js(`(()=>{const t=document.getElementById('b-text'),z=t.value.split('\\n').find(l=>l.startsWith('3. '));const i=t.value.indexOf(z);t.setSelectionRange(i,i+z.length+1)})()`);
    await c.insertText('');
    await js(`document.execCommand('delete')`);
    await wait(800);
    const edited = await text();
    check('Brief: text can be edited', edited.includes('MY OWN SENTENCE.\nTools on the board:') && !/^3\. /m.test(edited), edited);
    check('Brief: change saved', read('projects').p1.brief?.text === edited);
    await js(`(()=>{const e=document.getElementById('b-out');e.value='New goal';e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await wait(100);
    check('Brief: fields still work', (await text()).includes('What should come out: New goal') && (await text()).includes('MY OWN SENTENCE.') && !/^3\. /m.test(await text()), await text());
    await js(`document.getElementById('dlg').close();document.getElementById('dback').click();document.getElementById('note').click()`);
    await wait(300);
    await js(`(()=>{const t=[...document.querySelectorAll('.node.nt textarea')].at(-1);t.value='LATER NOTE';t.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await js(`document.getElementById('build').click()`);
    await wait(300);
    for (let i = 0; i < 50 && !(await text()).includes('My new.png'); i++) await wait(200);
    const again = await text();
    check('Brief: new note is added, changes stay', again.includes('LATER NOTE') && again.includes('MY OWN SENTENCE.') && !/^3\. /m.test(again) && again.includes('My new.png'), again);
    await picture('3-brief');
    await js(`document.getElementById('b-reset').click()`);
    check('Brief: discard changes', !(await text()).includes('MY OWN SENTENCE.') && /^3\. /m.test(await text()) && (await text()).includes('LATER NOTE'));
    await js(`document.getElementById('b-reset').click()`);
    check('Brief: bring changes back', (await text()) === again);

    if (shell.openExternal === redirect) {
      await js(`document.getElementById('b-go').click()`);
      await wait(1500);
      const target = path.join(ROOT, 'projects', 'My new app');
      const md = fs.existsSync(target) ? fs.readFileSync(path.join(target, 'BRIEF.md'), 'utf8') : '';
      check('Build: edited text goes to Claude', md.includes('MY OWN SENTENCE.') && !/^3\. /m.test(md));
      check('Build: folder with brief and picture', md.includes('sketch\\My new.png') && fs.existsSync(path.join(target, 'sketch', 'My new.png')), md.slice(-500));
      const u = opened[0] ? new URL(opened[0]) : null;
      check('Build: Claude opens in the folder', u?.href.startsWith('claude://code/new?') && u.searchParams.get('folder') === target && /BRIEF\.md/.test(u.searchParams.get('q')), opened);
      check('Build: folder remembered', read('projects').p1.folder === 'My new app');
    } else check('Build: redirect active in the test', false);
    await js(`document.getElementById('dlg').close()`);

    await js(`document.getElementById('dclick').click()`);
    await wait(300);
    await js(`document.getElementById('v-go').click()`);
    await wait(2000);
    const v = BrowserWindow.getAllWindows().find((x) => x !== w);
    check('Preview: window opens', !!v, await js(`document.getElementById('v-stat').textContent`));
    if (v) {
      const vj = (t) => v.webContents.executeJavaScript(t, true);
      check('Preview: can be clicked', (await vj(`document.getElementById('k').click();document.getElementById('k').textContent`)) === 'clicked');
      check('Preview: no access to app and PC', (await vj('typeof require+typeof process+typeof bridge+typeof claude')) === 'undefinedundefinedundefinedundefined');
      check('Preview: no internet', (await vj(`fetch('https://api.github.com/zen',{mode:'no-cors'}).then(()=>'open',()=>'closed')`)) === 'closed');
      check('Preview: no other files', (await vj(`new Promise(ok=>{const i=new Image();i.onload=()=>ok('open');i.onerror=()=>ok('closed');i.src='My new.png'})`)) === 'closed');
      v.webContents.executeJavaScript(`location.href='https://example.com/'`).catch(() => {});
      await wait(700);
      check('Preview: cannot reach websites', v.webContents.getURL().startsWith('file:'), v.webContents.getURL());
      v.close();
    }
    await picture('3b-clickable');
    await js(`document.getElementById('dlg').close()`);

    c.send('app:command', 'board');
    await wait(400);
    const buttons = await js(`[...document.querySelectorAll('.inst')].map(e=>e.dataset.i+':'+e.textContent.trim()).join()`);
    check('Start button only where something can start', buttons === 'demucs:Start,whisper:Install', buttons);
    await js(`document.querySelector('.inst[data-i=demucs]').click()`);
    await wait(2500);
    check('Start button runs the script', fs.existsSync(path.join(START, 'ran.txt')));

    response = 1;
    Menu.getApplicationMenu().items.flatMap((i) => i.submenu?.items || []).find((i) => i.label === 'Check for updates').click();
    await wait(500);
    check('Update is shown', (await js(`document.getElementById('upd').innerText`)).startsWith('Version 9.9.9 is available.'));
    await js(`document.querySelector('#upd button').click()`);
    await wait(300);
    check('Update opens the download page', opened.at(-1) === 'https://github.com/x/y/releases/tag/v9.9.9', opened);
    await picture('3c-update');
    response = 0;

    c.send('app:command', 'finds');
    await wait(300);
    m = await rightClick('#flist .find h3', 'Use');
    await wait(400);
    check('Find accepted', read('tools').find1?.name === 'Find', m);
    put('finds', 'later', { name: 'Later', kind: 'Text', desc: 'From outside.', url: 'https://github.com/x/z', at: 9 });
    w.emit('focus');
    await wait(400);
    check('Find from outside appears', (await js(`document.getElementById('flist').textContent`)).includes('Later'));
    const card = (n) => `[...document.querySelectorAll('#flist .find')].find((e) => e.querySelector('h3').textContent === '${n}')`;
    const press = async (n, s) => {
      await js(`${card(n)}.querySelector('${s}').click()`);
      await wait(300);
    };
    const tab = async (s) => {
      await js(`document.querySelector('#ftabs [data-s="${s}"]').click()`);
      return js(`[...document.querySelectorAll('#flist h3')].map((e) => e.textContent).join()`);
    };
    const tabs = () => js(`document.getElementById('ftabs').innerText.replace(/\\s+/g, ' ')`);
    await picture('4-finds');
    await press('Later', '.keep');
    check('Saved find leaves New', (await tab('')) === '' && read('finds').later.saved === true, await tabs());
    check('Saved find is under Saved', (await tab('saved')) === 'Later' && /Dismissed \(0\) Saved \(1\)/.test(await tabs()), await tabs());
    await click(await center('#flist textarea'));
    await c.insertText('My thought');
    put('finds', 'third', { name: 'Third', kind: 'Text', desc: 'From outside.', url: 'https://github.com/x/w', at: 10 });
    w.emit('focus');
    await wait(150);
    check('Note survives new finds while typing', (await js(`document.activeElement.value`)) === 'My thought');
    await c.insertText('!');
    await wait(900);
    check('Note is stored with its find only', read('finds').later.note === 'My thought!' && !read('finds').third.note && !read('finds').find1.note, read('finds'));
    await picture('4a-saved');
    await press('Later', '[data-to=use]');
    check('Used find stays saved', (await tab('saved')) === 'Later' && (await tab('use')).includes('Later') && read('finds').later.note === 'My thought!');
    await rightClick('#tools [data-t=later]', 'Remove from the bar');
    await wait(400);
    check('Taking the tool away keeps it saved', !read('tools').later && read('finds').later.saved === true && read('finds').later.state === '', read('finds').later);
    await tab('saved');
    await press('Later', '[data-to=no]');
    check('Dismissing takes it out of Saved', (await tab('saved')) === '' && (await tab('no')) === 'Later');
    await press('Later', '.keep');
    check('Saving a dismissed find brings it back', (await tab('no')) === '' && (await tab('saved')) === 'Later');
    m = await rightClick('#flist .find h3', 'Remove from Saved');
    await wait(300);
    check('Removing from Saved puts it back under New', (await tab('saved')) === '' && (await tab('')) === 'Third,Later' && read('finds').later.note === 'My thought!', m);
    c.send('app:command', 'lab');
    await wait(6000);
    const lab = await js(`document.getElementById('lstat').textContent`);
    check('Test lab answers', /virus/i.test(lab), lab);
    await picture('4b-lab');

    c.send('app:command', 'board');
    await wait(300);
    check('Sign-in is offered', await js(`!document.getElementById('login').hidden`));
    await js(`document.getElementById('msg').value='Add a note';document.getElementById('form').requestSubmit()`);
    await wait(400);
    check('Live answer without technical leftovers', (await js(`document.querySelector('#log .bot').textContent`)).trim() === 'I am adding a note.');
    await answered();
    const after = read('projects').p1;
    check('Chat changes the board', after.nodes.some((n) => n.text === 'FROM THE CHAT'));
    check('Chat reports what did not work', /I am adding a note\.\s+Not everything worked: .*Does not exist/.test(after.chat.at(-1).text), after.chat);
    check('Chat knows PC and board', /GB RAM/.test(asked) && asked.includes('My new app') && asked.includes('add_note'));
    m = await rightClick('#log .bot', 'Put on whiteboard as a note');
    await wait(800);
    check('Answer as a note', m?.includes('Copy text') && read('projects').p1.nodes.filter((n) => /I am adding a note/.test(n.text)).length === 1, m);
    await picture('5-chat');
  }

  if (PART !== 'board') {
    const ownUrl = `http://127.0.0.1:${ownServer.address().port}/v1`;
    c.send('app:command', 'models');
    await wait(400);
    check('Own models: the window opens from the menu', (await js(`document.querySelector('#dlg h2')?.textContent`)) === 'Your own AI models');
    await js(`document.getElementById('o-new').click()`);
    await wait(200);
    await js(`document.querySelector('[data-pre="1"]').click()`);
    check('Own models: quick start fills in the address', (await js(`document.getElementById('o-url').value+'|'+!document.getElementById('o-get').hidden`)) === 'https://openrouter.ai/api/v1|true');
    await js(`(()=>{const s=(i,v)=>{document.getElementById(i).value=v};s('o-name','Mock');s('o-url',${JSON.stringify(ownUrl)});s('o-key','sk-test-SECRET');document.getElementById('o-save').click()})()`);
    await wait(300);
    check('Own models: saving needs a model', /Tick at least one/.test(await js(`document.getElementById('o-stat').textContent`)));
    await js(`document.getElementById('o-load').click()`);
    await wait(1200);
    const offered = await js(`[...document.querySelectorAll('#o-models label')].map(l=>l.textContent)`);
    await picture('6-own-form');
    check('Own models: the list comes from the provider', offered.join() === 'a/free-model:free,gemini-mock', offered);
    await js(`(()=>{const q=document.getElementById('o-q');q.value='free';q.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    check('Own models: the filter narrows the list', (await js(`document.querySelectorAll('#o-models label').length`)) === 1);
    await js(`(()=>{const q=document.getElementById('o-q');q.value='';q.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#o-models input[value="gemini-mock"]').click();document.getElementById('o-save').click()})()`);
    await wait(900);
    await picture('6-own-models');
    const picked = await js(`document.getElementById('model').value`);
    check('Own models: the new model is selected in the chat', /^own:[a-z0-9]+:gemini-mock$/.test(picked), picked);
    check('Own models: no effort and no sign-in for them', await js(`document.getElementById('effort').hidden&&document.getElementById('login').hidden`));
    const visibleList = await js(`window.bridge.call('llm:list').then(JSON.stringify)`);
    check('Own models: the interface never gets the key', /"hasKey":true/.test(visibleList) && !/SECRET/.test(visibleList), visibleList);
    const everything = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? everything(path.join(d, f.name)) : [path.join(d, f.name)]));
    check('Own models: the key is on disk only locked, and not in the data folder', fs.existsSync(path.join(HOME, 'profile', 'providers.json')) && !everything(ROOT).concat(path.join(HOME, 'profile', 'providers.json')).some((f) => fs.readFileSync(f).includes('sk-test-SECRET')));
    await js(`document.getElementById('dlg').close()`);
    await js(`document.getElementById('msg').value='Hello own model';document.getElementById('form').requestSubmit()`);
    await wait(1500);
    const sent = ownSeen.at(-1);
    check('Own models: the answer arrives in the chat', read('projects').p1.chat.at(-1).text === 'Answer from the mock.', read('projects').p1.chat.slice(-2));
    check('Own models: key, model and board go to the provider', sent.key === 'Bearer sk-test-SECRET' && JSON.parse(sent.body).model === 'gemini-mock' && /Hello own model/.test(sent.body) && /create_variant/.test(sent.body) && /search_tools/.test(sent.body) && !/cannot change the board yourself/.test(sent.body), sent.body.slice(0, 300));
    const askOwn = async (text) => {
      await js(`document.getElementById('msg').value=${JSON.stringify(text)};document.getElementById('form').requestSubmit()`);
      await answered();
      return read('projects').p1.chat.at(-1);
    };
    let said = await askOwn('BUILD NUMBER 4');
    const made = Object.values(read('projects')).find((p) => p.name === 'Song to pictures');
    check('Own models: a wrong form is corrected and the project is created', made?.nodes.length === 3 && made.edges.length === 1, made);
    check('Own models: no code in the chat, but a button to the new project', !/[{}]|create_variant/.test(said.text) && said.made?.length === 1 && (await js(`document.querySelector('#log [data-open]').textContent`)) === 'Open “Song to pictures”', said);
    await js(`document.querySelector('#log [data-open]').click()`);
    await wait(500);
    check('Own models: the button opens the new project', (await js(`document.getElementById('pname').value`)) === 'Song to pictures');
    await rightClick(`#projs [data-p="${said.made[0].id}"]`, 'Delete project');
    await wait(500);
    await js(`document.querySelector('#projs [data-p=p1]').click()`);
    await wait(400);

    said = await askOwn('LOOK FOR A TOOL');
    check('Search: both search terms go to GitHub', searches.filter((u) => u.startsWith('https://api.github.com/')).length === 2 && searches.some((u) => u.includes('q=melody extraction archived:false')), searches);
    check('Search: the answer after the search counts, and only real hits become cards', said.text === 'I **found** two.' && said.finds?.length === 3 && said.finds[0].license === 'MIT' && /^Not stated/.test(said.finds[1].license) && said.finds[0].fit === '', said);
    const voice = said.finds.at(-1);
    const told = ownSeen.at(-1).body;
    check('Hugging Face: models, datasets and apps are searched, filler words left out', ['models?filter=audio-to-midi', 'models?search=audio midi', 'datasets?search=audio midi', 'spaces?search=melody extraction'].every((q) => searches.some((u) => u.startsWith('https://huggingface.co/api/' + q + '&'))), searches);
    check('Hugging Face: the AI gets the real hits, broken apps and odd names stay out', /lab\/voice-notes \| /.test(told) && /datasets\/lab\/drum-hits \| .*CC0-1\.0/.test(told) && /spaces\/lab\/midi-app/.test(told) && !/broken-app|\.\.\/evil/.test(told), told.slice(-3500));
    check('Hugging Face: the card says what it is, its license and its conditions', voice.url === 'https://huggingface.co/lab/voice-notes' && voice.license === 'CC-BY-NC-4.0, no commercial use' && /^Model, not a finished program.*accept the terms first\. Own hint\.$/.test(voice.hint) && (await js(`document.querySelectorAll('.found .find small')[4].textContent`)) === 'Music · Hugging Face model', voice);
    check('Search: bold text is shown as bold, code from GitHub is not run', await js(`[...document.querySelectorAll('#log .bot b')].some((b)=>b.textContent==='found')&&!document.querySelector('.found p b')`));
    await js(`document.getElementById('big').click()`);
    await wait(400);
    await picture('6-search');
    await js(`document.getElementById('big').click()`);
    const onBoard = read('projects').p1.nodes.length;
    await js(`document.querySelector('#log [data-later]').click()`);
    await wait(500);
    check('Search: a hit can be kept under Finds', read('finds')['lab-melody-finder']?.name === 'Melody Finder');
    await js(`document.querySelector('#log [data-new]').click()`);
    await wait(900);
    check('Search: a hit can be put on the board', read('tools')['lab-melody-finder']?.desc === 'Finds the melody.' && read('projects').p1.nodes.length === onBoard + 1 && (await js(`document.querySelector('#log [data-new]').disabled`)));
    await js(`document.getElementById('gaps').click()`);
    await wait(300);
    await js(`document.getElementById('g-go').click()`);
    for (let i = 0; i < 50 && !read('projects').p1.gaps; i++) await wait(200);
    const gap = read('projects').p1.gaps?.list[0];
    check('What is missing?: hits from Hugging Face are suggested too', gap?.new[0]?.url === 'https://huggingface.co/datasets/lab/drum-hits' && /- https:\/\/github\.com\/lab\/note-maker/.test(ownSeen.at(-1).body) && (await js(`document.querySelector('#g-list .find small').textContent`)) === 'Music · Hugging Face dataset', gap);
    await js(`document.getElementById('g-no').click()`);
    gitHubDown = true;
    said = await askOwn('LOOK FOR A TOOL');
    check('Search: if only GitHub is down, Hugging Face still counts and the AI passes it on', said.finds?.length === 1 && /Tell the user: GitHub did not answer/.test(ownSeen.at(-1).body), said);
    hubDown = true;
    said = await askOwn('LOOK FOR A TOOL');
    check('Search: if both are down, the chat says so', /GitHub did not answer/.test(said.text) && /Hugging Face did not answer/.test(said.text) && !said.finds, said);

    said = await askOwn('NONSENSE PLEASE');
    check('Own models: unreadable code is replaced by a clear message', /in a form the app cannot use/.test(said.text) && !/[{}]|```/.test(said.text), said);
    await js(`document.getElementById('msg').value='BADKEY';document.getElementById('form').requestSubmit()`);
    await wait(1200);
    check('Own models: a rejected key is explained', /does not accept the key/.test(read('projects').p1.chat.at(-1).text), read('projects').p1.chat.at(-1));
  }

  if (PART !== 'models') {
    await rightClick('#projs [data-p=p1]', 'Copy as a variant');
    await wait(900);
    check('Variant with sketch', Object.keys(read('projects')).length === 2 && Object.keys(read('drafts')).length === 2);
    await rightClick('#projs [data-p=p1]', 'Delete project');
    await wait(500);
    check('Project and sketch deleted', !read('projects').p1 && Object.keys(read('drafts')).length === 1);
    await js(`(()=>{const e=document.getElementById('pname');e.value='Just before closing';e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await js(`(()=>{document.getElementById('gofinds').click();const e=document.querySelector('#flist textarea');e.focus();e.value='Typed last';e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    c.reload();
    await wait(1500);
    check('Last note survives closing', read('finds').later.note === 'Typed last', read('finds').later);
    check('Last change survives closing', Object.values(read('projects'))[0].name === 'Just before closing', Object.values(read('projects'))[0].name);
  } else {
    c.reload();
    await wait(1500);
  }
  if (PART !== 'board') {
    check('Own models: the choice survives closing', /:gemini-mock$/.test(await js(`document.getElementById('model').value`)));
    c.send('app:command', 'models');
    await wait(400);
    await js(`document.querySelector('#o-list [data-rm]').click()`);
    await wait(700);
    check('Own models: removing takes it out of the chat list', (await js(`document.getElementById('model').value+'|'+document.querySelectorAll('#model optgroup').length`)) === 'claude-opus-5-6|0' && (await js(`window.bridge.call('llm:list').then(JSON.stringify)`)) === '{"value":[]}');
    await js(`document.getElementById('dlg').close()`);
  }
  check('No errors in the console', errors.length === 0, errors);
}
