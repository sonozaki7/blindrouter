// sealed-check.js: the same check as sealed.js, for the browser (and for Node, so one test covers both). No library: the browser's own crypto.
//   sealedCheck(statement, { chipMakerPublicKey, expectedProgramFingerprint, connectionKeyFingerprint }).then(function (r) { r.ok, r.reason })
// The chip in this demo is a stand-in: we play the chip maker. Real sealed chips are made by processor makers; the check is the same.
(function (root) {
  'use strict';
  var REASONS = {
    signature: 'signature wrong: this statement was not signed by the chip maker',
    program: 'the program is not the published one',
    connection: 'the connection ends somewhere else, not in this chip',
    old: 'statement too old',
    nonce: 'statement is not the answer to this request',
    shape: 'this is not a statement',
  };
  var MAX_AGE_SECONDS = 600;
  function bytes(b64) { var s = atob(b64), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
  function no(code) { return { ok: false, code: code, why: REASONS[code], reason: REASONS[code] }; }
  // Both ways of naming the options work: { chipMakerPublicKey, expectedProgramFingerprint, connectionKeyFingerprint, nonce } or the short { publicKey, program, connectionKey, nonce }.
  // The answer has ok, reason (words, or null) and why (the same words, for the short form), and code (one word).
  function sealedCheck(s, o) {
    o = o || {};
    o = { chipMakerPublicKey: o.chipMakerPublicKey || o.publicKey, expectedProgramFingerprint: o.expectedProgramFingerprint || o.program, connectionKeyFingerprint: o.connectionKeyFingerprint || o.connectionKey || (s && o.program && !o.connectionKeyFingerprint ? s.connectionKey : undefined), nonce: o.nonce, now: o.now, maxAgeSeconds: o.maxAgeSeconds };
    if (!s || s.v !== 1 || [s.chip, s.program, s.connectionKey, s.time, s.signature].some(function (x) { return typeof x !== 'string'; }) || (s.nonce != null && typeof s.nonce !== 'string')) return Promise.resolve(no('shape'));
    var text = JSON.stringify([s.v, s.chip, s.program, s.connectionKey, s.time, s.nonce || '']), subtle = root.crypto.subtle;
    return Promise.resolve().then(function () { return subtle.importKey('spki', bytes(String(o.chipMakerPublicKey)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']); })   // a key or signature that is not even readable counts as a wrong signature
      .then(function (key) { return subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, bytes(s.signature), new TextEncoder().encode(text)); })
      .catch(function () { return false; })
      .then(function (good) {
        if (!good) return no('signature');
        if (s.program !== String(o.expectedProgramFingerprint).toLowerCase()) return no('program');
        if (s.connectionKey !== String(o.connectionKeyFingerprint).toLowerCase()) return no('connection');
        if (o.nonce != null && s.nonce !== String(o.nonce)) return no('nonce');
        var age = ((o.now || Date.now()) - Date.parse(s.time)) / 1000;
        if (!(age <= (o.maxAgeSeconds || MAX_AGE_SECONDS)) || age < -600) return no('old');
        return { ok: true, code: null, why: null, reason: null, chip: s.chip };
      });
  }
  root.sealedCheck = sealedCheck;
  if (typeof module !== 'undefined' && module.exports) module.exports = { sealedCheck: sealedCheck, REASONS: REASONS };
})(typeof globalThis !== 'undefined' ? globalThis : this);
