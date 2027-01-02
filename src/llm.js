'use strict';
/* Your own models: any provider that speaks the OpenAI chat format, such as Google, OpenRouter, LM Studio or Ollama.
   Text only: these models answer, and app/agent.js turns what they write at the end into changes on the board. */

const failure = (code, text) => Object.assign(Error(text || code), { code });
const MODEL = /^[\w.:/@~+-]{1,200}$/;

/* https anywhere, plain http only for programs on this PC */
function address(url) {
  let u;
  try {
    u = new URL(String(url || '').trim());
  } catch {
    throw failure('bad_address');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw failure('bad_address');
  if (u.username || u.password || u.search || u.hash) throw failure('bad_address');
  return u.origin + u.pathname.replace(/\/+$/, '');
}
const sameHost = (a, b) => {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
};

const headers = (key) => ({ ...(key ? { Authorization: 'Bearer ' + key } : {}), 'X-Title': 'Construction Kit' });

function message(body) {
  try {
    let j = JSON.parse(body);
    if (Array.isArray(j)) j = j[0];
    const e = j?.error;
    return String((typeof e === 'string' ? e : e?.message) || j?.message || '').slice(0, 300);
  } catch {
    return '';
  }
}
function classify(status, body) {
  const text = message(body);
  if (status === 401 || status === 403 || (status === 400 && /api.?key/i.test(body))) return failure('bad_key', text);
  if (status === 429) return failure('rate_limited', text);
  if (status === 404) return failure(/model|endpoint/i.test(text) ? 'no_model' : 'no_address', text);
  if (status === 402) return failure('no_credit', text);
  return failure('failed', text || 'HTTP ' + status);
}

/* One request with a time limit. Network trouble becomes "offline". */
async function request(get, url, options, { signal, ms }) {
  const c = new AbortController();
  const stop = () => c.abort();
  const timer = setTimeout(stop, ms);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    return { r: await get(url, { ...options, signal: c.signal }), done: () => (clearTimeout(timer), signal?.removeEventListener('abort', stop)) };
  } catch (e) {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    throw failure(signal?.aborted ? 'cancelled' : c.signal.aborted ? 'timeout' : 'offline', e.message);
  }
}

/* models(url, key) -> ['model-a', …], sorted. Google lists its models as "models/name". */
async function models(url, key, { fetch: get = fetch, signal, ms = 20000 } = {}) {
  const { r, done } = await request(get, address(url) + '/models', { headers: headers(key) }, { signal, ms });
  try {
    const body = await r.text();
    if (!r.ok) throw classify(r.status, body);
    let list = [];
    try {
      const j = JSON.parse(body);
      list = Array.isArray(j?.data) ? j.data : Array.isArray(j?.models) ? j.models : [];
    } catch {}
    const ids = list.map((m) => String(m?.id ?? m?.name ?? '').replace(/^models\//, '')).filter((id) => MODEL.test(id));
    return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
  } finally {
    done();
  }
}

/* ask(messages, {url, key, model, signal, onText}) -> {text, model}. The answer arrives piece by piece. */
async function ask(messages, { url, key, model, signal, onText, fetch: get = fetch, ms = 600000 } = {}) {
  if (!MODEL.test(model || '')) throw failure('no_model');
  if (signal?.aborted) throw failure('cancelled');
  const { r, done } = await request(get, address(url) + '/chat/completions', {
    method: 'POST',
    headers: { ...headers(key), 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, stream: true }),
  }, { signal, ms });
  try {
    if (!r.ok) throw classify(r.status, await r.text());
    let text = '';
    let used = '';
    let problem = '';
    const piece = (data) => {
      let j;
      try {
        j = JSON.parse(data);
      } catch {
        return;
      }
      if (j.error) problem = String(j.error.message || j.error).slice(0, 300) || 'failed';
      if (typeof j.model === 'string') used = j.model.replace(/^models\//, '');
      const c = j.choices?.[0];
      const t = c?.delta?.content ?? c?.message?.content;
      if (typeof t === 'string' && t) {
        text += t;
        onText?.(text);
      }
    };
    if (!/event-stream/i.test(r.headers.get('content-type') || '')) piece(await r.text());
    else {
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let rest = '';
      for (;;) {
        let part;
        try {
          part = await reader.read();
        } catch (e) {
          throw failure(signal?.aborted ? 'cancelled' : 'offline', e.message);
        }
        if (part.done) break;
        const lines = (rest + decoder.decode(part.value, { stream: true })).split(/\r?\n/);
        rest = lines.pop();
        for (const l of lines) if (l.startsWith('data:') && l.slice(5).trim() !== '[DONE]') piece(l.slice(5).trim());
      }
      if (rest.startsWith('data:') && rest.slice(5).trim() !== '[DONE]') piece(rest.slice(5).trim());
    }
    if (signal?.aborted) throw failure('cancelled');
    if (problem && !text) throw failure(/rate|limit|quota/i.test(problem) ? 'rate_limited' : 'failed', problem);
    if (!text.trim()) throw failure('empty');
    return { text, model: used || model };
  } catch (e) {
    if (signal?.aborted && e.code !== 'cancelled') throw failure('cancelled');
    throw e;
  } finally {
    done();
  }
}

/* Programs on this PC that serve models, without a key */
const LOCAL = [['LM Studio', 'http://127.0.0.1:1234/v1'], ['Ollama', 'http://127.0.0.1:11434/v1'], ['llama.cpp', 'http://127.0.0.1:8080/v1']];
async function findLocal({ fetch: get = fetch, places = LOCAL } = {}) {
  const found = await Promise.all(places.map(async ([name, url]) => {
    try {
      const list = await models(url, '', { fetch: get, ms: 1500 });
      return list.length ? { name, url, models: list } : null;
    } catch {
      return null;
    }
  }));
  return found.filter(Boolean);
}

module.exports = { address, sameHost, models, ask, findLocal, classify, MODEL, LOCAL };
