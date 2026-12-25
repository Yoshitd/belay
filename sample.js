// The crew of the preview: the same host as machine.js, but the agents are recorded and nothing is read, run or written.
import { parseDiff } from './diff.js';
import { parseSettings } from './model.js';

const P = '/Users/you/Projects', enc = new TextEncoder(), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 4096) s += String.fromCharCode(...u8.subarray(i, i + 4096)); return btoa(s); };
const bash = (rule) => [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: rule }], behavior: 'allow', destination: 'localSettings' }];

const MARK = '5a3c0ffee0ddba11';
const DIFFS = {
  grades: `diff --git a/src/grade.js b/src/grade.js
--- a/src/grade.js
+++ b/src/grade.js
@@ -1,11 +1,16 @@
 // Крайна оценка от точки, по скалата на училището.
 const SCALE = [[2, 0], [3, 30], [4, 50], [5, 70], [6, 85]];
 
-export function grade(points, max) {
-  const percent = Math.round(points / max * 100);
-  return SCALE.findLast(([, from]) => percent >= from)[0];
+/** Оценката с две цифри след запетаята. Закръгля се веднъж, накрая. */
+export function grade(points, max) {
+  const percent = points / max * 100;
+  const i = SCALE.findLastIndex(([, from]) => percent >= from);
+  const [low, from] = SCALE[i];
+  const [, to] = SCALE[i + 1] ?? [6, 100];
+  if (low === 6) return 6;
+  return Math.round((low + (percent - from) / (to - from)) * 100) / 100;
 }
 
 export function average(grades) {
-  return grades.reduce((a, b) => a + Math.round(b), 0) / grades.length;
+  return Math.round(grades.reduce((a, b) => a + b, 0) / grades.length * 100) / 100;
 }
diff --git a/test/grade.test.js b/test/grade.test.js
new file mode 100644
--- /dev/null
+++ b/test/grade.test.js
@@ -0,0 +1,13 @@
+import test from 'node:test';
+import assert from 'node:assert/strict';
+import { average, grade } from '../src/grade.js';
+
+test('закръгля само веднъж', () => {
+  assert.equal(grade(60, 100), 4.5);
+  assert.equal(grade(100, 100), 6);
+  assert.equal(average([4.5, 5.5]), 5);
+});
+
+test('границите дават по-високата оценка', () => {
+  for (const [points, want] of [[30, 3], [50, 4], [70, 5], [85, 6]]) assert.equal(grade(points, 100), want);
+});
`,
  menu: `diff --git a/src/menu.js b/src/menu.js
--- a/src/menu.js
+++ b/src/menu.js
@@ -12,5 +12,10 @@ export function openMenu(menu, button) {
   menu.hidden = false;
   button.setAttribute('aria-expanded', 'true');
-  document.addEventListener('click', () => closeMenu(menu, button));
+  const outside = (e) => {
+    if (menu.contains(e.target) || button.contains(e.target)) return;
+    document.removeEventListener('click', outside);
+    closeMenu(menu, button);
+  };
+  document.addEventListener('click', outside);
   menu.querySelector('a').focus();
 }
`,
  subs: `diff --git a/src/srt.js b/src/srt.js
new file mode 100644
--- /dev/null
+++ b/src/srt.js
@@ -0,0 +1,4 @@
+const pad = (n, w = 2) => String(n).padStart(w, '0');
+const stamp = (ms) => \`\${pad(Math.floor(ms / 3600000))}:\${pad(Math.floor(ms / 60000) % 60)}:\${pad(Math.floor(ms / 1000) % 60)},\${pad(ms % 1000, 3)}\`;
+/** Реплики към файл със субтитри. */
+export const toSrt = (cues) => cues.map((c, i) => \`\${i + 1}\\n\${stamp(c.from)} --> \${stamp(c.to)}\\n\${c.text}\\n\`).join('\\n');
`,
};

// A step is [kind, ...]: say text | think text | use name input output ms failed | helper description steps | ask name input output suggestions | end text cost
const GRADES = [['say', 'Първо ще намеря къде се закръгля.'], ['use', 'Grep', { pattern: 'Math.round' }, 'src/grade.js:5\nsrc/grade.js:10', 0], ['use', 'Read', { file_path: `${P}/dnevnik/src/grade.js` }, 'export function grade(points, max) {…', 0],
  ['think', 'Закръгля се на две места: процентът и всяка оценка преди средната. Така 4,50 и 5,50 дават 5,5 вместо 5,00.'], ['use', 'Write', { file_path: `${P}/dnevnik/test/grade.test.js`, content: "test('закръгля само веднъж', …)" }, 'File created.', 0], ['use', 'Bash', { command: 'node --test', description: 'Run the tests, which should fail now' }, 'not ok 1 - закръгля само веднъж\n# fail 1', 0, true],
  ['use', 'Edit', { file_path: `${P}/dnevnik/src/grade.js`, old_string: '  const percent = Math.round(points / max * 100);', new_string: '  const percent = points / max * 100;' }, 'The file has been updated.', 0], ['use', 'Bash', { command: 'node --test', description: 'Run the tests again' }, 'ok 1 - закръгля само веднъж\nok 2 - границите дават по-високата оценка\n# pass 2', 0],
  ['end', 'Причината: процентът и всяка оценка се закръгляха, преди да се сметне средната.\n\n- `grade()` вече закръгля веднъж, накрая, до две цифри.\n- `average()` не закръгля отделните оценки.\n- Новият тест не минаваше преди поправката и сега минава.\n\nНе съм пипал екраните, които показват оценката.', 0.31]];
const REVIEW = [['use', 'Read', { file_path: 'src/grade.js' }, '…', 0], ['use', 'Grep', { pattern: 'grade\\(' }, 'src/report.js:22\nsrc/grade.js:5', 0], ['use', 'Read', { file_path: 'src/report.js' }, "row.textContent = grade(p, max) === 2 ? 'слаб' : …", 0], ['think', 'With no points possible the division gives NaN and the lookup finds nothing.'],
  ['end', `I read the change and the one place that calls it.\n\n[${MARK} findings begins]\n` + JSON.stringify({ verdict: 'The rounding is right now. An empty test still breaks the page, and one label no longer appears.', findings: [
    { severity: 'high', title: 'A test with 0 possible points crashes', file: 'src/grade.js', line: 8, case: 'grade(0, 0): the percent is NaN, findLastIndex gives -1 and reading SCALE[-1] throws.', why: 'Say what a test without points means, for example return null, before dividing.' },
    { severity: 'medium', title: '„слаб“ се показва само при точно 2', file: 'src/report.js', line: 22, case: '29 от 100 точки дават 2.97, а report.js сравнява с 2 и не пише „слаб“.', why: 'Compare with less than 3 in src/report.js.' },
    { severity: 'low', title: 'The comment names one school', file: 'src/grade.js', line: 1, case: '', why: 'Other schools use other limits.' }] }) + `\n[${MARK} findings ends]`, 0.12]];
const TRAINING = [['use', 'Glob', { pattern: '**/*.py' }, 'train.py\nmodel.py\ndata.py', 0], ['use', 'Read', { file_path: `${P}/digits/train.py` }, 'for epoch in range(epochs): …', 0], ['use', 'Read', { file_path: `${P}/digits/model.py` }, 'class Net(nn.Module): …', 0],
  ['end', '## What it is for\nIt teaches a small network to read handwritten digits.\n\n## One picture on its way\n1. `data.py:14` turns the picture into 784 numbers between 0 and 1.\n2. `model.py:21` gives ten scores, one for each digit.\n3. `train.py:38` compares the scores with the right digit. The result is the loss.\n4. `train.py:41` finds out how each weight changed the loss, and `train.py:42` moves each a little the other way.\n\n## Surprising\n`optimizer.zero_grad()` at `train.py:37` is easy to miss. Without it the slopes of all earlier pictures add up.\n\n```python\noptimizer.zero_grad()\nloss = loss_fn(model(x), y)\nloss.backward()\noptimizer.step()\n```', 0.09]];
const MENU = [['say', 'I look for the cause first.'], ['use', 'Grep', { pattern: 'closeMenu' }, 'src/menu.js:3\nsrc/menu.js:14\nsrc/header.js:9', 1800], ['use', 'Read', { file_path: `${P}/portfolio/src/menu.js` }, 'document.addEventListener("click", () => closeMenu(menu, button));', 2400],
  ['helper', 'Find who opens the menu', [['use', 'Grep', { pattern: 'openMenu\\(' }, 'src/header.js:9', 1500], ['use', 'Read', { file_path: `${P}/portfolio/src/header.js` }, 'button.onclick = () => openMenu(menu, button);', 2200], ['use', 'Read', { file_path: `${P}/portfolio/index.html` }, '<button aria-expanded="false">', 1700], ['say', 'Only header.js opens it, from the button.']]],
  ['think', 'Every opening adds one more listener, and the click that opens the menu closes it again.'], ['use', 'Write', { file_path: `${P}/portfolio/test/menu.test.js`, content: "test('a click inside keeps the menu open')" }, 'File created.', 2600], ['use', 'Bash', { command: 'npm test', description: 'See the new test fail' }, '1 failing', 3800, true],
  ['use', 'Edit', { file_path: `${P}/portfolio/src/menu.js`, old_string: "  document.addEventListener('click', () => closeMenu(menu, button));", new_string: "  const outside = (e) => {\n    if (menu.contains(e.target)) return;\n    document.removeEventListener('click', outside);\n    closeMenu(menu, button);\n  };\n  document.addEventListener('click', outside);" }, 'The file has been updated.', 3000], ['use', 'Bash', { command: 'npm test', description: 'Run all tests' }, '14 passing', 4200], ['use', 'Read', { file_path: `${P}/portfolio/README.md` }, '# Portfolio', 2500], ['use', 'Bash', { command: 'npm run lint', description: 'Check the style' }, 'No problems.', 4000],
  ['end', 'The menu stays open now when you click inside it, and closes with one click outside.\n\nThe cause: each opening added a new listener, and none was ever removed. I checked it with a new test that failed before the change, and all 14 tests pass.', 0.27]];
const SUBS = [['say', 'Филмът вече има списък с реплики, така че субтитрите могат да излязат от него.'], ['use', 'Read', { file_path: `${P}/montazh/src/cues.js` }, 'export const cues = [{ from: 1200, to: 3400, text: "Кой заключи вратата?" }]', 500], ['use', 'Write', { file_path: `${P}/montazh/src/srt.js`, content: '/** Реплики към файл със субтитри. */' }, 'File created.', 700],
  ['ask', 'Bash', { command: 'npm install --save-dev vitest', description: 'Install the test runner the project names in its README' }, 'added 41 packages in 4s', bash('npm install:*')], ['use', 'Bash', { command: 'npx vitest run', description: 'Run the tests' }, '3 passed', 3000],
  ['ask', 'Bash', { command: 'rm -rf out && node src/export.js --subtitles out/film.srt', description: 'Make a clean export and look at the subtitle file' }, 'out/film.srt, 212 cues', []],
  ['end', 'Експортът вече прави и файл `film.srt` до видеото. Проверих го с 212 реплики, включително такива с по два реда.', 0.22]];
const own = [['say', 'This is the preview, so nothing runs on a computer. In the installed app the agent would start in this folder now.'], ['use', 'Glob', { pattern: '**/*' }, '(nothing is read in the preview)', 1800], ['use', 'Read', { file_path: 'README.md' }, '(nothing is read in the preview)', 1800], ['end', 'Nothing was changed. Install Belay on your Mac to let an agent do this.', null]];
const follow = [['say', 'I check each point myself first.'], ['use', 'Read', { file_path: 'src/grade.js' }, '…', 1800], ['use', 'Edit', { file_path: 'src/grade.js', old_string: '  const percent = points / max * 100;', new_string: '  if (!max) return null;\n  const percent = points / max * 100;' }, 'The file has been updated.', 2200], ['use', 'Bash', { command: 'node --test', description: 'Run the tests' }, '# pass 3', 2600], ['end', 'Both points were real and are fixed, each with a test.', 0.44]];

export async function sampleHost() {
  const runs = new Map(), outcomes = new Map(), T = Date.now(), changed = new Map(); let lease = null, settings = parseSettings({ recent: [`${P}/portfolio`, `${P}/dnevnik`, `${P}/montazh`, `${P}/digits`], trusted: Object.fromEntries(['portfolio', 'dnevnik', 'montazh', 'digits'].map((n) => [`${P}/${n}`, ['none']])) }), n = 0;

  const line = (r, e) => { const add = enc.encode(`${JSON.stringify({ session_id: r.run.session, ...e })}\n`), all = new Uint8Array(r.bytes.length + add.length); all.set(r.bytes); all.set(add, r.bytes.length); r.bytes = all; };
  const said = (r, block, parent) => line(r, { type: 'assistant', message: { content: [block] }, parent_tool_use_id: parent ?? null });
  const back = (r, id, content, bad, parent) => line(r, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: !!bad }] }, parent_tool_use_id: parent ?? null });
  const over = (r, asked = false) => { r.exit = { code: 0, signal: 0, asked, at: Math.round((r.since + (r.fast ? r.took : Date.now() - r.since)) / 1000) }; };
  /** Plays a recording at the pace it had. fast: it is over already. */
  async function play(r, steps, parent) {
    const wait = async (ms) => { if (!r.fast) { await sleep(ms); while (r.hold) await sleep(200); } return !r.exit; };
    for (const [kind, a, b, c, d, e] of steps) {
      const id = `tool${++n}`;
      if (kind === 'say') { if (!(await wait(900))) return; said(r, { type: 'text', text: a }, parent); } else if (kind === 'think') { if (!(await wait(1300))) return; said(r, { type: 'thinking', thinking: a }, parent); }
      else if (kind === 'use') { if (!(await wait(700))) return; said(r, { type: 'tool_use', id, name: a, input: b }, parent); if (!(await wait(d))) return; back(r, id, c, e, parent); }
      else if (kind === 'helper') { said(r, { type: 'tool_use', id, name: 'Task', input: { description: a } }, parent); await play(r, b, id); if (r.exit) return; back(r, id, 'Done.', false, parent); }
      else if (kind === 'ask') {
        if (!(await wait(600))) return; said(r, { type: 'tool_use', id, name: a, input: b }); const ask = { state: 'open', text: JSON.stringify({ tool_name: a, tool_input: b, cwd: r.run.folder, permission_suggestions: d }) }; r.asks.set(id, ask);
        while (!ask.answer) { await sleep(150); if (r.exit) { ask.state = 'closed'; return; } }
        ask.state = 'taken'; const v = JSON.parse(ask.answer).hookSpecificOutput.decision; if (!(await wait(1400))) return; back(r, id, v.behavior === 'allow' ? c : v.message, v.behavior !== 'allow');
      } else if (kind === 'end') { if (!(await wait(1200))) return; said(r, { type: 'text', text: a }); line(r, { type: 'result', subtype: 'success', is_error: false, result: a, total_cost_usd: b, duration_ms: 1 }); over(r); }
    }
  }
  function begin(r, fast) { r.lock = true; r.fast = fast; r.since = fast ? Date.parse(r.run.at) : Date.now(); line(r, { type: 'system', subtype: 'init', model: r.run.model || 'opus', permissionMode: 'manual', apiKeySource: 'none' }); return play(r, r.steps); }
  const add = (run, steps, o = {}) => { const r = { run, steps, bytes: new Uint8Array(0), asks: new Map(), lock: false, exit: null, stop: false, since: 0, took: 0, ...o }; runs.set(run.id, r); return r; };
  const make = (id, name, project, task, ago, o = {}) => ({ v: 1, id: `sample0${id}`, agent: `sample0${id}`, kind: 'start', at: new Date(T - ago * 60000).toISOString(), name, task, project: `${P}/${project}`, folder: `${P}/${project}`, copy: { path: `${P}/${project}`, root: `${P}/${project}`, branch: `belay/${o.short ?? id}`, base: 'c0ffee', into: 'main' }, git: true, model: 'opus', level: 'edit', session: `sample-session-${id}`, resume: false, review: null, sent: [], ...o });

  changed.set('sample0grades', 'grades');
  const past = [
    add(make('grades', 'Оценката се закръгля грешно', 'dnevnik', 'Goal: fix this bug.\nWhat happens: Оценки 4,50 и 5,50 дават среден успех 5,5.\nWhat should happen: Средният успех е 5,00.\nDone when: a test that failed before the fix passes now.', 64, { short: 'otsenkata-se-zakraglya-k3f9' }), GRADES, { took: 6 * 60000 }),
    add(make('review', 'Review 1: Оценката се закръгля грешно', 'dnevnik', 'Try to break what Оценката се закръгля грешно did.', 51, { kind: 'review', copy: null, git: false, level: 'plan', review: { of: 'sample0grades', round: 1, tree: 'tree-grades', mark: MARK } }), REVIEW, { took: 3 * 60000 }),
    add(make('digits', 'Explain the training loop', 'digits', 'Goal: explain how this code works to someone who has not seen it.\nWhat I want to understand: how train.py learns.', 190, { level: 'plan', short: 'explain-the-training-loop-9xq2' }), TRAINING, { took: 2 * 60000 })];
  await Promise.all(past.map((r) => begin(r, true)));
  const menu = add(make('menu00', 'The menu closes by itself', 'portfolio', 'Goal: fix this bug.\nWhat happens: The menu closes when I click inside it.\nWhat should happen: Only a click outside closes it.\nDone when: a test that failed before the fix passes now.', 1, { short: 'the-menu-closes-7bd1' }), MENU), subs = add(make('subs00', 'Субтитри при експорт', 'montazh', 'Goal: build this feature.\nWhat it does: Експортът на филма да прави и файл със субтитри.', 2, { short: 'subtitri-pri-eksport-m2c8' }), SUBS);
  changed.set(menu.run.id, 'menu'); changed.set(subs.run.id, 'subs');
  begin(menu, false); begin(subs, false);

  const diffOf = (agent) => { const key = changed.get(agent); return { tree: `tree-${key}${[...runs.values()].filter((r) => r.run.agent === agent && r.exit).length > 1 ? '-2' : ''}`, text: DIFFS[key] ?? '', files: parseDiff(DIFFS[key] ?? '') }; };
  const inApp = (what) => { throw new Error(`${what} works in the installed Mac app.`); };
  return {
    live: false, home: '/Users/you', isCrowded: () => false, pstack: async () => ({ at: '/Users/you/.claude/plugins/pstack', models: '' }), readLease: async () => lease, writeLease: async (x) => { lease = x; },
    settings: async () => settings, saveSettings: async (s) => { settings = s; }, ids: async () => [...runs.keys()], readRun: async (id) => ({ run: runs.get(id).run, ours: true, prompt: runs.get(id).run.task, allow: [], refused: '', base: '', outcome: outcomes.get(id) ?? null }),
    async saveRun(run) { const review = run.kind === 'review'; add(run, review ? REVIEW.map((s) => (s[0] === 'use' ? [...s.slice(0, 4), 2200] : s[0] === 'end' ? [s[0], s[1].replaceAll(MARK, run.review.mark), s[2]] : s)) : run.sent.length ? follow : own); }, saveBase: async () => {}, saveOutcome: async (id, o) => { outcomes.set(id, o); }, refuse: async () => {},
    async start(run) { begin(runs.get(run.id), false); }, async stop(run) { const r = runs.get(run.id); r.stop = true; setTimeout(() => over(r, true), 900); return ''; },
    async look(wait, list) {
      await sleep(wait * 1000); let out = '';
      for (const { id, from, most } of list) { const r = runs.get(id); if (!r) continue; const old = r.lock && r.exit; out += `run ${id}\n${r.lock ? `lock\npid 1 2 ${Math.round(r.since / 1000)}\n` : ''}${r.lock && !r.exit ? 'alive\n' : ''}${r.stop ? 'stop\n' : ''}${old ? `exit ${JSON.stringify(r.exit)}\n` : ''}${[...r.asks].map(([k, a]) => `ask ${k} ${a.state}\n`).join('')}out ${b64(r.bytes.subarray(from, from + most))}\n`; }
      return `${out}end\n`;
    },
    readAsk: async (id, ask) => ({ text: runs.get(id).asks.get(ask).text, hash: '' }), leads: async () => [], answer: async (id, ask, hash, text) => { runs.get(id).asks.get(ask).answer = text; }, answers: async () => [], readErr: async () => '',
    folder: async (p) => { if (!/^[~/]/.test(p.trim())) throw new Error('There is no folder at that path.'); return p.trim().replace(/^~/, '/Users/you').replace(/(.)\/+$/, '$1'); }, hasFolder: async () => true, inspect: async () => ({ sum: 'none', whole: true, runs: false, rules: [] }),
    git: { look: async (p) => ({ kind: 'repo', root: p, prefix: '', head: 'c0ffee', branch: 'main', dirty: p.endsWith('portfolio') ? ['notes.md'] : [], busy: false }), makeCopy: async (repo, short) => ({ path: repo.root, root: repo.root, branch: `belay/${short}`, base: 'c0ffee', into: 'main', work: repo.root }), mark: async () => 'tree', changes: async (_, __, agent) => diffOf(agent), ahead: async () => ({ into: 'main', dirty: [], tip: 'c0ffee1', commits: [], apart: false }), ignored: async () => [],
      bringIn: async (c, { into }) => ({ commit: 'c0ffee1', into }), keepBranch: async () => ({ commit: 'c0ffee1' }), tidy: async () => {}, throwAway: async () => ({ commit: '' }) },
    pickFolder: async () => inApp('Choosing a folder'), openFolder: async () => inApp('Opening the folder'), openTerminal: async () => inApp('Going on in Terminal'),
  };
}
