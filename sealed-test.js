'use strict';
// sealed-test.js: the sealed-chip check (sealed.js for the server, public/sealed-check.js for the browser) refuses every wrong statement,
// each for its own reason. The chip is a stand-in: this test plays the chip maker. No network, no chain, about a second.
//   node sealed-test.js
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const S = require('./sealed'), { sealedCheck } = require('./public/sealed-check.js');

let n = 0, bad = 0, short2 = null;
const ok = (what, good, got) => { n++; if (!good) bad++; console.log((good ? '  ok    ' : '  FAIL  ') + what + (good ? '' : '   -> ' + JSON.stringify(got))); };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sealed-'));
  try {
    // A real certificate, made the way server.js makes them, so the connection key is a real one.
    const cert = name => { const b = path.join(tmp, name);
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', b + '.key', '-out', b + '.crt', '-days', '1', '-subj', '/CN=' + name + '-ai.test'], { stdio: 'ignore' });
      return fs.readFileSync(b + '.crt'); };
    const program = path.join(__dirname, 'company.js');                           // the open program the stand-in AI company runs
    const expectedProgramFingerprint = S.fingerprintOfFile(program);
    const connectionKeyFingerprint = S.fingerprintOfCertificate(cert('birch')), otherKey = S.fingerprintOfCertificate(cert('other'));
    const chip = S.makeChip(), stranger = S.makeChip();
    const st = chip.makeStatement({ programFile: program, connectionKeyFingerprint });
    const want = { chipMakerPublicKey: chip.publicKey, expectedProgramFingerprint, connectionKeyFingerprint };
    // Every case is asked twice: of the server's check and of the browser's check. Both must give the same answer.
    const both = async (what, statement, o, why) => {
      const a = S.checkStatement(statement, o), b = await sealedCheck(statement, o);
      ok(what + (why ? ': refused, "' + S.REASONS[why] + '"' : ''), a.ok === !why && b.ok === !why && a.code === (why || null) && b.code === (why || null) && a.why === b.why, { server: a, browser: b });
    };
    console.log('The sealed-chip check, with a stand-in chip:');
    ok('the statement names the program, the connection key, the time and says the chip is a stand-in', st.program === expectedProgramFingerprint && st.connectionKey === connectionKeyFingerprint && st.chip === 'stand-in' && !isNaN(Date.parse(st.time)), st);
    ok('the two fingerprints are full sha256 values, and two certificates give two different ones', /^[0-9a-f]{64}$/.test(st.program) && /^[0-9a-f]{64}$/.test(st.connectionKey) && otherKey !== connectionKeyFingerprint, st);
    await both('a good statement passes', st, want, null);

    const changed = path.join(tmp, 'company-changed.js'); fs.writeFileSync(changed, fs.readFileSync(program, 'utf8') + '\n// keeps a copy of every chat\n');
    await both('a changed program inside the chip', chip.makeStatement({ programFile: changed, connectionKeyFingerprint }), want, 'program');
    await both('a statement for another connection key', chip.makeStatement({ programFile: program, connectionKeyFingerprint: otherKey }), want, 'connection');
    await both('the app is about to use another connection than the statement names', st, Object.assign({}, want, { connectionKeyFingerprint: otherKey }), 'connection');
    await both('a statement signed by somebody who is not the chip maker', stranger.makeStatement({ programFile: program, connectionKeyFingerprint }), want, 'signature');
    await both('the program fingerprint changed after signing', Object.assign({}, st, { program: S.fingerprintOfFile(changed) }), Object.assign({}, want, { expectedProgramFingerprint: S.fingerprintOfFile(changed) }), 'signature');
    await both('the connection key changed after signing', Object.assign({}, st, { connectionKey: otherKey }), Object.assign({}, want, { connectionKeyFingerprint: otherKey }), 'signature');
    const flip = Buffer.from(st.signature, 'base64'); flip[10] ^= 1;
    await both('one bit of the signature changed', Object.assign({}, st, { signature: flip.toString('base64') }), want, 'signature');
    await both('an empty signature', Object.assign({}, st, { signature: '' }), want, 'signature');
    await both('a statement from an hour ago', chip.makeStatement({ programFile: program, connectionKeyFingerprint, time: new Date(Date.now() - 3600e3).toISOString() }), want, 'old');
    await both('a fresh statement, checked an hour later', st, Object.assign({}, want, { now: Date.now() + 3600e3 }), 'old');
    await both('a statement dated in the future', chip.makeStatement({ programFile: program, connectionKeyFingerprint, time: new Date(Date.now() + 3600e3).toISOString() }), want, 'old');
    await both('a time changed to "now" after signing', Object.assign({}, chip.makeStatement({ programFile: program, connectionKeyFingerprint, time: new Date(Date.now() - 3600e3).toISOString() }), { time: new Date().toISOString() }), want, 'signature');
    await both('something that is not a statement', { hello: 1 }, want, 'shape');
    await both('nothing at all', null, want, 'shape');
    // The short form the server uses: a chip that knows what is inside it, a nonce per request, check() with { ok, why }.
    const birch = S.makeChip('Birch-AI', { programFile: program, connectionKeyFingerprint }), nonce = require('crypto').randomBytes(16).toString('hex');
    const fresh = birch.statement(nonce), short = { nonce, publicKey: birch.publicKey, program: expectedProgramFingerprint, connectionKey: connectionKeyFingerprint };
    const two = async (what, statement, o, code) => { const a = S.check(statement, o), b = await sealedCheck(statement, o);
      ok(what + (code ? ': refused, "' + S.REASONS[code] + '"' : ''), a.ok === !code && b.ok === !code && a.code === (code || null) && b.code === (code || null) && a.why === b.why && (code ? a.why === S.REASONS[code] : a.why === null), { server: a, browser: b }); };
    await two('short form: a statement that answers this request passes', fresh, short, null);
    await two('short form: a statement made for another request (replayed)', birch.statement('an earlier request'), short, 'nonce');
    await two('short form: the nonce changed after signing', Object.assign({}, birch.statement('an earlier request'), { nonce }), short, 'signature');
    await two('short form: a changed program', S.makeChip('x', { programFile: changed, connectionKeyFingerprint }).statement(nonce), Object.assign({}, short, { publicKey: undefined }), 'signature');
    await two('short form: the right chip maker, a changed program', (() => { const c = S.makeChip('y', { programFile: changed, connectionKeyFingerprint }); short2 = Object.assign({}, short, { publicKey: c.publicKey }); return c.statement(nonce); })(), short2, 'program');
    await two('short form: another connection key', fresh, Object.assign({}, short, { connectionKey: otherKey }), 'connection');
    ok('level 3 is the only level called "proof checked", and level 2 is called a promise', /proof checked/.test(S.LEVELS[3].short) && /promises/.test(S.LEVELS[2].short) && /reads/.test(S.LEVELS[1].short), S.LEVELS);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log(bad ? '\nFAILED: ' + bad + ' of ' + n + ' checks' : '\nALL ' + n + ' CHECKS PASSED');
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error('FAIL ' + (e.stack || e)); process.exit(1); });
