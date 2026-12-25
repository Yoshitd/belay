// Reading what git prints. No DOM.

/** Undoes git's quoting of unusual names: "\320\277.txt" is п.txt. A name without quotes is returned as it is. */
export function unquote(s) {
  if (!s.startsWith('"')) return s;
  const bytes = [], enc = new TextEncoder(), NAMED = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, '"': 34, '\\': 92 };
  const body = s.slice(1, s.lastIndexOf('"'));
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== '\\') { const c = String.fromCodePoint(body.codePointAt(i)); bytes.push(...enc.encode(c)); i += c.length - 1; continue; }
    const octal = /^[0-7]{3}/.exec(body.slice(i + 1));
    if (octal) { bytes.push(parseInt(octal[0], 8)); i += 3; } else { bytes.push(NAMED[body[i + 1]] ?? 63); i += 1; }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}
/** One quoted or plain name per line. */
export const names = (text) => text.split('\n').filter(Boolean).map(unquote);

const MODES = { 100755: 'can be run as a program', 120000: 'is a link to somewhere else' };
/**
 * @typedef {{path:string, from:string, status:'added'|'changed'|'deleted'|'renamed', binary:boolean, nested:boolean, mode:string, plus:number, minus:number, hunks:{title:string, lines:{t:'+'|'-'|' ', a:number|null, b:number|null, text:string}[]}[]}} File
 * nested: another git project inside this one, which git records without its contents. mode: in words, when the file became a program or a link.
 * @returns {File[]}
 */
export function parseDiff(text) {
  const files = []; let f = null, h = null, a = 0, b = 0, leftA = 0, leftB = 0;
  const side = (s, prefix) => { const n = unquote(s.replace(/\t$/, '')); return n === '/dev/null' ? '' : n.startsWith(prefix) ? n.slice(2) : n; };
  for (const line of text.split('\n')) {
    if (h && (leftA > 0 || leftB > 0)) { // inside a hunk the counts decide, so a removed line that reads "--- a/x" is still a line
      const t = line[0] ?? ' ';
      if (t === '\\') continue;
      if (t === '+') { h.lines.push({ t, a: null, b: b++, text: line.slice(1) }); leftB--; f.plus++; }
      else if (t === '-') { h.lines.push({ t, a: a++, b: null, text: line.slice(1) }); leftA--; f.minus++; }
      else { h.lines.push({ t: ' ', a: a++, b: b++, text: line.slice(1) }); leftA--; leftB--; }
      continue;
    }
    if (line.startsWith('diff --git ')) {
      const same = /^diff --git (?:a\/(.*) b\/\1|("a\/.*") ("b\/.*"))$/.exec(line);
      const path = same ? same[1] ?? side(same[3], 'b/') : '';
      files.push(f = { path, from: path, status: 'changed', binary: false, nested: false, mode: '', plus: 0, minus: 0, hunks: [] }); h = null;
    } else if (!f) continue;
    else if (line.startsWith('@@ ')) {
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(line); if (!m) continue;
      a = +m[1]; b = +m[3]; leftA = +(m[2] ?? 1); leftB = +(m[4] ?? 1); f.hunks.push(h = { title: m[5], lines: [] });
    } else if (line.startsWith('--- ')) { const n = side(line.slice(4), 'a/'); if (n) f.from = n; }
    else if (line.startsWith('+++ ')) { const n = side(line.slice(4), 'b/'); if (n) f.path = n; }
    else if (line.startsWith('new file')) { f.status = 'added'; f.nested = line.endsWith('160000'); f.mode = MODES[line.slice(-6)] ?? ''; }
    else if (line.startsWith('new mode ')) f.mode = MODES[line.slice(-6)] ?? 'can no longer be run as a program';
    else if (line.startsWith('deleted file')) f.status = 'deleted';
    else if (line.startsWith('rename from ')) { f.status = 'renamed'; f.from = unquote(line.slice(12)); }
    else if (line.startsWith('rename to ')) f.path = unquote(line.slice(10));
    else if (line.startsWith('Binary files ')) f.binary = true;
  }
  return files;
}

/** A small line diff for one edit that is only proposed: what goes, then what comes, with equal lines at both ends kept as they are. */
export function editLines(before, after) {
  const x = before === '' ? [] : before.split('\n'), y = after === '' ? [] : after.split('\n'); let s = 0, e = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const line = (t) => (text) => ({ t, text });
  return [...x.slice(0, s).map(line(' ')), ...x.slice(s, x.length - e).map(line('-')), ...y.slice(s, y.length - e).map(line('+')), ...x.slice(x.length - e).map(line(' '))];
}
