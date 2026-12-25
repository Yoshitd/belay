// Small pieces the views share.
import { el } from './kit.js';
import { icon, svg } from './icon.js';
import { pieces, plain } from './asks.js';
import { STATES } from './model.js';

export const bulgarian = (s) => (/[а-яА-Я]{3}/.test(s) ? 'bg' : null);
export const button = (label, run, kind = 'outline', more = {}) => el(`button.ct-btn.k-sm${kind === 'main' ? '' : `.ct-btn--${kind}`}`, { type: 'button', onclick: run, ...more }, label);
export const iconButton = (name, label, run) => el('button.k-icon', { type: 'button', 'aria-label': label, title: label, onclick: run }, icon(name));
/** Text as nodes: every character as it is, and those that cannot be seen written out in a mark of their own, so they differ from the same words typed. */
export const seen = (text) => pieces(text).map((p) => (p.name ? el('mark.b-hidden', { title: 'A character that cannot be seen' }, p.shown) : p.shown));
/** Marks the end of a piece of text, so the page can tell whether it has been on screen. */
const endMark = () => el('i.b-end-mark', { 'aria-hidden': 'true' });
export const code = (text, label) => el('pre.b-code.k-text', { tabIndex: 0, role: 'region', 'aria-label': label }, seen(text), endMark());
export const diffLines = (lines) => el('div.b-diff.k-text', { tabIndex: 0, role: 'region', 'aria-label': 'The change' }, lines.map((l) => el('div', { 'data-t': l.t }, el('span', { 'aria-hidden': 'true' }, l.t), seen(l.text), l.text ? '' : ' ')), endMark());
/** Calls ready() once the end of every text in `node` has been on screen. */
export function whenRead(node, ready) {
  const left = new Set(node.querySelectorAll('.b-end-mark')), eye = new IntersectionObserver((list) => { for (const x of list) if (x.isIntersecting) { left.delete(x.target); eye.unobserve(x.target); } if (!left.size) { eye.disconnect(); ready(); } });
  if (left.size) left.forEach((n) => eye.observe(n)); else ready();
}

const TONE = { needs: 'warn', work: 'on', line: 'off', over: 'off' }, OVER = { done: 'good', failed: 'error', lost: 'error' };
export const chip = (agent) => el('span.b-chip', { 'data-tone': OVER[agent.state] ?? TONE[STATES[agent.state].group] }, agent.stopping ? 'Stopping' : STATES[agent.state].word);

/** Keeps one node per key in `box`, in order. make(item) builds a node with an update(item) function on it. Untouched nodes stay the same nodes. */
export function keyed(box, items, key, make) {
  const have = new Map([...box.children].map((n) => [n.dataset.key, n])); let at = box.firstChild;
  for (const x of items) {
    const k = String(key(x)); let n = have.get(k);
    if (n) have.delete(k); else { n = make(x); n.dataset.key = k; }
    n.update?.(x);
    if (n === at) at = at.nextSibling; else box.insertBefore(n, at);
  }
  for (const n of have.values()) n.remove();
}

/** Claude's text: paragraphs, lists, headings, `code`, **bold** and fenced code. Built from text nodes, so nothing in it can become markup. */
export function prose(text) {
  const inline = (s) => s.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((x) => (/^`.+`$/.test(x) ? el('code', {}, plain(x.slice(1, -1))) : /^\*\*.+\*\*$/.test(x) ? el('strong', {}, plain(x.slice(2, -2))) : plain(x)));
  const box = el('div.b-prose.k-text', { lang: bulgarian(text) });
  for (const part of text.split(/^(```[\s\S]*?^```[ \t]*$)/m)) {
    const fence = /^```[^\n]*\n([\s\S]*?)\n?```[ \t]*$/.exec(part);
    if (fence) { box.append(code(fence[1], 'Code')); continue; }
    let list = null;
    for (const block of part.split(/\n{2,}|\n(?=\s*(?:[-*]|\d+\.)\s)|\n(?=#{1,6} )/)) {
      if (!block.trim()) continue;
      const item = /^\s*((?:[-*])|\d+\.)\s+([\s\S]*)$/.exec(block), title = /^(#{1,6}) ([^\n]*)(?:\n([\s\S]*))?$/.exec(block.trim());
      if (item) { const n = /\d/.test(item[1]); if (!list || list.tagName !== (n ? 'OL' : 'UL')) box.append(list = el(n ? 'ol' : 'ul', n ? { start: parseInt(item[1], 10) } : {})); list.append(el('li', {}, inline(item[2]))); continue; }
      list = null;
      if (title) { box.append(el('p.b-h', {}, inline(title[2]))); if (title[3]) box.append(el('p', {}, inline(title[3]))); } else box.append(el('p', {}, inline(block.trim())));
    }
  }
  return box;
}

/** One question before a step that cannot be undone. Resolves true or false; the safe answer has the keyboard. */
export function sure(dialog, { title, text, yes, no = 'Cancel' }) {
  return new Promise((ok) => {
    const stay = button(no, () => dialog.close());
    dialog.setAttribute('aria-label', title); let answer = false;
    dialog.replaceChildren(el('div.b-ask-first', {}, el('h2.ct-subheading', {}, title), el('p', {}, text), el('div.b-row', {}, button(yes, () => { answer = true; dialog.close(); }, 'danger'), stay)));
    dialog.onclose = () => { dialog.onclose = null; ok(answer); };
    dialog.showModal(); stay.focus();
  });
}

const GAP = 21;
/**
 * The rope of one agent: a knot for each step, the newest at the right end, and a side rope for each helper. update(agent) redraws only when
 * a step came or changed; a new knot pulls the rope along.
 */
export function rope() {
  const strand = svg('g', { class: 'b-strand' }), root = svg('svg', { class: 'b-rope', 'aria-hidden': 'true', height: 27 }); root.append(strand);
  let last = '', count = -1;
  const knot = (x, y, s, r = 6) => svg('circle', { cx: x, cy: y, r: s.kind === 'text' || s.kind === 'think' ? r - 2.5 : r, 'data-s': s.state ?? 'done' });
  const cord = (d, side) => [svg('path', { d, class: side ? 'b-cord b-side' : 'b-cord' }), svg('path', { d, class: side ? 'b-twist b-side' : 'b-twist' })];
  root.update = (agent) => {
    const steps = agent.runs.flatMap((l) => l.log.steps), own = steps.filter((s) => !s.parent), wide = root.clientWidth || 300, room = Math.max(3, Math.floor((wide - 48) / GAP)), shown = own.slice(-room), on = STATES[agent.state].on;
    const sig = [wide, own.length, steps.length, agent.state, shown.map((s) => (s.state ?? 'd')[0]).join('')].join();
    if (sig === last) return; last = sig;
    const at = (i) => 12 + i * GAP, start = own.length > room ? -20 : 2, moves = shown.length > 0 || on, tip = moves ? at(Math.max(0, shown.length - 1)) + 15 : 0;
    const parts = [svg('path', { d: `M${tip + 14} 13H${wide - 2}`, class: 'b-slack' }), ...(moves ? cord(`M${start} 13H${tip}`) : [])];
    shown.forEach((s, i) => { const x = at(i), kids = steps.filter((k) => k.parent === s.id).slice(-6); if (kids.length) parts.push(...cord(`M${x} 13q2 19 16 19h${kids.length * 13 - 4}`, true), ...kids.map((k, j) => knot(x + 22 + j * 13, 32, k, 4.5))); });
    shown.forEach((s, i) => parts.push(knot(at(i), 13, s)));
    if (moves) parts.push(svg('circle', { cx: tip + 7, cy: 13, r: 7.5, class: 'b-ring', 'data-g': agent.state }));
    const tall = shown.some((x) => steps.some((k) => k.parent === x.id)) ? 42 : 27; root.setAttribute('height', tall); root.setAttribute('viewBox', `0 0 ${wide} ${tall}`);
    strand.replaceChildren(...parts);
    if (count >= 0 && own.length > count && own.length > room) { strand.classList.remove('b-pull'); root.getBoundingClientRect(); strand.classList.add('b-pull'); }
    count = own.length;
  };
  return root;
}
