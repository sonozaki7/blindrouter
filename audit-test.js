'use strict';
// audit-test.js: plays shows, runs the outside auditor (audit.js) at each step, and lies to it in many ways. Every lie must be caught.
// Run: node audit-test.js      It uses the ports 41440 to 41455 on this laptop only, and stops everything it started.
//   1. a whole show with a cheating router (Birch), audited at every step
//   2. lies told by the show: a small stand-in web server gives the auditor a changed case or a changed receipt
//   3. lies on the chain: more copies of the contract, where a router, the app or the court does wrong
//   4. a show where nobody votes, so a cheater goes free: the auditor must say that the ruling disagrees with the receipts
//   5. a show without receipts
const net = require('net'), path = require('path'), fs = require('fs'), os = require('os'), http = require('http');
const { spawn, execFileSync } = require('child_process');
const { ethers } = require('ethers');

const PORT = 41440, LIES = [41452, 41453, 41454, 41455], LAST = 41455, HOST = '127.0.0.1', BASE = 'http://' + HOST + ':' + PORT, RPC = 'http://' + HOST + ':' + (PORT + 1);
const METER = JSON.parse(fs.readFileSync(path.join(__dirname, 'chain/Meter.json'), 'utf8')), I = new ethers.Interface(METER.abi);
const COURT = JSON.parse(fs.readFileSync(path.join(__dirname, 'chain/TripCourt.json'), 'utf8')), C = new ethers.Interface(COURT.abi);
const CHECKER = path.join(__dirname, 'zktls/tlsn-src/target/release/trip-zktls');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let child = null, failed = 0, n = 0, out = '', caught = 0;
const auditors = new Set(), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-audit-test-'));
const check = (ok, what, extra) => { n++; console.log((ok ? '  ok    ' : '  FAIL  ') + what + (ok || extra === undefined ? '' : '\n' + (typeof extra === 'string' ? extra : JSON.stringify(extra)))); if (!ok) failed++; return ok; };
const copy = x => JSON.parse(JSON.stringify(x));

// ---- the show
const web = async (method, p, body) => (await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();
const host = t => web('POST', '/api/host', t);
const trip = async () => (await web('GET', '/api/state')).trip;
const phone = name => ({ name, key: 'audit-' + name + '-' + Math.random().toString(36).slice(2) });
const say = (ph, msg) => web('POST', '/api/msg', { key: ph.key, name: ph.name, msg });
async function until(fn, ms, what) {
  for (const end = Date.now() + ms; ; await sleep(80)) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error('waited ' + ms + ' ms for ' + what + '\n' + out.slice(-800));
  }
}
async function startShow(more) {
  const env = Object.assign({}, process.env, { PORT: String(PORT), CHAIN_PORT: String(PORT + 1), CHEAT: 'Birch', OBJECT_SECONDS: '3', JURY_SECONDS: '0' }, more);
  for (const k of ['COURT', 'REAL', 'DEEPSEEK_API_KEY', 'BILL_SECONDS'].concat(more ? [] : ['ZKTLS'])) delete env[k];
  child = spawn(process.execPath, ['server.js'], { cwd: __dirname, env });
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  child.gone = new Promise(r => child.once('exit', r));
  await until(async () => (await trip()).ready, 30000, 'the show to start');
}
async function stopShow() {
  const c = child; child = null; if (!c) return;
  c.kill('SIGTERM'); const slow = setTimeout(() => c.kill('SIGKILL'), 5000);
  await c.gone; clearTimeout(slow);
}
const portFree = port => new Promise(done => { const s = net.createServer(); s.once('error', () => done(false)); s.listen(port, HOST, () => s.close(() => done(true))); });

// ---- the auditor
function audit(url) {
  return new Promise(done => {
    const p = spawn(process.execPath, ['audit.js', url || BASE], { cwd: __dirname }); auditors.add(p);
    let text = ''; p.stdout.on('data', d => { text += d; }); p.stderr.on('data', d => { text += d; });
    p.on('close', code => { auditors.delete(p); done({ code, text, problems: text.split('\n').filter(l => /^ {2}PROBLEM/.test(l)) }); });
  });
}
const holds = (a, what, ...words) => check(a.code === 0 && !a.problems.length && /^THE CASE HOLDS: no problems/m.test(a.text) && words.every(w => w.test(a.text)), what, a.text);
// A lie counts as caught only when the auditor names the right problem. A crash or another complaint is not enough.
// `only` is the exact number of problems: the auditor must not blame anything that is fine.
function catches(a, what, only, ...words) {
  const good = a.code === 1 && /^THE CASE DOES NOT HOLD/m.test(a.text) && !/the audit had to stop/.test(a.text) && a.problems.length === only && words.every(w => a.problems.some(p => w.test(p)));
  if (check(good, 'caught: ' + what, a.text)) caught++;
}

// ---- the liars: small web servers that give the auditor what it asks for, with one thing changed. Four of them, so four audits run at once
const liars = LIES.map(port => ({ port, server: null, lie: null })), idle = [], queue = [];
const startLiars = () => Promise.all(liars.map(l => new Promise((done, bad) => {
  l.server = http.createServer((req, res) => {
    if (req.url === '/api/case') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(l.lie.case)); }
    const f = l.lie.files[req.url]; res.writeHead(f ? 200 : 404); res.end(f || '');
  });
  l.server.on('error', bad); l.server.listen(l.port, HOST, () => { idle.push(l); done(); });
})));
async function tell(c, files) {
  const lie = { case: copy(c), files: Object.assign({}, files) }, l = idle.pop() || await new Promise(r => queue.push(r));
  l.lie = lie;
  try { return await audit('http://' + HOST + ':' + l.port); }
  finally { const next = queue.shift(); if (next) next(l); else idle.push(l); }
}

// ---- the chain, spoken to directly. Accounts: 0 anybody, 1 the app, 2 the court, 3 to 5 the routers
let acct = [];
async function rpc(method, params) {
  const j = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: params || [] }) })).json();
  if (j.error) throw new Error(method + ': ' + j.error.message); return j.result;
}
let line = Promise.resolve();                                                    // one transaction at a time, so two of them never take the same number
const send = (...what) => { const run = line.then(() => sendNow(...what)); line = run.catch(() => {}); return run; };
async function sendNow(from, to, data, value) {
  const t = { from, to: to || undefined, data, value: value ? ethers.toQuantity(value) : undefined };
  t.gas = ethers.toQuantity(BigInt(await rpc('eth_estimateGas', [t])) * 2n + 200000n);        // a guess made one second before the block can be too low
  const hash = await rpc('eth_sendTransaction', [t]);
  const rc = await until(() => rpc('eth_getTransactionReceipt', [hash]), 5000, 'a transaction');
  if (rc.status !== '0x1') throw new Error('the contract refused'); return rc;
}
const PRICE = ethers.parseEther('0.000001'), HOLD = ethers.parseEther('0.001'), BOND = ethers.parseEther('1');

// A new contract with three routers and three chats, one each. The labels and receipts are real ones, from the show that was just played.
// `odd` says what is different from a normal deployment.
async function world(real, odd) {
  odd = odd || {};
  const c = copy(real.case); const all = c.routers.map(r => copy(real.case.chats.find(x => x.provider === r.id)));
  c.chats = [];
  if (odd.keys) odd.keys(c.routers);
  let courtAt = odd.court || acct[2];
  if (odd.program) courtAt = (await send(acct[0], null, COURT.bytecode + C.encodeDeploy([acct[9], acct[9], acct[2], 1]).slice(2))).contractAddress;
  const made = await send(acct[0], null, (odd.bytecode || METER.bytecode) + I.encodeDeploy([acct[1], courtAt, odd.billSeconds || 86400, odd.objectSeconds || 3600, odd.exitDelay || 604800]).slice(2));
  const to = made.contractAddress, call = (from, fn, args, value) => send(from, to, I.encodeFunctionData(fn, args), value);
  if (odd.program) await send(acct[0], courtAt, C.encodeFunctionData('bind', [to]));
  c.contract = to; c.fromBlock = Number(made.blockNumber);
  for (const r of c.routers) { r.pledge = ethers.id(c.promise + ' Sent only to ' + r.host + '. Receipts signed with ' + r.notaryKey); await call(acct[2 + r.id], 'pledge', [r.id, r.pledge, PRICE], BOND); }
  const w = { case: c, files: real.files, to, courtAt, call };
  w.chats = all.map(x => ({ id: x.provider, key: ethers.id(x.chat), tokens: real.tokens[x.chat], hash: ethers.keccak256(real.files[x.file]), person: ethers.getAddress(ethers.hexlify(ethers.randomBytes(20))) }));
  for (const x of w.chats) await call(acct[1], 'openFor', [x.key, x.person, x.id, HOLD], HOLD);
  w.bill = async (k, tokens, hash) => { await call(acct[2 + w.chats[k].id], 'bill', [w.chats[k].key, tokens || w.chats[k].tokens, hash || w.chats[k].hash]); c.chats.push(all[k]); };   // like the real show: a receipt is public from the bill on
  w.object = k => call(acct[1], 'object', [w.chats[k].key]);
  w.audit = () => tell(c, w.files);
  return w;
}
const later = async s => { await rpc('evm_increaseTime', [s]); await rpc('evm_mine'); };

(async () => {
  for (let p = PORT; p <= LAST; p++) if (!(await portFree(p))) throw new Error('port ' + p + ' is taken');
  if (!fs.existsSync(CHECKER)) throw new Error('the zkTLS program is not built (see zktls/README.md)');
  await startShow(); await startLiars();
  acct = await rpc('eth_accounts');

  console.log('1. A whole show, with Birch billing ten times too much');
  let a = await audit();
  holds(a, 'before any chat: holds', /exactly the program in chain\/src\/Meter\.sol/, /3 different keys/, /not yet +no money is held/, /not yet +no bills/);
  check((a.text.match(/ok +(Alder|Birch|Cedar) pledged this promise/g) || []).length === 3, 'all three pledges are worked out again and agree with the chain', a.text);
  const ann = phone('Ann'), ben = phone('Ben'), cho = phone('Cho');
  await Promise.all([say(ann, { t: 'ask', text: 'Is this lump on my neck serious?', provider: 2 }), say(ben, { t: 'ask', text: 'How do I ask for a raise?', provider: 2 }), say(cho, { t: 'ask', text: 'Draft a message to my landlord', provider: 1 })]);
  await host({ t: 'bots', n: 4 });
  await until(async () => { const t = await trip(); return t.receipts === 7; }, 40000, 'seven receipts');
  holds(await audit(), 'chats asked, nothing billed: holds', /7 chats, 0 bills/, /not yet +Birch has not billed/);
  await host({ t: 'next' });
  const during = await audit();                                                  // the bills are going out at this very moment
  holds(during, 'while the bills go out: holds');
  const billed = await until(async () => { const t = await trip(); return t.objections > 0 && !t.billing && t.providers.every(p => p.id === 2 || p.people.every(x => x.s === 'paid')) && t; }, 30000, 'the bills to be paid');
  const cheat = billed.providers[1];
  a = await audit();
  holds(a, 'bills in, honest ones paid: holds', /7 receipts of 7: signed by the router's own key/, /the checker refuses the same receipt for another label, another AI company and another router's key/, /ok +Alder was paid exactly tokens times price/, /ok +Cedar was paid exactly tokens times price/, /the money adds up to the last bit/, /not yet +no router was taken to court/);
  check((a.text.match(/caught: Birch billed \d+ tokens for trip-\w+, its own receipt shows \d+\. The app objected in time/g) || []).length === cheat.objected && cheat.objected >= 2, 'every padded bill is named, with both numbers', a.text);
  await host({ t: 'next' });
  holds(await audit(), 'in court: holds', /Birch was taken to court with \d objected chats/, /not yet +the court has not ruled on Birch/);
  const c = (await web('GET', '/api/state')).court;
  for (const p of [ann, ben, cho]) await say(p, { t: 'vote', id: c.id, option: 0 });
  await host({ t: 'next' });
  await until(async () => (await trip()).step === 'ruled', 15000, 'the ruling');
  a = await audit();
  holds(a, 'ruled "overcharged" and paid out: holds', /the court, and nobody else, ruled on Birch: "overcharged"/, /the ruling agrees with the receipts/, /half the deposit of Birch was burned: 0\.5 test ETH/, /got a share of the other half/, /the money reached the accounts/, /the money adds up to the last bit/);
  console.log('\n--- the audit of this show ---\n' + a.text + '--- end ---\n');

  console.log('2. Lies told by the show');
  const real = { case: await web('GET', '/api/case'), files: {}, tokens: {} };
  for (const f of new Set(real.case.routers.map(r => r.ca).concat(real.case.chats.map(x => x.file)))) real.files[f] = Buffer.from(await (await fetch(BASE + f)).arrayBuffer());
  fs.writeFileSync(path.join(tmp, 'ca'), real.files['/evidence/ca.der']);
  const verify = (file, x, r) => { fs.writeFileSync(path.join(tmp, 'r'), file); return execFileSync(CHECKER, ['verify', '--proof', path.join(tmp, 'r'), '--ca', path.join(tmp, 'ca'), '--notary-key', r.notaryKey, '--host', r.host, '--link', x], { encoding: 'utf8' }); };
  for (const x of real.case.chats) real.tokens[x.chat] = JSON.parse(/answer: +"usage":(\{.*\})/.exec(verify(real.files[x.file], x.chat, real.case.routers[x.provider - 1]))[1]).total_tokens;
  const other = change => { const w = { case: copy(real.case), files: Object.assign({}, real.files) }; change(w.case, w.files); return tell(w.case, w.files); };
  holds(await other(() => {}), 'the stand-in tells the truth: holds (so the stand-in itself is not what the auditor complains about)');
  const x0 = real.case.chats.find(x => x.provider === 1), x1 = real.case.chats.find(x => x.provider !== x0.provider), xs = real.case.chats.find(x => x !== x0 && x.provider === x0.provider), of = p => real.case.chats.filter(x => x.provider === p).length;
  const last = k => k.slice(0, -1) + (k.endsWith('0') ? '1' : '0');
  const lies = [];                                                               // all started now, four run at a time, and read in this order
  lies.push([other(k => { k.routers[0].notaryKey = last(k.routers[0].notaryKey); }), 'a wrong receipt key for Alder', 1 + of(1), /Alder: the promise, AI company or receipt key the show names is not what/, /signed by an unknown notary/]);
  lies.push([other(k => { const [p, , q] = k.routers; [p.notaryKey, q.notaryKey] = [q.notaryKey, p.notaryKey]; }), 'the keys of two routers swapped', 2 + of(1) + of(3), /Alder: the promise/, /Cedar: the promise/, /unknown notary/]);
  lies.push([other(k => { k.routers[1].host = 'cedar-ai.test'; }), 'another AI company for Birch', 2 + of(2), /Birch: the promise/, /the proof is for another server/, /nobody can say if the ruling on Birch is right/]);
  lies.push([other(k => { k.promise = k.promise.replace('cannot read', 'never read'); }), 'a changed promise', 3, /Alder: the promise/, /Birch: the promise/, /Cedar: the promise/]);
  lies.push([other(k => { k.routers[2].pledge = ethers.id('another'); }), 'another pledge than the one on the chain', 1, /Cedar: the show names another pledge/]);
  lies.push([other(k => { k.price = '0.000002'; }), 'another price', 3, /the show says 0\.000002 test ETH a token/]);
  lies.push([other(k => { k.hold = '0.01'; }), 'another sum held for a chat', 1, /the show says 0\.01 test ETH is held/]);
  lies.push([other(k => { k.routers.splice(1, 1); }), 'the cheating router left out of the list', 2 + of(2), /router 2 has a deposit on the chain, but the show does not name it/]);
  lies.push([other((k, f) => { f[x0.file] = f[x1.file]; }), 'the receipt of another router\'s chat', 2, /not the file the bill was made with/, /the zkTLS checker refuses its receipt: signed by an unknown notary/]);
  lies.push([other((k, f) => { f[x0.file] = f[xs.file]; }), 'the receipt of another chat of the same router', 2, /not the file the bill was made with/, /the zkTLS checker refuses its receipt: the body does not show exactly this label/]);
  for (const [where, spot] of [['in the first byte', () => 0], ['in the middle', l => l >> 1], ['near the end', l => l - 40]])
    lies.push([other((k, f) => { const b = Buffer.from(f[x0.file]); b[spot(b.length)] ^= 1; f[x0.file] = b; }), 'one bit of a receipt flipped ' + where, 2, /not the file the bill was made with/, /the zkTLS checker refuses its receipt/]);
  lies.push([other((k, f) => { delete f[x0.file]; }), 'a receipt file that is not there', 1, /its receipt cannot be downloaded/]);
  lies.push([other(k => { k.chats = k.chats.filter(x => x.chat !== x0.chat); }), 'a bill whose receipt the show does not mention', 1, /but the show gives no receipt for it/]);
  lies.push([other(k => { k.chats.find(x => x.chat === x0.chat).chat = last(x0.chat); }), 'a changed label', 2, /the chain has no bill for a chat with that label/, /but the show gives no receipt for it/]);
  lies.push([other(k => { k.chats.push(copy(x0)); }), 'one chat listed twice', 1, /twice/]);
  lies.push([other(k => { k.chats.find(x => x.chat === x0.chat).provider = x1.provider; }), 'a chat put on another router\'s list', 1, /the chain says/]);
  lies.push([other((k, f) => { f['/evidence/ca.der'] = f[x0.file]; }), 'a wrong file of certificate authorities', 1 + real.case.chats.length, /the zkTLS checker refuses its receipt/]);
  lies.push([other(k => { k.fromBlock += 6; }), 'the first part of the chain\'s record hidden', 1, /a part of the record is hidden/]);
  lies.push([other(k => { k.contract = acct[7]; }), 'an address without a contract', 1, /there is no contract/]);
  lies.push([other(k => { k.checker = '/usr/bin/true'; k.routers[0].notaryKey = last(k.routers[0].notaryKey); }), 'a checker program of the show\'s own choice (it is never run)', 1 + of(1), /signed by an unknown notary/]);
  for (const [a, ...what] of lies) catches(await a, ...what);

  console.log('3. Lies on the chain');
  // This one needs the clock of the chain for itself, because the others move it. Each of the others has a contract of its own, so they run side by side.
  await (async () => {
    const w = await world(real, { objectSeconds: 30 }); await w.bill(1, w.chats[1].tokens * 3);
    holds(await w.audit(), 'a padded bill while there is still time to object: "not yet"', /not yet +Birch billed \d+ tokens .* there is still time/);
    await later(31);
    catches(await w.audit(), 'a padded bill that nobody objected to in time', 1, /Birch billed \d+ tokens for trip-\w+, its own receipt shows \d+\. Nobody objected in time/);
    await w.call(acct[0], 'collect', [w.chats[1].key]);
    catches(await w.audit(), 'a padded bill that was paid', 1, /Birch billed \d+ .*Nobody objected, and it was paid/);
  })();
  await Promise.all([
    (async () => {
      const w = await world(real, { objectSeconds: 1 });
      for (const k of [0, 1, 2]) await w.bill(k);
      await later(2); for (const x of w.chats) await w.call(acct[0], 'collect', [x.key]);
      holds(await w.audit(), 'a new contract where everybody is honest: holds (so the lies below are the only thing wrong)', /3 receipts of 3/, /the money adds up/);
    })(),
    (async () => {
      const w = await world(real); await w.bill(0); await w.object(0); await w.call(acct[0], 'openCase', [1]);
      catches(await w.audit(), 'an objection against a fair bill', 1, /a wrong objection: trip-\w+ was billed fairly by Alder/);
      await w.call(acct[2], 'rule', [1, 1]);
      const a = await w.audit();
      catches(a, 'a court that says "overcharged" over a fair bill', 2, /a wrong objection/, /the ruling disagrees with the receipts: the court said "overcharged", but 0 of 1 objected bill/);
      check(/not yet +half the deposit of Alder/.test(a.text) && /not yet +1 objected chat of Alder still to be paid/.test(a.text) && /the money adds up/.test(a.text), 'ruled but not paid out: "not yet", and the money still adds up', a.text);
    })(),
    (async () => {
      const w = await world(real); await w.bill(2, w.chats[2].tokens + 1);
      await w.object(2); await w.call(acct[0], 'openCase', [3]); await w.call(acct[2], 'rule', [3, 2]);
      catches(await w.audit(), 'a court that lets a router go that billed one token too much', 1, /the ruling disagrees with the receipts: the court said "billed right", but 1 of 1 objected bill is above/);
    })(),
    (async () => {
      const w = await world(real); await w.bill(0, null, ethers.id('some other file'));
      catches(await w.audit(), 'a bill made with the fingerprint of another file', 1, /not the file the bill was made with/);
    })(),
    (async () => {
      const w = await world(real, { keys: r => { r[2].notaryKey = r[1].notaryKey; } });
      catches(await w.audit(), 'two routers that pledged one and the same receipt key', 1, /two routers share one receipt key/);
    })(),
    (async () => {
      const w = await world(real, { court: acct[4] });
      catches(await w.audit(), 'a router that is its own court', 1, /two of these share one account/);
    })(),
    (async () => {
      // The burn goes to an address nobody controls. This contract looks the same from outside, but "burns" to another address.
      const cheap = METER.bytecode.split('61dead').join('61beef');
      check(cheap !== METER.bytecode, 'made a contract that burns to another address');
      const w = await world(real, { bytecode: cheap });
      catches(await w.audit(), 'another program in place of the contract', 1, /is not the pay-on-receipt contract/);
    })(),
    (async () => {
      const w = await world(real); await rpc('anvil_setBalance', [w.to, ethers.toQuantity(BOND)]);
      catches(await w.audit(), 'money missing from the contract', 1, /the money does not add up/);
    })(),
    (async () => {
      const w = await world(real, { exitDelay: 1 }); await w.bill(1, 500); await w.object(1); await w.call(acct[0], 'openCase', [2]); await later(5); await w.call(acct[0], 'lapse', [2]);
      const a = await w.audit();
      catches(a, 'a court that stays silent over a padded bill', 1, /the ruling disagrees with the receipts/);
      check(/the court gave no answer on Birch in time/.test(a.text), 'and the auditor says that the court was silent', a.text);
    })(),
    (async () => {
      // With Kleros the court is a program. Its path without an appeal can be played here without the internet.
      const w = await world(real, { program: true }); await w.bill(1, 500); await w.object(1); await w.call(acct[0], 'openCase', [2]);
      await send(acct[2], w.courtAt, C.encodeFunctionData('roomRules', [2, 1]));
      holds(await w.audit(), 'the court is a program and the room has voted: holds', /the court is the program in chain\/src\/TripCourt\.sol/, /The room said "overcharged", and this can still be appealed/);
      await later(3); await send(acct[0], w.courtAt, C.encodeFunctionData('execute', [2])); await w.call(acct[0], 'pay', [2, 0, 10]);
      holds(await w.audit(), 'the court program ruled and people were paid: holds', /the court program ruled on Birch: "overcharged", as the room voted, nobody appealed/, /the ruling agrees with the receipts/);
    })(),
    (async () => {
      // A receipt that shows more than it should: a real one, made over the show's own tunnel and notary, but with the AI's words left open.
      const label = 'trip-openreceipt00001', alder = real.case.routers[0], f = s => path.join(tmp, s);
      fs.writeFileSync(f('body'), JSON.stringify({ model: 'alder-1', user: label, messages: [{ role: 'user', content: 'Hello?' }] }));
      await new Promise((ok, bad) => { const p = spawn(CHECKER, ['prove', '--notary', HOST + ':' + (PORT + 9), '--server', HOST + ':' + (PORT + 2), '--host', alder.host, '--path', '/chat/completions', '--ca', f('ca'), '--body', f('body'), '--link', label, '--show-answer', 'choices', '--out', f('open')], { stdio: 'ignore', timeout: 20000 }); p.on('error', bad); p.on('exit', code => code ? bad(new Error('no open receipt could be made')) : ok()); });
      const open = fs.readFileSync(f('open'));
      check(/"choices":/.test(verify(open, label, alder)), 'made a receipt that shows the words of the AI, and the zkTLS checker itself accepts it');
      const wide = { case: copy(real.case), files: Object.assign({}, real.files, { '/evidence/open': open }), tokens: Object.assign({}, real.tokens, { [label]: 20 }) };
      wide.case.chats.unshift({ chat: label, provider: 1, file: '/evidence/open' });
      const w = await world(wide); await w.bill(0);
      catches(await tell(Object.assign({}, w.case, { chats: [] }), w.files), 'a bill with no public receipt at all', 1, /gives no receipt for it/);
      catches(await w.audit(), 'a receipt that shows words of the answer', 1, /its receipt is not a clean one/);
    })(),
  ]);
  await stopShow();

  console.log('4. A show where nobody votes');
  await startShow();
  await host({ t: 'bots', n: 6 }); await host({ t: 'next' });
  await until(async () => { const t = await trip(); return t.objections >= 2 && !t.billing; }, 30000, 'the objections');
  await host({ t: 'next' }); await host({ t: 'next' });
  await until(async () => (await trip()).step === 'ruled', 20000, 'the ruling');
  await until(async () => (await trip()).providers.every(p => p.people.every(x => ['paid', 'lost'].includes(x.s))), 20000, 'the last payments');
  a = await audit();
  catches(a, 'a cheater that goes free because nobody voted', 1, /the ruling disagrees with the receipts: the court said "billed right", but 2 of 2 objected bills are above the receipt/);
  check(/Birch got all the money held for 2 objected chats, and keeps its deposit/.test(a.text) && /the money adds up/.test(a.text), 'and it says who got the money', a.text);
  await host({ t: 'reset' }); await until(async () => (await trip()).ready, 10000, 'a fresh show');
  holds(await audit(), 'the next show on the same chain starts clean: holds', /not yet +no money is held/);
  await stopShow();

  console.log('5. A show without receipts');
  await startShow({ ZKTLS: '0' });
  await host({ t: 'bots', n: 3 }); await host({ t: 'next' }); await sleep(500);
  holds(await audit(), 'no receipts, so no bills: holds', /this show runs without receipts, so no router can bill/, /3 chats, 0 bills/);
})().catch(e => { failed++; n++; console.log('  FAIL  the test stopped: ' + (e.stack || e)); }).finally(async () => {
  for (const p of auditors) p.kill('SIGKILL');
  for (const l of liars) if (l.server) { l.server.closeAllConnections(); l.server.close(); }
  await stopShow(); fs.rmSync(tmp, { recursive: true, force: true });
  const left = [];
  for (let p = PORT; p <= LAST; p++) for (let i = 0; !(await portFree(p)); i++) { if (i > 20) { left.push(p); break; } await sleep(100); }
  check(!left.length, 'nothing is left running on the ports ' + PORT + ' to ' + LAST, left);
  console.log('\n' + caught + ' lies caught\n' + (failed ? 'FAILED: ' + failed + ' of ' + n + ' checks' : 'ALL ' + n + ' CHECKS PASSED'));
  process.exit(failed ? 1 : 0);
});
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { for (const p of auditors) p.kill('SIGKILL'); if (child) child.kill('SIGTERM'); setTimeout(() => process.exit(1), 800); });
