// Belay: what is on screen, and the wiring between the crew, the views and the Mac.
import { el, installStrip, openDesk, savedTheme, setIcon, setTheme, toast } from './kit.js';
import { putCard } from './cards.js';
import { STATES, card, counts, isBusy, plural, reviewsOf } from './model.js';
import { findClaude, macHost } from './machine.js';
import { makeCrew } from './crew.js';
import { editedFiles, usesKey } from './events.js';
import { drawIcon, icon, trayIcon } from './icon.js';
import { button, keyed, sure } from './pieces.js';
import { askView, heldView } from './view-ask.js';
import { drawBoard, head, replyLine, transcript } from './view-agent.js';
import { changesView, noGitView } from './view-changes.js';
import { emptyCover, newAgentDialog, settingsDialog, setupCover } from './forms.js';

const $ = (id) => document.getElementById(id), dialog = $('dialog'), OPEN_KEYS = 'Alt+Shift+B';
const S = {
  phase: 'opening',            // opening | setup | open
  selected: null,              // agent id
  tab: 'steps',                // steps | changes
  pane: 'board',               // board | one: which half a narrow window shows
  changes: new Map(),          // agent id -> {kind:'loading'} | {kind:'ready', value} | {kind:'none'} | {kind:'error', why}, with the run count it was read at
  picked: new Map(),           // agent id -> {review: agent id, set: Set of finding numbers}
  doing: '',                   // the last step under way, in words
  missing: [],                 // permissions not given
 
};
let crew = null, host = null, desk = null, claude = null;

const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { console.warn(e); toast(e.message, undefined, 12000); } };

// ---------- the changes of the agent on show ----------

const stampOf = (a) => `${a.runs.length}:${a.state}`;
async function loadChanges(a, force = false) {
  const old = S.changes.get(a.id); if (!force && old && (old.kind === 'loading' || old.stamp === stampOf(a))) return;
  const stamp = stampOf(a); S.changes.set(a.id, { ...old, kind: old?.value ? 'ready' : 'loading', stamp }); draw();
  try { const value = await crew.changes(a.id); S.changes.set(a.id, value ? { kind: 'ready', value, stamp } : { kind: 'none', stamp }); } catch (e) { S.changes.set(a.id, { kind: 'error', why: e.message, stamp }); }
  draw();
}
const reviewsFor = (a) => reviewsOf(crew.agents(), a.id).map((agent) => ({ agent, round: agent.round, state: agent.state, found: crew.findingsOf(agent) }));
function pickedFor(a, reviews) {
  const last = reviews.at(-1); if (!last?.found) return new Set();
  const p = S.picked.get(a.id); if (p?.review === last.agent.id) return p.set;
  const set = new Set(last.found.findings.flatMap((f, i) => (f.severity === 'low' ? [] : [i]))); S.picked.set(a.id, { review: last.agent.id, set });
  return set;
}

// ---------- steps he takes ----------

function openAgent(id, tab = 'steps') { S.selected = id; S.tab = tab; S.pane = 'one'; draw(); }
/** Resolves false when the answer was not given, so the question can be answered again. */
async function answer(a, verdict) {
  try { if (!(await crew.answer(a.run, a.id, verdict))) toast('That question is closed already.'); $('one').querySelector('h2')?.focus(); return true; } catch (e) { console.warn(e); toast(`Your answer did not reach the agent. ${e.message}`, undefined, 12000); return false; }
}
const release = guard((live, yes) => crew.release(live.run.id, yes));
const doing = (text, fn) => guard(async (...a) => { if (S.doing) return; S.doing = text; draw(); try { await fn(...a); } finally { S.doing = ''; draw(); } });
const send = async (id, r) => { try { await crew.reply(id, r); S.tab = 'steps'; } catch (e) { toast(e.message, undefined, 12000); throw e; } };
const FINISH = {
  bring: { label: (a, c) => (c.into ? `Bring Changes Into ${c.into}` : 'Bring Changes In'), busy: 'Bringing the changes in', run: async (a, c) => { const o = await crew.bringIn(a.id, { seen: c.tree, tip: c.tip, into: c.into }); toast(`The changes are in ${o.into} now. Nothing was sent to a server.`); await loadChanges(crew.agent(a.id), true); } },
  review: { label: () => 'Review This', busy: 'Starting the review', run: async (a) => { await crew.review(a.id); toast('Another agent tries to break it now.'); } },
  keep: { label: () => 'Keep The Branch', busy: 'Keeping the branch', first: (a) => letGo(a, 'Keep The Branch'), run: async (a, c, also) => { await crew.keep(a.id, also); toast(`The work is on the branch ${a.copy.branch}. The copy is gone.`); } },
  tidy: { label: () => 'Remove The Copy', busy: 'Removing the copy', first: (a) => letGo(a, 'Remove The Copy'), run: async (a, c, also) => { await crew.tidy(a.id, also); toast('The copy is gone. Its changes are in your project.'); } },
  drop: { label: () => 'Throw Away', busy: 'Throwing it away', first: (a) => sure(dialog, { title: 'Throw This Work Away?', text: `The copy and the branch ${a.copy.branch} are deleted for good, with everything ${a.name} did there. Your own folder stays as it is.`, yes: 'Throw Away', no: 'Keep It' }), run: async (a) => { await crew.throwAway(a.id); toast('The copy and its branch are gone.'); } },
};
/** Names the files that would go with the copy because git ignores them. Resolves the list he agreed to, or false. */
async function letGo(a, yes) {
  const list = await crew.loose(a.id); if (!list.length) return [];
  return (await sure(dialog, { title: 'These Files Go With The Copy', text: `git ignores them, so they are on no branch: ${list.slice(0, 12).join(', ')}${list.length > 12 ? ` and ${list.length - 12} more` : ''}. Open the folder first if you want to keep any.`, yes })) && list;
}
const finish = guard(async (name, a, c) => { const { first, busy, run } = FINISH[name], also = first ? await first(a) : []; if (also) await doing(busy, run)(a, c, also); });
const newAgent = () => newAgentDialog(dialog, { settings: crew.settings, pstack: () => host.pstack(), inspect: async (p) => host.git.look(await host.folder(p)), pick: host.pickFolder, free: () => counts(crew.agents()).work + counts(crew.agents()).needs < crew.settings.max, start: async (o) => { openAgent(await crew.start(o)); } });
const openSettings = () => settingsDialog(dialog, { settings: () => crew.settings, save: guard((p) => crew.saveSettings(p)), pstack: () => host.pstack(), missing: () => S.missing, permissions: guard(async () => { await desk.d.permissions.manage(); }), shortcut: 'Option+Shift+B', claude: claude ? `Claude Code ${claude.version}, ${claude.path}` : 'In the installed app, agents run on the Claude Code of your Mac.' });

// ---------- draw ----------

let queued = false;
function draw() { if (queued) return; queued = true; queueMicrotask(() => { queued = false; paint(); }); }

const OUTCOME = {
  in: (o) => `Its changes are in ${o.into}. Reply to let it go on in the same copy, or remove the copy.`, kept: (o, a) => `The work is on the branch ${a.copy.branch}. The copy is gone.`,
  thrown: () => 'You threw this work away. Its steps are still here to read.', tidied: () => 'Its changes are in your project, and the copy is gone.',
};
const one = { id: null, head: el('header.b-one-head'), notes: el('div.b-notes'), asks: el('div.b-asks'), tabs: el('div.b-tabs', { role: 'group', 'aria-label': 'Show' }), steps: transcript(), changes: el('div.b-scroll'), foot: el('footer.b-foot-bar') };
const reply = replyLine({ send }), last = el('div.b-row.b-last'); one.foot.append(last, reply); let changesSig = '', headSig = '', lastSig = '', tabSig = '', noteSig = '';

/** The one pink button: what he most likely does next. */
function mainStep(a) {
  if (!a) return 'new'; if (a.asks.length || a.state === 'held') return 'ask';
  const c = S.changes.get(a.id), files = c?.kind === 'ready' && c.value.files.length, over = !isBusy(a);
  if (S.tab === 'changes' && over && a.copy && files && !c.value.apart && a.outcome?.kind !== 'in') return 'bring';
  return S.tab === 'steps' && over && files && !a.outcome ? 'show' : 'new';
}
function paint() {
  document.body.dataset.phase = S.phase; if (S.phase !== 'open') return;
  const agents = crew.agents(); if (!agents.some((a) => a.id === S.selected)) S.selected = null;
  const a = agents.find((x) => x.id === S.selected) ?? null, main = mainStep(a);
  $('main').dataset.pane = a && S.pane === 'one' ? 'one' : 'board'; $('main').dataset.empty = String(!agents.length);
  $('charge').hidden = crew.inCharge; const words = agents.length ? counts(agents).words : ''; if ($('counts').textContent !== words) $('counts').textContent = words; $('new').classList.toggle('ct-btn--outline', main !== 'new'); $('new').disabled = false;
  drawBoard($('board'), { agents, selected: S.selected, older: crew.older, findingsOf: crew.findingsOf }, { open: openAgent, showOlder: guard(crew.loadOlder) });
  $('cover').hidden = !!a; if (!a && $('cover').dataset.kind !== String(!agents.length)) { $('cover').dataset.kind = String(!agents.length); $('cover').replaceChildren(agents.length ? el('p.b-choose', {}, 'Choose an agent on the left to see its steps.') : emptyCover()); }
  $('one').hidden = !a; if (a) paintOne(a, main); else one.id = null;
}
function paintOne(a, main) {
  if (one.id !== a.id) { one.id = a.id; headSig = changesSig = lastSig = tabSig = noteSig = ''; $('one').replaceChildren(one.head, one.notes, one.asks, one.tabs, one.steps, one.changes, one.foot); }
  if (!isBusy(a) && a.git) loadChanges(a);
  const c = S.changes.get(a.id), reviews = reviewsFor(a), files = c?.kind === 'ready' ? c.value.files.length : null;
  if (a.of && S.tab === 'changes') S.tab = 'steps';

  const h = [a.name, a.state, a.stopping, a.last.log.model, a.last.run.level].join('|');
  if (h !== headSig) { headSig = h; one.head.replaceChildren(...head(a, { back: () => { S.pane = 'board'; draw(); $('board').querySelector('[aria-current]')?.focus(); }, folder: guard(() => host.openFolder(a.copy?.path ?? a.folder)), stop: guard(() => crew.stop(a.id)),
    terminal: guard(async () => { if (isBusy(a)) throw new Error('Stop it first. Two programs must not go on with one conversation.'); if (a.outcome && a.outcome.kind !== 'in') throw new Error('Its folder is gone, so it cannot go on.'); await host.openTerminal(a.folder, a.runs.findLast((l) => l.log.session)?.log.session); }) })); one.head.querySelector('h2').tabIndex = -1; }

  const found = a.of && crew.findingsOf(a), note = [crew.notes.get(a.id), a.runs.some((l) => usesKey(l.log)) && 'This agent uses an API key, which costs money outside your plan. Look for an API key in your Claude Code settings.', a.last.left && !STATES[a.state].on && `Belay could not end everything this agent started, or something else works in its folder: ${a.last.left}. You can end it in Activity Monitor.`, a.runs.some((l) => !l.ours) && 'Belay did not write this record, or its key is a new one. It can only show this agent and stop it.', a.outcome && OUTCOME[a.outcome.kind]?.(a.outcome, a), S.doing && `${S.doing}.`].filter(Boolean);
  const n = JSON.stringify([note, a.of, !!found, a.reason?.kind, a.state]);
  if (n !== noteSig) { noteSig = n; one.notes.replaceChildren(...note.map((t) => el('p.b-note', { role: 'status' }, t)),
    a.of && a.state === 'done' && agentThere(a.of) ? el('div.b-note', {}, el('p', {}, found ? (found.findings.length ? `It found ${plural(found.findings.length, 'thing')}.` : 'It found nothing.') : 'Its answer is not in the form Belay reads.'), button('See Them Beside The Changes', () => openAgent(a.of, 'changes'))) : '',
    ['failed', 'lost'].includes(a.state) && a.reason?.kind !== 'refused' ? el('div.b-note', { 'data-tone': 'bad' }, el('p', {}, a.reason.text), button('Try Again', guard(() => crew.retry(a.id))), a.reason.kind === 'signin' && button('Open Terminal', guard(() => host.openTerminal(host.home, '')))) : ''); }

  keyed(one.asks, a.state === 'held' ? [{ id: `held-${a.last.held.sum ?? 'old'}`, held: a.last }] : a.asks.filter((x) => x.ask).slice(0, 1), (x) => `${x.id}-${x.tries ?? 0}`, (x) => (x.held ? heldView(x.held, release) : askView(x, { answer })));
  one.asks.dataset.more = a.asks.length > 1 ? `1 of ${a.asks.length} questions` : '';

  const t = [S.tab, files, a.of].join(); if (t !== tabSig) { tabSig = t; one.tabs.hidden = !!a.of; one.tabs.replaceChildren(...[['steps', 'Steps'], ['changes', files ? `Changes, ${plural(files, 'file')}` : 'Changes']].map(([k, label]) => el('button', { type: 'button', 'aria-pressed': String(S.tab === k), onclick: () => { S.tab = k; if (k === 'changes') loadChanges(a); draw(); } }, label))); }
  $('one').dataset.tab = S.tab; $('one').dataset.asks = String(main === 'ask'); one.steps.hidden = S.tab !== 'steps'; one.changes.hidden = S.tab !== 'changes';
  if (S.tab === 'steps') one.steps.update(a, a.runs.map((l) => crew.stateFor(l)), !!found); else paintChanges(a, c, reviews);

  const gone = !!a.outcome && a.outcome.kind !== 'in', over = !isBusy(a), can = over && a.copy && !gone && c?.kind === 'ready', merged = a.outcome?.kind === 'in', L = [main, S.tab, can, files, merged, S.doing, c?.value?.into, c?.value?.apart, reviews.map((r) => r.state)].join('|');
  if (L !== lastSig) { lastSig = L;
    const b = (k, kind) => button(FINISH[k].label(a, c?.value ?? {}), () => finish(k, crew.agent(a.id), S.changes.get(a.id)?.value), kind, { disabled: !!S.doing, id: `do-${k}` });
    last.replaceChildren(...(main === 'show' ? [button('Show Changes', () => { S.tab = 'changes'; draw(); }, 'main', { id: 'show' })] : []), ...(S.tab !== 'changes' ? [] : [
      can && files && !c.value.apart && b('bring', main === 'bring' ? 'main' : 'outline'), over && files && !gone && a.git && !reviews.some((r) => STATES[r.state].group !== 'over') && b('review', 'outline'), can && !merged && b('keep', 'outline'), merged && can && b('tidy', 'outline'), can && !merged && b('drop', 'outline')].filter(Boolean)));
    last.hidden = !last.children.length; }
  reply.update(a, gone);
}
const agentThere = (id) => crew.agents().some((x) => x.id === id);
function paintChanges(a, c, reviews) {
  const picked = pickedFor(a, reviews), sig = [c?.kind, c?.value?.tree, c?.value?.tip, c?.value?.apart, c?.value?.into, c?.why, isBusy(a), reviews.map((r) => r.agent.id + r.state)].join('|'); if (sig === changesSig) return; changesSig = sig;
  const again = guard(() => loadChanges(crew.agent(a.id), true));
  one.changes.replaceChildren(!c || c.kind === 'loading' ? el('p.b-choose', { role: 'status' }, 'Reading the changes.') : c.kind === 'error' ? el('div.b-choose', {}, el('p', {}, `The changes could not be read. ${c.why}`), button('Try Again', again)) : c.kind === 'none' ? (a.outcome && a.outcome.kind !== 'in' ? el('p.b-choose', {}, OUTCOME[a.outcome.kind](a.outcome, a)) : noGitView(a.runs.flatMap((l) => editedFiles(l.log))))
    : changesView({ changes: c.value, reviews, picked, busy: isBusy(a) }, { refresh: again, pick: (i, on) => { if (on) picked.add(i); else picked.delete(i); }, openAgent: (id) => openAgent(id), send: guard(async (list, extra) => { await crew.sendBack(a.id, list, extra); S.tab = 'steps'; draw(); toast('Sent back to the agent that made it.'); }) }));
}

// ---------- outside the window ----------

let outsideSig = '';
function outside() {
  if (!desk || desk.kind !== 'app' || !host.live) return;
  const agents = crew.agents(), c = counts(agents), hud = card(agents), needy = agents.filter((a) => STATES[a.state].group === 'needs'), sig = JSON.stringify([hud, needy.map((a) => a.id)]); if (sig === outsideSig) return; outsideSig = sig;
  putCard(desk, 'belay', hud).catch(console.warn);
  desk.d.app.dock.setBadge(c.needs ? String(c.needs) : '').catch(() => {});
  desk.d.tray.set({ icon: trayIcon(), iconIsTemplate: true, title: c.needs ? String(c.needs) : '', toolTip: `Belay: ${c.words}`,
    menu: [{ label: c.words, enabled: false }, ...agents.filter((a) => STATES[a.state].group !== 'over').slice(0, 8).map((a) => ({ label: `${a.name}: ${STATES[a.state].word}`.slice(0, 60), click: () => { openAgent(a.id); desk.d.window.show().catch(console.warn); } })), { type: 'separator' }, { label: 'Open Belay', click: () => desk.d.window.show().catch(console.warn) }] })?.catch(() => {});
}
const NEWS = {
  ask: (l, a) => `${l.run.name} needs you. ${a.ask.title}`, held: (l) => `${l.run.name} needs you before it can start.`, over: (l) => { const a = crew.agents().find((x) => x.id === l.run.agent); return `${l.run.name}: ${STATES[a?.state ?? 'done'].word}.${a?.reason ? ` ${a.reason.text}` : ''}`; },
  unsafe: (l, a) => (l ? `${l.run.name} was allowed to do everything without asking, so Belay stopped it.` : a.message),
};
function news(kind, live, ask) {
  const text = NEWS[kind](live, ask); if (kind === 'unsafe') toast(text, undefined, 20000);
  if (host.live && crew.settings.notify && !(document.hasFocus() && !document.hidden)) desk.d.notification.show({ body: text.slice(0, 290) }).catch(console.warn);
}
async function lookAtPermissions() {
  if (!host.live) return; const p = await desk.d.permissions.state(), was = String(S.missing); S.missing = ['notifications', 'shortcuts', 'menu-bar'].filter((n) => p[n] !== 'granted');
  if (was !== String(S.missing)) { outsideSig = ''; outside(); if (!S.missing.includes('shortcuts')) registerKeys(); }
}
const registerKeys = () => desk.d.globalShortcut.register(OPEN_KEYS, () => { const a = crew.agents().find((x) => STATES[x.state].group === 'needs'); if (a) openAgent(a.id); desk.d.window.show(); }).then((ok) => { if (!ok) toast('Option+Shift+B is taken by another app, so it does not open Belay.'); }).catch(console.warn);

// ---------- input ----------

const typing = () => document.activeElement?.matches('input:not([type=checkbox]):not([type=radio]),textarea,select');
document.addEventListener('keydown', (e) => {
  if (S.phase !== 'open' || dialog.open || e.isComposing) return;
  const mod = e.metaKey || (e.ctrlKey && !/Mac/.test(navigator.platform));
  if (mod && !e.altKey && !e.shiftKey) { const run = { KeyN: newAgent, Comma: openSettings }[e.code]; if (run && !e.repeat) { e.preventDefault(); run(); } return; }
  if (mod || e.altKey || e.ctrlKey || e.repeat || typing()) return;
  const ask = one.id && one.asks.firstChild; // by place on the keyboard, so the keys work in a Bulgarian layout too
  if (ask?.allow && e.code === 'KeyA') { e.preventDefault(); ask.allow(); } else if (ask?.deny && e.code === 'KeyD') { e.preventDefault(); ask.deny(); }
  else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !document.activeElement?.closest('.b-scroll,.b-code,.b-diff,.b-lines')) {
    const ids = crew.agents().map((a) => a.id); if (!ids.length) return; e.preventDefault();
    const next = Math.max(0, Math.min(ids.length - 1, ids.indexOf(S.selected) + (e.key === 'ArrowDown' ? 1 : -1))); openAgent(ids[next]); queueMicrotask(() => $('board').querySelector('[aria-current]')?.focus());
  }
});
$('charge').append(el('span', {}, 'Another Belay window is in charge. This one can only look.'), button('Take Over', guard(async () => { if (!(await crew.takeOver())) throw new Error('The other window did not let go. Try again.'); toast('This window is in charge now.'); })));
$('settings-open').append(icon('gear')); $('settings-open').onclick = openSettings; $('new').onclick = newAgent; $('new').disabled = true;
for (const type of ['focus', 'click']) addEventListener(type, () => { if (S.phase === 'open' && host.live && S.missing.length) lookAtPermissions().catch(console.warn); });

// ---------- start ----------

/** Names this window. A reload keeps it, so the window goes on being in charge. */
function windowId() { try { const id = sessionStorage.getItem('window') ?? crypto.randomUUID(); sessionStorage.setItem('window', id); return id; } catch { return crypto.randomUUID(); } }

async function start(h) {
  host = h; crew = makeCrew(h, { changed: () => { if (S.phase === 'open') { draw(); outside(); } }, news }, windowId());
  addEventListener('pagehide', () => { crew.close(); }); document.addEventListener('visibilitychange', () => { crew.beat().catch(console.warn); }); addEventListener('focus', () => { crew.refresh().catch(console.warn); });
  await crew.load(); S.phase = 'open';
  const a = crew.agents()[0]; if (a && innerWidth > 760) { S.selected = a.id; } draw(); outside();
  if (!h.live) return;
  await lookAtPermissions(); if (!S.missing.includes('shortcuts')) await registerKeys();
  desk.d.Menu.setApplicationMenu([{ role: 'editMenu' }, { label: 'Agents', submenu: [{ label: 'New Agent', accelerator: 'CmdOrCtrl+N', click: () => { if (!dialog.open) newAgent(); } }, { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: () => { if (!dialog.open) openSettings(); } }] }]).catch(console.warn);
}
const launch = (h) => h.then(start).catch((e) => { console.warn(e); $('cover').replaceChildren(el('div.b-choose', { role: 'alert' }, el('p', {}, `Belay could not read its folder: ${e.message}`), button('Try Again', () => location.reload(), 'main'))); });
const sample = async () => launch(import('./sample.js').then((m) => m.sampleHost()));

async function main() {
  setTheme(savedTheme()); document.body.dataset.phase = 'opening';
  const slow = setTimeout(() => { if (S.phase === 'opening') $('opening').textContent = 'Still connecting. This can take a minute.'; }, 4000);
  desk = await openDesk(); clearTimeout(slow);
  if (desk.kind === 'web') { installStrip($('strip'), desk, 'Belay'); await sample(); return; }
  setIcon(desk, drawIcon);
  desk.d.window.setOptions({ titleBarStyle: 'hiddenInset', width: 1200, height: 780, minWidth: 380, minHeight: 480 }).catch(console.warn);
  if (!desk.mac) { $('strip').hidden = false; $('strip').textContent = 'Belay starts agents only on a Mac. On this computer it shows sample data.'; await sample(); return; }
  document.body.classList.add('b-inset');
  claude = desk.home ? await findClaude(desk) : null;
  if (claude) { await launch(macHost(desk, claude)); return; }
  S.phase = 'setup'; document.body.dataset.phase = 'setup';
  $('cover').replaceChildren(setupCover(desk, (found) => { if (S.phase !== 'setup') return; S.phase = 'opening'; claude = found; $('cover').dataset.kind = ''; launch(macHost(desk, found)); }));
}
main();
