'use strict';
// fullroom.js: a full room plays one whole show.   Run:  node fullroom.js      (about 1 minute)
//   PHONES=150 (3 to 400)   how many pretend phones
//   OWN=1                   the caught phones make their own proof, like real phones do (default: none does, the worst case)
//   PHONE_PROOF_MS=12000    how long the server waits for a phone's proof before it makes one itself (the server's own setting)
// It starts its own copy of Trip (port 41190, test chain 41191, or the next free pair up to 41199; the show takes the 12 ports from there on) and stops it at the end.
// The pretend phones talk to it over the network exactly like the phone page does: one live link each (a WebSocket).
// A third of the room asks each company, so a third is caught at the same moment. It prints how long each step took and EVERY error.
// Not part of test.js, so that one stays short.
const net = require('net'), os = require('os'), path = require('path'), crypto = require('crypto');
const { spawn } = require('child_process');

const N = Math.max(3, Math.min(400, Math.floor(Number(process.env.PHONES) || 150)));
const OWN = process.env.OWN === '1';
const WAIT_MS = Math.max(1000, Number(process.env.PHONE_PROOF_MS || 12000));
const KEEPER = 3, KEEPER_NAME = 'Cedar';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let PORT = 0, child = null, childOut = '', failed = 0, done = false, zk = null;
const errors = [], phones = [], t0 = Date.now();

const isFree = port => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(port, '127.0.0.1', () => s.close(() => res(true))); });
async function web(method, p, body) {
  const at = Date.now();
  try {
    const r = await fetch('http://127.0.0.1:' + PORT + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
    return { status: r.status, json: await r.json().catch(() => ({})), ms: Date.now() - at };
  } catch (e) { return { status: 0, json: {}, ms: Date.now() - at, error: String(e.message || e) }; }
}
async function host(t, step) { const r = await web('POST', '/api/host', t); if (r.status !== 200) errors.push(step + ', host: ' + (r.error || 'answer ' + r.status)); return r; }
const trip = async () => ((await web('GET', '/api/state')).json.trip) || {};
async function until(fn, ms) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(25); } }
const mid = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const top = a => a.reduce((m, x) => Math.max(m, x), 0);
const sec = ms => (ms / 1000).toFixed(1) + ' s';
function row(step, ms, extra) { console.log('  ' + (step + ' '.repeat(40)).slice(0, 40) + sec(ms).padStart(8) + (extra ? '   ' + extra : '')); }
function check(ok, what, extra) { console.log((ok ? '  ok    ' : '  FAIL  ') + what + (ok || extra === undefined ? '' : '   -> ' + JSON.stringify(extra))); if (!ok) failed++; }

// One pretend phone: one live link, like public/room-client.js keeps. It remembers the newest things the server pushed.
function openPhone(i) {
  const ph = { i, name: 'P' + (i + 1), key: 'fullroom-' + crypto.randomBytes(12).toString('hex'), you: null, state: null, pushes: 0, bytes: 0, at: {}, ws: null, proving: false };
  const ws = ph.ws = new WebSocket('ws://127.0.0.1:' + PORT + '/ws');
  ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', role: 'phone', key: ph.key, name: ph.name }));
  ws.onmessage = ev => {
    ph.pushes++; ph.bytes += ev.data.length;
    let m; try { m = JSON.parse(ev.data); } catch (e) { errors.push('live link, ' + ph.name + ': unreadable data'); return; }
    if (m.t === 'hb') { ws.send('{"t":"hb"}'); return; }
    if (m.t === 'error') { errors.push('live link, ' + ph.name + ': ' + m.error); return; }
    if (m.t === 'state') ph.state = m;
    if (m.t === 'you') {
      ph.you = m;
      const c = m.mine && m.mine.chat;
      if (c && !ph.at[c.state]) ph.at[c.state] = Date.now();
      if (OWN && m.mine && m.mine.prove && !ph.proving) { ph.proving = true; ownProof(ph, m.mine.prove); }
    }
  };
  ws.onclose = () => { if (!done) errors.push('live link, ' + ph.name + ': the server closed it'); };
  ws.onerror = () => { if (!done) errors.push('live link, ' + ph.name + ': connection error'); };
  ph.send = o => { try { ws.send(JSON.stringify(o)); } catch (e) { errors.push('send, ' + ph.name + ': ' + e.message); } };
  ph.chat = () => (ph.you && ph.you.mine && ph.you.mine.chat) || null;
  return ph;
}
// OWN=1: what a real phone's browser does. Here all of them share this one program, so they run one after another:
// it shows the path works with many phones, not how fast real phones are.
let ownLine = Promise.resolve();
function ownProof(ph, p) {
  ownLine = ownLine.then(async () => {
    const b = await zk.prove({ lines: p.lines, salt: p.salt, index: 2, threshold: p.tripwire, nonce: p.nonce, mode: 1 });
    ph.send({ t: 'proof', proof: b.proof, publicSignals: b.publicSignals, seconds: b.seconds });
  }).catch(e => { errors.push('own proof, ' + ph.name + ': ' + e.message); ph.send({ t: 'proofFail' }); });
}

async function finish(code) {
  done = true;
  for (const ph of phones) { try { ph.ws.close(); } catch (e) { /* closed already */ } }
  if (child) child.kill();
  if (zk) { try { await zk.close(); } catch (e) { /* nothing to close */ } }
  setTimeout(() => process.exit(code), 400);
}
process.on('uncaughtException', e => { console.log('FAIL  the test itself broke: ' + ((e && e.stack) || e)); finish(1); });
process.on('unhandledRejection', e => { console.log('FAIL  the test itself broke: ' + ((e && e.stack) || e)); finish(1); });
process.on('SIGINT', () => finish(1));
setTimeout(() => { console.log('FAIL  not finished after 5 minutes: giving up'); finish(1); }, 300000).unref();

async function main() {
  for (const p of [Number(process.env.PORT) || 41190, 41192, 41194, 41196, 41198]) { if (await isFree(p) && await isFree(p + 1)) { PORT = p; break; } }
  if (!PORT) { console.log('STOP: no free pair of ports between 41190 and 41199. Is another fullroom.js still running?'); return finish(1); }
  if (OWN) zk = require('./zk.js');
  child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { cwd: __dirname, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), CHAIN_PORT: String(PORT + 1), HOST: '127.0.0.1', KEEPER: KEEPER_NAME, PHONE_PROOF_MS: String(WAIT_MS), JURY_SECONDS: '', NAME: '', COURT: '', PUBLIC_URL: '' }) });
  child.stdout.on('data', c => { childOut += c; }); child.stderr.on('data', c => { childOut += c; });
  child.on('exit', code => { if (!done) { console.log('FAIL  the server stopped by itself (code ' + code + ')\n' + childOut); finish(1); } });
  if (!await until(async () => (await trip()).ready, 30000)) { console.log('STOP: the server did not get ready in 30 s.\n' + childOut); return finish(1); }
  const third = Math.ceil(N / 3);
  console.log('Trip full-room test: ' + N + ' pretend phones over the network, own copy on port ' + PORT + ' (load ' + os.loadavg()[0].toFixed(1) + ' at the start)');
  console.log(OWN ? 'The caught phones make their own proof (all inside this one program, one after another).'
                  : 'Worst case: no phone makes its own proof, so the server makes all of them, one after another, after waiting ' + sec(WAIT_MS) + ' for each phone.');
  let at, t;

  // 1. Everybody scans the QR code in the same moment.
  at = Date.now();
  for (let i = 0; i < N; i++) phones.push(openPhone(i));
  const joined = await until(() => phones.every(p => p.you && p.state), 20000);
  row('1. ' + N + ' phones join at once', Date.now() - at);
  await until(() => phones[0].state && phones[0].state.count === N, 5000);        // the push that carries the final head count may come a moment after the last phone joined
  t = await trip();
  const count = phones[0].state ? phones[0].state.count : 0;
  check(!!joined && count === N, 'every phone is in the room and got the first push; the room counts ' + count, phones.filter(p => !p.you).length + ' did not join');

  // 2. Everybody asks in the same moment, a third of the room each company. Every chat is sealed on the chain, one after another.
  at = Date.now();
  phones.forEach((p, i) => p.send({ t: 'ask', text: 'Private question number ' + (i + 1) + ': is this normal?', provider: 1 + (i % 3) }));
  const sealed = await until(() => phones.every(p => p.chat() && p.chat().state === 'armed'), 120000);
  const sealMs = phones.filter(p => p.at.armed).map(p => p.at.armed - at);
  row('2. ' + N + ' questions at once', Date.now() - at, 'answer and seal reached a phone: middle ' + sec(mid(sealMs)) + ', slowest ' + sec(top(sealMs)));
  t = await trip();
  check(!!sealed && t.sealed === N, 'every chat got an answer and is sealed on the chain (' + t.sealed + ' of ' + N + ')', phones.filter(p => !(p.chat() && p.chat().state === 'armed')).length + ' are not');
  if (t.zktls) check(t.zktls.proofs === N, (t.lane === 'shared' ? 'every chat has a delivery receipt signed by its own router' : 'every chat has a delivery proof signed by the notary') + ' (' + t.zktls.proofs + ' of ' + N + ')');
  phones[0].send({ t: 'ask', text: 'A second question', provider: 2 });
  await sleep(300);
  check((await trip()).asked === N && t.keeper === null, 'a second question from the same phone is ignored, and nobody is told yet who keeps chats');
  const kept = phones.filter((p, i) => 1 + (i % 3) === KEEPER), others = phones.filter((p, i) => 1 + (i % 3) !== KEEPER);

  // 3. Night. The keeping company's crawler opens the hidden links (spread over about 6 seconds).
  at = Date.now();
  await host({ t: 'next' }, 'night');
  const early = await host({ t: 'next' }, 'night, pressed too early');
  check((await trip()).step === 'night' && /No proof has reached/.test(early.json.note || ''), 'pressing Space too early does not skip the night: the screen says "' + (early.json.note || '') + '"');
  const allTripped = await until(() => kept.every(p => p.at.tripped), 30000);
  const tripMs = kept.filter(p => p.at.tripped).map(p => p.at.tripped - at);
  row('3. ' + kept.length + ' tripwires go off', top(tripMs), 'first phone turned red after ' + sec(Math.min(...tripMs)));
  check(!!allTripped, 'all ' + kept.length + ' phones that asked ' + KEEPER_NAME + ' turned red', kept.filter(p => !p.at.tripped).length + ' did not');

  // 4. The proofs. Each one is checked by the contract before the phone shows "accepted".
  const allProven = await until(() => kept.every(p => p.at.proven), 240000);
  const provenMs = kept.filter(p => p.at.proven).map(p => p.at.proven - at).sort((a, b) => a - b);
  row('4. ' + kept.length + ' proofs accepted', top(provenMs), 'counted from Space: first ' + sec(provenMs[0] || 0) + ', middle ' + sec(mid(provenMs)) + ', last ' + sec(top(provenMs)));
  const waits = kept.filter(p => p.at.proven).map(p => p.at.proven - p.at.tripped);
  console.log('     a caught phone waited from red to "proof accepted": shortest ' + sec(Math.min(...waits)) + ', middle ' + sec(mid(waits)) + ', longest ' + sec(top(waits)));
  if (provenMs.length > 1 && !OWN) console.log('     one proof on the server takes about ' + sec((top(provenMs) - provenMs[0]) / (provenMs.length - 1)) + ' on this laptop');
  t = await trip();
  check(!!allProven && t.proofs === kept.length, 'the contract accepted all ' + kept.length + ' proofs (' + t.proofs + ')', kept.filter(p => !p.at.proven).length + ' are missing');
  check(others.every(p => p.chat() && p.chat().state === 'armed' && !p.you.mine.prove), 'the ' + others.length + ' phones that asked the two honest companies stay quiet and are handed no proof material');
  check(kept.every(p => p.chat().proofBy === (OWN ? 'phone' : 'server')), 'every proof was made ' + (OWN ? 'by the phone' : 'by the server'));

  // 5. Court. The question reaches every phone and everybody votes in the same moment: 7 of 10 say "broke its promise".
  at = Date.now();
  await host({ t: 'next' }, 'court');
  const asked = await until(() => phones.every(p => p.state.app.trip.step === 'court' && p.state.app.court && p.state.app.court.open), 15000);
  row('5. the question reaches everyone', Date.now() - at);
  check(!!asked, 'every phone shows the jury question', phones.filter(p => p.state.app.trip.step !== 'court').length + ' do not');
  if (!asked) { console.log(childOut); return finish(1); }
  const id = phones[0].state.app.court.id, picks = phones.map((p, i) => (i % 10 < 7 ? 0 : 1));
  at = Date.now();
  phones.forEach((p, i) => p.send({ t: 'vote', id, option: picks[i] }));
  const want = [picks.filter(x => x === 0).length, picks.filter(x => x === 1).length];
  const counted = await until(() => { const c = phones[N - 1].state.app.court; return c.tally[0] === want[0] && c.tally[1] === want[1]; }, 15000);
  const own = await until(() => phones.every((p, i) => p.you.mine.vote === picks[i]), 10000);
  row('6. ' + N + ' votes at once', Date.now() - at);
  check(!!counted && !!own, 'every vote was counted (' + want[0] + ' to ' + want[1] + ') and every phone was shown its own vote', phones[0].state.app.court.tally);

  // 7. Ruling. The deposit is split between the people who were read.
  at = Date.now();
  const ruled = await host({ t: 'next' }, 'ruling');
  const paid = await until(() => kept.every(p => p.chat().state === 'paid') && phones.every(p => p.state.app.trip.step === 'ruled'), 30000);
  row('7. ruling and payout reach everyone', Date.now() - at, 'the payout step itself took ' + sec(ruled.ms));
  t = await trip();
  check(!!paid && t.ruling === 1 && t.paidTo === kept.length, 'the ruling split the deposit: ' + t.each + ' test ETH each to ' + t.paidTo + ' people, and every one of their phones shows it', [t.step, t.ruling, t.each, t.paidTo, t.note]);
  check(others.every(p => p.chat().state === 'armed'), 'nobody else was paid');

  // 8. Start again.
  at = Date.now();
  await host({ t: 'next' }, 'start again');
  const clean = await until(() => phones.every(p => p.state.app.trip.step === 'ask' && p.state.app.trip.ready && !p.chat()), 30000);
  row('8. a fresh show on every phone', Date.now() - at);
  check(!!clean, 'every phone is back at the question form, with fresh deposits locked');

  const pushes = phones.map(p => p.pushes), kb = phones.map(p => Math.round(p.bytes / 1024));
  console.log('  one phone received in the whole show: ' + mid(pushes) + ' pushes (most ' + top(pushes) + '), ' + mid(kb) + ' kB (most ' + top(kb) + ' kB)');
  const printed = childOut.split('\n').filter(l => /failed|refused|Error|EMFILE|ECONN/.test(l));
  for (const l of printed) errors.push('the server printed: ' + l);
  console.log('\nErrors: ' + (errors.length ? errors.length : 'none'));
  for (const e of errors) console.log('  ' + e);
  const total = Date.now() - t0;
  console.log('\n' + (failed || errors.length ? 'FULL ROOM: PROBLEMS, see above' : 'FULL ROOM WORKS') + '   ' + N + ' phones, ' + sec(total) + ' in all, ' + errors.length + ' error' + (errors.length === 1 ? '' : 's') + ', ' + failed + ' failed check' + (failed === 1 ? '' : 's') + ', load ' + os.loadavg()[0].toFixed(1));
  finish(failed || errors.length ? 1 : 0);
}
main();
