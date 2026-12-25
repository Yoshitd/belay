// Runs, agents and their states. One run is one start of Claude Code; an agent is its first run and the replies to it. No DOM.
import { emptyLog, lastWords, whyFailed } from './events.js';
import { LEVELS, MODELS } from './launch.js';
import { isWithin } from './asks.js';
import { ROLES } from './pstack.js';

/**
 * What run.json says about a run. Written once, before the start, and signed.
 * @typedef {{v:1, id:string, agent:string, kind:'start'|'reply'|'review', at:string, name:string, task:string, project:string, folder:string,
 *   copy:null|{path,root,branch,base,into}, git:boolean, model:string, level:'plan'|'ask'|'edit', session:string, resume:boolean,
 *   review:null|{of:string, round:number, tree:string, mark:string}, sent:string[], pstack:''|keyof import('./pstack.js').ROLES}} Run
 * project: the folder he picked. folder: where the agent works, the copy or the project itself. git: the folder is in a git project.
 * review: set on a reviewer's run; tree is what it looked at, mark is the secret word around its findings. sent: findings this reply hands back.
 * pstack: the kind of work this conversation was started for under pstack, or '' when it was started without.
 */
const text = (x) => typeof x === 'string', abs = (x) => text(x) && x.startsWith('/');
export function parseRun(x) {
  if (!x || x.v !== 1 || !/^[a-z0-9]{8,24}$/.test(x.id) || !/^[a-z0-9]{8,24}$/.test(x.agent) || !['start', 'reply', 'review'].includes(x.kind)) return null;
  if (isNaN(Date.parse(x.at)) || !text(x.name) || !text(x.task) || !abs(x.project) || !abs(x.folder) || !Object.hasOwn(LEVELS, x.level) || !Object.hasOwn(MODELS, x.model) || !/^[\w-]{8,64}$/.test(x.session)) return null;
  const c = x.copy; if (c && !(abs(c.path) && abs(c.root) && text(c.branch) && text(c.base) && text(c.into))) return null;
  const r = x.review; if ((x.kind === 'review') !== !!r || (r && !(text(r.of) && Number.isInteger(r.round) && text(r.tree) && /^[0-9a-f]{16}$/.test(r.mark)))) return null;
  return { ...x, copy: c ?? null, git: x.git === true, resume: x.resume === true, review: r ?? null, sent: Array.isArray(x.sent) ? x.sent.filter(text) : [], pstack: text(x.pstack) && Object.hasOwn(ROLES, x.pstack) ? x.pstack : '' };
}

/** What Belay keeps for itself. Anything unreadable falls back to the plain start. */
export function parseSettings(x) {
  const s = x && typeof x === 'object' ? x : {};
  return { max: Number.isInteger(s.max) && s.max >= 1 && s.max <= 8 ? s.max : 4, notify: s.notify !== false, pstack: s.pstack !== false, recent: (Array.isArray(s.recent) ? s.recent : []).filter(abs).slice(0, 8),
    trusted: Object.fromEntries(Object.entries(s.trusted && typeof s.trusted === 'object' ? s.trusted : {}).filter(([k, v]) => abs(k) && Array.isArray(v)).map(([k, v]) => [k, v.filter(text).slice(-20)])),
    model: Object.hasOwn(MODELS, s.model) ? s.model : '', level: Object.hasOwn(LEVELS, s.level) ? s.level : 'edit' };
}

/**
 * One run as Belay sees it now. Everything but `run` comes from the run's folder and can be read again.
 * ours: the record carries Belay's signature. Without it the run can only be read and stopped. once: what he said yes to for this start alone.
 */
export const newLive = (run) => ({ run, lock: false, pid: null, alive: '', stop: false, exit: null, from: 0, most: 1 << 20, read: false, log: emptyLog(), asks: new Map(), err: '', refused: '', held: null, waits: '', seenAt: 0, ours: true, prompt: '', allow: [], once: '', left: '' });

/** look.sh's lines to one object per run. @returns {{id, lock, pid, alive:''|'alive'|'alone', stop, exit, asks:[string,string][], out:string}[]|null} null when the text is not whole */
export function parseLook(out) {
  const lines = out.trimEnd().split('\n'); if (lines.at(-1) !== 'end') return null;
  const all = []; let r = null;
  const ON = {
    run: (v) => { all.push(r = { id: v, lock: false, pid: null, alive: '', stop: false, exit: null, asks: [], out: '' }); }, lock: () => { r.lock = true; }, stop: () => { r.stop = true; },
    pid: (v) => { const [keeper, agent, since] = v.split(' ').map(Number); r.pid = { keeper, agent, since: since * 1000 }; }, alive: () => { r.alive = 'alive'; }, alone: () => { r.alive = 'alone'; },
    exit: (v) => { try { r.exit = JSON.parse(v); } catch { r.exit = { code: null, signal: 0, asked: false, at: 0 }; } }, ask: (v) => r.asks.push(v.split(' ')), out: (v) => { r.out = v; },
  };
  for (const l of lines.slice(0, -1)) { const i = l.indexOf(' '), k = i < 0 ? l : l.slice(0, i); if (Object.hasOwn(ON, k) && (r || k === 'run')) ON[k](i < 0 ? '' : l.slice(i + 1)); }
  return all;
}

/**
 * Every state a run can be in. group: where the board lists it. on: the agent is running. A run is in exactly one.
 */
export const STATES = {
  held: { word: 'Needs You', group: 'needs', on: false }, waiting: { word: 'Needs You', group: 'needs', on: true },
  starting: { word: 'Starting', group: 'work', on: true }, working: { word: 'Working', group: 'work', on: true },
  queued: { word: 'In Line', group: 'line', on: false },
  done: { word: 'Done', group: 'over', on: false }, failed: { word: 'Failed', group: 'over', on: false }, stopped: { word: 'Stopped', group: 'over', on: false }, lost: { word: 'Lost', group: 'over', on: false },
};
export const GROUPS = { needs: 'Needs You', work: 'Working', line: 'In Line', over: 'Finished' };
const START_LIMIT = 30_000;

export const openAsks = (live) => [...live.asks.values()].filter((a) => a.state === 'open');
/** @param {number} now  only used to notice a start that never happened */
export function stateOf(live, now) {
  if (live.refused) return live.refused === 'cancelled' ? 'stopped' : 'failed';
  if (!live.lock) return live.stop ? 'stopped' : live.held ? 'held' : 'queued';
  if (live.exit) {
    if (live.exit.asked) return 'stopped';
    return live.log.result ? (live.log.result.ok ? 'done' : 'failed') : 'failed';
  }
  if (live.alive) return openAsks(live).length && !live.stop ? 'waiting' : live.log.session ? 'working' : 'starting';
  if (!live.pid) return live.seenAt && now - live.seenAt > START_LIMIT ? 'lost' : 'starting';
  return live.log.result?.ok ? 'done' : 'lost'; // it ended without its keeper; a result it printed still counts
}
/** One sentence on why a run is not simply done, or ''. @returns {{text:string, kind:string}|null} */
export function reasonOf(live, state) {
  if (state === 'failed') return live.refused ? { kind: 'refused', text: live.refused } : whyFailed(live.log, live.exit, live.err);
  if (state === 'lost') return { kind: 'lost', text: 'It ended without saying how. The Mac may have restarted. Reply to let it go on from where it was.' };
  if (state === 'queued' && live.waits) return { kind: 'waits', text: live.waits };
  return null;
}

/** Two folders that hold the same files, so two agents there would disturb each other. */
export const overlap = (a, b) => isWithin(a, b) || isWithin(b, a);
/**
 * Which of the runs in line may start now. Oldest first; never more than max at once; never two in one folder, and never past an older one for that folder.
 * @returns {{start:object[], waits:Map<object,string>}}
 */
export function nextToStart(lives, max, now) {
  const on = lives.filter((l) => STATES[stateOf(l, now)].on), line = lives.filter((l) => ['queued', 'held'].includes(stateOf(l, now))).sort((a, b) => a.run.at.localeCompare(b.run.at) || a.run.id.localeCompare(b.run.id));
  const start = [], waits = new Map(), taken = [...on]; let free = max - on.length;
  for (const l of line) {
    const other = taken.find((t) => overlap(t.run.folder, l.run.folder));
    taken.push(l);
    if (l.held) continue;
    if (other) waits.set(l, other.run.agent === l.run.agent ? 'Starts when the step before it ends.' : `Waits for ${other.run.name}, which has the same folder.`);
    else if (free < 1) waits.set(l, `Waits for a free place. ${max} can work at once.`);
    else { start.push(l); free--; }
  }
  return { start, waits };
}

/**
 * @typedef {{id, name, task, project, copy, git, first:object, last:object, runs:object[], state:string, reason, since:number, until:number, words:string, asks:object[], of:string, round:number, outcome:null|{kind:'in'|'kept'|'thrown'|'tidied', at, commit, into?}, stopping:boolean}} Agent
 * Groups runs into agents, those that need him first, then the newest.
 * @returns {Agent[]}
 */
export function agentsOf(lives, outcomes, now) {
  const by = new Map(); for (const l of [...lives].sort((a, b) => a.run.at.localeCompare(b.run.at) || a.run.id.localeCompare(b.run.id))) by.set(l.run.agent, [...by.get(l.run.agent) ?? [], l]);
  const order = Object.keys(GROUPS);
  return [...by].map(([id, runs]) => {
    const first = runs[0], states = runs.map((r) => stateOf(r, now));
    let i = states.findIndex((s) => STATES[s].on || s === 'held'); if (i < 0) i = states.findIndex((s) => s === 'queued'); if (i < 0) { i = runs.length - 1; while (i > 0 && runs[i].refused === 'cancelled') i--; }
    const last = runs[i], state = states[i], r = first.run;
    return { id, name: r.name, task: r.task, project: r.project, copy: r.copy, git: r.git, folder: r.folder, first, last, runs, state, reason: reasonOf(last, state), since: last.pid?.since ?? Date.parse(last.run.at), until: last.exit?.at ? last.exit.at * 1000 : 0,
      words: lastWords(last.log), asks: runs.flatMap(openAsks), of: r.review?.of ?? '', round: r.review?.round ?? 0, outcome: outcomes.get(id) ?? null, stopping: last.stop && STATES[state].on };
  }).sort((a, b) => order.indexOf(STATES[a.state].group) - order.indexOf(STATES[b.state].group) || (b.until || b.since) - (a.until || a.since));
}
export const reviewsOf = (agents, id) => agents.filter((a) => a.of === id).sort((a, b) => a.round - b.round);
export const isBusy = (a) => a.runs.some((r) => ['queued', 'held', 'starting', 'working', 'waiting'].includes(stateOf(r, Date.now())));

/** '45 s', '12 min', '2 h 05 min' */
export function span(ms) { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')} min`; }
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** '2 working, 1 needs you' */
export function counts(agents) {
  const n = (g) => agents.filter((a) => STATES[a.state].group === g).length, work = n('work'), needs = n('needs'), line = n('line');
  return { work, needs, line, words: [work && `${work} working`, needs && `${needs} ${needs === 1 ? 'needs' : 'need'} you`, line && `${line} in line`].filter(Boolean).join(', ') || 'Nobody is working' };
}
/** The card for the HUD. */
export function card(agents) {
  const c = counts(agents), live = agents.filter((a) => STATES[a.state].group !== 'over');
  return { title: c.words, tone: c.needs ? 'needs-you' : c.work ? 'good' : 'quiet', lines: live.slice(0, 5).map((a) => `${a.name}: ${a.state === 'waiting' ? a.asks[0]?.ask?.title ?? 'asks something' : a.state === 'held' ? 'needs your word to start' : a.state === 'queued' ? 'in line' : a.words || 'starting'}`) };
}
