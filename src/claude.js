'use strict';
/* Claude through the official program Claude Code and the user's own sign-in. Without tools: it only answers with text. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');

const MODEL = /^claude-[a-z0-9.-]{3,60}$/;
const SYSTEM = 'You are the AI in the desktop app Construction Kit. Answer the request directly. You have no tools and run nothing.';

function find(env = process.env, home = os.homedir()) {
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const fixed = [path.join(home, '.local', 'bin', 'claude.exe')];
  const packages = path.join(local, 'Microsoft', 'WinGet', 'Packages');
  for (const p of entries(packages)) if (/^Anthropic\.ClaudeCode_/.test(p)) fixed.push(path.join(packages, p, 'claude.exe'));
  for (const p of (env.PATH || env.Path || '').split(path.delimiter)) if (p) fixed.push(path.join(p, 'claude.exe'));
  const installed = fixed.find((f) => isFile(f) && !/WindowsApps/i.test(f));
  if (installed) return installed;
  /* The Claude app brings the program along, in a different folder for each version. */
  const roots = [path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude', 'claude-code')];
  for (const p of entries(path.join(local, 'Claude-Data'))) roots.push(path.join(local, 'Claude-Data', p, 'claude-code'));
  const hits = [];
  for (const w of roots)
    for (const v of entries(w)) {
      for (const f of [path.join(w, v, 'claude.exe'), ...entries(path.join(w, v)).map((h) => path.join(w, v, h, 'claude.exe'))])
        if (isFile(f)) hits.push([v.split('.').map(Number), f]);
    }
  hits.sort(([a], [b]) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
  return hits[0]?.[1] || null;
}
const entries = (d) => {
  try {
    return fs.readdirSync(d);
  } catch {
    return [];
  }
};
const isFile = (f) => {
  try {
    return fs.statSync(f).isFile();
  } catch {
    return false;
  }
};

/* Use the user's own sign-in, even if the app was started from within another Claude */
function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(CLAUDECODE$|CLAUDE_CODE_|CLAUDE_AGENT_|ELECTRON_)/.test(k)) delete env[k];
  return env;
}

const failure = (code, text) => Object.assign(Error(text || code), { code });

function classify(text) {
  const t = String(text || '');
  if (/usage limit|rate.?limit|limit reached|hit your .*limit|\b429\b|overloaded|\b529\b/i.test(t)) return 'rate_limited';
  if (/log ?in|logged|authenticat|oauth|\b401\b|api key|credential/i.test(t)) return 'session_expired';
  return 'failed';
}

/* ask(text, {model, effort, signal, onText}) -> {text, model} */
function ask(text, { model, effort, signal, onText, cwd, system = SYSTEM, exe = find(), start = spawn } = {}) {
  return new Promise((ok, no) => {
    if (!exe) return no(failure('none'));
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--tools', '', '--strict-mcp-config',
      '--setting-sources', '', '--no-session-persistence', '--disable-slash-commands', '--system-prompt', system];
    if (MODEL.test(model || '')) args.push('--model', model);
    if (['low', 'medium', 'high'].includes(effort)) args.push('--effort', effort);
    let child;
    try {
      child = start(exe, args, { cwd, env: cleanEnv(), windowsHide: true });
    } catch (e) {
      return no(failure('failed', e.message));
    }
    let rest = '';
    let live = '';
    let result = null;
    let usedModel = '';
    let errors = '';
    const stop = () => child.kill();
    const timer = setTimeout(stop, 600000);
    signal?.addEventListener('abort', stop, { once: true });
    const line = (z) => {
      let j;
      try {
        j = JSON.parse(z);
      } catch {
        return;
      }
      if (j.type === 'stream_event' && j.event?.type === 'content_block_delta' && j.event.delta?.type === 'text_delta') {
        live += j.event.delta.text;
        onText?.(live);
      } else if (j.type === 'assistant' && j.message?.model && !j.message.model.startsWith('<')) usedModel = j.message.model;
      else if (j.type === 'result') result = j;
    };
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      const lines = (rest + d).split('\n');
      rest = lines.pop();
      lines.forEach(line);
    });
    child.stderr.on('data', (d) => (errors = (errors + d).slice(-4000)));
    child.stdin.on('error', () => {});
    child.on('error', (e) => {
      clearTimeout(timer);
      no(failure(e.code === 'ENOENT' ? 'none' : 'failed', e.message));
    });
    child.on('close', () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      if (rest) line(rest);
      if (signal?.aborted) return no(failure('cancelled'));
      if (result && !result.is_error && typeof result.result === 'string') return ok({ text: result.result || live, model: usedModel });
      const reason = String(result?.result || errors || 'no answer');
      no(failure(classify(reason), reason.slice(0, 300)));
    });
    child.stdin.end(text, 'utf8');
  });
}

/* Is Claude Code signed in on this PC? null means: not installed. */
function isSignedIn(exe = find()) {
  return new Promise((ok) => {
    if (!exe) return ok(null);
    execFile(exe, ['auth', 'status'], { timeout: 20000, windowsHide: true, env: cleanEnv() }, (_e, out) => ok(/"loggedIn":\s*true/.test(out)));
  });
}

/* Opens the Claude sign-in in a window of its own, so a code can be pasted there if needed. */
function signIn(exe = find(), command = 'auth login') {
  return new Promise((ok, no) => {
    if (!exe) return no(failure('none'));
    const p = spawn('cmd.exe', ['/d', '/s', '/c', `"start "Sign in to Claude" /wait "${exe}" ${command}"`], { windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore', env: cleanEnv() });
    p.on('error', () => ok(false));
    p.on('close', () => isSignedIn(exe).then((a) => ok(a === true)));
  });
}

/* Starts Claude in a window of its own in a folder. Only used if the Claude app is missing. */
function startIn(folder, text, exe = find(), start = spawn) {
  if (!exe) throw failure('none');
  const safe = (s) => String(s).replace(/["%^&|<>!\r\n]/g, ' ');
  start('cmd.exe', ['/d', '/s', '/c', `"start "Claude" /D "${folder}" "${exe}" "${safe(text)}""`], { windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore', env: cleanEnv() }).on('error', () => {});
}

module.exports = { find, ask, classify, isSignedIn, signIn, startIn, SYSTEM };
