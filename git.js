// Everything Belay does with git. Two promises: it never writes in the person's own folder except by a merge he asked for into a
// clean folder, and it never talks to a remote. Work that would lose something is refused with the reason in plain words.
import { names, parseDiff, unquote } from './diff.js';

/** A step that was not done, and why. Nothing was changed, or what was changed has been put back. */
export class Refusal extends Error { constructor(message, files = []) { super(message); this.files = files; } }

/** Set on every call. No hooks and no signing: nothing but git itself runs. No renamed folders guessed in a merge. */
const FIXED = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-c', 'core.quotePath=true', '-c', 'merge.directoryRenames=false', '-c', 'merge.autoStash=false', '-c', 'gc.auto=0', '-c', 'advice.detachedHead=false'];
const ENV = { LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_EDITOR: 'true', GIT_NO_LAZY_FETCH: '1' };
const RESULTS = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'BISECT_LOG'];

/**
 * @typedef {{path:string, root:string, branch:string, base:string, into:string}} Copy
 * path: the copy. root: the person's own project. base: the commit both start from. into: the branch his folder had checked out.
 * @param {{exec:(cmd:string, args:string[], o?:{env?:object})=>Promise<{code:number,out:string,err:string}>, fs:object, support:string}} on  support: Belay's folder, absolute
 */
export function gitTools({ exec, fs, support }) {
  const copies = `${support}/copies`, scratch = `${support}/scratch`;
  const raw = (dir, args, env) => exec('git', ['-C', dir, ...FIXED, ...args], { env: { ...ENV, ...env } });
  /** Resolves the printed text; rejects with git's own words. */
  async function git(dir, args, env) {
    const r = await raw(dir, args, env);
    if (r.code !== 0) throw new Error(`git ${args.find((a) => !a.startsWith('-'))}: ${(r.err || r.out).trim().slice(0, 600) || `stopped with ${r.code}`}`);
    return r.out.replace(/\n$/, '');
  }
  const ask = async (dir, args) => { const r = await raw(dir, args); return r.code === 0 ? r.out.trim() : ''; };
  const inside = async (dir, what) => { const p = await git(dir, ['rev-parse', '--git-path', what]); return p.startsWith('/') ? p : `${dir}/${p}`; };

  /**
   * What a folder is to git: {kind:'none'} | {kind:'empty', root} (no commit yet)
   * | {kind:'repo', root, prefix, head, branch, dirty:string[], busy:boolean}. branch is '' when no branch is checked out.
   */
  async function look(folder) {
    const top = await raw(folder, ['rev-parse', '--show-toplevel']).catch(() => ({ code: 1 })); // no git program reads as no git project
    if (top.code !== 0) return { kind: 'none' };
    const root = top.out.replace(/\n$/, ''), head = await ask(folder, ['rev-parse', '-q', '--verify', 'HEAD']);
    if (!head) return { kind: 'empty', root };
    const [prefix, branch, status, busy] = await Promise.all([
      git(folder, ['rev-parse', '--show-prefix']), ask(folder, ['symbolic-ref', '--short', '-q', 'HEAD']), git(root, ['status', '--porcelain', '--untracked-files=all']),
      Promise.all(RESULTS.map(async (n) => fs.exists(await inside(root, n)))),
    ]);
    const dirty = status.split('\n').filter(Boolean).map((l) => unquote(l.slice(3).split(' -> ').pop())).filter((p) => !/(^|\/)\.DS_Store$/.test(p));
    return { kind: 'repo', root, prefix: prefix.replace(/\/$/, ''), head, branch, dirty, busy: busy.includes(true) };
  }

  /** A new folder with the current commit on a new branch. short: [a-z0-9-]+. @returns {Promise<Copy & {work:string}>} work: where the agent runs */
  async function makeCopy(repo, short) {
    if (repo.prefix && !(await ask(repo.root, ['cat-file', '-t', `${repo.head}:${repo.prefix}`]))) throw new Refusal('This folder is not in the last commit, so a copy would not have it. Commit it first, or turn off Own Copy.');
    const path = `${copies}/${short}`, branch = `belay/${short}`;
    await fs.mkdir(copies, { recursive: true });
    await git(repo.root, ['worktree', 'add', '-q', '-b', branch, path, repo.head]);
    return { path, root: repo.root, branch, base: repo.head, into: repo.branch, work: repo.prefix ? `${path}/${repo.prefix}` : path };
  }

  /**
   * Everything in a folder as one git tree, new files included, ignored files not. Uses its own index and its own object folder,
   * so nothing changes in the project's .git and an agent's own git commands are not disturbed.
   */
  async function picture(dir, key) {
    const own = `${scratch}/${key}`, index = `${own}/index`, real = await inside(dir, 'index');
    await fs.mkdir(`${own}/objects`, { recursive: true });
    if (await fs.exists(real)) await fs.copyFile(real, index);
    const env = { GIT_INDEX_FILE: index, GIT_OBJECT_DIRECTORY: `${own}/objects`, GIT_ALTERNATE_OBJECT_DIRECTORIES: `"${(await inside(dir, 'objects')).replace(/(["\\])/g, '\\$1')}"` };
    await git(dir, ['add', '-A'], env);
    return { tree: await git(dir, ['write-tree'], env), env, own };
  }
  /** The tree id to compare with later, for an agent that works straight in the person's folder. */
  const mark = async (root, key) => (await picture(root, key)).tree;

  const DIFF = ['--no-color', '--no-ext-diff', '--no-textconv', '-M', '--src-prefix=a/', '--dst-prefix=b/'];
  /**
   * What changed in dir since base.
   * @returns {Promise<{tree:string, text:string, files:import('./diff.js').File[]}>} text is '' when it is too big to show
   */
  async function changes(dir, base, key) {
    const { tree, env, own } = await picture(dir, key), file = `${own}/changes.diff`;
    const diff = async (...more) => { await git(dir, ['--literal-pathspecs', 'diff', `--output=${file}`, ...DIFF, ...more], env); return (await fs.stat(file)).size > 4e6 ? '' : fs.readFile(file, 'utf8'); };
    const list = names(await git(dir, ['diff', '--name-only', '--no-renames', base, tree, '--'], env)), text = list.length ? await diff(base, tree, '--') : '';
    if (list.length && !text) return { tree, text: '', files: list.map((path) => ({ path, from: path, status: 'changed', binary: false, nested: false, mode: '', plus: 0, minus: 0, hunks: [], tooBig: true })) };
    const files = parseDiff(text);
    // A .gitattributes file can make git call code "binary" and hide it. What reads as text is shown as text.
    for (const [i, f] of files.entries()) if (f.binary) { const again = await diff('--text', base, tree, '--', ...new Set([f.from, f.path])), g = again && !again.includes('\0') && !again.includes('\ufffd') && parseDiff(again).find((x) => x.path === f.path); if (g) files[i] = { ...g, hidden: true }; }
    return { tree, text, files };
  }
  /**
   * What bringing a copy in would mean for the person's folder right now.
   * @returns {Promise<{into:string, dirty:string[], tip:string, commits:{id:string, title:string}[], apart:boolean}>} commits: the ones he does not have yet.
   * apart: his folder no longer holds the commit the copy started from, so more than the shown changes would come along
   */
  async function ahead(copy) {
    const mine = await look(copy.root), tip = await git(copy.path, ['rev-parse', 'HEAD']); if (mine.kind !== 'repo') return { into: '', dirty: [], tip, commits: [], apart: true };
    const list = (await git(copy.path, ['log', '--format=%h%x09%s', '--max-count=200', `${mine.head}..${tip}`])).split('\n').filter(Boolean).map((l) => ({ id: l.slice(0, l.indexOf('\t')), title: l.slice(l.indexOf('\t') + 1) }));
    return { into: mine.branch, dirty: mine.dirty, tip, commits: list, apart: (await raw(copy.root, ['merge-base', '--is-ancestor', copy.base, mine.head])).code !== 0 };
  }

  /** Puts what is in the copy on its branch. Resolves the branch's commit. */
  async function commit(copy, message) {
    const on = await ask(copy.path, ['symbolic-ref', '--short', '-q', 'HEAD']);
    if (on !== copy.branch) throw new Refusal(`The copy is on ${on ? `the branch ${on}` : 'no branch'} and not on ${copy.branch}. The agent changed that. Open the folder to look, then switch it back.`);
    if (await unsaved(copy)) {
      await git(copy.path, ['add', '-A']);
      await git(copy.path, ['commit', '-q', '--no-verify', '-m', message]).catch((e) => { throw /tell me who you are|empty ident/i.test(e.message) ? new Refusal('git does not know your name yet. Set user.name and user.email with git config, then try again.') : e; });
    }
    return git(copy.path, ['rev-parse', 'HEAD']);
  }
  const unsaved = (copy) => git(copy.path, ['status', '--porcelain', '--untracked-files=all']);
  const some = (list) => (list.length > 4 ? `${list.slice(0, 4).join(', ')} and ${list.length - 4} more` : list.join(', '));

  /** Files that are in the way: git would replace them without a word, because it ignores them or was told not to look. */
  async function inTheWay(root, changed) {
    const known = new Set(), hidden = [], found = [];
    for (let i = 0; i < changed.length; i += 200) {
      const part = changed.slice(i, i + 200);
      for (const l of (await git(root, ['--literal-pathspecs', 'ls-files', '-v', '--', ...part])).split('\n').filter(Boolean)) { const p = unquote(l.slice(2)); known.add(p); if (l[0] !== 'H') hidden.push(p); }
    }
    // git's own list of what it does not track: it also sees links that lead nowhere, which the check for existence below does not.
    const ups = (p) => { const all = []; while ((p = p.slice(0, Math.max(0, p.lastIndexOf('/'))))) all.push(p); return all; }, loose = new Set(), wide = [...new Set(changed.flatMap((p) => [p, ...ups(p)]))];
    for (let i = 0; i < wide.length; i += 200) for (const o of names(await git(root, ['--literal-pathspecs', 'ls-files', '--others', '--', ...wide.slice(i, i + 200)]))) loose.add(o.replace(/\/$/, ''));
    const set = new Set(changed); for (const o of loose) if (set.has(o) || ups(o).some((u) => set.has(u)) || changed.some((p) => p.startsWith(`${o}/`))) found.push(o);
    const looked = new Set();
    for (const p of changed) {
      if (known.has(p)) continue;
      if (await fs.exists(`${root}/${p}`)) { found.push(p); continue; }
      for (let up = p; (up = up.slice(0, Math.max(0, up.lastIndexOf('/'))));) {
        if (looked.has(up)) break;
        looked.add(up);
        if (!(await fs.exists(`${root}/${up}`))) continue;
        if (!(await fs.stat(`${root}/${up}`)).isDirectory && !(await git(root, ['--literal-pathspecs', 'ls-files', '--', up]))) found.push(up);
        break;
      }
    }
    return { hidden, found: [...new Set(found)] };
  }

  /**
   * Commits the copy and merges its branch into the branch the person's folder has checked out.
   * seen: the tree he looked at and tip: the last commit he was shown, so nothing comes in that he was not shown. into: the branch named on the button.
   * @returns {Promise<{commit:string, into:string}>} rejects with Refusal when nothing was brought in
   */
  async function bringIn(copy, { seen, tip: shownTip, into, message, key }) {
    const now = await changes(copy.path, copy.base, key);
    if (now.tree !== seen || await git(copy.path, ['rev-parse', 'HEAD']) !== shownTip) throw new Refusal('The files changed after you opened the changes. Look at them again first.');
    const nested = now.files.filter((f) => f.nested).map((f) => f.path);
    if (nested.length) throw new Refusal(`${some(nested)} is a git project of its own, and git would bring in only its name. Remove its .git folder in the copy first.`, nested);
    const mine = await look(copy.root);
    if (mine.kind !== 'repo') throw new Refusal('Your project folder is not there any more, or git cannot read it.');
    if (!mine.branch) throw new Refusal('Your project folder has no branch checked out. Switch to one, then try again.');
    if (mine.branch !== into) throw new Refusal(`Your project folder is now on ${mine.branch} and not on ${into}. Open the changes again and check that this is right.`);
    if (mine.busy) throw new Refusal('Your project folder is in the middle of a merge or a rebase. Finish that first.');
    if (mine.dirty.length) throw new Refusal(`Your project folder has changes that are not committed: ${some(mine.dirty)}. Commit them or put them away, then try again.`, mine.dirty);
    if ((await raw(copy.root, ['merge-base', '--is-ancestor', copy.base, mine.head])).code !== 0) throw new Refusal(`${into} does not have the commit this copy started from. You switched the branch or went back since then, and bringing this in would bring that work along too. Switch back to the branch you started from, or take over only the parts you want by hand.`);
    const tip = await commit(copy, message);
    if (await git(copy.path, ['rev-parse', `${tip}^{tree}`]) !== seen) throw new Refusal('A file in the copy changed while this was being brought in, so nothing was brought in. Look at the changes again.');
    const changed = names(await git(copy.root, ['diff', '--name-only', '--no-renames', `${mine.head}...${tip}`]));
    if (!changed.length) throw new Refusal(`${into} already has everything from this copy.`);
    const { hidden, found } = await inTheWay(copy.root, changed);
    if (found.length) throw new Refusal(`${some(found)} is in your folder but not in git, and bringing this in would replace it. Move it away first.`, found);
    if (hidden.length) throw new Refusal(`git was told to overlook your changes in ${some(hidden)}, and bringing this in could replace them.`, hidden);
    const r = await raw(copy.root, ['merge', '--no-ff', '--no-edit', '--no-verify', '-m', `Bring in ${copy.branch}`, tip]);
    if (r.code === 0) return { commit: await git(copy.root, ['rev-parse', 'HEAD']), into };
    const clash = names(await git(copy.root, ['diff', '--name-only', '--diff-filter=U']).catch(() => ''));
    if (await fs.exists(await inside(copy.root, 'MERGE_HEAD'))) await raw(copy.root, ['merge', '--abort']);
    const after = await look(copy.root);
    if (after.head !== mine.head || after.busy || after.dirty.length) throw new Error(`The merge failed and could not be taken back fully. In ${copy.root}, run git merge --abort. git said: ${(r.err || r.out).trim().slice(0, 400)}`);
    throw new Refusal(clash.length ? `You and the agent both changed ${some(clash)}. The merge was taken back, so your folder is as it was. Ask the agent to merge ${into} into its branch and settle it there.` : `git could not merge this: ${(r.err || r.out).trim().slice(0, 300)} Your folder is as it was.`, clash);
  }

  /** True only for a folder that git knows as this project's worktree and that lies in Belay's own folder. */
  async function isOurs(copy) {
    if (!copy.path.startsWith(`${copies}/`) || /(^|\/)\.\.?(\/|$)/.test(copy.path.slice(copies.length + 1)) || copy.path === copy.root || !copy.branch.startsWith('belay/')) return false;
    const list = (await git(copy.root, ['worktree', 'list', '--porcelain'])).split('\n').filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9)), real = await fs.realpath(copy.path);
    return list.slice(1).includes(real) || list.slice(1).includes(copy.path); // the first is the project itself
  }
  /** Files in the copy that git ignores. They are on no branch, so they go when the copy goes. Whole folders are named once. */
  const ignored = async (copy) => names(await git(copy.path, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory']));
  async function dropFolder(copy, force) {
    const listed = (await git(copy.root, ['worktree', 'list', '--porcelain'])).split('\n').includes(`worktree ${copy.path}`);
    if (!(await fs.exists(copy.path))) { if (listed && copy.path.startsWith(`${copies}/`)) await git(copy.root, ['worktree', 'remove', '--force', copy.path]); return; } // only this one: other folders may be on a disk that is not plugged in
    if (!(await isOurs(copy))) throw new Refusal('This folder does not look like a copy Belay made, so it was left alone.');
    if (!force && await unsaved(copy)) throw new Refusal('The copy still has changes that are on no branch. Look at them first.');
    const plain = await raw(copy.root, ['worktree', 'remove', ...(force ? ['--force'] : []), copy.path]);
    if (plain.code === 0) return;
    if (!/submodules/.test(plain.err)) throw new Error(`git worktree: ${plain.err.trim().slice(0, 400)}`);
    await git(copy.root, ['worktree', 'remove', '--force', copy.path]); // git wants this word whenever there are submodules; nothing is unsaved, as checked above
  }
  /** Ignored files are named first and go only when `also` holds exactly those names. */
  async function agreed(copy, also) { const now = await ignored(copy); if (JSON.stringify(now) !== JSON.stringify(also)) throw new Refusal(`These files are on no branch and would go with the copy: ${some(now)}.`, now); }
  /** Commits what is left, then removes the folder and keeps the branch. */
  async function keepBranch(copy, message, also = []) { await agreed(copy, also); const tip = await commit(copy, message); await dropFolder(copy, false); return { commit: tip }; }
  /** Removes a copy that has been brought in. Refused when something in it is not in the project yet. */
  async function tidy(copy, also = []) {
    await agreed(copy, also);
    const tip = (await fs.exists(copy.path)) ? await git(copy.path, ['rev-parse', 'HEAD']) : copy.branch; // the agent may have left commits on no branch
    for (const work of [copy.branch, tip]) if ((await raw(copy.root, ['merge-base', '--is-ancestor', work, 'HEAD'])).code !== 0) throw new Refusal('Some of this work is not in your project yet. Bring it in first, or keep the branch.');
    await dropFolder(copy, false); await git(copy.root, ['branch', '-D', copy.branch]);
  }
  /** Removes the copy and its branch for good. */
  async function throwAway(copy) {
    const tip = await ask(copy.root, ['rev-parse', '-q', '--verify', `refs/heads/${copy.branch}`]);
    await dropFolder(copy, true);
    if (tip) await git(copy.root, ['branch', '-D', copy.branch]);
    return { commit: tip };
  }
  return { look, makeCopy, mark, changes, ahead, ignored, bringIn, keepBranch, tidy, throwAway };
}
