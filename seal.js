// Belay's seal. The page signs what the person decided; the hook inside each agent and the page itself accept nothing that is not signed.
// The private key cannot be exported and lives in the browser's own storage, so it survives a reload and no file holds it.

const RSA = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
const bytes = (s) => new TextEncoder().encode(s);
export const toB64 = (buf) => btoa(Array.from(new Uint8Array(buf), (b) => String.fromCharCode(b)).join(''));
export const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const sha256 = async (text) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(text))), (b) => b.toString(16).padStart(2, '0')).join('');

/** One key pair in IndexedDB. Two windows that start at once end up with the same one: the first to be stored wins. */
export function browserStore() {
  const open = () => new Promise((ok, no) => { const r = indexedDB.open('belay', 1); r.onupgradeneeded = () => r.result.createObjectStore('keys'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const work = async (mode, fn) => { const db = await open(); try { return await new Promise((ok, no) => { const t = db.transaction('keys', mode), out = fn(t.objectStore('keys')); t.oncomplete = () => ok(out.value); t.onerror = t.onabort = () => no(t.error); }); } finally { db.close(); } };
  const read = (s, out) => { const r = s.get('pair'); r.onsuccess = () => { out.value = r.result; }; return out; };
  return {
    get: () => work('readonly', (s) => read(s, {})),
    putFirst: (pair) => work('readwrite', (s) => { const out = {}, r = s.get('pair'); r.onsuccess = () => { out.value = r.result ?? pair; if (!r.result) s.put(pair, 'pair'); }; return out; }),
  };
}

/**
 * @param {{get():Promise<CryptoKeyPair|undefined>, putFirst(pair):Promise<CryptoKeyPair>}} store
 * @returns {Promise<{pem:string, sign(text:string):Promise<string>, check(text:string, sig:string):Promise<boolean>}>}
 */
export async function openSeal(store) {
  const pair = await store.get() ?? await store.putFirst(await crypto.subtle.generateKey(RSA, false, ['sign', 'verify']));
  const spki = toB64(await crypto.subtle.exportKey('spki', pair.publicKey));
  return {
    pem: `-----BEGIN PUBLIC KEY-----\n${spki.match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----`,
    sign: async (text) => toB64(await crypto.subtle.sign(RSA, pair.privateKey, bytes(text))),
    check: async (text, sig) => { try { return await crypto.subtle.verify(RSA, pair.publicKey, fromB64(sig), bytes(text)); } catch { return false; } },
  };
}

/** What an answer's signature covers: this run, this question, exactly this request, exactly this answer. The hook builds the same text. */
export const answerSeal = (run, ask, requestHash, answer) => ['belay-answer-1', run, ask, requestHash, answer].join('\n');
/** JSON on one line in plain ASCII, so a shell can carry it without changing a byte. */
export const ascii = (json) => json.replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** A record only Belay can have written: {body, sig}. kind keeps one sort of record from passing for another. */
export const sealed = async (seal, kind, value) => { const body = JSON.stringify(value); return JSON.stringify({ body, sig: await seal.sign(`${kind}\n${body}`) }); };
/** @returns {Promise<{value:any, ours:boolean}>} value is undefined when the text cannot be read at all */
export async function unseal(seal, kind, text) {
  try { const { body, sig } = JSON.parse(text), value = JSON.parse(body); return { value, ours: await seal.check(`${kind}\n${body}`, sig) }; } catch { return { value: undefined, ours: false }; }
}
