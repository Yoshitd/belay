// The board and one agent: what it did, what it asks, and the line to answer it.
import { el, when } from './kit.js';
import { bulgarian, button, chip, code, iconButton, keyed, prose, rope } from './pieces.js';
import { exactly } from './view-ask.js';
import { toolWords, usesKey } from './events.js';
import { LEVELS, MODELS, taskLine } from './launch.js';
import { withoutFindings } from './review.js';
import { GROUPS, STATES, plural, span } from './model.js';

const timeOf = (a, now) => (STATES[a.state].on ? span(now - a.since) : when(new Date(a.until || a.since).toISOString()));

// ---------- the board ----------

function item(first, open) {
  const name = el('strong.b-name'), state = el('span'), words = el('p.b-words'), task = el('span.b-task'), time = el('time.ct-data'), line = rope();
  const node = el('button.b-item', { type: 'button', onclick: () => open(first.id) }, el('span.b-top', {}, name, state), words, line, el('span.b-foot', {}, task, time));
  node.update = ({ agent: a, selected, now, found }) => {
    if (name.textContent !== a.name) { name.textContent = a.name; name.lang = bulgarian(a.name) ?? ''; }
    state.replaceChildren(chip(a)); const said = found ? (found.findings.length ? `Found ${plural(found.findings.length, 'thing')}` : 'Found nothing') : a.state === 'waiting' ? a.asks[0]?.ask?.title ?? 'It asks something' : a.state === 'held' ? 'Waits for your word to start' : a.reason?.text ?? a.words;
    words.textContent = said || 'Getting ready'; words.lang = bulgarian(said) ?? ''; task.textContent = taskLine(a.task); task.lang = bulgarian(a.task) ?? ''; time.textContent = timeOf(a, now);
    if (selected) node.setAttribute('aria-current', 'true'); else node.removeAttribute('aria-current');
    line.update(a);
  };
  return node;
}
export function drawBoard(box, { agents, selected, older, findingsOf }, { open, showOlder }) {
  const now = Date.now(), rows = [];
  for (const [g, title] of Object.entries(GROUPS)) { const list = agents.filter((a) => STATES[a.state].group === g); if (list.length) rows.push({ key: `g-${g}`, title }, ...list.map((agent) => ({ key: agent.id, agent, selected: agent.id === selected, now, found: agent.of ? findingsOf(agent) : null }))); }
  if (older) rows.push({ key: 'older', older });
  keyed(box, rows, (r) => r.key, (r) => (r.title ? el('h2', {}, r.title) : r.older ? button(`Show ${plural(r.older, 'Older Agent')}`, showOlder) : item(r.agent, open)));
}

// ---------- the steps ----------

const MARK = { running: 'now', done: '', error: 'did not work' };
/** secret: set when Belay could read this reviewer's findings. They are shown beside the changes, so their block is left out here. */
function stepView(s, all, secret) {
  if (s.kind === 'text') return el('li.b-step', { 'data-k': 'text' }, prose((secret ? withoutFindings(s.text, secret) : s.text) || 'The findings are beside the changes.'), s.more > 0 && el('p.ct-note', {}, `${s.more} more characters are in the output file.`));
  if (s.kind === 'note') return el('li.b-step', { 'data-k': 'note', 'data-tone': s.tone }, el('p', {}, s.text));
  if (s.kind === 'think') return el('li.b-step', { 'data-k': 'think' }, el('details', {}, el('summary', {}, 'Thinking'), el('p.k-text.b-think', { lang: bulgarian(s.text) }, s.text)));
  const mark = el('span.b-mark'), body = el('div.b-inside'), box = el('details', {}, el('summary', {}, el('span', {}, toolWords(s.name, s.input)), mark), body), side = el('ol.b-steps'), node = el('li.b-step', { 'data-k': 'tool' }, box, side);
  let drawn = '';
  const fill = () => { // the content is made only when it is opened
    const sig = s.state + s.text.length; if (!box.open || drawn === sig) return; drawn = sig;
    body.replaceChildren(...exactly({ tool: s.name, input: s.input }), ...(s.text ? [el('p.b-label', {}, s.state === 'error' ? 'What went wrong' : 'What came back'), code(s.text, 'Output')] : []), ...(s.more ? [el('p.ct-note', {}, `${s.more} more characters are in the output file.`)] : []));
  };
  box.ontoggle = fill;
  node.update = () => { node.dataset.state = s.state; mark.textContent = MARK[s.state]; fill(); const kids = all().filter((k) => k.parent === s.id); side.hidden = !kids.length; keyed(side, kids, (k) => k.id, (k) => stepView(k, all, secret)); };
  return node;
}
const MOST = 250;
function runView(first, only, showAll) {
  const said = el('div.b-said'), steps = el('ol.b-steps'), foot = el('p.b-end'), node = el('section.b-run', {}, said, steps, foot); let sig = '';
  node.update = ({ live: l, state, reason, all, readable }) => {
    const r = l.run, list = l.log.steps.filter((s) => !s.parent), cut = all ? 0 : Math.max(0, list.length - MOST);
    if (!said.firstChild) said.append(...[el('p.b-label', {}, r.kind === 'review' ? 'The review' : r.kind === 'reply' ? 'You replied' : 'The task', ' ', el('time.ct-note', {}, when(r.at))), el('p.b-task-text.k-text', { lang: bulgarian(r.task) }, r.task), r.sent.length > 0 && el('ul', {}, r.sent.map((t) => el('li', {}, t)))].filter(Boolean));
    keyed(steps, [...(cut ? [{ id: 'cut', cut }] : []), ...list.slice(cut)], (s) => s.id, (s) => (s.cut ? el('li.b-step', { 'data-k': 'note' }, button(`Show ${plural(s.cut, 'Earlier Step')}`, showAll)) : stepView(s, () => l.log.steps, readable ? r.review?.mark : '')));
    const res = l.log.result, text = STATES[state].group !== 'over' ? '' : [state === 'done' ? `Done after ${span((l.exit?.at ?? 0) * 1000 - (l.pid?.since ?? 0))}` : STATES[state].word, res?.cost ? `about $${res.cost.toFixed(2)} at API prices for the whole conversation, not billed on a plan` : '', res?.refused ? `${plural(res.refused, 'request')} refused` : '', l.left ? `still running: ${l.left}` : ''].filter(Boolean).join(', ') + '.';
    const now = [text, reason?.text ?? '', usesKey(l.log)].join('|'); if (now === sig) return; sig = now;
    foot.replaceChildren(reason ? el('span', { 'data-tone': state === 'queued' ? null : 'bad' }, reason.text) : '', text && el('span.ct-note', {}, text));
    foot.hidden = !text && !reason;
  };
  return node;
}
/** The transcript. It follows the newest step while he is at the end, and stays put when he reads further up. */
export function transcript() {
  const list = el('div'), box = el('div.b-scroll', { tabIndex: 0, role: 'region', 'aria-label': 'Steps' }, list); let all = false, last = null, shown = '';
  box.update = (agent, states, readable) => {
    last = [agent, states, readable]; const at = box.scrollHeight - box.scrollTop - box.clientHeight < 60 || shown !== agent.id;
    if (shown !== agent.id) { shown = agent.id; all = false; list.replaceChildren(); }
    keyed(list, agent.runs.map((live, i) => ({ live, ...states[i], all, readable })), (r) => r.live.run.id, (r) => runView(r, null, () => { all = true; box.update(...last); }));
    if (at) box.scrollTop = box.scrollHeight;
  };
  return box;
}

// ---------- the head and the line below ----------

export function head(a, { back, folder, terminal, stop }) {
  const l = a.last, model = l.log.model || (l.run.model && MODELS[l.run.model]), fact = (k, v) => v && el('span', {}, `${k} `, el('b', {}, v));
  return [
    el('div.b-title', {}, iconButton('back', 'Back to all agents', back), el('h2', { lang: bulgarian(a.name) }, a.name), chip(a),
      el('span.b-tools', {}, STATES[a.state].group !== 'over' && button(a.stopping ? 'Stopping' : ['queued', 'held'].includes(a.state) ? 'Cancel' : 'Stop', stop, 'outline', { disabled: a.stopping, id: 'stop' }), iconButton('folder', 'Open its folder', folder), iconButton('terminal', 'Go on in Terminal', terminal))),
    el('p.b-facts', {}, fact('In', a.project.split('/').pop()), a.copy ? fact('on its own copy', a.copy.branch) : !a.of && el('span', {}, 'straight in your folder'), fact('with', model), l.run.pstack && fact('by', 'pstack'), el('span', {}, LEVELS[l.run.level].label)),
  ];
}
/** The reply line. It keeps what was typed for each agent. */
export function replyLine({ send }) {
  const text = el('textarea.ct-input.k-input', { rows: 1, placeholder: 'Reply', 'aria-label': 'Reply to this agent' }), level = el('select.ct-input.k-input', { 'aria-label': 'What it may do' }, Object.entries(LEVELS).map(([k, v]) => el('option', { value: k }, v.label)));
  const go = button('Send', () => submit()), hint = el('p.ct-note', { hidden: true }), box = el('form.b-reply', { onsubmit: (e) => { e.preventDefault(); submit(); } }, text, level, go, hint), drafts = new Map(); let id = '';
  const submit = async () => { if (!text.value.trim()) { text.focus(); return; } go.disabled = true; try { await send(id, { text: text.value, level: level.value }); text.value = ''; drafts.delete(id); size(); } finally { go.disabled = false; } };
  const size = () => { text.style.height = 'auto'; text.style.height = `${Math.min(160, text.scrollHeight + 4)}px`; };
  text.oninput = () => { drafts.set(id, text.value); size(); };
  text.onkeydown = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } };
  box.update = (a, gone) => {
    if (id !== a.id) { id = a.id; text.value = drafts.get(id) ?? ''; level.value = a.last.run.level; size(); }
    box.hidden = gone; const busy = STATES[a.state].group !== 'over'; hint.hidden = !busy; hint.textContent = STATES[a.state].on ? 'It works now. Your reply waits in line until it is done.' : 'It has not started. Your reply comes after its first task.';
  };
  return box;
}
