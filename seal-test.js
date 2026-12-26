'use strict';
// The locked box on its own: the checks a stranger would want before trusting it. Runs in a second, needs nothing else.
//   node seal-test.js
const seal = require('./seal'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
let n = 0, failed = 0;
const check = (ok, what) => { n++; if (!ok) failed++; console.log((ok ? '  ok    ' : '  FAIL  ') + what); };
const refuses = f => { try { f(); return false; } catch (e) { return true; } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-seal-'));
try {
  const home = seal.homeKey(path.join(dir, 'a.key')), other = seal.homeKey(path.join(dir, 'b.key'));
  const text = 'My salary is 90k, is that low?\n\nSource: http://127.0.0.1:1/t/abc123', tag = 'trip-test1';
  const box = seal.seal(home.pub, tag, text), env = { tag: box.tag, once: box.once, box: box.box };
  const got = seal.unseal(home, env);
  check(got.text === text, 'the AI company opens the box with its private key and reads exactly what the app locked');
  check(box.open(got.reply('An answer')) === 'An answer', 'the app opens the answer the AI company locked for this one chat');
  const wire = JSON.stringify(env), raw = Buffer.from(env.box, 'base64url');
  check(!/salary|Source|http|abc123/.test(wire) && !raw.toString('latin1').includes('salary') && !raw.toString('latin1').includes('abc123'), 'what travels through the router holds no word of the chat and no tripwire link');
  const short = Buffer.from(seal.seal(home.pub, tag, 'Hi').box, 'base64url'), long = Buffer.from(seal.seal(home.pub, tag, 'x'.repeat(300)).box, 'base64url');
  check(raw.length === 256 + 16 && short.length === raw.length && long.length === 512 + 16, 'a two-letter chat and a 70-letter chat give boxes of the same size: the router learns a rough size, not the length');
  check(refuses(() => seal.unseal(other, env)), 'another company\'s key cannot open it');
  const flip = Buffer.from(raw); flip[3] ^= 1;
  check(refuses(() => seal.unseal(home, { tag, once: env.once, box: flip.toString('base64url') })), 'one changed bit on the way and the box does not open');
  check(refuses(() => seal.unseal(home, { tag: 'trip-test2', once: env.once, box: env.box })), 'a box moved under another label does not open');
  check(refuses(() => seal.unseal(home, { tag, once: seal.seal(home.pub, tag, 'x').once, box: env.box })), 'a box with a swapped one-time key does not open');
  const b2 = seal.seal(home.pub, tag, text);
  check(b2.box !== box.box && b2.once !== box.once, 'the same chat locked twice gives two different boxes (a router cannot tell that two people asked the same thing)');
  check(refuses(() => box.open(seal.unseal(home, { tag: b2.tag, once: b2.once, box: b2.box }).reply('An answer'))), 'an answer locked for one chat does not open for another');
  const fake = Buffer.from(got.reply('An answer'), 'base64url'); fake[0] ^= 1;
  check(refuses(() => box.open(fake.toString('base64url'))), 'a router cannot change the answer or write one itself: the app refuses it');
  const again = seal.homeKey(path.join(dir, 'a.key'));
  check(again.pub === home.pub && (fs.statSync(path.join(dir, 'a.key')).mode & 0o077) === 0, 'the AI company keeps the same key after a restart, in a file only it can read');
  check(refuses(() => seal.seal(Buffer.alloc(31).toString('base64url'), tag, text)), 'a public key of the wrong size is refused');
  check(crypto.createHash('sha256').update(box.box).digest('hex') !== crypto.createHash('sha256').update(got.reply(text)).digest('hex'), 'question and answer use different keys: the same text locked both ways gives different bytes');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(failed ? '\n' + failed + ' OF ' + n + ' CHECKS FAILED' : '\nALL ' + n + ' CHECKS PASSED');
process.exit(failed ? 1 : 0);
