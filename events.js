// What an agent did, read from the lines Claude Code prints. No DOM, no clock: the same lines always give the same log.

/** Splits bytes into whole lines. Bytes after the last line break are left for the next read. */
export function splitLines(bytes) {
  const end = bytes.lastIndexOf(10);
  if (end < 0) return { lines: [], used: 0 };
  return { lines: new TextDecoder().decode(bytes.subarray(0, end)).split('\n').filter((l) => l.trim()), used: end + 1 };
}

const KEEP = 20000; // characters of one output kept for reading on screen; the file has all of it
const cut = (s) => (s.length > KEEP ? { text: s.slice(0, KEEP), more: s.length - KEEP } : { text: s, more: 0 });

/**
 * @typedef {{id:string, kind:'text'|'think'|'tool'|'note', parent:string, text:string, more:number,
 *   name?:string, input?:object, state?:'running'|'done'|'error', tone?:'bad'}} Step   parent: the step of the helper it belongs to, or ''
 * @typedef {{session:string, model:string, mode:string, key:string, steps:Step[], tools:Map<string,Step>, result:null|{ok:boolean, why:string, text:string, cost:number|null, ms:number, refused:number, aborted:boolean}, skipped:number}} Log
 */
export const emptyLog = () => ({ session: '', model: '', mode: '', key: '', steps: [], tools: new Map(), result: null, skipped: 0 });

const str = (x) => (typeof x === 'string' ? x : '');
/** Tool output comes as text or as a list of blocks. */
const outputText = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b?.type === 'text' ? str(b.text) : `[${str(b?.type) || 'data'}]`)).join('\n') : c == null ? '' : JSON.stringify(c, null, 1));
const push = (log, step) => { log.steps.push({ id: `n${log.steps.length}`, parent: '', text: '', more: 0, ...step }); };
const note = (text, tone) => (log) => push(log, { kind: 'note', text, tone });

const BLOCKS = {
  text: (log, b, parent) => { if (str(b.text).trim()) push(log, { kind: 'text', parent, ...cut(b.text) }); },
  thinking: (log, b, parent) => { if (str(b.thinking).trim()) push(log, { kind: 'think', parent, ...cut(b.thinking) }); },
  tool_use: (log, b, parent) => {
    if (!str(b.id) || log.tools.has(b.id)) return;
    push(log, { kind: 'tool', id: b.id, parent, name: str(b.name) || 'tool', input: b.input && typeof b.input === 'object' ? b.input : {}, state: 'running' });
    log.tools.set(b.id, log.steps.at(-1));
  },
  tool_result: (log, b) => { const s = log.tools.get(b.tool_use_id); if (s) Object.assign(s, cut(outputText(b.content)), { state: b.is_error ? 'error' : 'done' }); },
};
const blocks = (log, e, allowed) => {
  const c = e.message?.content;
  for (const b of Array.isArray(c) ? c : typeof c === 'string' ? [{ type: 'text', text: c }] : []) if (allowed.includes(b?.type)) BLOCKS[b.type](log, b, str(e.parent_tool_use_id));
};
const SYSTEM = {
  init: (log, e) => { log.session = str(e.session_id) || log.session; log.model = str(e.model); log.mode = str(e.permissionMode); log.key = str(e.apiKeySource); },
  compact_boundary: note('The conversation got long, so Claude Code shortened its beginning.'),
  api_retry: note('Claude did not answer. Trying again.'),
};
const time = (s) => new Date(s * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const TYPES = {
  system: (log, e) => { if (SYSTEM[e.subtype]) SYSTEM[e.subtype](log, e); else log.skipped++; },
  assistant: (log, e) => blocks(log, e, ['text', 'thinking', 'tool_use']),
  user: (log, e) => blocks(log, e, ['tool_result']),
  rate_limit_event: (log, e) => {
    const i = e.rate_limit_info ?? {};
    if (i.status === 'rejected') note(`Your plan's limit is reached${i.resetsAt ? `. It opens again at ${time(i.resetsAt)}` : ''}.`, 'bad')(log);
  },
  result: (log, e) => {
    const text = str(e.result) || (Array.isArray(e.errors) ? e.errors.map(String).join('\n') : ''), aborted = /^aborted/.test(str(e.terminal_reason));
    log.result = { ok: e.is_error !== true, why: str(e.subtype), text, cost: Number.isFinite(e.total_cost_usd) ? e.total_cost_usd : null, ms: +e.duration_ms || 0, refused: Array.isArray(e.permission_denials) ? e.permission_denials.length : 0, aborted };
    for (const s of log.tools.values()) if (s.state === 'running') s.state = 'error';
  },
};
/** Adds one printed line to the log. A line that is not JSON or has an unknown type is counted and left out. */
export function addLine(log, line) {
  let e; try { e = JSON.parse(line); } catch { log.skipped++; return log; }
  if (e && Object.hasOwn(TYPES, e.type)) TYPES[e.type](log, e); else log.skipped++;
  return log;
}
export const replay = (lines) => lines.reduce(addLine, emptyLog());

// ---------- in words ----------

const base = (p) => str(p).split('/').filter(Boolean).pop() ?? 'a file';
const short = (s, n = 70) => { const t = str(s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const site = (u) => { try { return new URL(u).host; } catch { return 'a page'; } };
const file = (verb) => (i) => `${verb} ${base(i.file_path ?? i.notebook_path ?? i.path)}`;
const WORDS = {
  Read: file('Reading'), Write: file('Writing'), Edit: file('Editing'), MultiEdit: file('Editing'), NotebookEdit: file('Editing'),
  Bash: (i) => `Running ${short(i.command) || 'a command'}`, BashOutput: () => 'Reading what a command printed', KillShell: () => 'Stopping a command', Monitor: (i) => `Watching ${short(i.command) || 'a command'}`,
  Grep: (i) => `Searching for ${short(i.pattern, 40)}`, Glob: (i) => `Looking for files like ${short(i.pattern, 40)}`, LS: file('Looking into'),
  WebFetch: (i) => `Reading ${site(i.url)}`, WebSearch: (i) => `Searching the web for ${short(i.query, 50)}`,
  Task: (i) => `Helper: ${short(i.description, 50) || 'working'}`, Agent: (i) => `Helper: ${short(i.description, 50) || 'working'}`,
  TodoWrite: () => 'Planning its steps', TaskCreate: () => 'Planning its steps', TaskUpdate: () => 'Planning its steps', Skill: (i) => `Using the skill ${short(i.skill ?? i.command, 40)}`, ExitPlanMode: () => 'Finishing its plan',
};
export function toolWords(name, input = {}) {
  if (Object.hasOwn(WORDS, name)) return WORDS[name](input);
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  return m ? `Using ${m[2].replaceAll('_', ' ')} from ${m[1].replaceAll('_', ' ')}` : `Using ${name}`;
}
/** The last thing that happened, for the board. */
export function lastWords(log) {
  for (let i = log.steps.length - 1; i >= 0; i--) {
    const s = log.steps[i];
    if (s.kind === 'tool') return toolWords(s.name, s.input);
    if (s.kind === 'note' || s.kind === 'text') return short(s.text.replace(/^#+ /gm, '').replace(/[*`]/g, ''), 90);
    if (s.kind === 'think') return 'Thinking';
  }
  return '';
}
/** Files its own edits touched, for a folder without git. */
export const editedFiles = (log) => [...new Set(log.steps.filter((s) => s.kind === 'tool' && s.state === 'done' && ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(s.name)).map((s) => str(s.input.file_path ?? s.input.notebook_path)).filter(Boolean))];

export const PROBLEMS = {
  signin: 'Claude Code is not signed in. Open Terminal, run claude, sign in, then try again here.',
  limit: 'Your plan\'s limit is reached. Try again when it opens.',
};
/** Why a run failed, in plain words. err: the end of what the program printed as errors. @returns {{text:string, kind:'signin'|'limit'|'other'}} */
export function whyFailed(log, exit, err) {
  const said = [log.result?.ok === false ? log.result.text : '', err].filter(Boolean).join('\n');
  if (/\/login|not logged in|invalid (api key|authentication)|oauth|authentication_(error|failed)|\b401\b/i.test(said)) return { kind: 'signin', text: PROBLEMS.signin };
  if (/usage limit|limit reached|hit your .*limit|rate.?limit/i.test(said)) return { kind: 'limit', text: `${PROBLEMS.limit}${log.result?.text ? ` Claude said: ${short(log.result.text, 160)}` : ''}` };
  if (log.result?.why === 'error_max_turns') return { kind: 'other', text: 'It reached the most steps it may take. Reply to let it go on.' };
  if (said.trim()) return { kind: 'other', text: short(said.trim().split('\n').slice(-3).join(' '), 300) };
  return { kind: 'other', text: exit?.signal ? 'Something on this Mac ended it.' : `Claude Code ended with the code ${exit?.code ?? 'unknown'} and gave no reason.` };
}
/** True when the program says it uses an API key, which costs money, and not the person's plan. */
export const usesKey = (log) => !['', 'none', 'oauth'].includes(log.key.toLowerCase());
