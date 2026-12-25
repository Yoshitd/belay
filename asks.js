// Approvals: what an agent asks to do, what looks risky in it, and the answers Claude Code understands. No DOM.
import { toolWords } from './events.js';

const str = (x) => (typeof x === 'string' ? x : '');

/**
 * Splits text into what can be shown as it is and what must be written out. Allowed by kind, not forbidden by list: letters, digits, punctuation and
 * signs, a space, a tab, a line break, and up to two marks on a letter (й may be two characters). The blank Braille cell is a sign that looks like nothing.
 * @returns {{shown:string, name:string}[]}  name: '' for text shown as it is
 */
export function pieces(text) {
  const out = []; let run = '', marks = 9;
  for (const c of str(text)) {
    const mark = /\p{M}/u.test(c), plainly = c === ' ' || c === '\n' || c === '\t' || (/[\p{L}\p{N}\p{P}\p{S}]/u.test(c) && c !== '\u2800'), ok = !/\p{Default_Ignorable_Code_Point}/u.test(c) && c !== '\ufffc' && (mark ? marks < 2 : plainly);
    marks = mark ? marks + 1 : /\p{L}/u.test(c) ? 0 : 9;
    if (ok) { run += c; continue; }
    if (run) out.push({ shown: run, name: '' });
    run = ''; const code = `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`; out.push({ shown: `⟨${code}⟩`, name: code });
  }
  if (run) out.push({ shown: run, name: '' });
  return out;
}
/** The same as one string, for titles and notes. */
export const plain = (s) => pieces(s).map((p) => p.shown).join('');

/** 'Running npm test' as a question: 'Run npm test?' It has not happened yet, so it must not read as if it had. */
const VERBS = { Running: 'Run', Reading: 'Read', Writing: 'Write', Editing: 'Edit', Searching: 'Search', Looking: 'Look', Watching: 'Watch', Using: 'Use', Stopping: 'Stop', Planning: 'Plan', Finishing: 'Finish' };
const question = (tool, input) => { const all = plain(toolWords(tool, input)).replace(/^\w+/, (v) => VERBS[v] ?? v), start = [...all].slice(0, 90).join(''); return `${start}${start.length < all.length ? '…' : ''}?`; };

/** One rule in the spelling settings files use: Bash(npm test:*). */
const ruleText = (r) => (str(r.ruleContent) ? `${r.toolName}(${r.ruleContent.replace(/([\\()])/g, '\\$1')})` : r.toolName);
/** Only additions whose reach Belay can state exactly: one command word for word, one site, edits inside the folder. Anything wider is left out. */
function sessionOnly(list) {
  return (Array.isArray(list) ? list : []).flatMap((u) => {
    if (u?.type === 'addRules' && u.behavior === 'allow' && Array.isArray(u.rules)) {
      const rules = u.rules.map((r) => ({ toolName: str(r?.toolName), ruleContent: str(r?.ruleContent) })).filter((r) => (r.toolName === 'Bash' && r.ruleContent && !r.ruleContent.includes('*')) || (r.toolName === 'WebFetch' && /^domain:[\w.-]+$/.test(r.ruleContent)));
      return rules.length && rules.length === u.rules.length ? [{ type: 'addRules', rules, behavior: 'allow', destination: 'session' }] : [];
    }
    return u?.type === 'setMode' && u.mode === 'acceptEdits' ? [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] : [];
  });
}
/** Claude Code suggests wide rules, such as every command that starts with cat. Belay offers this one command instead. */
function narrow(tool, input, list) {
  const c = str(input.command);
  if (tool === 'Bash') return c && !/[\n*;&|`$<>(){}]/.test(c) ? sessionOnly([{ type: 'addRules', behavior: 'allow', rules: [{ toolName: 'Bash', ruleContent: c }] }]) : [];
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) return sessionOnly(list).filter((u) => u.type === 'setMode');
  return tool === 'WebFetch' ? sessionOnly(list).filter((u) => u.type === 'addRules') : [];
}
const updateWords = (u) => (u.type !== 'addRules' ? 'edit any file in its folder' : u.rules.map((r) => (r.toolName === 'Bash' ? `run exactly ${plain(r.ruleContent)}` : `read pages from ${r.ruleContent.slice(7)}`)).join(', '));

/**
 * @typedef {{tool:string, input:object, cwd:string, title:string, reason:string, why:string, risks:string[], always:null|{words:string, updates:object[]}, unreadable:string}} Ask
 * Reads a request. One that cannot be read becomes an ask that can only be refused. leads: paths in it that lead out of the folder through a link.
 * @returns {Ask}
 */
export function parseAsk(text, folder, leads = []) {
  let x; try { x = JSON.parse(text); } catch { x = null; }
  if (!x || !str(x.tool_name)) return { tool: '', input: {}, cwd: folder, title: 'A request Belay cannot read', reason: '', why: '', risks: [], always: null, unreadable: text };
  const input = x.tool_input && typeof x.tool_input === 'object' ? x.tool_input : {}, tool = x.tool_name, updates = narrow(tool, input, x.permission_suggestions);
  const found = [...risks(tool, input, folder), ...(leads.length ? [`Leaves its folder through a link: ${leads.slice(0, 4).map(plain).join(', ')}`] : [])];
  return { tool, input, cwd: str(x.cwd) || folder, title: question(tool, input), reason: str(input.description), why: whyAsked(tool), risks: found,
    always: updates.length && !found.length ? { words: updates.map(updateWords).join(', and '), updates } : null, unreadable: '' };
}
const WHY = { Bash: 'Commands need your answer at this level.', Monitor: 'Commands need your answer at this level.', WebFetch: 'It wants to read a page on the internet.', WebSearch: 'It wants to search the internet.' };
const whyAsked = (tool) => WHY[tool] ?? (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool) ? 'This change needs your answer at this level, or the file is outside its folder.' : /^mcp__/.test(tool) ? 'It wants to use a tool from another program.' : 'Claude Code asks before it uses this.');

/** The hook's answer. verdict: {kind:'once'} | {kind:'always'} | {kind:'deny', reason?} */
export function answerFor(ask, verdict) {
  const allow = { once: () => ({}), always: () => ({ updatedPermissions: ask.always.updates }) }[verdict.kind];
  const decision = allow && !ask.unreadable && (verdict.kind !== 'always' || ask.always) ? { behavior: 'allow', ...allow() }
    : { behavior: 'deny', message: str(verdict.reason).trim() ? `The person refused this and said: ${verdict.reason.trim()}` : 'The person refused this. Do not try it another way. Go on without it, or say what you need and stop.' };
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } });
}
/** What earlier "Always" answers of the same agent allow, so a follow-up does not ask again. */
export function carried(answers) {
  const rules = new Set(); let edits = false;
  for (const text of answers) {
    let d; try { d = JSON.parse(text).hookSpecificOutput.decision; } catch { continue; }
    if (d?.behavior !== 'allow') continue;
    for (const u of sessionOnly(d.updatedPermissions)) { if (u.type === 'addRules') u.rules.forEach((r) => rules.add(ruleText(r))); else edits = true; }
  }
  return { rules: [...rules], edits };
}

// ---------- risk ----------

const START = String.raw`(?:^|[\s;&|()\x60{]|\/)`; // where a program's name can begin
const word = (names) => new RegExp(`${START}(?:${names})(?=$|[\\s;&|)\\x60}])`, 'm');
const SHELL = '(?:ba|z|da|fi|k)?sh|python[\\d.]*|perl|ruby|node|osascript|php';
/** Hints, not a guard: the person reads the command itself, and nothing runs without his answer. */
const RISKS = [
  ['Deletes files', (c) => word('rm|rmdir|unlink|shred|srm|trash|rimraf').test(c) || /\s-delete\b/.test(c) || /\bgit\s+(?:-\S+\s+)*clean\b/.test(c)],
  ['Throws away changes in git', (c) => /\bgit\b[^;&|\n]*\b(?:reset\b[^;&|\n]*--(?:hard|merge)|restore\b|checkout\b[^;&|\n]*\s(?:--|\.)(?:\s|$)|branch\b[^;&|\n]*\s-D|stash\s+(?:drop|clear)|worktree\s+remove|filter-branch|reflog\s+expire)/.test(c)],
  ['Sends code to a server', (c) => /\bgit\b[^;&|\n]*\bpush\b/.test(c) || /\bgh\s+(?:pr|release|repo|gist)\s+(?:create|merge|edit|delete|upload)/.test(c)],
  ['Publishes something', (c) => /\b(?:npm|pnpm|yarn|cargo|twine|gem|poetry)\s+(?:publish|upload|push)\b/.test(c) || /\bvercel\b|\bdocker\s+push\b/.test(c)],
  ['Runs as administrator', (c) => word('sudo|doas|su').test(c) || /with administrator privileges/.test(c)],
  ['Downloads a program and runs it', (c) => new RegExp(`\\b(?:curl|wget)\\b[^\\n]*\\|\\s*(?:(?:sudo|env|exec)\\s+(?:-\\S+\\s+)*)*(?:\\S*\\/)?(?:${SHELL})\\b`).test(c) || new RegExp(`(?:${SHELL}|eval|source)\\b[^\\n]*(?:<\\(|\\$\\(|\\x60)\\s*(?:curl|wget)\\b`).test(c)],
  ['Hides what it runs', (c) => new RegExp(`base64\\s+(?:-d|-D|--decode)[^\\n]*\\|\\s*(?:${SHELL})\\b`).test(c) || word('eval').test(c) || c.includes('⟨U+')],
  ['Reads saved passwords or keys', (c) => /\bsecurity\s+(?:find|dump|export)/.test(c) || /\.ssh\b|\.aws\b|\.netrc\b|\.gnupg\b|id_(?:rsa|ed25519)|\.credentials/.test(c)],
  ['Changes what your Mac starts by itself', (c) => word('launchctl|crontab').test(c) || /Launch(?:Agents|Daemons)|\.(?:zshrc|zprofile|bashrc|bash_profile|profile)\b/.test(c)],
  ['Changes who may use files', (c) => word('chmod|chown|chflags').test(c)],
  ['Ends other programs', (c) => word('kill|killall|pkill').test(c)],
  ['Works on whole disks', (c) => word('dd|diskutil|mkfs\\S*|fdisk').test(c)],
  ['Controls other apps', (c) => word('osascript').test(c)],
  ['Talks to another computer', (c) => word('ssh|scp|sftp|rsync|nc|telnet').test(c) || (/\bcurl\b/.test(c) && /\s(?:-X\s*(?:POST|PUT|DELETE|PATCH)|-d|--data\S*|-F|--form|-T|--upload-file)\b/.test(c))],
];
const SAFE = /^\/(?:dev\/(?:null|stdout|stderr|tty|fd\/\d)|usr\/(?:local\/)?bin\/|bin\/|opt\/homebrew\/bin\/)/;
/** '/a/b/../c' to '/a/c'. A Mac may spell й as one letter or as two; both are the same folder. */
const settle = (p) => { const out = []; for (const x of p.normalize('NFC').split('/')) { if (x === '..') out.pop(); else if (x && x !== '.') out.push(x); } return `/${out.join('/')}`; };
export const isWithin = (path, folder) => { const p = settle(path).toLowerCase(), f = settle(folder).toLowerCase(); return f === '/' || p === f || p.startsWith(`${f}/`); };
/** The words of a command that may be paths, without quotes and backslashes. Web addresses are left out. */
function pathWords(command) {
  const clean = command.normalize('NFC').replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, ' ');
  return (clean.match(/(?:"[^"\n]*"|'[^'\n]*'|\\.|[^\s"'\\;&|<>()=,\x60])+/g) ?? []).map((w) => w.replace(/^["']|["']$/g, '').replace(/\\(.)/g, '$1').replace(/["']/g, ''));
}
const homeOf = (folder) => /^(\/Users\/[^/]+|\/home\/[^/]+)/.exec(folder)?.[1] ?? '/';
/** Paths a command names outside the folder. */
function outside(command, folder) {
  return [...new Set(pathWords(command).filter((w) => {
    const p = w.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, homeOf(folder));
    if (/^~|^\$/.test(p)) return true; // another person's home, or a variable whose value nobody can see here
    if (p.startsWith('/')) return !SAFE.test(settle(p)) && !isWithin(p, folder);
    return /(^|\/)\.\.(\/|$)/.test(p) && !isWithin(`${folder}/${p}`, folder);
  }))];
}
/** Paths inside the folder that a call names. Whether a link takes one of them outside is for the Mac to say. */
export function pathsInside(tool, input, folder) {
  const file = str(input.file_path ?? input.notebook_path ?? input.path), words = str(input.command) ? pathWords(input.command) : file ? [file] : [];
  return [...new Set(words.filter((w) => w && !w.startsWith('-') && !/^[~$]/.test(w)).map((w) => (w.startsWith('/') ? w : `${folder}/${w}`)).filter((p) => isWithin(p, folder)))].slice(0, 60);
}
/** What is worth a second look, in words. */
export function risks(tool, input, folder) {
  const command = str(input.command);
  if (command) {
    const c = plain(command), bare = c.replace(/\\\n/g, ' ').replace(/["'\\]/g, ''), out = outside(command, folder), kinds = RISKS.filter(([, test]) => test(c) || test(bare)).map(([text]) => text);
    return [...kinds, ...(out.length ? [`Reaches outside its folder: ${out.slice(0, 4).map(plain).join(', ')}`] : [])];
  }
  const path = str(input.file_path ?? input.notebook_path ?? input.path); if (!path) return [];
  const full = path.startsWith('/') ? path : `${folder}/${path}`, p = settle(full);
  return [!isWithin(full, folder) && 'This file is outside its folder', /\/\.claude\/|\/\.mcp\.json$/.test(p) && 'Changes what Claude Code itself may do in this folder', /\/\.git\//.test(p) && 'Changes git itself', /\/\.env(\.|$)/.test(p) && 'This file often holds passwords'].filter(Boolean);
}
