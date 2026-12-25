// The dialogs for a new agent and the settings, the setup list and the covers.
import { THEMES, askAccess, copyText, el, savedTheme, setTheme, setupList } from './kit.js';
import { LEVELS, MODELS, TEMPLATES, nameFrom } from './launch.js';
import { button, iconButton } from './pieces.js';
import { INSTALL_COMMAND, findClaude, findGit, installGitTools } from './machine.js';
import { plural } from './model.js';

const top = (title, dialog) => { dialog.setAttribute('aria-label', title); return el('div.b-row.b-head', {}, el('h2.ct-subheading', {}, title), iconButton('close', 'Close', () => dialog.close())); };
const some = (list) => (list.length > 3 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : list.join(', '));

/** What he should know about the folder before he starts. */
export function folderWords(x, own) {
  if (x.kind === 'none') return 'git does not keep this folder, so the agent works straight in it and Belay cannot show or take back its changes. Two agents never work here at once.';
  if (x.kind === 'empty') return 'This git project has no commit yet, so a copy is not possible. The agent works straight in it.';
  if (!own) return 'The agent works straight in your folder. It edits your files there. It asks before it deletes, moves or copies any.';
  return [`The copy starts from the last commit${x.branch ? ` on ${x.branch}` : ''}.`, x.dirty.length > 0 && `${plural(x.dirty.length, 'file')} you have not committed will not be in it: ${some(x.dirty)}.`, 'Files git ignores, such as node_modules, are not in it either.'].filter(Boolean).join(' ');
}

/**
 * @param {{settings, pstack:()=>Promise<object|null>, inspect:(path)=>Promise<object>, pick:()=>Promise<string>, start:(order)=>Promise<void>, free:()=>boolean}} on
 */
export function newAgentDialog(dialog, on, draft) {
  const { settings } = on; let repo = null, seen = '', template = '', named = false;
  const task = el('textarea.ct-input', { id: 'f-task', rows: 7, required: true, placeholder: 'What should it do, and how do you know it is done?' }), name = el('input.ct-input.k-input', { id: 'f-name', maxLength: 60, autocomplete: 'off' });
  const folder = el('input.ct-input.k-input', { id: 'f-folder', spellcheck: false, autocomplete: 'off', value: draft?.folder ?? settings.recent[0] ?? '', placeholder: '~/Projects/site' });
  const model = el('select.ct-input.k-input', { id: 'f-model' }, Object.entries(MODELS).map(([k, v]) => el('option', { value: k }, v))), own = el('input', { type: 'checkbox', role: 'switch', checked: true }), about = el('small', { role: 'status' }), problem = el('p.b-problem', { role: 'alert' });
  const recent = el('div.b-chips', { hidden: settings.recent.length < 2 }, settings.recent.slice(0, 5).map((p) => el('button.b-pick', { type: 'button', title: p, onclick: () => { folder.value = p; look(); } }, p.split('/').pop())));
  const levels = el('div.b-levels', { role: 'radiogroup', 'aria-label': 'What it may do alone' }, Object.entries(LEVELS).map(([k, v]) => el('label', {}, el('input', { type: 'radio', name: 'level', value: k, checked: k === settings.level }), el('span', {}, el('b', {}, v.label), el('small', {}, v.detail)))));
  model.value = settings.model; if (settings.pstack) on.pstack().then((p) => { if (p) model.options[0].textContent = 'Chosen By pstack'; }, console.warn);
  const setLevel = (k) => { levels.querySelector(`[value=${k}]`).checked = true; };
  const templates = el('div.b-chips', { role: 'group', 'aria-label': 'Start from' }, Object.entries(TEMPLATES).map(([k, t]) => el('button.b-pick', { type: 'button', 'aria-pressed': 'false', onclick: (e) => {
    if (task.value.trim() && task.value !== TEMPLATES[template]?.text) { problem.textContent = 'You have already written something. Clear the task first to use a template.'; return; }
    template = k; task.value = t.text; setLevel(t.level); problem.textContent = ''; for (const b of templates.children) b.setAttribute('aria-pressed', String(b === e.target));
    const at = t.text.search(/: \n/) + 2; task.focus(); task.setSelectionRange(at, at); task.scrollTop = 0; named || suggest();
  } }, t.label)));
  const suggest = () => { name.placeholder = nameFrom(task.value) || 'A short name'; };
  const say = () => { const can = repo?.kind === 'repo'; own.disabled = !can; about.textContent = repo ? folderWords(repo, own.checked && can) : ''; about.dataset.warn = String(!!repo && !(own.checked && can)); };
  let timer = 0;
  async function look() {
    clearTimeout(timer); const path = folder.value.trim(); if (path === seen) return; seen = path; repo = null; about.textContent = path ? 'Looking.' : '';
    if (!path) return;
    const x = await on.inspect(path).then((r) => ({ r }), (e) => ({ e })); if (seen !== path) return;
    if (x.e) { about.textContent = x.e.message; about.dataset.warn = 'true'; } else { repo = x.r; say(); }
  }
  folder.oninput = () => { clearTimeout(timer); timer = setTimeout(look, 500); }; folder.onblur = look; own.onchange = say; task.oninput = suggest; name.oninput = () => { named = !!name.value; };
  const start = button(on.free() ? 'Start Agent' : 'Add To Line', () => {}, 'main', { type: 'submit', id: 'f-start' });
  const form = el('form.b-form', { onsubmit: async (e) => {
    e.preventDefault(); start.disabled = true; problem.textContent = '';
    try { await on.start({ task: task.value, name: name.value, folder: folder.value, ownCopy: own.checked && !own.disabled || (!repo && own.checked), model: model.value, level: levels.querySelector(':checked').value }); dialog.close(); } catch (x) { problem.textContent = x.message; } finally { start.disabled = false; }
  }, onkeydown: (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); form.requestSubmit(); } } },
    top('New Agent', dialog), templates,
    el('label.ct-field', { htmlFor: 'f-task' }, 'Task', task),
    el('div.ct-field', {}, el('label', { htmlFor: 'f-folder' }, 'Folder'), el('div.b-row.b-tight', {}, folder, button('Choose', async () => { try { const p = await on.pick(); if (p) { folder.value = p; look(); } } catch (e) { problem.textContent = e.message; } })), recent),
    el('div.ct-field', {}, el('label.ct-switch', {}, own, 'Own Copy'), about),
    el('fieldset.b-set', {}, el('legend', {}, 'What It May Do Alone'), levels),
    el('div.b-two', {}, el('label.ct-field', { htmlFor: 'f-name' }, 'Name', name), el('label.ct-field', { htmlFor: 'f-model' }, 'Model', model)),
    problem, el('div.b-row.b-go', {}, start, el('span.ct-note', {}, on.free() ? 'It works on after you close this window.' : `${settings.max} are working already. This one starts when a place is free.`)));
  dialog.replaceChildren(form); suggest(); dialog.showModal(); task.focus(); look();
}

/** @param {{settings, save:(part)=>void, pstack:()=>Promise<object|null>, claude:string, missing:string[], permissions:()=>void, shortcut:string}} on */
export function settingsDialog(dialog, on) {
  const draw = () => {
    const s = on.settings(), choice = (name, options, now, pick) => el('div.b-chips', { role: 'radiogroup', 'aria-label': name }, options.map(([v, t]) => el('label.b-pick', {}, el('input', { type: 'radio', name, checked: v === now, onchange: () => pick(v) }), t)));
    const max = el('select.ct-input.k-input', { id: 's-max', onchange: (e) => on.save({ max: +e.target.value }) }, [1, 2, 3, 4, 5, 6, 7, 8].map((n) => el('option', { value: n, selected: n === s.max }, String(n)))), folders = Object.keys(s.trusted), about = el('small', { role: 'status' });
    on.pstack().catch(() => null).then((p) => { about.textContent = p ? 'Each new agent reads pstack first and works by its principles. Your pstack list picks the model and effort for the kind of work, unless you pick a model yourself.' : 'pstack is not switched on in the Claude Code of this Mac, so agents start without it.'; });
    dialog.replaceChildren(top('Settings', dialog), el('div.b-form', {},
      on.missing().length > 0 && el('section.b-set', {}, el('h3', {}, 'Not Allowed Yet'), el('p', {}, on.missing().map((m) => ({ notifications: 'Belay cannot tell you when an agent needs you.', shortcuts: 'No keys open Belay from other apps.', 'menu-bar': 'There is no Belay icon at the top of the screen.' })[m]).join(' ')), el('div.b-row', {}, button('Open Permissions', on.permissions))),
      el('label.ct-field.b-short', { htmlFor: 's-max' }, 'At Once, At Most', max),
      el('label.ct-switch', {}, el('input', { type: 'checkbox', role: 'switch', checked: s.notify, onchange: (e) => on.save({ notify: e.target.checked }) }), 'Tell me when an agent needs me or ends'),
      el('div.ct-field', {}, el('label.ct-switch', {}, el('input', { type: 'checkbox', role: 'switch', checked: s.pstack, onchange: (e) => on.save({ pstack: e.target.checked }) }), 'Start agents with pstack'), about),
      el('section.b-set', {}, el('h3', {}, 'Theme'), choice('Theme', THEMES.map((t) => [t, t[0].toUpperCase() + t.slice(1)]), savedTheme(), setTheme)),
      el('section.b-set', {}, el('h3', {}, 'Folders You Trust'), folders.length ? el('ul.b-trust', {}, folders.map((f) => el('li', {}, el('span.b-path', {}, f), el('button.k-link', { type: 'button', 'aria-label': `Stop trusting ${f}`, onclick: () => { const { [f]: _, ...rest } = on.settings().trusted; on.save({ trusted: rest }); draw(); } }, 'Forget')))) : el('p', {}, 'None yet. Belay asks when the first agent starts in a folder.')),
      el('section.b-set', {}, el('h3', {}, 'Keys'), el('dl.b-keys', {}, [[on.shortcut, 'Open Belay from any app'], ['Command+N', 'New agent'], ['A', 'Allow what is asked, once'], ['D', 'Deny it'], ['Up and Down', 'Go through the agents']].flatMap(([k, t]) => [el('dt', {}, k.split('+').map((x) => el('kbd', {}, x))), el('dd', {}, t)]))),
      el('p.ct-note', {}, on.claude)));
  };
  draw(); dialog.showModal();
}

// ---------- covers ----------

const scene = () => el('div.b-scene', { 'aria-hidden': 'true' }, el('img.b-sun', { src: 'ds/art/sun-torn.svg', alt: '' }), el('img.b-peak', { src: 'ds/art/matterhorn.webp', alt: '' }), el('img.b-climber', { src: 'ds/art/climber-ink.svg', alt: '' }));
export const emptyCover = () => el('div.b-empty', {}, scene(), el('h2.ct-heading', {}, 'Nobody Is On The Rope'), el('p', {}, 'Press New Agent, say what to do and choose a folder. You see every step here, and commands that could change something wait for your answer.'));

export function setupCover(desk, ready) {
  const list = el('ul.k-steps'); let claude = null;
  const cover = el('div.b-setup', {}, scene(), el('div', {}, el('h2.ct-heading', {}, 'Set Up Belay'), el('p', {}, 'Belay uses the Claude Code on this Mac and the plan you are signed in with. It needs no API key and asks for none.'), list));
  const access = async () => (await desk.d.permissions.state('full-access')) === 'granted' && !!desk.home;
  const setup = setupList(list, [
    { id: 'access', title: 'Let Belay Work On This Mac', label: 'Allow Access', detail: 'Full access to start Claude Code and git and to read their output, and a menu bar icon, a shortcut and notifications for when an agent needs you.', check: access,
      act: async () => { if ((await desk.d.permissions.state('full-access')) === 'denied') { await desk.d.permissions.manage(); return; } if ((await askAccess(desk))['full-access'] !== 'granted') throw new Error('Without full access Belay cannot start anything. Press the button again to change your answer.'); } },
    { id: 'claude', title: 'Claude Code', label: 'Copy Install Command', detail: 'The program every agent runs on. Install it in Terminal, then run claude there once and sign in with your plan.', check: async () => { claude = await findClaude(desk); return !!claude; },
      act: async () => { await copyText(desk, INSTALL_COMMAND); throw new Error(`Copied. Paste it in Terminal and press Return: ${INSTALL_COMMAND} . Then come back here.`); } },
    { id: 'git', title: 'git', label: 'Install', optional: true, detail: 'Gives each agent its own copy of your project and shows what it changed. Comes with Apple\'s command line tools. Without it, agents work straight in your folder.', check: async () => !!(await findGit(desk)),
      act: async () => { await installGitTools(desk); throw new Error('A window from Apple asks to install it. When it is done, come back here.'); } },
  ], (all) => { if (all) { removeEventListener('focus', again); ready(claude); } });
  const again = () => setup.refresh(); addEventListener('focus', again); // back from Terminal
  return cover;
}
