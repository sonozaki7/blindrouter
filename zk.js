// Slip zero-knowledge helpers. Plain JavaScript, works in Node and in a browser.
// Browser: load zk/snarkjs.min.js first (it defines the global `snarkjs`), then this file.
// Node:    const zk = require('./web/zk.js')
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('snarkjs'), true);
  else root.SlipZK = factory(root.snarkjs, false);
})(typeof self !== 'undefined' ? self : this, function (snarkjs, isNode) {
  const N = 4; // lines per record (fixed by the circuit)
  const MAX = (1n << 64n) - 1n;   // largest number that can be compared
  const BIG = (1n << 248n) - 1n;  // largest number a line can hold (31 bytes)
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  function paths(base) {
    if (isNode) {
      const p = require('path');
      const d = p.join(__dirname, 'zk');
      return { wasm: p.join(d, 'slip.wasm'), zkey: p.join(d, 'slip.zkey'), vkey: p.join(d, 'vkey.json') };
    }
    base = base || 'zk/';
    return { wasm: base + 'slip.wasm', zkey: base + 'slip.zkey', vkey: base + 'vkey.json' };
  }

  function randomSalt() {
    const b = new Uint8Array(31); // 248 bits, always below the field size
    (isNode ? require('crypto').webcrypto : crypto).getRandomValues(b);
    return BigInt('0x' + Array.from(b, x => x.toString(16).padStart(2, '0')).join('')).toString();
  }

  // input: { lines: [4 whole numbers], salt: "number", index: 0..3, threshold: number, nonce: optional one-time number from the checker }
  // returns { proof, publicSignals, statement, seconds }
  // Throws if the claim is false (the proof cannot be made).
  async function prove(input, base) {
    const lines = input.lines.map(x => BigInt(x));
    if (lines.length !== N) throw new Error('need exactly ' + N + ' lines');
    const threshold = BigInt(input.threshold), index = Number(input.index);
    for (const v of lines) if (v < 0n || v > BIG) throw new Error('a line must be 0 .. 2^248-1');
    const mode = Number(input.mode || 0); // 0 = at least, 1 = exactly
    if (mode !== 0 && mode !== 1) throw new Error('mode must be 0 (at least) or 1 (exactly)');
    if (threshold < 0n || threshold > (mode ? BIG : MAX)) throw new Error(mode ? 'the value must be 0 .. 2^248-1' : 'the limit must be 0 .. 2^64-1');
    if (!(index >= 0 && index < N)) throw new Error('index must be 0..' + (N - 1));
    if (!mode && lines[index] > MAX) throw new Error('this line is text or too large to compare (max 2^64-1)');
    const nonce = BigInt(input.nonce == null || input.nonce === '' ? 0 : input.nonce);
    if (nonce < 0n || nonce >= (1n << 248n)) throw new Error('nonce must be 0 .. 2^248-1');
    if (!mode && lines[index] < threshold) throw new Error('claim is false: the line is below the threshold, no proof can be made');
    if (mode && lines[index] !== threshold) throw new Error('claim is false: the line is not exactly that value, no proof can be made');
    const p = paths(base);
    const t0 = now();
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(
      { lines: lines.map(String), salt: String(input.salt), index: String(index), threshold: String(threshold), nonce: String(nonce), mode: String(mode) },
      p.wasm, p.zkey);
    return { proof, publicSignals, statement: readStatement(publicSignals), seconds: (now() - t0) / 1000 };
  }

  // public signals come out as [recordHash, index, threshold, nonce, mode]
  function readStatement(publicSignals) {
    return { recordHash: publicSignals[0], index: Number(publicSignals[1]), threshold: publicSignals[2], nonce: publicSignals[3], mode: Number(publicSignals[4]) };
  }

  let vkeyCache = null;
  async function loadVkey(base) {
    if (vkeyCache) return vkeyCache;
    const p = paths(base);
    vkeyCache = isNode ? JSON.parse(require('fs').readFileSync(p.vkey, 'utf8')) : await (await fetch(p.vkey)).json();
    return vkeyCache;
  }

  // returns { ok, statement, seconds }. `expected` is optional: { recordHash, index, threshold, nonce }.
  // The checker should ALWAYS pass what it expects; a valid proof about the wrong record means nothing.
  async function verify(bundle, expected, base) {
    const vkey = await loadVkey(base);
    const t0 = now();
    let ok = false;
    try { ok = await snarkjs.groth16.verify(vkey, bundle.publicSignals, bundle.proof); } catch (e) { ok = false; }
    const statement = readStatement(bundle.publicSignals);
    let matches = true;
    if (expected) {
      if (expected.recordHash != null && String(expected.recordHash) !== statement.recordHash) matches = false;
      if (expected.index != null && Number(expected.index) !== statement.index) matches = false;
      if (expected.mode != null && Number(expected.mode) !== statement.mode) matches = false;
      if (expected.threshold != null && (statement.mode === 1 ? BigInt(expected.threshold) !== BigInt(statement.threshold) : BigInt(expected.threshold) > BigInt(statement.threshold))) matches = false;
      if (expected.nonce != null && BigInt(expected.nonce) !== BigInt(statement.nonce)) matches = false;
    }
    return { ok: ok && matches, proofValid: ok, matchesExpected: matches, statement, seconds: (now() - t0) / 1000 };
  }

  // Pack a proof into a short text that fits in a link (about 1,000 characters).
  function b64u(s) {
    const b = isNode ? Buffer.from(s, 'latin1').toString('base64') : btoa(s);
    return b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    return isNode ? Buffer.from(s, 'base64').toString('latin1') : atob(s);
  }
  const hex = d => BigInt(d).toString(16);
  const dec = h => BigInt('0x' + h).toString();
  function encode(bundle) {
    const p = bundle.proof;
    const a = [p.pi_a[0], p.pi_a[1], p.pi_b[0][0], p.pi_b[0][1], p.pi_b[1][0], p.pi_b[1][1], p.pi_c[0], p.pi_c[1]]
      .concat(bundle.publicSignals).map(hex);
    return b64u(a.join('.'));
  }
  function decode(text) {
    const a = unb64u(text).split('.');
    if (a.length !== 13 || !a.every(x => /^[0-9a-f]{1,64}$/.test(x))) throw new Error('not a Slip proof link');
    const d = a.map(dec);
    return {
      proof: { pi_a: [d[0], d[1], '1'], pi_b: [[d[2], d[3]], [d[4], d[5]], ['1', '0']], pi_c: [d[6], d[7], '1'],
               protocol: 'groth16', curve: 'bn128' },
      publicSignals: d.slice(8),
    };
  }

  // Arguments for the Solidity verifier contract: verifyProof(a, b, c, pub)
  function solidityArgs(bundle) {
    const p = bundle.proof;
    return [[p.pi_a[0], p.pi_a[1]],
            [[p.pi_b[0][1], p.pi_b[0][0]], [p.pi_b[1][1], p.pi_b[1][0]]], // note: pairs are swapped for Ethereum
            [p.pi_c[0], p.pi_c[1]], bundle.publicSignals];
  }

  // A short text line (a name, a memo) packed into one number so it can be part of the record.
  // Max 31 bytes (about 31 Latin letters or 10 Thai/Japanese characters). A text line can be in the
  // fingerprint, but it cannot be the line you compare with "at least".
  function textToNumber(text) {
    const b = new TextEncoder().encode(String(text));
    if (b.length > 31) throw new Error('text line too long (max 31 bytes)');
    let n = 0n; for (const x of b) n = (n << 8n) | BigInt(x);
    return n.toString();
  }
  function numberToText(num) {
    let n = BigInt(num); const b = [];
    while (n > 0n) { b.unshift(Number(n & 255n)); n >>= 8n; }
    return new TextDecoder().decode(new Uint8Array(b));
  }
  const toLine = v => /^\d+$/.test(String(v).trim()) ? String(v).trim() : textToNumber(String(v).trim()); // digits stay a number, anything else is text

  // Fingerprint of a record without making a proof (used by the issuer, e.g. the bank).
  async function fingerprint(lines, salt, base) {
    if (lines.length !== N) throw new Error('need exactly ' + N + ' lines');
    for (const v of lines.map(x => BigInt(x))) if (v < 0n || v > BIG) throw new Error('a line must be 0 .. 2^248-1');
    const w = { type: 'mem' };
    await snarkjs.wtns.calculate({ lines: lines.map(String), salt: String(salt), index: '0', threshold: '0', nonce: '0', mode: '0' }, paths(base).wasm, w);
    const arr = await snarkjs.wtns.exportJson(w);
    return arr[1].toString(); // signal 1 is the circuit's output: the record fingerprint
  }

  // Issuer signature (ECDSA P-256, built into browsers and Node). The issuer signs the fingerprint,
  // never the lines. Needs https or localhost in a browser (crypto.subtle is missing on plain http).
  const subtle = () => (isNode ? require('crypto').webcrypto : crypto).subtle;
  const ALG = { name: 'ECDSA', namedCurve: 'P-256' }, SIG = { name: 'ECDSA', hash: 'SHA-256' };
  const msg = recordHash => new TextEncoder().encode('slip-v1:' + String(recordHash));
  const bytesToB64u = b => b64u(String.fromCharCode.apply(null, Array.from(new Uint8Array(b)))).toString();
  const b64uToBytes = t => Uint8Array.from(unb64uBin(t), c => c.charCodeAt(0));
  function unb64uBin(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); return isNode ? Buffer.from(s, 'base64').toString('latin1') : atob(s); }
  async function makeIssuer() { // key lives in memory only
    const k = await subtle().generateKey(ALG, false, ['sign', 'verify']);
    const publicKey = await subtle().exportKey('jwk', k.publicKey);
    return { publicKey, sign: async recordHash => bytesToB64u(await subtle().sign(SIG, k.privateKey, msg(recordHash))) };
  }
  async function checkIssuer(publicKeyJwk, recordHash, signature) {
    try {
      const k = await subtle().importKey('jwk', publicKeyJwk, ALG, false, ['verify']);
      return await subtle().verify(SIG, k, b64uToBytes(signature), msg(recordHash));
    } catch (e) { return false; }
  }

  // One-time request numbers for the checker. `store` is localStorage in a browser (or any
  // object with getItem/setItem). newRequest() hands out a fresh number and remembers it;
  // useRequest() says whether a proof's number is one we asked for, and forgets it (one use only).
  // `want` is optional: { index, min } = what the checker asked for, kept with the number.
  function newRequest(store, want) {
    const b = new Uint8Array(8);
    (isNode ? require('crypto').webcrypto : crypto).getRandomValues(b);
    const n = (BigInt('0x' + Array.from(b, x => x.toString(16).padStart(2, '0')).join('')) + 1n).toString(); // never 0
    const open = JSON.parse(store.getItem('slip-asked') || '[]'); open.push(want ? { n, index: Number(want.index), min: String(want.min) } : n);
    store.setItem('slip-asked', JSON.stringify(open.slice(-50)));
    return n;
  }
  function useRequest(store, nonce) {
    const open = JSON.parse(store.getItem('slip-asked') || '[]'), i = open.findIndex(e => ((e && e.n) || e) === String(nonce));
    if (i < 0) return false;
    const e = open.splice(i, 1)[0]; store.setItem('slip-asked', JSON.stringify(open));
    return e && e.n ? e : true; // the remembered request, or just true when nothing was remembered with it
  }

  async function close() { if (isNode && globalThis.curve_bn128) await globalThis.curve_bn128.terminate(); }

  return { N, prove, verify, encode, decode, readStatement, randomSalt, solidityArgs, fingerprint, makeIssuer, checkIssuer, newRequest, useRequest, textToNumber, numberToText, toLine, close };
});
