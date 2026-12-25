// pstack, the person's own working principles for agents: where it is installed, how a run is told to follow it, and the model each kind of work gets. No DOM, no files.
import { MODELS, TEMPLATES } from './launch.js';

/** Kinds of work, named as in pstack's own model list, with pstack's defaults for a line that is missing. */
export const ROLES = {
  'bug-fix': { model: 'opus', effort: 'xhigh' }, 'feature, refactoring': { model: 'opus', effort: 'xhigh' },
  'judgment and prose': { model: 'opus', effort: 'xhigh' }, 'interrogate reviewers': { model: 'opus', effort: 'high' },
};
const BUG = TEMPLATES.bug.text.split('\n')[0];
/** @returns {keyof ROLES} */
export const roleOf = ({ kind, level, task }) => (kind === 'review' ? 'interrogate reviewers' : level === 'plan' ? 'judgment and prose' : task.startsWith(BUG) ? 'bug-fix' : 'feature, refactoring');

/** The folder of the pstack that Claude Code uses for this person, or ''. Both arguments are parsed files of Claude Code, or null. The path goes into a permission rule, so one with signs that mean something there does not count. */
export function installedAt(installed, settings, home) {
  for (const [name, list] of Object.entries(installed?.plugins ?? {})) {
    if (!name.startsWith('pstack@') || settings?.enabledPlugins?.[name] !== true || !Array.isArray(list)) continue;
    const at = list.find((x) => x?.scope === 'user')?.installPath;
    if (typeof at === 'string' && at.startsWith(`${home}/.claude/plugins/`) && !/[\n\r()*?[\]{}]|\/\.\.(\/|$)/.test(at)) return at;
  }
  return '';
}

/** The model and effort for a role. list: the text of pstack-models.md. Of several, the first that names a model; '' leaves the choice to Claude Code. */
export function modelFor(role, list) {
  const line = list.split('\n').find((l) => l.startsWith(`${role}:`)); if (!line) return ROLES[role];
  const seat = line.slice(role.length + 1).split(',').map((s) => s.trim()).find((s) => s && !/^(inherit-parent|auto)$/.test(s)); if (!seat) return { model: '', effort: '' };
  const [, model, effort = ''] = /^([a-z]+)(?: (low|medium|high|xhigh|max))?$/.exec(seat) ?? [];
  return model && Object.hasOwn(MODELS, model) ? { model, effort } : ROLES[role];
}

/** Lets a run read pstack's files, and nothing else outside its folder. */
export const mayRead = (at) => `Read(/${at}/**)`;

/** The lines before the task of a new conversation. The first is the one pstack asks for whenever an agent starts another. */
export const kickoff = (at, { kind }) => `Read ${at}/skills/poteto-mode/worker.md before anything else.
Then read ${at}/skills/poteto-mode/SKILL.md and ${kind === 'review' ? 'judge by its principles' : 'work by it, with the playbook that fits the task'}. Open the leaf skill of every principle you apply, under ${at}/skills.
Where pstack and Belay's rules in your system prompt differ, Belay's rules win. In so many words: do not push, do not open a pull request, do not deploy, do not message anyone, and do not commit unless the task asks for it.

`;
