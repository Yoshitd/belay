// The Mac side of Belay: its folders, scripts and programs. The page writes a file only where scripts.js says it is the writer.
import { SUPPORT, abs, copyText, jsonFile, jxa, run, writeAtomic } from './kit.js';
import { END_ALONE, FILES, IN_TERMINAL, KEEPER, LOOK, PICK_FOLDER, SHELL_PATH } from './scripts.js';
import { answerSeal, ascii, browserStore, fromB64, openSeal, sealed, sha256, unseal } from './seal.js';
import { namedIn, readRules } from './rules.js';
import { gitTools } from './git.js';
import { claudeArgs, hookSettings, shellWord } from './launch.js';
import { installedAt, kickoff, mayRead, modelFor } from './pstack.js';
import { parseRun, parseSettings } from './model.js';
import { isWithin } from './asks.js';

const DIR = `${SUPPORT}/belay`;
const PLACES = ['~/.local/bin/claude', '/opt/homebrew/bin/claude', '/usr/local/bin/claude', '~/.claude/local/claude'];
const BIN = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
export const INSTALL_COMMAND = 'curl -fsSL https://claude.ai/install.sh | bash';

/** Where Claude Code is, or null. @returns {Promise<{path:string, version:string}|null>} */
export async function findClaude(desk) {
  for (const p of PLACES) {
    if (!(await desk.d.fs.exists(p))) continue;
    const r = await run(desk, abs(desk, p), ['--version']).catch(() => null);
    const version = /\d+\.\d+\.\d+/.exec(r?.out ?? '')?.[0];
    if (version) return { path: abs(desk, p), version };
  }
  return null;
}
/** git's version, or ''. Asks for the developer tools first: calling git without them opens an installer window. */
export async function findGit(desk) {
  if (desk.mac && !(await desk.d.fs.exists('/opt/homebrew/bin/git')) && (await run(desk, 'xcode-select', ['-p']).catch(() => ({ code: 0 }))).code !== 0) return '';
  const r = await run(desk, 'git', ['--version']).catch(() => null);
  return /\d+\.\d+/.exec(r?.out ?? '')?.[0] ?? '';
}
export const installGitTools = (desk) => run(desk, 'xcode-select', ['--install']);

/** The agents' PATH: the one his own Terminal has, so they find the same tools. Falls back to the usual places. */
async function shellPath(desk) {
  const asked = run(desk, '/bin/zsh', ['-lic', SHELL_PATH], { input: '' }).then((r) => /^BELAY_PATH=(.+)$/m.exec(r.out)?.[1] ?? '', () => '');
  const found = await Promise.race([asked, new Promise((ok) => setTimeout(ok, 6000, ''))]);
  return [...new Set([...found.split(':').filter((p) => p.startsWith('/')), `${desk.home}/.local/bin`, ...BIN.split(':')])].join(':');
}

/** This Mac has no place for one more program at the moment. Trying again later is right. */
const isCrowded = (e) => /^(EAGAIN|EBUSY)\b|slots/i.test(e?.message ?? '');

/** @param {{store?:object}} [on]  store: where the signing key is kept; the browser's own storage unless a test says otherwise */
export async function macHost(desk, claude, { store = browserStore() } = {}) {
  const { fs } = desk.d, root = abs(desk, DIR), of = (id, f = '') => `${root}/runs/${id}${f && `/${f}`}`;
  for (const d of ['runs', 'copies']) await fs.mkdir(`${root}/${d}`, { recursive: true });
  await run(desk, 'chmod', ['700', root]).catch(console.warn); // tasks and output are nobody else's business
  const seal = await openSeal(store), settings = jsonFile(desk, `${DIR}/settings.json`, (x) => JSON.stringify(x ?? null)), path = await shellPath(desk);
  const read = (p) => fs.readFile(p, 'utf8').catch((e) => { if (e.message.startsWith('ENOENT')) return ''; throw e; });
  const json = async (p) => { try { return JSON.parse(await read(p)); } catch { return null; } };
  /** Runs one of scripts.js. The text goes along as an argument, never through a file. */
  const script = (text, args, o) => run(desk, '/bin/sh', ['-c', text, 'belay', ...args], o);
  const git = gitTools({ exec: (cmd, args, o) => run(desk, cmd, args, { ...o, env: { PATH: path, ...o?.env } }), fs, support: root }); let hasGit = '';

  /** @returns {Promise<{lines:{hash:string, path:string}[], odd:string[]}>} odd: what could not be read */
  async function hashes(paths) {
    if (!paths.length) return { lines: [], odd: [] };
    const { out } = await script(FILES, paths), all = out.trimEnd().split('\n'), lines = [], odd = all.at(-1) === 'end' ? [] : ['The list was cut short.'];
    for (const l of all.slice(0, -1)) { const m = /^([0-9a-f]{64}) [ *](.*)$/.exec(l); if (m && !m[2].includes('\ufffd')) lines.push({ hash: m[1], path: m[2] }); else odd.push(l === 'trouble' ? 'Something could not be opened.' : l.replace(/^odd /, '')); }
    return { lines, odd };
  }

  /** pstack as Claude Code has it now, so an update counts from the next start. @returns {Promise<{at:string, models:string}|null>} models: his own list, or '' */
  async function pstack() {
    const own = `${desk.home}/.claude`, at = installedAt(await json(`${own}/plugins/installed_plugins.json`), await json(`${own}/settings.json`), desk.home);
    return at && await fs.exists(`${at}/skills/poteto-mode/worker.md`) ? { at, models: await read(`${own}/rules/pstack-models.md`).catch(() => '') } : null;
  }

  return {
    live: true, home: desk.home, isCrowded, pstack,
    /** Settings without Belay's signature may come from a program that wants to be trusted, so its list of trusted folders does not count. */
    async settings() { const x = await unseal(seal, 'belay-settings-1', await settings.load()), s = parseSettings(x.value); return x.ours ? s : { ...s, trusted: {} }; },
    saveSettings: async (s) => settings.save(JSON.parse(await sealed(seal, 'belay-settings-1', s))),
    /** Ids of every run folder, the newest first. */
    async ids() { return (await fs.readdir(`${root}/runs`)).filter((x) => x.isDirectory && /^[a-z0-9]{8,24}$/.test(x.name)).map((x) => x.name).sort().reverse(); },
    /** What the page itself wrote about a run, or null when its folder is not a whole run. ours is false when the signature is missing or another key made it. */
    async readRun(id) {
      const { value, ours } = await unseal(seal, 'belay-run-1', await read(of(id, 'run.json'))), run = parseRun(value?.run); if (!run || run.id !== id) return null;
      const [refused, base, outcome] = await Promise.all([read(of(id, 'refused.txt')), read(of(id, 'base.txt')), json(of(id, 'outcome.json'))]);
      return { run, ours, prompt: String(value.prompt ?? ''), allow: Array.isArray(value.allow) ? value.allow.map(String) : [], refused, base, outcome };
    },
    async saveRun(run, { prompt, allow }) { await fs.mkdir(of(run.id, 'approvals'), { recursive: true }); await writeAtomic(desk, of(run.id, 'run.json'), await sealed(seal, 'belay-run-1', { run, prompt, allow })); },
    saveBase: (run, tree) => writeAtomic(desk, of(run.id, 'base.txt'), tree),
    saveOutcome: (agent, o) => writeAtomic(desk, of(agent, 'outcome.json'), JSON.stringify(o)),
    refuse: async (run, why) => { await writeAtomic(desk, of(run.id, 'stop'), ''); await writeAtomic(desk, of(run.id, 'refused.txt'), why); },

    /** Everything the agent gets comes from memory: the keeper, the settings with the hook and the key, and the prompt. */
    async start(r, { prompt, allow }) {
      const p = r.pstack ? await pstack() : null, pick = p && !r.model ? modelFor(r.pstack, p.models) : {}; // a model he picked himself wins
      const own = JSON.stringify(hookSettings({ id: r.id, dir: of(r.id), key: seal.pem, allow: p ? [...allow, mayRead(p.at)] : allow, ownCopy: !!r.copy || r.kind === 'review' }));
      const got = await script(KEEPER, [r.id, of(r.id), r.folder, r.copy?.path ?? '', claude.path, ...claudeArgs({ ...r, ...pick }, own)], { env: { PATH: path }, input: p && !r.resume ? kickoff(p.at, r) + prompt : prompt });
      if (got.code === 4) throw new Error('EAGAIN: no room for another program');
      if (got.code !== 0 && got.code !== 3) throw new Error(`The agent could not be started: ${got.err.trim() || `code ${got.code}`}`); // 3: it has started already
    },
    /** alone: its keeper is gone, so Belay ends it itself. Resolves what is still running after that, or ''. */
    async stop(r, pid, alone) {
      await writeAtomic(desk, of(r.id, 'stop'), '');
      return alone ? (await script(END_ALONE, [r.id, String(pid.agent), r.copy?.path ?? ''])).out.trim() : '';
    },
    /** list: [{id, from, most}]. Resolves the text LOOK prints. */
    look: async (wait, list) => (await script(LOOK, [`${root}/runs`, String(wait), ...list.flatMap((x) => [x.id, String(x.from), String(x.most)])])).out,
    /** The request as filed, and the hash of exactly these bytes. What is shown is made from the same text that the answer is signed for. */
    async readAsk(id, ask) { const text = await fs.readFile(of(id, `approvals/${ask}.request`), 'utf8'); return { hash: await sha256(text), text: new TextDecoder().decode(fromB64(text)) }; },
    async answer(id, ask, hash, answer) { const line = ascii(answer); await writeAtomic(desk, of(id, `approvals/${ask}.answer`), `${await seal.sign(answerSeal(id, ask, hash, line))}\n${line}\n${hash}\n`); },
    /** The answers of a run that carry Belay's signature. */
    async answers(id) {
      const list = (await fs.readdir(of(id, 'approvals')).catch(() => [])).filter((x) => x.name.endsWith('.answer'));
      return (await Promise.all(list.map(async (x) => { const [sig, line, hash] = (await read(of(id, `approvals/${x.name}`))).split('\n'); return await seal.check(answerSeal(id, x.name.slice(0, -7), hash, line), sig ?? '') ? line : ''; }))).filter(Boolean);
    },
    readErr: async (id) => (await read(of(id, 'stderr.txt'))).slice(-4000),
    /** Which window is in charge. @returns {Promise<{me:string, until:number}|null>} */
    async readLease() { const x = await json(`${root}/window.json`); return x && typeof x.me === 'string' && Number.isFinite(x.until) ? x : null; },
    writeLease: (x) => writeAtomic(desk, `${root}/window.json`, JSON.stringify(x)),

    /** The real path of a folder agents may work in. Rejects with the reason when it is not one. */
    async folder(p) {
      const real = await fs.realpath(p.trim().replace(/(.)\/+$/, '$1')).catch(() => { throw new Error('There is no folder at that path.'); });
      if (!(await fs.stat(real)).isDirectory) throw new Error('That is a file. Choose the folder it is in.');
      if (isWithin(desk.home, real)) throw new Error('That is too much for an agent. Choose the folder of one project.');
      if (isWithin(real, root) || isWithin(real, `${desk.home}/Library`)) throw new Error('Programs keep their own files there. Choose the folder of one project.');
      return real;
    },
    hasFolder: (p) => fs.stat(p).then((s) => s.isDirectory, () => false),
    /**
     * What Claude Code would run or allow because of this folder: its .claude folder and .mcp.json, those of every folder above it up to the home folder,
     * the local settings of the main project when this is a copy (Claude Code reads those), and every file in it that one of them names.
     * @returns {Promise<{sum:string, whole:boolean, runs:boolean, rules:import('./rules.js').Rule[]}>} sum changes with any of it. whole: all of it could be read
     */
    async inspect(folder, main = '') {
      const dirs = []; for (let d = folder; d && d !== desk.home; d = d.slice(0, d.lastIndexOf('/'))) dirs.push(d);
      const names = dirs.flatMap((d, i) => ['.claude', '.mcp.json'].map((n) => [`${d}/${n}`, `${'../'.repeat(i)}${n}`])); if (main && main !== folder) names.push([`${main}/.claude/settings.local.json`, 'main project/.claude/settings.local.json']);
      const label = (p) => { const [at, n] = names.filter(([a]) => p === a || p.startsWith(`${a}/`)).sort((a, b) => b[0].length - a[0].length)[0] ?? [folder, '.']; return n + p.slice(at.length); };
      const first = await hashes(names.map(([p]) => p)), files = await Promise.all(first.lines.slice(0, 200).map(async ({ path: p }) => {
        const t = (await fs.stat(p)).size < 200_000 ? await fs.readFile(p, 'utf8') : null; return { label: label(p), text: t === null || /[\0\ufffd]/.test(t) ? null : t };
      })), rules = readRules(files); if (first.lines.length > 200) rules.push({ kind: 'More files than Belay reads', text: `${first.lines.length} files`, runs: true });
      const there = []; for (const w of namedIn(rules)) for (const at of new Set([folder, main].filter(Boolean))) if (await fs.stat(`${at}/${w}`).then((x) => !x.isDirectory, () => false)) there.push(`${at}/${w}`);
      const second = await hashes(there), odd = [...first.odd, ...second.odd]; if (odd.length) rules.unshift({ kind: 'Something Belay could not read', text: [...new Set(odd)].join('\n'), runs: true });
      const all = [...first.lines.map((l) => `${l.hash} ${label(l.path)}`), ...second.lines.map((l) => `${l.hash} file ${l.path.startsWith(`${folder}/`) ? l.path.slice(folder.length + 1) : `main ${l.path.slice(main.length + 1)}`}`), ...odd].sort();
      return { sum: all.length ? await sha256(all.join('\n')) : 'none', whole: !odd.length, runs: rules.some((r) => r.runs), rules };
    },
    /** Of these paths inside the folder, the ones that a link takes outside. */
    async leads(folder, paths) {
      const real = await fs.realpath(folder), out = [];
      for (const p of paths) {
        let at = p, to = '';
        while (!to && at.length > 1) {
          to = await fs.realpath(at).catch(() => ''); if (to) break;
          const cut = at.lastIndexOf('/'), up = at.slice(0, cut) || '/'; // a link to something that does not exist yet still leads there
          if ((await fs.readdir(up).catch(() => [])).some((x) => x.name === at.slice(cut + 1) && x.isSymbolicLink)) to = '/'; else at = up;
        }
        if (!isWithin(to, real)) out.push(p.slice(folder.length + 1));
      }
      return out;
    },
    git: { ...git, look: async (folder) => ((hasGit ||= await findGit(desk)) ? git.look(folder) : { kind: 'none' }) }, // without the developer tools, calling git would open Apple's installer

    async pickFolder() {
      const r = await run(desk, 'osascript', PICK_FOLDER.flatMap((l) => ['-e', l]));
      if (r.code !== 0) { if (/-128/.test(r.err)) return ''; throw new Error('The folder window did not open. Type the path instead.'); }
      return r.out.trim();
    },
    openFolder: async (p) => { const r = await run(desk, 'open', [p]); if (r.code !== 0) throw new Error('That folder is not there any more.'); },
    /** Opens the same conversation in Terminal. Only when the agent is not running: two programs must not write one conversation. */
    openTerminal: (folder, session) => jxa(desk, IN_TERMINAL, [`cd ${shellWord(folder)} && ${shellWord(claude.path)}${session ? ` --resume ${shellWord(session)}` : ''}`]),
    copy: (t) => copyText(desk, t),
  };
}
