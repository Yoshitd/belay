// What a folder's own files can make Claude Code run or allow, in words the person can check. What is not understood is shown as such. No DOM.

/** Settings that only change looks, wording or model, or that only restrict. Everything else in a settings file is shown. */
const HARMLESS = new Set(['$schema', 'model', 'fallbackModel', 'advisorModel', 'theme', 'language', 'verbose', 'attribution', 'includeCoAuthoredBy', 'includeGitInstructions', 'cleanupPeriodDays', 'alwaysThinkingEnabled', 'effortLevel', 'maxEffortLevel',
  'spinnerTipsEnabled', 'spinnerVerbs', 'spinnerTipsOverride', 'prefersReducedMotion', 'autoCompactEnabled', 'respectGitignore', 'companyAnnouncements', 'showTurnDuration', 'disableAllHooks', 'disabledMcpjsonServers', 'deniedMcpServers', 'timeFormat', 'viewMode', 'editorMode', 'plansDirectory']);
const HARMLESS_PERMISSIONS = new Set(['deny', 'ask', 'disableBypassPermissionsMode', 'disableAutoMode', 'blockReadsOutsideWorkingDirectories', 'blockWritesOutsideWorkingDirectories', 'defaultMode']);
const NAMES = { apiKeyHelper: 'Program that gives a key', statusLine: 'Program for the status line', fileSuggestion: 'Program that suggests files', awsAuthRefresh: 'Program for AWS', awsCredentialExport: 'Program for AWS', gcpAuthRefresh: 'Program for Google Cloud', otelHeadersHelper: 'Program for measurements',
  env: 'Changes the environment of every program', enabledPlugins: 'Plugins', extraKnownMarketplaces: 'Places to get plugins from', enableAllProjectMcpServers: 'Uses all servers without asking', enabledMcpjsonServers: 'Uses these servers without asking', sandbox: 'Commands that may run without asking' };
const says = (v) => (typeof v === 'string' ? v : JSON.stringify(v));

/**
 * @typedef {{kind:string, text:string, runs:boolean}} Rule   runs: it can start a program, allow one or change what one does, or Belay does not know
 * @param {{label:string, text:string|null}[]} files  label: the path as shown, text: null when it could not be read as text
 * @returns {Rule[]}
 */
export function readRules(files) {
  const out = [], add = (kind, text, runs = true) => out.push({ kind, text, runs });
  for (const { label, text } of files) {
    const settings = /(^|\/)\.claude\/settings[^/]*\.json$/.test(label), servers = /(^|\/)\.mcp\.json$/.test(label);
    if (text === null) { add('A file Belay cannot read as text', label); continue; }
    if (settings || servers) {
      let x; try { x = JSON.parse(text); } catch { x = null; }
      if (!x || typeof x !== 'object' || Array.isArray(x)) { add('Settings Belay cannot read', label); continue; }
      for (const [k, v] of Object.entries(x)) {
        if (k === 'mcpServers' && v && typeof v === 'object') for (const [name, s] of Object.entries(v)) add(`Server ${name}`, [s?.command, ...(Array.isArray(s?.args) ? s.args : [])].filter(Boolean).map(String).join(' ') || says(s));
        else if (k === 'hooks' && v && typeof v === 'object') for (const [when, list] of Object.entries(v)) add(`Hook, ${when}`, (Array.isArray(list) ? list : [list]).flatMap((m) => (Array.isArray(m?.hooks) ? m.hooks : [m])).map((h) => [h?.command ?? says(h), ...(Array.isArray(h?.args) ? h.args : [])].join(' ')).join('\n'));
        else if (k === 'permissions' && v && typeof v === 'object') { for (const [p, list] of Object.entries(v)) if (!HARMLESS_PERMISSIONS.has(p) && !(Array.isArray(list) && !list.length)) add(p === 'allow' ? 'Allowed without asking' : `Permission ${p}`, Array.isArray(list) ? list.map(says).join(', ') : says(list)); }
        else if (settings && HARMLESS.has(k)) continue;
        else add(Object.hasOwn(NAMES, k) ? NAMES[k] : `Setting ${k}, which Belay does not know`, says(k === 'statusLine' || k === 'fileSuggestion' ? v?.command ?? v : v));
      }
    } else if (/\.md$/i.test(label)) {
      const lines = text.split('\n').filter((l) => /!`|```!|^\s*['"]?(?:allowed-tools|allowedTools|tools|hooks|command|mcpServers|permissionMode|permission-mode|shell)['"]?\s*:/.test(l)).map((l) => l.trim());
      if (lines.length) add(`Runs or allows, ${label}`, lines.join('\n')); else add('Instructions only', label, false);
    } else add('A file agents can use', label);
  }
  return out;
}
/** Files in the folder that the rules name, so that a change in one of them counts as a change of the rule. */
export const namedIn = (rules) => [...new Set(rules.filter((r) => r.runs).flatMap((r) => r.text.replace(/"?\$\{?CLAUDE_PROJECT_DIR\}?"?\//g, '').split(/[\s"'`=;|&()<>,:]+/)).map((w) => w.replace(/^\.\//, '')).filter((w) => /[./]/.test(w) && !/^[/~$-]/.test(w) && w.length < 300))].slice(0, 200);
