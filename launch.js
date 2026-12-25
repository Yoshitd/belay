// What a run is asked to do, and the exact options Claude Code gets for it. No DOM.
import { HOOK } from './scripts.js';

/** The permission levels, in the order of how much an agent may do alone. flag: Claude Code's own name. */
export const LEVELS = {
  plan: { label: 'Plan Only', flag: 'plan', detail: 'It reads and thinks, and changes nothing.' },
  ask: { label: 'Ask About Everything', flag: 'manual', detail: 'You answer before every edit and every command.' },
  edit: { label: 'Edit Freely, Ask About Commands', flag: 'acceptEdits', detail: 'It edits files in its folder alone. You answer before commands.' },
};
export const MODELS = { '': 'As in Claude Code', fable: 'Fable', opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' };

export const TEMPLATES = {
  bug: { label: 'Fix A Bug', level: 'edit', text: 'Goal: fix this bug.\nWhat happens: \nWhat should happen: \nHow to see it: \n\nFind the cause before you change anything, and say what it was. Fix the cause and not only the symptom.\n\nDone when: a test that failed before the fix passes now, and the other tests still pass.' },
  feature: { label: 'Build A Feature', level: 'edit', text: 'Goal: build this feature.\nWhat it does: \nWho uses it and where: \nWhat it must not change: \n\nLook at how the project does similar things and do it the same way. Keep it small.\n\nDone when: the feature works in a run you did yourself, and there is a test for it.' },
  explain: { label: 'Explain This Code', level: 'plan', text: 'Goal: explain how this code works to someone who has not seen it.\nWhat I want to understand: \n\nStart with what it is for, then the path of one real example through it, naming files and lines. Say what is surprising or fragile.\n\nDone when: every claim points to a file and a line. Change nothing.' },
  tests: { label: 'Write Tests', level: 'edit', text: 'Goal: write tests for this part.\nWhat to test: \n\nTest what it does and not how it is written. Cover the edges: empty, very big, wrong type, Cyrillic text, two at once. Do not change the code itself. If a test finds a bug, keep the test and report the bug.\n\nDone when: each new test has been seen to fail when the code is broken on purpose, and all pass now.' },
};

const RULES = 'You run unattended. The person sees your steps in a control room and answers your permission requests there, sometimes late. '
  + 'Work only inside the current folder. Do not push, do not deploy and do not contact other people or services. Do not commit unless the task asks for it. '
  + 'When a request is refused, do not try to reach the same result another way. '
  + 'You cannot ask questions while you work. If something essential is missing, stop and end with one clear question. Otherwise end with what you did, how you checked it and what is left.';
const PLAN_RULES = ' You are in plan mode: change nothing. Write your full answer or plan as your last message.';

/** Off for every run: there is nobody at a terminal to answer it. A plan run may not leave plan mode either. */
const OFF = ['AskUserQuestion'], OFF_IN_PLAN = ['ExitPlanMode', 'Edit', 'Write', 'NotebookEdit'];

/** A reviewer can only read. It loads nothing from the folder it judges: no settings, hooks, skills or servers. */
const READ_ONLY = ['--tools', 'Read,Grep,Glob', '--setting-sources', 'user', '--strict-mcp-config', '--disable-slash-commands'], NOT_FOR_REVIEW = ['mcp__*', 'Bash', 'Monitor', 'Agent', 'Task', 'Skill', 'WebFetch', 'WebSearch'];

/** The options for one run. settings is JSON text, not a file, so nothing on disk can change it. The prompt goes in through standard input. */
export function claudeArgs(run, settings) {
  const plan = run.level === 'plan', review = run.kind === 'review';
  return ['-p', '--output-format', 'stream-json', '--verbose', run.resume ? '--resume' : '--session-id', run.session, '--permission-mode', LEVELS[run.level].flag,
    ...(run.model ? ['--model', run.model] : []), ...(run.effort ? ['--effort', run.effort] : []), '--settings', settings, '--append-system-prompt', RULES + (plan ? PLAN_RULES : ''), ...(review ? READ_ONLY : []), '--disallowedTools', [...OFF, ...(plan ? OFF_IN_PLAN : []), ...(review ? NOT_FOR_REVIEW : [])].join(','),
    '--name', run.name.replace(/^-+/, '') || 'Belay'];
}
export const shellWord = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
/** Asked about in every mode, whatever the person's own settings allow: "ask" wins over "allow". */
const ASK = ['Bash(git push *)', 'Bash(git push)', 'Bash(sudo *)'];
/** Claude Code lets an agent that may edit also delete, move and copy inside its folder. In a copy that harms nothing; in the person's own folder it is asked first. */
const ASK_IN_PROJECT = ['rm', 'rmdir', 'mv', 'cp', 'sed'].map((c) => `Bash(${c} *)`);

/** Seconds an agent waits for an answer, and the longer time after which Claude Code would stop waiting for the hook. */
const ANSWER_WITHIN = 3300, HOOK_LIMIT = 3600;
/** The hook as one shell command. It starts with an empty environment, because a settings file can change an agent's. */
export const hookCommand = ({ id, dir, key, limit = ANSWER_WITHIN }) => `exec /usr/bin/env -i /bin/sh -c ${[HOOK, 'belay', id, dir, key, String(limit)].map(shellWord).join(' ')}`;
/** The settings of one run: every permission question goes to the hook, and nobody can switch the questions off. */
export const hookSettings = ({ allow, ownCopy, ...hook }) => ({
  disableAllHooks: false,
  hooks: { PermissionRequest: [{ matcher: '*', hooks: [{ type: 'command', command: hookCommand(hook), timeout: HOOK_LIMIT }] }] },
  permissions: { ask: [...ASK, ...(ownCopy ? [] : ASK_IN_PROJECT)], allow, disableBypassPermissionsMode: 'disable' },
});

const LATIN = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sht', ъ: 'a', ь: 'y', ю: 'yu', я: 'ya' };
/** 'Поправи входа!' to 'popravi-vhoda': safe in a branch and a folder name. */
export const slug = (s) => ([...s.toLowerCase()].map((c) => LATIN[c] ?? c).join('').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28).replace(/-+$/, '')) || 'agent';

/** The line of a task that says something of its own, without the words of a template. */
export function taskLine(task) {
  const lines = task.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.map((l) => /^(?:What happens|What it does|What I want to understand|What to test): *(.+)$/.exec(l)?.[1]).find(Boolean) ?? lines.find((l) => !/^(?:Goal|Done when)\b|: *$/.test(l)) ?? lines[0] ?? '';
}
/** A short name for an agent he gave none. */
export function nameFrom(task) { const t = taskLine(task).replace(/[.:!?]+$/, ''); return t.length > 42 ? `${t.slice(0, 42).replace(/\s+\S*$/, '')}…` : t; }
/** Time first, so folders sort by age; the random part keeps two of the same moment apart. */
export const makeId = () => `${Date.now().toString(36)}${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join('')}`;
