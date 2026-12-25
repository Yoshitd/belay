// What an agent changed, with the reviewer's findings beside it.
import { el } from './kit.js';
import { bulgarian, button, code, seen } from './pieces.js';
import { plain } from './asks.js';
import { SEVERITIES, advice } from './review.js';
import { plural } from './model.js';

const STATUS = { added: 'new', changed: 'changed', deleted: 'deleted', renamed: 'renamed' }, BIG = 1500;
const lineId = (path, n) => `l-${encodeURIComponent(path)}-${n}`;

function fileView(f, open) {
  const rows = f.hunks.flatMap((h, i) => [...(i || h.title ? [{ gap: h.title || ' ' }] : []), ...h.lines]), body = el('div.b-file');
  const draw = (n) => body.replaceChildren(...(f.mode ? [el('p', {}, `This file ${f.mode}.`)] : []), ...(f.hidden ? [el('p', {}, 'The settings in .gitattributes would hide these changes. Here they are.')] : []), ...(f.tooBig ? [el('p.ct-note', {}, 'All changes together are too big to show here. Open the folder to read this file.')] : f.nested ? [el('p', {}, 'This is a git project of its own. git would bring in only its name.')] : f.binary ? [el('p.ct-note', {}, 'Not a text file.')] : !rows.length ? [el('p.ct-note', {}, f.status === 'renamed' ? 'Only the name changed.' : 'Empty.')] : [
    el('div.b-lines.k-text', { tabIndex: 0, role: 'region', 'aria-label': `Changes in ${f.path}` }, rows.slice(0, n).map((l) => (l.gap ? el('div.b-gap', {}, plain(l.gap)) : el('div', { 'data-t': l.t, id: l.b ? lineId(f.path, l.b) : null }, el('i', {}, l.a ?? ''), el('i', {}, l.b ?? ''), el('span', { 'aria-label': { '+': 'added', '-': 'removed' }[l.t] }, l.t), seen(l.text), l.text ? '' : ' ')))),
    rows.length > n ? button(`Show All ${rows.length} Lines`, () => draw(rows.length)) : '']));
  const box = el('details', { open, ontoggle: () => { if (box.open && !body.firstChild) draw(BIG); }, 'data-path': f.path },
    el('summary', {}, el('span.b-path', {}, f.status === 'renamed' ? `${plain(f.from)} to ${plain(f.path)}` : plain(f.path)), el('span.b-count', {}, el('span.ct-note', {}, STATUS[f.status]), f.plus > 0 && el('b.b-plus', {}, `+${f.plus}`), f.minus > 0 && el('b.b-minus', {}, `-${f.minus}`))), body);
  if (open) draw(BIG);
  return box;
}

/** What else would come in with the files: the agent's own commits, and his own earlier work when he has gone to another branch. */
function along({ commits, apart, into }) {
  return [apart && el('p.b-stale', {}, `${into || 'Your folder'} does not have the commit this copy started from. Bringing this in would bring that earlier work along, so Belay does not. Switch back to the branch you started from.`),
    commits.length > 0 && el('details.b-commits', { open: apart }, el('summary', {}, `${plural(commits.length, 'commit')} ${apart ? 'that would come along' : 'by the agent'}`), el('ul', {}, commits.map((c) => el('li', {}, el('code', {}, c.id), ' ', plain(c.title)))))].filter(Boolean);
}

/**
 * @param {{changes, reviews:{agent, round, found:object|null, state}[], picked:Set<number>, busy:boolean}} s
 * @param {{refresh, pick, send, openAgent}} on
 */
export function changesView(s, on) {
  const { files } = s.changes, last = s.reviews.at(-1), total = files.reduce((n, f) => [n[0] + f.plus, n[1] + f.minus], [0, 0]);
  const list = el('div.b-files', {}, el('p.b-sum', {}, files.length ? `${plural(files.length, 'file')}, ` : 'It changed nothing.', files.length > 0 && [el('b.b-plus', {}, `+${total[0]}`), ' ', el('b.b-minus', {}, `-${total[1]}`)], button('Look Again', on.refresh, 'mono')),
    s.busy && el('p.ct-note', {}, 'It is still working, so this can change.'), ...along(s.changes), files.map((f, i) => fileView(f, i < 12 && f.plus + f.minus < BIG)));
  const jump = (f) => {
    const box = [...list.querySelectorAll('details')].find((d) => f.file && (d.dataset.path === f.file || d.dataset.path.endsWith(`/${f.file}`) || f.file.endsWith(`/${d.dataset.path}`))); if (!box) return;
    box.open = true; const at = f.line && document.getElementById(lineId(box.dataset.path, f.line)); (at ?? box).scrollIntoView({ block: 'center' });
    if (at) { at.classList.remove('b-here'); at.getBoundingClientRect(); at.classList.add('b-here'); }
  };
  return el('div.b-changes', { 'data-side': String(!!last) }, list, last && reviewView(s, last, jump, on));
}
function reviewView({ picked, changes, reviews }, last, jump, on) {
  const { agent, found, round, state } = last, stale = found && agent.first.run.review.tree !== changes.tree, extra = el('textarea.ct-input.k-input', { rows: 2, placeholder: 'Add something, if you like', 'aria-label': 'Your own words to the agent' });
  const send = button(picked.size ? `Send Back ${picked.size}` : 'Send Back', () => on.send([...picked].sort((a, b) => a - b).map((i) => found.findings[i]), extra.value), 'outline', { disabled: !picked.size, id: 'send-back' });
  const tell = advice(round, found?.findings);
  const finding = (f, i) => el('li.b-finding', { 'data-s': f.severity },
    el('label', {}, el('input', { type: 'checkbox', checked: picked.has(i), onchange: (e) => { on.pick(i, e.target.checked); send.disabled = !picked.size; send.textContent = picked.size ? `Send Back ${picked.size}` : 'Send Back'; } }), el('span', {}, el('b', { lang: bulgarian(f.title) }, plain(f.title)), el('small', {}, SEVERITIES[f.severity]))),
    f.file && el('button.k-link.b-at', { type: 'button', onclick: () => jump(f) }, `${f.file}${f.line ? `:${f.line}` : ''}`), f.case && el('p', { lang: bulgarian(f.case) }, el('b', {}, 'Case: '), plain(f.case)), f.why && el('p', { lang: bulgarian(f.why) }, plain(f.why)));
  return el('aside.b-review', { 'aria-label': 'Review' },
    el('div.b-row', {}, el('h3', {}, `Review, Round ${round}`), el('button.k-link', { type: 'button', onclick: () => on.openAgent(agent.id) }, 'See its steps')),
    state !== 'done' ? el('p', {}, { failed: 'The review failed. Open its steps to see why.', stopped: 'The review was stopped.', lost: 'The review ended without a result.' }[state] ?? 'Another agent is trying to break this now.')
      : !found ? [el('p', {}, 'The reviewer did not answer in the form Belay reads, so here are its own words.'), code(agent.last.log.result?.text ?? '', 'The review')]
        : [stale && el('p.b-stale', {}, 'The files changed after this review.'), found.verdict && el('p', { lang: bulgarian(found.verdict) }, plain(found.verdict)), tell && el('p.b-advice', {}, tell),
          ...(found.findings.length ? [el('ul', {}, found.findings.map(finding)), extra, el('div.b-row', {}, send)] : [])],
    reviews.length > 1 && el('p.ct-note', {}, `Earlier: ${reviews.slice(0, -1).map((r) => `round ${r.round}, ${r.found ? plural(r.found.findings.length, 'finding') : 'no result'}`).join('; ')}.`));
}
/** For a folder without git: only the names, from the agent's own edits. */
export const noGitView = (paths) => el('div.b-changes', {}, el('div.b-files', {}, paths.length ? [el('p', {}, 'Belay cannot compare here, because this folder has no git project or its start was not kept. These are the files it edited itself. Commands may have changed others.'), el('ul', {}, paths.map((p) => el('li.b-path', {}, plain(p))))] : el('p', {}, 'It edited no files itself. This folder has no git project, so Belay cannot compare it with how it was.')));
