'use strict';
/*
 sealed.js: the "sealed chip" check, with a STAND-IN chip.

 The idea. Today the AI company at the end still reads the chat. A sealed chip (a "trusted execution environment") lets an AI
 company show that it cannot keep or pass on what it reads: the chip signs a short statement that says which program runs inside it
 and which connection key ends inside it. Your app checks that statement BEFORE it sends a word:
   1. the signature is the chip maker's                      (else: anybody could have written it)
   2. the program inside is the published, open one          (else: it may be a program that keeps your chat)
   3. the connection you are about to use ends in that chip  (else: the proof is about some other machine)
   4. the statement is fresh                                 (else: it may describe a machine that was changed since)

 What is a stand-in here. There is no real chip in this demo: this file plays the chip AND the chip maker, with a key made when the
 server starts. Real sealed chips are made by processor makers, and their statement is checked against the maker's public root key.
 The four checks are the same. Nothing here makes the stand-in AI company unable to read: it shows the check, not the chip.

   const chip = makeChip();                                                    // the stand-in chip maker's key pair, made at start
   const st = chip.makeStatement({ programFile, connectionKeyFingerprint });   // what the "chip" signs
   checkStatement(st, { chipMakerPublicKey, expectedProgramFingerprint, connectionKeyFingerprint })   // -> { ok, why, code }
 Short form:
   const chip = makeChip('Birch-AI', { programFile, connectionKeyFingerprint });
   const st = chip.statement(nonce);                                          // nonce: a random text the app picks for this one request
   check(st, { nonce, publicKey: chip.publicKey, program, connectionKey })     // -> { ok, why }
 The same check for the browser, with the browser's own crypto: public/sealed-check.js.
*/
const crypto = require('crypto'), fs = require('fs');

const MAX_AGE_SECONDS = 600;                                   // a statement older than ten minutes is refused
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const fingerprintOfFile = file => sha256(fs.readFileSync(file));
// The fingerprint of a connection key: sha256 of the public key in a certificate (PEM text or DER bytes), in its standard form (SPKI).
const fingerprintOfCertificate = cert => sha256(new crypto.X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' }));
// The exact bytes that are signed. Fixed order, so the browser builds the very same text.
const signedText = s => JSON.stringify([s.v, s.chip, s.program, s.connectionKey, s.time, s.nonce || '']);

// makeChip(name, { programFile, connectionKeyFingerprint }): the two values are what chip.statement(nonce) signs later.
function makeChip(name, inside) {
  inside = inside || {};
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  return {
    chip: 'stand-in',
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),        // what the app must know beforehand
    name: name || 'stand-in chip',
    makeStatement({ programFile, programFingerprint, connectionKeyFingerprint, time, nonce }) {
      const s = { v: 1, chip: 'stand-in', program: programFingerprint || fingerprintOfFile(programFile), connectionKey: String(connectionKeyFingerprint), time: time || new Date().toISOString(), nonce: String(nonce || '') };
      s.signature = crypto.sign('sha256', Buffer.from(signedText(s)), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
      return s;
    },
    // The short form: a fresh statement that answers one request. The nonce is a random text the app picks, so an old statement cannot be replayed.
    statement(nonce) { return this.makeStatement(Object.assign({}, inside, { nonce })); },
  };
}
function makeStatement(o) { return (o.chip || makeChip()).makeStatement(o); }

const REASONS = {
  signature: 'signature wrong: this statement was not signed by the chip maker',
  program: 'the program is not the published one',
  connection: 'the connection ends somewhere else, not in this chip',
  old: 'statement too old',
  nonce: 'statement is not the answer to this request',
  shape: 'this is not a statement',
};
function checkStatement(s, { chipMakerPublicKey, expectedProgramFingerprint, connectionKeyFingerprint, nonce, now, maxAgeSeconds } = {}) {
  const no = code => ({ ok: false, code, why: REASONS[code], reason: REASONS[code] });   // code: one word; why and reason: the same sentence
  if (!s || s.v !== 1 || [s.chip, s.program, s.connectionKey, s.time, s.signature].some(x => typeof x !== 'string') || (s.nonce != null && typeof s.nonce !== 'string')) return no('shape');
  let good = false;
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(String(chipMakerPublicKey), 'base64'), type: 'spki', format: 'der' });
    good = crypto.verify('sha256', Buffer.from(signedText(s)), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s.signature, 'base64'));
  } catch (e) { good = false; }
  if (!good) return no('signature');                                             // first: nothing else in an unsigned statement means anything
  if (s.program !== String(expectedProgramFingerprint).toLowerCase()) return no('program');
  if (s.connectionKey !== String(connectionKeyFingerprint).toLowerCase()) return no('connection');
  if (nonce != null && s.nonce !== String(nonce)) return no('nonce');
  const age = ((now || Date.now()) - Date.parse(s.time)) / 1000;
  if (!(age <= (maxAgeSeconds || MAX_AGE_SECONDS)) || age < -600) return no('old');   // also refuses a time that cannot be read, or one from the future
  return { ok: true, code: null, why: null, reason: null, chip: s.chip };
}

// The short form of the check: check(statement, { nonce, publicKey, program, connectionKey }) -> { ok, why }. `why` is the reason in words, or null.
// `program` and `connectionKey` are the two fingerprints the app expects. Leave connectionKey out only if the app truly cannot know it: then that check is skipped.
function check(s, o) {
  o = o || {};
  const r = checkStatement(s, { chipMakerPublicKey: o.publicKey, expectedProgramFingerprint: o.program, connectionKeyFingerprint: o.connectionKey == null ? (s && s.connectionKey) : o.connectionKey, nonce: o.nonce, now: o.now, maxAgeSeconds: o.maxAgeSeconds });
  return { ok: r.ok, why: r.why, code: r.code };
}

// The three privacy levels of an AI company, as the website shows them. Level 3 is only ever claimed with a checked statement.
const LEVELS = {
  1: { level: 1, icon: 'eye', short: 'reads your chat' },
  2: { level: 2, icon: 'hand', short: 'promises not to keep it' },               // a promise, not a proof
  3: { level: 3, icon: 'chip', short: 'sealed chip, proof checked first' },            // in this demo: a stand-in chip
};

module.exports = { makeChip, makeStatement, checkStatement, check, fingerprintOfFile, fingerprintOfCertificate, signedText, sha256, LEVELS, REASONS, MAX_AGE_SECONDS };
