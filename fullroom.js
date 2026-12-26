'use strict';
// fullroom.js: a full room plays one whole show.   Run:  node fullroom.js      (about 1 to 2 minutes)
//   PHONES=150 (3 to 400)   how many pretend phones
// It starts its own copy of Trip (port 41190, test chain 41191, or the next free pair up to 41199; the show takes the 12 ports from there on) and stops it at the end.
// The pretend phones talk to it over the network exactly like the phone page does: one live link each (a WebSocket).
// A third of the room asks through each router. Cedar pads its bills, so a third of the room is overcharged at the same moment.
// What the phones show is compared with the chain's own record. It prints how long each step took and EVERY error.
// Not part of test.js, so that one stays short.
const net = require('net'), os = require('os'), path = require('path'), crypto = require('crypto');
const { spawn } = require('child_process');
const { ethers } = require('ethers');

const N = Math.max(3, Math.min(400, Math.floor(Number(process.env.PHONES) || 150)));
const CHEAT = 3, CHEAT_NAME = 'Cedar', ROUTERS = ['Alder', 'Birch', 'Cedar'];
const OBJECT_SECONDS = 3;                                             // the time to object on stage
const HOLD = ethers.parseEther('0.001'), PRICE = ethers.parseEther('0.000001'), BOND = ethers.parseEther('1');
const I = new ethers.Interface(require('./chain/Meter.json').abi);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let PORT = 0, child = null, childOut = '', childErr = '', failed = 0, done = false, wire = null, meter = null;
const errors = [], phones = [], heard = [], t0 = Date.now();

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
const eth = wei => ethers.formatEther(wei).replace(/(\.\d{3})\d+$/, '$1').replace(/\.0*$/, '');   // the way the screens write an amount: at most three digits after the point
function row(step, ms, extra) { console.log('  ' + (step + ' '.repeat(40)).slice(0, 40) + sec(ms).padStart(8) + (extra ? '   ' + extra : '')); }
function check(ok, what, extra) { console.log((ok ? '  ok    ' : '  FAIL  ') + what + (ok || extra === undefined ? '' : '   -> ' + JSON.stringify(extra))); if (!ok) failed++; }

// The chain itself, asked directly: what the phones show must be what the contract did.
async function rpc(method, params) {
  const r = await fetch('http://127.0.0.1:' + (PORT + 1), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(20000) });
  const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result;
}
const read = async (fn, args) => I.decodeFunctionResult(fn, await rpc('eth_call', [{ to: meter, data: I.encodeFunctionData(fn, args) }, 'latest']));
const parse = l => { const e = I.parseLog(l); return { name: e.name, args: e.args.toObject(), block: Number(l.blockNumber) }; };
const logs = async () => (await rpc('eth_getLogs', [{ address: meter, fromBlock: '0x0', toBlock: 'latest' }])).map(parse);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
// A live link to the chain: it tells us each contract event the moment it happens, so a bill and its objection can be timed in thousandths of a second.
function listen() {
  return new Promise((res, rej) => {
    wire = new WebSocket('ws://127.0.0.1:' + (PORT + 1));
    wire.onopen = () => wire.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_subscribe', params: ['logs', { address: meter }] }));
    wire.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id === 1) return m.error ? rej(new Error(m.error.message)) : res(); if (m.params) heard.push(Object.assign(parse(m.params.result), { ms: Date.now() })); };
    wire.onerror = () => { if (!done) rej(new Error('no live link to the test chain')); };
  });
}

// One pretend phone: one live link, like public/room-client.js keeps. It remembers the newest things the server pushed.
function openPhone(i) {
  const ph = { i, name: 'P' + (i + 1), key: 'fullroom-' + crypto.randomBytes(12).toString('hex'), you: null, state: null, pushes: 0, bytes: 0, at: {}, ws: null };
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
    }
  };
  ws.onclose = () => { if (!done) errors.push('live link, ' + ph.name + ': the server closed it'); };
  ws.onerror = () => { if (!done) errors.push('live link, ' + ph.name + ': connection error'); };
  ph.send = o => { try { ws.send(JSON.stringify(o)); } catch (e) { errors.push('send, ' + ph.name + ': ' + e.message); } };
  ph.chat = () => (ph.you && ph.you.mine && ph.you.mine.chat) || null;
  return ph;
}
async function finish(code) {
  done = true;
  for (const ph of phones) { try { ph.ws.close(); } catch (e) { /* closed already */ } }
  if (child) child.kill();
  if (wire) { try { wire.close(); } catch (e) { /* closed already */ } }
  setTimeout(() => process.exit(code), 400);
}
process.on('uncaughtException', e => { console.log('FAIL  the test itself broke: ' + ((e && e.stack) || e)); finish(1); });
process.on('unhandledRejection', e => { console.log('FAIL  the test itself broke: ' + ((e && e.stack) || e)); finish(1); });
process.on('SIGINT', () => finish(1));
setTimeout(() => { console.log('FAIL  not finished after 5 minutes: giving up'); finish(1); }, 300000).unref();

async function main() {
  for (const p of [Number(process.env.PORT) || 41190, 41192, 41194, 41196, 41198]) { if (await isFree(p) && await isFree(p + 1)) { PORT = p; break; } }
  if (!PORT) { console.log('STOP: no free pair of ports between 41190 and 41199. Is another fullroom.js still running?'); return finish(1); }
  child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { cwd: __dirname, stdio: ['ignore', 'pipe', 'pipe'],      // no real AI company and no account key in here, ever
    env: Object.assign({}, process.env, { PORT: String(PORT), CHAIN_PORT: String(PORT + 1), HOST: '127.0.0.1', CHEAT: CHEAT_NAME, KEEPER: '', REAL: '', DEEPSEEK_API_KEY: '', ZKTLS: '',
      OBJECT_SECONDS: String(OBJECT_SECONDS), BILL_SECONDS: '', JURY_SECONDS: '', NAME: '', COURT: '', PUBLIC_URL: '' }) });
  child.stdout.on('data', c => { childOut += c; }); child.stderr.on('data', c => { childOut += c; childErr += c; });
  child.on('exit', code => { if (!done) { console.log('FAIL  the server stopped by itself (code ' + code + ')\n' + childOut); finish(1); } });
  if (!await until(async () => (await trip()).ready, 30000)) { console.log('STOP: the server did not get ready in 30 s.\n' + childOut); return finish(1); }
  const third = Math.ceil((N - 2) / 3);                                // how many of the room ask through Cedar
  console.log('Trip full-room test: ' + N + ' pretend phones over the network, own copy on port ' + PORT + ' (load ' + os.loadavg()[0].toFixed(1) + ' at the start)');
  console.log(CHEAT_NAME + ' pads its bills. ' + third + ' phones ask through it, so ' + third + ' bills must be objected to, each within ' + OBJECT_SECONDS + ' seconds.');
  let at, t = await trip();
  meter = t.contract;
  if (!t.zktls) { console.log('STOP: the zkTLS program is not built, so there are no receipts and nobody can bill. See zktls/README.md.'); return finish(1); }
  await listen();

  // 1. Everybody scans the QR code in the same moment.
  at = Date.now();
  for (let i = 0; i < N; i++) phones.push(openPhone(i));
  const joined = await until(() => phones.every(p => p.you && p.state), 20000);
  row('1. ' + N + ' phones join at once', Date.now() - at);
  await until(() => phones[0].state && phones[0].state.count === N, 5000);        // the push that carries the final head count may come a moment after the last phone joined
  const count = phones[0].state ? phones[0].state.count : 0;
  check(!!joined && count === N, 'every phone is in the room and got the first push; the room counts ' + count, phones.filter(p => !p.you).length + ' did not join');

  // 2. Everybody asks in the same moment, a third of the room through each router. Money is held on the chain for each chat, one after another.
  at = Date.now();
  phones.forEach((p, i) => p.send({ t: 'ask', text: 'Private question number ' + (i + 1) + ': is this normal?', provider: 1 + (i % 3) }));
  const answered = await until(() => phones.every(p => p.chat() && p.chat().state === 'answered'), 180000);
  const askMs = phones.filter(p => p.at.answered).map(p => p.at.answered - at);
  row('2. ' + N + ' questions at once', Date.now() - at, 'answer and receipt reached a phone: middle ' + sec(mid(askMs)) + ', slowest ' + sec(top(askMs)));
  if (!answered) { check(false, 'every chat got an answer', phones.filter(p => !(p.chat() && p.chat().state === 'answered')).length + ' did not'); console.log(childOut); return finish(1); }
  t = await trip();
  check(phones.every(p => p.chat().answer && p.chat().receipt && p.chat().tokens > 0) && t.receipts === N && t.tabs === N, 'every chat got an answer and a receipt signed by its router, and money is held for it (' + t.receipts + ' of ' + N + ')', [t.receipts, t.tabs]);
  phones[0].send({ t: 'ask', text: 'A second question', provider: 2 });
  await sleep(300);
  t = await trip();
  check(t.asked === N && t.cheater === null, 'a second question from the same phone is ignored, and nobody is told yet who pads its bills');
  const cheated = phones.filter((p, i) => 1 + (i % 3) === CHEAT), others = phones.filter((p, i) => 1 + (i % 3) !== CHEAT);
  const key = p => ethers.id(p.chat().label);                          // how the chain names this phone's chat
  const padded = p => Math.min(Number(HOLD / PRICE), p.chat().tokens * 10);

  // 3. The bills. Every router bills every chat; the app objects right after each bill that is higher than its receipt.
  at = Date.now();
  await host({ t: 'next' }, 'bills');
  const early = await host({ t: 'next' }, 'bills, pressed too early');
  const mustSay = 'The bills are still coming in';
  t = await trip();
  check(early.json.step === 'bills' && String(early.json.note).includes(mustSay) && t.step === 'bills' && t.billing, 'pressing Space while the bills still come in does not skip the step: the screen says "' + (early.json.note || '') + '"', [early.json, t.step, t.billing]);
  const allIn = await until(async () => { const x = await trip(); return x.billing === false ? x : null; }, 120000);
  row('3. ' + N + ' bills, ' + cheated.length + ' objections', Date.now() - at, 'from Space until the last bill and objection are on the chain');
  const objected = await until(() => cheated.every(p => p.at.objected), 10000);
  const redMs = cheated.filter(p => p.at.objected).map(p => p.at.objected - at);
  console.log('     a phone was told "your app objected", counted from Space: first ' + sec(Math.min(...redMs)) + ', middle ' + sec(mid(redMs)) + ', last ' + sec(top(redMs)));
  check(!!allIn && !!objected && allIn.objections === cheated.length && allIn.cheater === CHEAT, 'all ' + cheated.length + ' phones that asked through ' + CHEAT_NAME + ' show an objection', cheated.filter(p => !p.at.objected).length + ' do not');
  check(cheated.every(p => p.chat().billed === padded(p) && p.chat().billed > p.chat().tokens), 'each of them shows the padded bill (ten times the receipt, never more than was held)', cheated.filter(p => p.chat().billed !== padded(p)).map(p => p.chat()).slice(0, 3));

  // How fast was each objection? Once with this program's own clock, once with the chain's clock (whole seconds), which is the one the contract goes by.
  const pairs = cheated.map(p => ({ bill: heard.find(e => e.name === 'Billed' && e.args.chat === key(p)), no: heard.find(e => e.name === 'Objected' && e.args.chat === key(p)) })).filter(x => x.bill && x.no);
  const gaps = pairs.map(x => x.no.ms - x.bill.ms), clock = [];
  for (const x of pairs) { const [a, b] = await Promise.all([x.bill, x.no].map(e => rpc('eth_getBlockByNumber', ['0x' + e.block.toString(16), false]))); clock.push(Number(b.timestamp) - Number(a.timestamp)); }
  console.log('     from a bill to its objection on the chain: middle ' + mid(gaps) + ' ms, slowest ' + top(gaps) + ' ms; by the chain\'s own clock at most ' + top(clock) + ' s. Allowed: ' + OBJECT_SECONDS + ' s');
  check(pairs.length === cheated.length && Number((await read('objectSeconds', []))[0]) === OBJECT_SECONDS && top(gaps) < OBJECT_SECONDS * 500 && top(clock) < OBJECT_SECONDS, 'every objection came in less than half of the ' + OBJECT_SECONDS + ' seconds allowed', [pairs.length, top(gaps), top(clock)]);

  // 4. The honest routers are paid once the time to object is over: exactly the tokens on the receipt, at the price they pledged.
  const fair = await until(() => others.every(p => p.at.paid), 120000);
  const paidMs = others.filter(p => p.at.paid).map(p => p.at.paid - at);
  row('4. ' + others.length + ' honest bills paid', top(paidMs), 'counted from Space: first ' + sec(Math.min(...paidMs)) + ', middle ' + sec(mid(paidMs)));
  check(!!fair && others.every(p => p.chat().billed === p.chat().tokens), 'all ' + others.length + ' phones that asked through the two honest routers show "paid", for the tokens on their receipt', others.filter(p => !p.at.paid).length + ' do not');
  const past = await logs(), of = name => new Map(past.filter(e => e.name === name).map(e => [e.args.chat, e.args]));
  const collected = of('Collected'), billed = of('Billed'), opened = of('Opened');
  check(collected.size === others.length && others.every(p => { const c = collected.get(key(p)), fee = BigInt(p.chat().tokens) * PRICE; return c && c.toRouter === fee && c.back === HOLD - fee; }),
    'on the chain: each honest router got exactly tokens x price for each chat, and the rest of the held money went back to the person', collected.size);
  check(billed.size === N && phones.every(p => Number(billed.get(key(p)).tokens) === p.chat().billed), 'on the chain: ' + billed.size + ' bills, each with the number the phone shows');
  t = await trip();
  for (const id of [1, 2]) {
    const want = phones.filter((p, i) => 1 + (i % 3) === id).reduce((a, p) => a + BigInt(p.chat().tokens) * PRICE, 0n), r = t.providers[id - 1];
    check(ethers.parseEther(r.paid) === want && r.tokens === r.asked && r.objected === 0, 'the big screen: ' + ROUTERS[id - 1] + ' was paid ' + r.paid + ' test ETH for ' + r.tokens + ' tokens', [r.paid, String(want)]);
  }
  check(t.nosy && t.nosy.routers === 3 && t.nosy.kept >= N && t.nosy.words === 0, 'the three routers searched the ' + (t.nosy ? t.nosy.kept : '?') + ' connections they carried and could read 0 words', t.nosy);

  // 5. Court. The question reaches every phone and everybody votes in the same moment: 7 of 10 say "Overcharged".
  at = Date.now();
  await host({ t: 'next' }, 'court');
  const asked = await until(() => phones.every(p => p.state.app.trip.step === 'court' && p.state.app.court && p.state.app.court.open), 15000);
  row('5. the question reaches everyone', Date.now() - at);
  check(!!asked, 'every phone shows the jury question', phones.filter(p => p.state.app.trip.step !== 'court').length + ' do not');
  if (!asked) { console.log(childOut); return finish(1); }
  const c0 = phones[0].state.app.court, id = c0.id, picks = phones.map((p, i) => (i % 10 < 7 ? 0 : 1));
  check(c0.question === 'Did ' + CHEAT_NAME + ' bill more than its own receipts show?' && c0.options.join('|') === 'Overcharged|Billed right', 'it asks: "' + c0.question + '" (' + c0.options.join(' / ') + ')');
  at = Date.now();
  phones.forEach((p, i) => p.send({ t: 'vote', id, option: picks[i] }));
  const want = [picks.filter(x => x === 0).length, picks.filter(x => x === 1).length];
  const counted = await until(() => { const c = phones[N - 1].state.app.court; return c.tally[0] === want[0] && c.tally[1] === want[1]; }, 15000);
  const own = await until(() => phones.every((p, i) => p.you.mine.vote === picks[i]), 10000);
  row('6. ' + N + ' votes at once', Date.now() - at);
  check(!!counted && !!own, 'every vote was counted (' + want[0] + ' to ' + want[1] + ') and every phone was shown its own vote', phones[0].state.app.court.tally);

  // 7. Ruling. Half of the deposit is shared by the people who were overcharged, and their held money comes back.
  at = Date.now();
  const ruled = await host({ t: 'next' }, 'ruling');
  const back = await until(() => cheated.every(p => p.chat().state === 'refunded') && phones.every(p => p.state.app.trip.step === 'ruled'), 30000);
  row('7. ruling and payout reach everyone', Date.now() - at, 'the payout step itself took ' + sec(ruled.ms));
  t = await trip();
  const pot = BOND / 2n, share = pot / BigInt(cheated.length), rest = pot - share * BigInt(cheated.length);
  const list = (await read('chatsOf', [CHEAT]))[0], due = p => share + HOLD + (list[0] === key(p) ? rest : 0n);   // the few wei that do not divide evenly go to the first objection
  check(!!back && t.ruling === 1 && t.paidTo === cheated.length && t.burned === '0.5', 'the ruling: ' + CHEAT_NAME + ' pays ' + t.each + ' test ETH each to ' + t.paidTo + ' people, and ' + t.burned + ' is burned', [t.step, t.ruling, t.each, t.paidTo, t.burned, t.note]);
  check(cheated.every(p => p.chat().state === 'refunded' && p.chat().won === eth(due(p))), 'every phone of the overcharged third shows its money: +' + eth(share + HOLD) + ' test ETH (the held money and its share)', cheated.filter(p => p.chat().won !== eth(due(p))).map(p => p.chat()).slice(0, 3));
  check(others.every(p => p.chat().state === 'paid' && p.chat().won === null), 'nobody else got money: the other ' + others.length + ' phones still show their fair bill');
  const purse = await Promise.all(cheated.map(async p => BigInt(await rpc('eth_getBalance', [opened.get(key(p)).person, 'latest']))));
  const others0 = await Promise.all(others.map(async p => BigInt(await rpc('eth_getBalance', [opened.get(key(p)).person, 'latest']))));
  check(list.length === cheated.length && cheated.every((p, i) => purse[i] === due(p)) && others0.every(x => x === 0n), 'on the chain: each payout address holds exactly that money, and no other address holds any', purse.slice(0, 3).map(String));
  const free = others.reduce((a, p) => a + HOLD - BigInt(p.chat().tokens) * PRICE, 0n), inside = BigInt(await rpc('eth_getBalance', [meter, 'latest']));
  check(inside === 2n * BOND + free, 'the contract holds exactly the two honest deposits and the people\'s unused money', [String(inside), String(2n * BOND + free)]);

  // 8. Start again.
  at = Date.now();
  await host({ t: 'next' }, 'start again');
  const clean = await until(() => phones.every(p => p.state.app.trip.step === 'ask' && p.state.app.trip.ready && !p.chat()), 30000);
  row('8. a fresh show on every phone', Date.now() - at);
  t = await trip();
  check(!!clean && !same(t.contract, meter) && t.providers.every(r => r.status === 'good' && r.chats === 0), 'every phone is back at the question form, with a fresh contract and fresh deposits');

  const pushes = phones.map(p => p.pushes), kb = phones.map(p => Math.round(p.bytes / 1024));
  console.log('  one phone received in the whole show: ' + mid(pushes) + ' pushes (most ' + top(pushes) + '), ' + mid(kb) + ' kB (most ' + top(kb) + ' kB)');
  for (const l of childErr.split('\n').filter(x => x.trim())) errors.push('the server printed: ' + l);      // everything on its error channel, not only known words
  console.log('\nErrors: ' + (errors.length ? errors.length : 'none'));
  for (const e of errors) console.log('  ' + e);
  const total = Date.now() - t0;
  console.log('\n' + (failed || errors.length ? 'FULL ROOM: PROBLEMS, see above' : 'FULL ROOM WORKS') + '   ' + N + ' phones, ' + sec(total) + ' in all, ' + errors.length + ' error' + (errors.length === 1 ? '' : 's') + ', ' + failed + ' failed check' + (failed === 1 ? '' : 's') + ', load ' + os.loadavg()[0].toFixed(1));
  finish(failed || errors.length ? 1 : 0);
}
main();
