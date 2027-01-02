/* Lets any AI use the app's functions, even if it can only answer with text.
   The AI writes its calls as a block at the end of the answer. Smaller models often get the form slightly wrong, so a few common variants are understood too.
   Functions marked with `reads` bring something back: then the AI is asked again with the result. */
(() => {
  const OPEN = '<board>';
  const FIELDS = ['name', 'tool', 'function', 'action', 'type'];
  const INPUTS = ['input', 'arguments', 'parameters', 'args', 'params'];
  const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  /* Repairs what small models get wrong most often: brackets forgotten or doubled, a comma or a quote too many. Returns [repaired value as text, what comes after it].
     complete: the block has its end mark, so brackets missing at the very end were forgotten and not cut off. */
  function closed(s, complete) {
    const open = [];
    let out = '';
    let quoted = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoted) {
        if (c === '\\') out += s[i++];
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === '{' || c === '[') open.push(c === '{' ? '}' : ']');
      else if (c === '}' || c === ']') {
        if (!open.includes(c)) continue;
        out = out.replace(/,\s*$/, '');
        while (open.at(-1) !== c) out += open.pop();
        open.pop();
        if (!open.length) return [out + c, s.slice(i + 1)];
      }
      out += s[i] ?? '';
    }
    if (!complete) return [out, ''];
    if (quoted) out = out.replace(/"[\s,\]}]*$/, '');
    return [out.replace(/[\s,]+$/, '') + open.reverse().join(''), ''];
  }
  const json = (s) => {
    try {
      return JSON.parse(s);
    } catch {
      return undefined;
    }
  };
  const LEFT = /[^\s[\]{},"]/;
  const parse = (s) => {
    const [text, rest] = closed(s);
    return json(s) ?? (LEFT.test(rest) ? undefined : json(text));
  };

  /* A list of calls with mistakes in it: every call is repaired on its own, so one slip does not spoil the others. undefined if anything remains unclear. */
  function repair(s, names, complete) {
    const starts = [...s.matchAll(new RegExp(`\\{\\s*"(${FIELDS.join('|')})"\\s*:\\s*"(${names.join('|')})"`, 'g'))].map((m) => m.index);
    if (!starts.length || /[^\s[\]{},]/.test(s.slice(0, starts[0]))) return undefined;
    const list = [];
    for (let i = 0; i < starts.length; i++) {
      const last = i === starts.length - 1;
      const [text, rest] = closed(s.slice(starts[i], starts[i + 1]), complete || !last);
      const value = json(text);
      if (value === undefined || LEFT.test(rest)) return undefined;
      list.push(value);
    }
    return list;
  }

  /* End of the JSON value that starts at i, or -1 if it never closes */
  function endOf(s, i) {
    let depth = 0;
    let quoted = false;
    for (let k = i; k < s.length; k++) {
      const c = s[k];
      if (quoted) {
        if (c === '\\') k++;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === '{' || c === '[') depth++;
      else if ((c === '}' || c === ']') && --depth === 0) return k + 1;
    }
    return -1;
  }

  /* {"name":"add_tool","input":{…}} and its relatives -> {name, input}, or null if it is something else */
  function toCall(x, names) {
    if (!isObject(x)) return null;
    if (isObject(x.function) && !INPUTS.some((k) => k in x)) return toCall(x.function, names);
    const field = FIELDS.find((k) => names.includes(x[k]));
    if (!field) return null;
    const { [field]: name, ...rest } = x;
    const key = INPUTS.find((k) => k in rest);
    let input = key ? rest[key] : rest;
    if (typeof input === 'string') input = parse(input);
    return { name, input: isObject(input) ? input : {} };
  }

  /* Splits an answer into the text for the user and the calls. broken: the AI tried to call something, but it cannot be read. */
  function read(answer, names) {
    const calls = [];
    let text = '';
    let broken = false;
    const collect = (value) => {
      const list = Array.isArray(value) ? value : isObject(value) && Array.isArray(value.tool_calls) ? value.tool_calls : [value];
      const found = list.map((x) => toCall(x, names));
      if (!found.length || found.includes(null)) return false;
      calls.push(...found);
      return true;
    };
    let rest = answer.replace(/<board>([\s\S]*?)(<\/board>|$)/g, (_, inner, end) => {
      const body = inner.replace(/^\s*```\w*|```\s*$/g, '').trim();
      const value = body ? (json(body) ?? repair(body, names, !!end) ?? parse(body)) : [];
      if (value === undefined || ((!Array.isArray(value) || value.length) && !collect(value))) broken = true;
      return '';
    });
    for (let i = 0; i < rest.length; ) {
      if (rest[i] === '{' || rest[i] === '[') {
        const end = endOf(rest, i);
        if (end > 0) {
          const value = parse(rest.slice(i, end));
          if (value !== undefined && collect(value)) {
            text = text.replace(/(```\w*|<tool_calls?>)\s*$/, '');
            rest = rest.slice(end).replace(/^\s*(```|<\/tool_calls?>)/, '');
            i = 0;
            continue;
          }
        }
      }
      text += rest[i++];
    }
    const any = names.join('|');
    const attempt = new RegExp(`(\`\`\`\\w*\\s*)?(<tool_calls?>\\s*)?([\\[{]\\s*)*("(${FIELDS.join('|')})"\\s*:\\s*"(${any})"|<function=(${any})|^\\s*(${any})\\s*\\()`, 'm').exec(text);
    if (attempt) {
      broken = true;
      text = text.slice(0, attempt.index);
    }
    return { text: text.trim(), calls, broken };
  }

  /* While the answer is still arriving: hide everything that looks like the start of a call */
  function visible(t) {
    const at = [t.indexOf(OPEN), t.search(/<tool_call/), t.search(/```\w*\s*[[{]/), t.search(/^\s*(\{\s*"|\[\s*\{)/m)].filter((i) => i >= 0);
    if (at.length) return t.slice(0, Math.min(...at)).trimEnd();
    for (let n = OPEN.length - 1; n > 0; n--) if (t.endsWith(OPEN.slice(0, n))) return t.slice(0, -n);
    return t;
  }

  const guide = (tools) => `\n\nYOUR FUNCTIONS:\n${tools.map((w) => `- ${w.name}: ${w.description} Input: ${JSON.stringify(w.inputSchema)}`).join('\n')}
If you want to use functions, first write your answer and then, at the very end, one block in exactly this form, with nothing after it:
${OPEN}[{"name":"${tools[0].name}","input":{…}}]</board>
The block is a JSON list. "name" is one of the functions above, "input" holds its values. The functions run one after the other. Leave the block out if you need none. Do not mention the block and never write JSON outside of it.`;

  const cancelled = () => Object.assign(Error('cancelled'), { code: 'cancelled' });
  const UNREADABLE = 'The AI wanted to change something, but its answer came in a form the app cannot use. Please send your request again or pick another model.';

  /* run({ask, text, talk, tools, signal, onText}) -> {text, ...what ask returned}
     ask(prompt, onText) asks the AI once. text is the task, talk the conversation so far. */
  async function run({ ask, text, talk = '', tools = [], signal, onText }) {
    if (!tools.length) return ask(text + talk, onText);
    const names = tools.map((w) => w.name);
    const done = new Set();
    let answer = '';
    let worked = 0;
    let looked = 0;
    let corrected = false;
    let open = [];
    let extra = '';
    for (;;) {
      const r = await ask(text + guide(tools) + talk + extra, (t) => onText?.(visible(t)));
      if (signal?.aborted) throw cancelled();
      const { text: said, calls, broken } = read(r.text, names);
      const results = [];
      const failed = [];
      const before = worked;
      let over = false;
      for (const c of calls.slice(0, 40)) {
        const w = tools.find((w) => w.name === c.name);
        const same = JSON.stringify(c);
        if (done.has(same)) {
          over ||= !!w.reads;
          continue;
        }
        try {
          if (w.reads && looked >= 2) {
            over = true;
            continue;
          }
          if (w.once && looked) throw Error('Not possible together with a search');
          const back = await w.execute(c.input, { signal, say: (t) => onText?.(t, true) });
          done.add(same);
          worked++;
          if (w.reads) results.push(back);
        } catch (e) {
          if (signal?.aborted) throw cancelled();
          failed.push({ call: c, why: e.message });
        }
      }
      if (results.length) looked++;
      /* After a search the new answer replaces the announcement. A correction only adds the block. */
      if (said && !(extra && corrected && !results.length && answer)) answer = said;
      if (over && corrected && !answer) answer = 'The search brought nothing that really fits. Try it with other words.';
      const fix = (broken || failed.length || over) && !corrected;
      if (results.length || fix) {
        if (fix) {
          corrected = true;
          open = Object.assign(failed.map((f) => f.why), { unread: broken });
        }
        extra = `\n\nYOUR ANSWER JUST NOW:\n${r.text.slice(0, 6000)}\n\nWHAT HAPPENED:\n${[
          ...results,
          ...(over || (looked >= 2 && results.length) ? ['There are no more searches for this question. Work with the hits you have.'] : []),
          ...failed.map((f) => `${JSON.stringify(f.call).slice(0, 400)} did not work: ${f.why}`),
          ...(broken ? ['Your block could not be read. It has to be exactly in the form described above.'] : []),
          ...(worked ? ['Everything else has been carried out. Do not repeat it.'] : []),
        ].join('\n\n')}\n\n${results.length || over ? 'Now write your final answer to the user. Read their request again and carry out all of it: if they also wanted something put on the board or built, add that call to the same block.' : `Send only the corrected ${OPEN} block, without any other text. If it cannot be corrected, send an empty list.`}`;
        continue;
      }
      /* A correction that changed nothing leaves the first problem standing */
      const why = failed.length ? failed.map((f) => f.why) : worked === before ? open : [];
      if (why.length) answer += `\n\nNot everything worked: ${why.join('; ')}`;
      if (broken || why === open && open.unread) answer += `\n\n${UNREADABLE}`;
      return { ...r, text: answer.trim() || (worked ? 'Done.' : UNREADABLE) };
    }
  }

  const api = { read, visible, run, UNREADABLE };
  if (typeof module !== 'undefined') module.exports = api;
  else window.agent = api;
})();
