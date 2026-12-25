// The question an agent waits on. One question is one node that is never rebuilt, so nothing can slide under a finger or a key.
import { el } from './kit.js';
import { icon } from './icon.js';
import { bulgarian, button, code, diffLines, whenRead } from './pieces.js';
import { editLines } from './diff.js';
import { plain } from './asks.js';
import { plural } from './model.js';

const READY = 700; // ms a new question must be on screen before a key or a click can allow it

/** What exactly would run or change, in full. */
export function exactly({ tool, input }) {
  const rest = (without) => { const r = Object.fromEntries(Object.entries(input).filter(([k]) => !without.includes(k))); return Object.keys(r).length ? [code(JSON.stringify(r, null, 2), 'Other options')] : []; };
  const path = input.file_path ?? input.notebook_path;
  if (typeof input.command === 'string') return [code(input.command, 'The command'), ...rest(['command', 'description'])];
  if (typeof input.old_string === 'string' && typeof input.new_string === 'string') return [el('p.b-path', {}, plain(path)), diffLines(editLines(input.old_string, input.new_string)), ...rest(['file_path', 'old_string', 'new_string'])];
  if (tool === 'MultiEdit' && Array.isArray(input.edits)) return [el('p.b-path', {}, plain(path)), ...input.edits.map((e) => diffLines(editLines(String(e?.old_string ?? ''), String(e?.new_string ?? '')))), ...rest(['file_path', 'edits'])];
  if (typeof input.content === 'string' && path) return [el('p.b-path', {}, plain(path)), diffLines(editLines('', input.content.replace(/\n$/, ''))), ...rest(['file_path', 'content'])];
  return [code(JSON.stringify(input, null, 2), 'What it asked for')];
}

/**
 * @param {{ask, id, run}} a
 * @param {{answer:(a, verdict)=>Promise<boolean>}} on  resolves false when the answer could not be given; the question then stays
 * The node has allow() and deny(), which the keys A and D call. Nothing can be allowed before the end of what would run has been on screen.
 */
export function askView(a, on) {
  const { ask } = a, since = Date.now(), whole = ask.unreadable ? [code(ask.unreadable, 'The request')] : exactly(ask);
  const reason = el('input.ct-input.k-input', { type: 'text', placeholder: 'Reason, if you want to give one', 'aria-label': 'Reason for refusing', autocomplete: 'off' });
  let done = false, read = false;
  const say = async (verdict) => {
    if (done || (verdict.kind !== 'deny' && (!read || Date.now() - since < READY))) return;
    done = true; node.inert = true;
    if (!(await on.answer(a, verdict))) { done = false; node.inert = false; }
  };
  const noEnter = (e) => { if (e.key === 'Enter') e.preventDefault(); }; // Enter is pressed too easily; Space and A allow
  const allow = !ask.unreadable && button('Allow Once', () => say({ kind: 'once' }), 'main', { onkeydown: noEnter, 'aria-keyshortcuts': 'A', disabled: true }), always = ask.always && button('Always For This Agent', () => say({ kind: 'always' }), 'outline', { onkeydown: noEnter, disabled: true });
  if (allow) allow.append(el('kbd', { 'aria-hidden': 'true' }, 'A'));
  const deny = button('Deny', () => say({ kind: 'deny', reason: reason.value }), 'outline', { 'aria-keyshortcuts': 'D' }); deny.append(el('kbd', { 'aria-hidden': 'true' }, 'D'));
  reason.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) say({ kind: 'deny', reason: reason.value }); };
  const more = el('p.b-more', { role: 'status' }, 'There is more than you see. Scroll to its end before you allow it.');
  const node = el('section.b-ask', { 'aria-label': 'It asks for permission' },
    el('h3', { tabIndex: -1 }, ask.title),
    ask.risks.length > 0 && el('ul.b-risks', {}, ask.risks.map((r) => el('li', {}, icon('warn'), r))),
    ask.reason && el('p', { lang: bulgarian(ask.reason) }, `It says: ${plain(ask.reason)}`),
    more, whole,
    el('p.ct-note', {}, `In ${plain(ask.cwd)}. ${ask.unreadable ? 'Belay can only refuse what it cannot read.' : ask.why}`),
    a.tries > 0 && el('p.b-more', {}, 'Your answer did not reach the agent. Give it again.'),
    el('div.b-row', {}, allow, always, deny, reason),
    always && el('p.ct-note', {}, `Always lets this agent ${ask.always.words} without asking, also in later replies.`),
    !ask.unreadable && el('p.ct-note', {}, 'A command you allow can do anything you can do on this Mac, including starting others.'));
  whenRead(node, () => { read = true; more.hidden = true; for (const b of [allow, always]) if (b) b.disabled = false; });
  return Object.assign(node, { allow: () => { if (allow) say({ kind: 'once' }); }, deny: () => say({ kind: 'deny', reason: reason.value }) });
}

/** A run that is held back: a folder he has not trusted yet, or one that stood in line too long. */
export function heldView(live, release) {
  const { held, run } = live, trust = held.kind === 'trust', runs = trust ? held.rules.filter((r) => r.runs) : [], texts = trust ? held.rules.length - runs.length : 0;
  const why = !trust ? 'This agent was still in line when Belay closed.' : !held.again ? 'Agents in this folder can run its own hooks. Do you trust it?'
    : runs.length && !held.keeps ? 'This folder runs or allows things of its own, and an agent may have changed the files they use. So Belay asks each time. Do you trust it as it is now?' : 'What this folder can run or allow is different from what you trusted before. Do you trust it now?';
  const node = el('section.b-ask', { 'aria-label': 'It waits for your word' },
    el('h3', { tabIndex: -1 }, !trust ? 'Start It Now?' : held.again ? 'Do You Still Trust This Folder?' : 'Do You Trust This Folder?'), el('p', {}, why),
    trust && (runs.length > 0 ? el('dl.b-rules', {}, runs.flatMap((r) => [el('dt', {}, plain(r.kind)), el('dd', {}, code(r.text, r.kind))])) : !held.rules.length && el('p.ct-note', {}, 'It has none now. If some appear later, Belay asks again.')),
    texts > 0 && el('p.ct-note', {}, `${plural(texts, 'file')} in its .claude folder ${texts === 1 ? 'holds' : 'hold'} instructions in plain words.`),
    el('p.ct-note', {}, plain(run.project)),
    el('div.b-row', {}, button(trust ? 'Trust And Start' : 'Start It', () => release(live, true), 'main', { onkeydown: (e) => { if (e.key === 'Enter') e.preventDefault(); } }), button('Do Not Start', () => release(live, false))));
  return node;
}
