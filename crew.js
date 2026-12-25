// The crew: all runs, what each is doing, and every step a person can take. It asks the host for facts and never keeps one it cannot read again.
// Only one window is in charge. It holds a lease that it renews; every other window can look, and can take over.
import { addLine, splitLines } from './events.js';
import { answerFor, carried, parseAsk, pathsInside } from './asks.js';
import { makeId, nameFrom, slug } from './launch.js';
import { STATES, agentsOf, isBusy, newLive, nextToStart, overlap, parseLook, reasonOf, reviewsOf, stateOf } from './model.js';
import { roleOf } from './pstack.js';
import { findingLine, makeMark, parseFindings, reviewPrompt, sendBackPrompt } from './review.js';
import { fromB64 } from './seal.js';

const SHOWN = 40;                    // agents read at the start; older ones on request
const OLD = 12 * 3600e3;             // something in line for longer than this is asked about again before it starts
const BEAT = 5000;                   // how often a window renews or checks the lease
const lasts = () => (globalThis.document?.hidden ? 130_000 : 20_000); // a hidden window's timers may run only once a minute
const LOST_AFTER = 6000;             // an answer is read within a second or two
const NOT_IN_CHARGE = 'Another Belay window is in charge, so this one can only look. Press Take Over here first.';
const NOT_OURS = 'Belay did not write this record, or its key is a new one. It can only show this agent and stop it. Its work is in its folder and on its branch.';

/**
 * @param host  machine.js or sample.js
 * @param {{changed:()=>void, news:(kind:'ask'|'held'|'over'|'unsafe', live:object, ask?:object)=>void}} on
 * @param {string} me  names this window; the same after a reload
 */
export function makeCrew(host, { changed, news }, me = crypto.randomUUID()) {
  const lives = new Map(), outcomes = new Map(), notes = new Map(); // notes: agent id -> something Belay did on its own
  let settings = null, older = [], open = true, wake = null, mine = false, beatAt = 0, timer = 0;

  const agents = () => agentsOf(lives.values(), outcomes, Date.now());
  const agent = (id) => { const a = agents().find((x) => x.id === id); if (!a) throw new Error('That agent is not here any more.'); return a; };
  /** Starts, merges and removals happen one after another, so none can change a folder under another. */
  let chain = Promise.resolve();
  const serial = (fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; };
  const stirred = () => { wake?.(); changed(); };
  const tell = (...a) => { if (mine) news(...a); };

  // ---------- who is in charge ----------

  const renew = async () => { beatAt = Date.now(); await host.writeLease({ me, until: beatAt + lasts() }); };
  /** Takes the lease when it is free, or by force. Written and read again after a moment: of two windows that write at once, only the last keeps it. */
  async function claim(force) {
    const x = await host.readLease(); if (!force && x && x.me !== me && x.until > Date.now()) return false;
    await renew(); await new Promise((ok) => setTimeout(ok, 250));
    return (await host.readLease())?.me === me;
  }
  /** True while this window still has the lease. Looks at the file, not at memory. */
  async function holds() {
    if (!mine) return false;
    const x = await host.readLease(); if (x?.me === me) return true;
    mine = false; changed(); return false;
  }
  async function becomeFirst(force) { if (mine || !(await claim(force))) return mine; mine = true; await refresh(); changed(); await advance(); stirred(); return true; }
  const takeOver = () => becomeFirst(true);
  async function beat() { if (!open) return; if (await holds()) { if (Date.now() - beatAt > BEAT - 1000 || globalThis.document?.hidden) await renew(); } else { await refresh(); await becomeFirst(false); } }
  /** Every step a person takes goes through this. */
  const only = (fn) => async (...a) => { if (!(await holds())) throw new Error(NOT_IN_CHARGE); return fn(...a); };
  const ours = (a) => { if (a.runs.some((l) => !l.ours)) throw new Error(NOT_OURS); return a; };

  // ---------- reading ----------

  const show = (list) => { for (const x of list) lives.set(x.run.id, Object.assign(newLive(x.run), { refused: x.refused, base: x.base, ours: x.ours, prompt: x.prompt, allow: x.allow, seenAt: Date.now(), quiet: true })); for (const x of list) if (x.outcome?.kind) outcomes.set(x.run.agent, x.outcome); };
  const readAll = async () => { while (!(await look(0))); };
  /** What was in line before this window looked is not simply started: a changed record never is, and an old one is asked about. */
  function settle() {
    for (const l of lives.values()) {
      if (!l.quiet) continue;
      if (stateOf(l, Date.now()) === 'queued' && !l.ours) l.refused = 'Something other than Belay wrote this order, so it was not started.';
      if (stateOf(l, Date.now()) === 'queued' && Date.now() - Date.parse(l.run.at) > OLD) l.held = { kind: 'old' };
      l.quiet = false;
    }
  }
  /** Finds every run again from the folders. Resolves once each of the newest agents has been read to its end. */
  async function load() {
    settings = await host.settings();
    const all = (await Promise.all((await host.ids()).map(host.readRun))).filter(Boolean), newest = new Set(); // ids come newest first
    for (const x of all) if (newest.size < SHOWN) newest.add(x.run.agent);
    show(all.filter((x) => newest.has(x.run.agent))); older = all.filter((x) => !newest.has(x.run.agent));
    await readAll(); settle(); mine = await claim(false);
    changed(); advance(); watch(); timer = setInterval(() => beat().catch(console.warn), BEAT);
  }
  async function loadOlder() { show(older); older = []; await readAll(); settle(); changed(); }
  /** Reads again what another window may have added or changed. */
  let refreshing = null;
  const refresh = () => (refreshing ??= (async () => {
    settings = await host.settings();
    const known = new Set(older.map((x) => x.run.id)), ids = (await host.ids()).filter((id) => !known.has(id));
    for (const x of (await Promise.all(ids.map(host.readRun))).filter(Boolean)) {
      const l = lives.get(x.run.id);
      if (!l) show([x]); else { if (x.refused) l.refused = x.refused; if (x.outcome?.kind) outcomes.set(x.run.agent, x.outcome); }
    }
    await readAll(); settle(); stirred();
  })().finally(() => { refreshing = null; }));

  const watched = () => [...lives.values()].filter((l) => !l.read && !l.refused && !(l.held && !l.lock));
  /** One look at every run that can still change. Resolves true when there is nothing more to read right now. */
  let looking = Promise.resolve();
  const look = (wait) => { const p = looking.then(() => lookOnce(wait)); looking = p.catch(() => {}); return p; }; // never two at once: each goes on from the byte the last one ended at
  async function lookOnce(wait) {
    const list = watched(); if (!list.length) return true;
    const seen = parseLook(await host.look(wait, list.map((l) => ({ id: l.run.id, from: l.from, most: l.most }))));
    if (!seen) throw new Error('Belay could not read its folder.');
    let all = true;
    for (const x of seen) { const l = lives.get(x.id); if (l && !(await take(l, x))) all = false; }
    return all;
  }
  async function take(l, x) {
    const before = stateOf(l, Date.now());
    if (!l.err && (x.exit || (x.pid && !x.alive))) l.err = await host.readErr(x.id).catch(() => ''); // before the end shows, so its reason is right at once
    if (x.lock && !l.lock) l.seenAt = Date.now();
    Object.assign(l, { lock: l.lock || x.lock, pid: x.pid, alive: x.alive, stop: l.stop || x.stop, exit: x.exit, left: x.exit?.left || l.left });
    const bytes = x.out ? fromB64(x.out) : new Uint8Array(0), { lines, used } = splitLines(bytes), full = bytes.length >= l.most;
    for (const line of lines) addLine(l.log, line);
    l.from += used;
    if (full && !used) l.most *= 4; // one line longer than a whole read
    for (const [id, state] of x.asks) await takeAsk(l, id, state);
    const ended = !!l.exit || (!!l.pid && !l.alive) || stateOf(l, Date.now()) === 'lost';
    if (ended && !full) l.read = true;
    if (/bypass/i.test(l.log.mode) && !l.stop && !ended && mine) {
      l.stop = true; notes.set(l.run.agent, 'This agent was allowed to do everything without asking, so Belay stopped it. Look for bypassPermissions in your Claude Code settings.');
      l.left = await host.stop(l.run, l.pid, l.alive === 'alone'); tell('unsafe', l);
    }
    const after = stateOf(l, Date.now());
    if (!l.quiet && STATES[before].on && STATES[after].group === 'over') tell('over', l);
    return !full;
  }
  async function takeAsk(l, id, state) {
    const known = l.asks.get(id);
    if (known) { // an answer that has not arrived after a few seconds was lost or written over, so the question is asked again
      if (state === 'open' && known.state === 'sent') { if (Date.now() - known.sentAt < LOST_AFTER) return; known.tries++; }
      known.state = state; return;
    }
    const a = { id, run: l.run.id, state, ask: null, hash: '', sentAt: 0, tries: 0 };
    if (state !== 'open') { l.asks.set(id, a); return; }
    try {
      const { text, hash } = await host.readAsk(l.run.id, id), first = parseAsk(text, l.run.folder), leads = await host.leads(l.run.folder, pathsInside(first.tool, first.input, l.run.folder)).catch(() => ['some path in it, which could not be followed']);
      a.hash = hash; a.ask = leads.length ? parseAsk(text, l.run.folder, leads) : first;
    } catch { return; } // answered or gone in between; the next look tells
    l.asks.set(id, a); if (!l.quiet) tell('ask', l, a);
  }
  /** Runs as long as the window does. The wait happens in the look itself, because a hidden window's own timers are slowed down. */
  async function watch() {
    let trouble = 0, done = true;
    while (open) {
      if (!watched().length) await new Promise((ok) => { wake = ok; });
      try {
        done = await look(done ? 1 : 0); if (Date.now() - beatAt > BEAT) await beat();
        trouble = 0; changed(); if (done) await advance();
      } catch (e) { console.warn(e); if (++trouble === 3) news('unsafe', null, { message: e.message }); await new Promise((ok) => setTimeout(ok, 2000)); }
    }
  }

  // ---------- starting ----------

  const refuse = async (l, why) => { l.refused = why; l.stop = true; await host.refuse(l.run, why); };
  /** Starts what may start now. The only place an agent is started from. */
  const advance = () => serial(async () => {
    if (!mine || !open) return;
    const { start, waits } = nextToStart([...lives.values()], settings.max, Date.now());
    for (const l of lives.values()) l.waits = waits.get(l) ?? '';
    if (!start.length || !(await holds())) return;
    for (const l of start) await launch(l);
    stirred();
  });
  async function launch(l) {
    const r = l.run;
    try {
      if (!l.ours) throw new Error('Something other than Belay wrote this order, so it was not started.');
      if (!(await host.hasFolder(r.folder))) throw new Error('Its folder is not there any more.');
      if (r.kind !== 'review' && !(await mayStart(l))) return; // a reviewer loads nothing from the folder it judges
      if (r.git && !r.copy && r.kind === 'start') { l.base = await host.git.mark(r.folder, r.agent); await host.saveBase(r, l.base); }
      if (l.stop) return; // cancelled while this was being read
      await host.start(r, { prompt: l.prompt, allow: l.allow });
      l.lock = true; l.seenAt = Date.now();
    } catch (e) { if (host.isCrowded(e)) l.waits = 'This Mac has no room for another program right now. It starts as soon as it does.'; else await refuse(l, e.message); }
  }
  /**
   * Whether he trusts what the folder itself can run. His yes is remembered only for a fresh copy of his own commit, or a folder that runs nothing of its own.
   * Anywhere an agent may have worked, a program the folder names can do something else by now, so he is asked for each start.
   */
  async function mayStart(l) {
    const r = l.run, x = await host.inspect(r.folder, r.copy?.root), trusted = settings.trusted[r.project] ?? [], keeps = x.whole && ((!!r.copy && r.kind === 'start') || !x.runs);
    if (l.once === x.sum || (keeps && trusted.includes(x.sum))) return true;
    l.held = { kind: 'trust', sum: x.sum, keeps, again: trusted.length > 0, rules: x.rules }; tell('held', l); return false;
  }
  async function enter(run, { prompt, allow = [] }) { await host.saveRun(run, { prompt, allow }); lives.set(run.id, Object.assign(newLive(run), { base: '', prompt, allow, seenAt: Date.now() })); stirred(); advance(); }
  const fresh = (o) => ({ v: 1, at: new Date().toISOString(), model: '', resume: false, review: null, sent: [], copy: null, pstack: '', ...o });
  /** What a new conversation is started for under pstack, or '' when it is switched off or not installed. */
  const under = async (o) => (settings.pstack && await host.pstack() ? roleOf(o) : '');

  /** @param {{task, name, folder, ownCopy:boolean, model, level}} order. Resolves the new agent's id. */
  async function start({ task, name, folder, ownCopy, model, level }) {
    if (!task.trim()) throw new Error('Write what the agent should do.');
    const project = await host.folder(folder), repo = await host.git.look(project), id = makeId(), called = (name.trim() || nameFrom(task)).slice(0, 60);
    const copy = ownCopy && repo.kind === 'repo' ? await serial(() => host.git.makeCopy(repo, `${slug(called)}-${id.slice(-4)}`)) : null;
    const { work = project, ...kept } = copy ?? {};
    const run = fresh({ id, agent: id, kind: 'start', name: called, task, project, folder: work, copy: copy && kept, git: repo.kind === 'repo', model, level, session: crypto.randomUUID(), pstack: await under({ kind: 'start', level, task }) });
    try { await enter(run, { prompt: task }); } catch (e) { if (copy) await host.git.throwAway(kept).catch(console.warn); throw e; }
    await saveSettings({ recent: [project, ...settings.recent.filter((p) => p !== project)].slice(0, 8), model, level });
    return id;
  }
  /** A follow-up in the same conversation. While the agent works, it waits in line. */
  async function reply(id, { text, level, prompt = text, sent = [] }) {
    const a = ours(agent(id)), prev = a.runs.at(-1).run, gone = a.outcome && a.outcome.kind !== 'in';
    if (!text.trim()) throw new Error('Write a reply first.');
    if (gone || !(await host.hasFolder(a.folder))) throw new Error('Its folder is gone, so it cannot go on.');
    const began = a.runs.findLast((l) => l.log.session), resume = !!began || isBusy(a), wanted = a.of ? 'plan' : level ?? prev.level;
    const was = wanted === 'plan' ? { rules: [], edits: false } : carried((await Promise.all(a.runs.map((l) => host.answers(l.run.id)))).flat()); // Plan Only means that nothing is allowed in advance
    const run = fresh({ ...prev, id: makeId(), at: new Date().toISOString(), kind: a.of ? 'review' : 'reply', task: text, level: wanted === 'ask' && was.edits ? 'edit' : wanted, session: (began?.run ?? prev).session, resume, sent });
    if (!resume) run.session = crypto.randomUUID();
    await enter(run, { prompt: resume ? prompt : `${a.first.prompt || a.task}\n\n${prompt}`, allow: was.rules });
  }
  const retry = (id) => reply(id, { text: 'Go on from where you stopped.', prompt: agent(id).runs.some((l) => l.log.session) ? undefined : '' });

  /** Every run that is not over ends: those in line never start. */
  async function stop(id) {
    for (const l of agent(id).runs) {
      const s = stateOf(l, Date.now());
      if (STATES[s].on) { l.stop = true; l.left = await host.stop(l.run, l.pid, l.alive === 'alone') || l.left; } else if (s === 'queued' || s === 'held') await refuse(l, 'cancelled');
    }
    stirred();
  }
  /** verdict: see answerFor. The answer is signed for exactly the request on screen. Resolves false when the question was answered or closed already. */
  async function answer(runId, askId, verdict) {
    const l = lives.get(runId), a = l?.asks.get(askId); if (a?.state !== 'open' || !a.ask) return false;
    if (!l.ours) throw new Error(NOT_OURS);
    a.state = 'sent'; a.sentAt = Date.now(); // before anything is waited for, so the first press counts whatever is read first
    try { if (!(await holds())) throw new Error(NOT_IN_CHARGE); await host.answer(runId, askId, a.hash, answerFor(a.ask, verdict)); } catch (e) { a.state = 'open'; throw e; } finally { changed(); }
    return true;
  }
  /** The answer to a run that is held back: trust its folder as it is now, or start after a long wait. */
  async function release(runId, yes) {
    const l = lives.get(runId); if (!l?.held) return;
    const { kind, sum, keeps } = l.held;
    if (!yes) { await refuse(l, kind === 'trust' ? 'You did not trust this folder, so the agent did not start.' : 'cancelled'); stirred(); return; }
    if (kind === 'trust') { l.once = sum; if (keeps) await saveSettings({ trusted: { ...settings.trusted, [l.run.project]: [...(settings.trusted[l.run.project] ?? []), sum] } }); }
    l.held = null; stirred(); await advance();
  }
  const saveSettings = (part) => { settings = { ...settings, ...part }; changed(); return host.saveSettings(settings); };

  // ---------- what it changed ----------

  const baseOf = (a) => a.copy?.base ?? a.first.base, whereOf = (a) => a.copy?.path ?? a.folder;
  /** @returns {Promise<{tree, text, files, into:string, dirty:string[], tip:string, commits:object[], apart:boolean}|null>} null when there is nothing to compare with */
  const changes = (id) => serial(async () => {
    const a = agent(id); if (!a.git || !baseOf(a) || (a.outcome && a.outcome.kind !== 'in') || !(await host.hasFolder(whereOf(a)))) return null;
    const c = await host.git.changes(whereOf(a), baseOf(a), a.id);
    return { ...c, ...(a.copy ? await host.git.ahead(a.copy) : { into: '', dirty: [], tip: '', commits: [], apart: false }) };
  });
  /** Runs a last step on an agent's copy, only while nothing works where the step writes, and writes down how it ended. */
  const finish = (id, kind, fn) => serial(async () => {
    const a = ours(agent(id)); if (!a.copy) throw new Error('This agent worked in your own folder, so there is no copy.');
    const busy = (folder) => [...lives.values()].find((l) => STATES[stateOf(l, Date.now())].on && overlap(l.run.folder, folder));
    if (busy(a.copy.path) || isBusy(a)) throw new Error('Something is still working in this copy or waiting to. Stop it first.');
    const other = kind === 'in' && busy(a.copy.root); if (other) throw new Error(`${other.run.name} is working in your project folder right now. Wait until it is done, or stop it, then bring this in.`);
    const r = await fn(a), o = { kind, at: new Date().toISOString(), commit: r?.commit ?? '', ...(r?.into && { into: r.into }) };
    outcomes.set(id, o); await host.saveOutcome(id, o); changed();
    return o;
  });
  const message = (a) => `${a.name}\n\n${a.task.trim().slice(0, 1500)}\n\nMade by an agent in Belay.`;
  const bringIn = (id, { seen, tip, into }) => finish(id, 'in', (a) => host.git.bringIn(a.copy, { seen, tip, into, message: message(a), key: a.id }));
  /** Files that would go with the copy because git ignores them. keep and tidy need this very list back. */
  const loose = async (id) => { const a = agent(id); return a.copy && (await host.hasFolder(a.copy.path)) ? host.git.ignored(a.copy) : []; };
  const keep = (id, also = []) => finish(id, 'kept', (a) => host.git.keepBranch(a.copy, message(a), also));
  const throwAway = (id) => finish(id, 'thrown', (a) => host.git.throwAway(a.copy));
  const tidy = (id, also = []) => finish(id, 'tidied', async (a) => { await host.git.tidy(a.copy, also); return a.outcome; });

  // ---------- the second pair of eyes ----------

  const findingsOf = (reviewer) => (reviewer.state === 'done' ? parseFindings(reviewer.last.log.result?.text ?? '', reviewer.first.run.review.mark) : null);
  const answerText = (a) => a.runs.findLast((l) => l.log.result?.text)?.log.result.text ?? '';
  async function review(id, model) {
    const a = ours(agent(id)); if (isBusy(a)) throw new Error('Wait until it is done, then review it.');
    const c = await changes(id); if (!c?.files.length) throw new Error('There are no changes to review.');
    const earlier = reviewsOf(agents(), id), round = Math.max(0, ...earlier.map((r) => r.round)) + 1, rid = makeId(), mark = makeMark();
    const run = fresh({ id: rid, agent: rid, kind: 'review', name: `Review ${round}: ${a.name}`.slice(0, 60), task: `Try to break what ${a.name} did.`, project: a.project, folder: a.folder, git: false, model: model ?? a.first.run.model, level: 'plan', session: crypto.randomUUID(), review: { of: id, round, tree: c.tree, mark }, pstack: await under({ kind: 'review' }) });
    await enter(run, { prompt: reviewPrompt({ mark, task: a.task, replies: a.runs.slice(1).filter((l) => l.run.kind === 'reply' && !l.run.sent.length).map((l) => l.run.task), changes: c, base: baseOf(a), answer: answerText(a), round, earlier: a.runs.flatMap((l) => l.run.sent) }) });
    return rid;
  }
  const sendBack = (id, picked, extra = '') => reply(id, { text: extra.trim() || `Fix ${picked.length} ${picked.length === 1 ? 'finding' : 'findings'} of the review.`, prompt: sendBackPrompt(picked, extra), sent: picked.map(findingLine) });

  return { load, loadOlder, refresh, agents, agent, answer, changes, loose, findingsOf, notes, takeOver, beat,
    ...Object.fromEntries(Object.entries({ start, reply, retry, stop, release, bringIn, keep, throwAway, tidy, review, sendBack, saveSettings }).map(([k, fn]) => [k, only(fn)])),
    stateFor: (l) => { const state = stateOf(l, Date.now()); return { state, reason: reasonOf(l, state) }; },
    get settings() { return settings; }, get older() { return new Set(older.map((x) => x.run.agent)).size; }, get inCharge() { return mine; },
    /** Ends this window's part. The lease is given back, so the next window need not wait. */
    async close() { if (!open) return; open = false; clearInterval(timer); wake?.(); if (await holds().catch(() => false)) { mine = false; await host.writeLease({ me: '', until: 0 }).catch(() => {}); } } };
}
