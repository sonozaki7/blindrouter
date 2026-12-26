// kleros-play.mjs: ONE command that plays a whole Trip show where the Kleros ruling decides what happens to the deposit.
//
//   node kleros-play.mjs                  the room says "overcharged", the router appeals, the Kleros jury agrees: the people who were overcharged are paid from the deposit
//   RULING=2 node kleros-play.mjs         the Kleros jury overturns the room: the router keeps its deposit and gets the money held for those chats
//   ROOM=2 node kleros-play.mjs           the room says "billed right", the people appeal, the Kleros jury overturns it: they are paid
//   RULING=0 node kleros-play.mjs         the jury refuses to decide: the room's answer stands (stand-in jury only)
//   JURY=standin node kleros-play.mjs     faster: we act as the Kleros court program and deliver the ruling (local only)
//   WATCH=1 node kleros-play.mjs          to see it yourself: Trip stays up at http://127.0.0.1:41180 with Kleros as the second look.
//                                         Play the show in the browser; after the room's vote, type the jury's answer here (1, 2 or 0).
//
// By default the jury is the real route: the real Kleros court program draws a juror at random, the juror votes, and the
// court program carries out its own ruling by calling Trip's court contract. What is not real: it is a local copy of the
// test network (the tool `anvil`), the juror is our own test account, and the clock is moved past the waiting times
// (12 hours on the real test network, see KLEROS.md). Nothing here touches a real network, real money or a key.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { ARBITRUM_SEPOLIA as NET, httpRpc, makeCourt } from './kleros-kit.mts';

const { ethers } = createRequire(import.meta.url)('ethers');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const art = n => new ethers.Interface(JSON.parse(readFileSync(path.join(HERE, 'chain', n + '.json'), 'utf8')).abi);
const M = art('Meter'), C = art('TripCourt');
const PORT = Number(process.env.PORT || 41180), CHAIN_PORT = PORT + 1;      // this play's own block, 41180 to 41191. The normal show takes 41160 to 41171, so 41170 (used before) is no longer free
const RPC_URL = 'http://127.0.0.1:' + CHAIN_PORT;
const WANT = [0, 1, 2].includes(Number(process.env.RULING)) ? Number(process.env.RULING) : 1;   // what the Kleros jury answers
const ROOM = Number(process.env.ROOM) === 2 ? 2 : 1;                                             // what the room answers first
const WATCH = process.env.WATCH === '1';
const REAL = process.env.JURY !== 'standin' && WANT !== 0;
const OPTIONS = ['Overcharged', 'Billed right'];
const HOLD = ethers.parseEther('0.001'), PRICE = ethers.parseEther('0.000001'), OBJECTED = 3;   // held for one chat, per token, and the contract's number for an objected bill
const BURN = '0x000000000000000000000000000000000000dEaD';                                        // money sent here is gone for good
const rpc = httpRpc(RPC_URL);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const t0 = Date.now();
const secs = () => ((Date.now() - t0) / 1000).toFixed(1) + ' s';
let trip = null, tripOut = '', tripErr = '', failed = 0, count = 0, done = false, meter = null, program = null;

const check = (ok, what, extra) => { count++; console.log((ok ? 'PASS  ' : 'FAIL  ') + what + (ok || extra === undefined ? '' : '   -> ' + JSON.stringify(extra, (k, v) => (typeof v === 'bigint' ? String(v) : v)))); if (!ok) failed++; };
const say = text => console.log('\n== ' + text + '  (' + secs() + ')');
const listening = port => new Promise(resolve => { const c = net.connect(port, '127.0.0.1'); c.on('connect', () => { c.destroy(); resolve(true); }); c.on('error', () => resolve(false)); });
const web = async (method, p, body) => { const r = await fetch('http://127.0.0.1:' + PORT + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return r.json().catch(() => ({})); };
const host = t => web('POST', '/api/host', { t });
const state = async () => (await web('GET', '/api/state'));
const phone = name => ({ name, key: 'kleros-play-' + name + '-' + Math.random().toString(36).slice(2) });
const tell = (ph, msg) => web('POST', '/api/msg', { key: ph.key, name: ph.name, msg });
const me = async ph => ((await tell(ph)).you || {}).mine || {};
async function until(fn, ms) { const end = Date.now() + ms; for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() > end) return null; await sleep(150); } }
const balance = async a => BigInt(await rpc('eth_getBalance', [a, 'latest']));
const read = async (I, to, fn, args) => I.decodeFunctionResult(fn, await rpc('eth_call', [{ to, data: I.encodeFunctionData(fn, args || []) }, 'latest']));
const refused = async (from, I, to, fn, args) => rpc('eth_call', [{ from, to, data: I.encodeFunctionData(fn, args) }, 'latest']).then(() => false, () => true);   // a dry run: nothing is written
const ETH = n => ethers.parseEther(String(n));

async function stopAll() {
  if (done) return;
  done = true;
  if (trip) trip.kill();          // Trip stops its own chain with it
  const closed = await until(async () => !(await listening(CHAIN_PORT)) && !(await listening(PORT)), 8000);
  console.log(closed ? 'Stopped: Trip and its local chain are closed again.' : 'WARNING: something still answers on port ' + PORT + ' or ' + CHAIN_PORT + '. Look with: lsof -nP -iTCP:' + CHAIN_PORT + ' -sTCP:LISTEN');
}
async function end(code) {
  await stopAll();
  console.log('\n' + (WATCH && !failed ? 'Watch mode ended.' : code ? 'KLEROS PATH FAILED: ' + failed + ' of ' + count + ' steps' : 'ALL ' + count + ' STEPS PASS: the Kleros ruling decided the deposit') + '   (' + secs() + ', load ' + os.loadavg()[0].toFixed(0) + ')');
  process.exit(code);
}
process.on('SIGINT', () => end(1));
process.on('SIGTERM', () => end(1));
const LIMIT = REAL ? 420 : 170;
if (!WATCH) setTimeout(() => { console.log('FAIL  not finished after ' + LIMIT + ' seconds: giving up'); failed++; end(1); }, LIMIT * 1000).unref();

// The jury. Real route: ./kleros-jury.sh (stake, random draw, vote, the court carries out its own ruling).
// Stand-in, local only: act as the Kleros court program and deliver the ruling the way it does after a vote.
function realJury(id, answer) {
  const jury = spawnSync('bash', [path.join(HERE, 'kleros-jury.sh'), String(id), String(answer)], { encoding: 'utf8', timeout: 300000, env: Object.assign({}, process.env, { KLEROS_RPC: RPC_URL }) });
  console.log(String(jury.stdout || '').trim().split('\n').map(l => '      ' + l).join('\n'));
  return { ok: jury.status === 0, err: String(jury.stderr || '').slice(-400) };
}
async function standIn(id, answer) {
  await rpc('anvil_impersonateAccount', [NET.core]);
  await rpc('anvil_setBalance', [NET.core, '0x' + ((await balance(NET.core)) + 10n ** 17n).toString(16)]);   // gas money for the stand-in
  const hash = await rpc('eth_sendTransaction', [{ from: NET.core, to: program, data: C.encodeFunctionData('rule', [BigInt(id), answer]) }]);
  const mined = await until(async () => rpc('eth_getTransactionReceipt', [hash]), 30000);
  await rpc('anvil_stopImpersonatingAccount', [NET.core]);
  return !!mined && mined.status === '0x1';
}
// WATCH=1: a person plays the show in the browser and types the jury's answer here.
async function watch() {
  const ruled = new Set(), told = new Set();
  const waiting = async () => { const k = ((await state()).trip || {}).kleros; return k && !ruled.has(k.case) && k.ruling === null ? k : null; };
  const announce = setInterval(async () => { const k = await waiting().catch(() => null); if (k && !told.has(k.case)) { told.add(k.case);
    console.log('\nKleros case ' + k.case + ' is open on the local copy (court ' + k.court + '). The room said "' + OPTIONS[k.room - 1] + '"; ' + k.by + ' appealed.\nType the jury\'s answer and press Enter:  1 = overcharged (pay the deposit out)   2 = billed right (the deposit stays)   0 = the jury refuses (the room\'s answer stands)'); } }, 400);
  console.log('\nTrip runs at http://127.0.0.1:' + PORT + ' (big screen) with Kleros as the second look. A phone in a second tab: http://127.0.0.1:' + PORT + '/p?as=Ann');
  console.log('Play the show: P = pretend phones, Space = next step. After the room\'s vote, Space sends the appeal to Kleros (about 15 seconds).');
  console.log('Then type 1, 2 or 0 here' + (REAL ? ' (1 and 2 take the real jury route, about 20 seconds)' : '') + '. q or Ctrl+C stops everything.');
  for await (const raw of readline.createInterface({ input: process.stdin })) {
    const line = raw.trim().toLowerCase();
    if (line === 'q') break;
    if (!['0', '1', '2'].includes(line)) { console.log('Type 1, 2 or 0 and press Enter (q stops everything).'); continue; }
    const k = await waiting().catch(() => null);
    if (!k) { console.log('No case is waiting. Play the show until the room has voted, press Space, and wait for the line "Kleros case ... is open".'); continue; }
    ruled.add(k.case); program = k.program;
    try {
      if (process.env.JURY !== 'standin' && line !== '0') { const j = realJury(k.case, line); if (!j.ok) throw new Error(j.err); }
      else if (!(await standIn(k.case, Number(line)))) throw new Error('the ruling was not accepted by the chain');
      console.log('The jury ruled on case ' + k.case + ': answer ' + line + '. Look at the big screen.');
    } catch (e) { ruled.delete(k.case); console.log('That did not work: ' + ((e && e.message) || e)); }
  }
  clearInterval(announce);
}

try {
  say('1. Trip with COURT=./kleros-court.mjs on a local copy of the Kleros test network');
  if ((await listening(PORT)) || (await listening(CHAIN_PORT))) { console.log('FAIL  something already listens on port ' + PORT + ' or ' + CHAIN_PORT + '. I did not start it, so I leave it alone and stop here. (An old run? Look with: lsof -nP -iTCP:' + CHAIN_PORT + ' -sTCP:LISTEN)'); process.exit(1); }
  trip = spawn(process.execPath, [path.join(HERE, 'server.js')], { cwd: HERE, stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { PORT: String(PORT), CHAIN_PORT: String(CHAIN_PORT), HOST: '127.0.0.1', COURT: path.join(HERE, 'kleros-court.mjs'),
      CHEAT: WATCH ? (process.env.CHEAT || '') : 'Cedar', KEEPER: '', JURY_SECONDS: '0', REAL: '', DEEPSEEK_API_KEY: '', ZKTLS: '', NAME: '', BILL_SECONDS: '', OBJECT_SECONDS: '',
      PATH: path.join(os.homedir(), '.foundry', 'bin') + path.delimiter + process.env.PATH }) });
  let gone = false;
  trip.stdout.on('data', c => { tripOut += c; }); trip.stderr.on('data', c => { tripOut += c; tripErr += c; });
  trip.on('exit', () => { gone = true; });
  const ready = await until(async () => { if (gone) return 'gone'; const s = await state(); return s.trip && s.trip.ready ? s : null; }, 90000);
  if (!ready || ready === 'gone') { console.log('FAIL  Trip did not start (it needs the internet once, to copy the test network). What it printed:\n' + tripOut); failed++; await end(1); }
  const chain = Number(BigInt(await rpc('eth_chainId')));
  check(/^anvil/i.test(String(await rpc('web3_clientVersion'))) && chain === NET.chainId, 'the chain is a local `anvil` copy of the Kleros test network (Arbitrum Sepolia, chain ' + NET.chainId + '), not a real network', chain);
  check(ready.trip.secondLook === 'kleros-court.mjs', 'Trip says its second look is the court in kleros-court.mjs', ready.trip.secondLook);
  const acct = await rpc('eth_accounts');
  const info = await rpc('anvil_nodeInfo');                                             // with KLEROS_COPY the chain is loaded from a saved file and has no fork: then the copy ends at the file's last block
  const copiedAt = BigInt(info.forkConfig && info.forkConfig.forkBlockNumber != null ? info.forkConfig.forkBlockNumber : JSON.parse(readFileSync(process.env.KLEROS_COPY, 'utf8')).best_block_number);   // everything after this block happened on this laptop only
  meter = ready.trip.contract;
  program = (await read(M, meter, 'court'))[0];
  const kOf = (await read(C, program, 'kleros'))[0], roomOf = (await read(C, program, 'room'))[0];
  check((await rpc('eth_getCode', [program, 'latest'])).length > 10 && kOf.toLowerCase() === NET.core.toLowerCase() && roomOf.toLowerCase() === acct[2].toLowerCase(),
    'Trip\'s only court is a program (' + program.slice(0, 8) + '…) that takes final answers from the Kleros court program ' + NET.core.slice(0, 8) + '…', [kOf, roomOf]);
  if (WATCH) { await watch(); await end(failed ? 1 : 0); }

  say('2. The show: three phones ask, every router bills, Cedar bills ten times too much and the app objects');
  const ann = phone('Ann'), ben = phone('Ben'), dee = phone('Dee');
  await tell(ann, { t: 'ask', text: 'My salary is 90k, is that low?', provider: 3 });
  await tell(ben, { t: 'ask', text: 'How do I ask for a raise?', provider: 1 });
  await tell(dee, { t: 'ask', text: 'Draft a message to my landlord', provider: 3 });
  let s = await until(async () => { const x = await state(); return x.trip.receipts === 3 && x.trip.tabs === 3 ? x : null; }, 60000);
  check(!!s, 'three chats are answered, each with a receipt signed by its router, and money is held for each on the chain');
  await host('next');
  s = await until(async () => { const x = await state(); return x.trip.step === 'bills' && !x.trip.billing ? x : null; }, 60000);
  check(!!s && s.trip.cheater === 3 && s.trip.objections === 2 && s.trip.providers[2].objected === 2, 'three bills are in, and both bills of Cedar were objected to', s && s.trip.providers);
  const chats = { ann: (await me(ann)).chat, ben: (await me(ben)).chat, dee: (await me(dee)).chat };
  const files = (await web('GET', '/api/case')).chats, tabs = {};
  let filesFit = true;
  for (const [who, c] of Object.entries(chats)) {
    tabs[who] = await read(M, meter, 'tabs', [ethers.id(c.label)]);
    const f = files.find(x => x.chat === c.label), bytes = f && new Uint8Array(await (await fetch('http://127.0.0.1:' + PORT + f.file)).arrayBuffer());
    if (!bytes || ethers.keccak256(bytes) !== tabs[who].receipt) filesFit = false;
  }
  check(filesFit, 'each bill on the chain names the fingerprint of its public receipt file (the three files were fetched and compared)');
  const ten = c => BigInt(Math.min(Number(HOLD / PRICE), c.tokens * 10));
  check(tabs.ann.tokens === ten(chats.ann) && tabs.dee.tokens === ten(chats.dee) && tabs.ben.tokens === BigInt(chats.ben.tokens) && Number(tabs.ann.state) === OBJECTED && Number(tabs.dee.state) === OBJECTED,
    'on the chain: Cedar billed ' + tabs.ann.tokens + ' and ' + tabs.dee.tokens + ' tokens (receipts: ' + chats.ann.tokens + ' and ' + chats.dee.tokens + '), Alder billed ' + tabs.ben.tokens + ' (receipt: ' + chats.ben.tokens + ')', tabs);
  const victims = [...(await read(M, meter, 'objectorsOf', [3]))[0]];
  check(victims.length === 2 && victims.includes(tabs.ann.person) && victims.includes(tabs.dee.person) && (await balance(victims[0])) === 0n && (await balance(victims[1])) === 0n, 'the contract lists the payout addresses of Ann and Dee, both still empty', victims);
  const burnedBefore = await balance(BURN);

  say('3. First look: the room votes "' + OPTIONS[ROOM - 1] + '"');
  await host('next');
  s = await state();
  check(s.trip.step === 'court' && s.court && s.court.open, 'the case is open and the room is the jury', s.trip.note);
  for (const [ph, vote] of ROOM === 1 ? [[ann, 0], [dee, 0], [ben, 1]] : [[ann, 0], [dee, 1], [ben, 1]]) await tell(ph, { t: 'vote', id: s.court.id, option: vote });
  check(await refused(acct[2], M, meter, 'rule', [3, 1]), 'the server\'s own account can no longer rule: the contract would refuse it (dry run)');
  await host('next');
  s = await until(async () => { const x = await state(); return x.trip.kleros ? x : null; }, 60000);
  if (!s) { console.log('FAIL  no appeal reached Kleros. What Trip printed:\n' + tripOut + '\n' + JSON.stringify((await state()).trip.note)); failed++; await end(1); }
  const k = s.trip.kleros, appellant = ROOM === 1 ? acct[5] : acct[0];
  let look = await read(C, program, 'cases', [3]);
  check(Number(look.roomRuling) === ROOM && look.appealed && !look.done, 'the room\'s answer is written on the chain and has moved no money', look.roomRuling);
  check(k.room === ROOM && look.appellant.toLowerCase() === appellant.toLowerCase(), 'the losing side appealed and paid the jury fee: ' + k.by, look.appellant);

  say('4. Second look: the case on the real Kleros court program (local copy)');
  const court = makeCourt({ rpc, from: acct[8], courtId: k.court, jurors: 1 });
  const st = await court.status(k.case);
  check(/^\d+$/.test(k.case) && st.arbitrable.toLowerCase() === program.toLowerCase() && st.period === 'evidence' && !st.ruled, 'the Kleros court itself lists it as case ' + k.case + ' (court ' + st.court + ', stage: ' + st.period + ')', st);
  const since = '0x' + (copiedAt + 1n).toString(16);
  const logs = await rpc('eth_getLogs', [{ fromBlock: since, toBlock: 'latest' }]);
  const hex = text => Buffer.from(text).toString('hex');
  const onChain = text => logs.some(l => l.data.includes(hex(text)));
  const missing = list => list.filter(text => !onChain(text));
  const qa = missing(['Did Cedar bill more than its own receipts show?', OPTIONS[0], OPTIONS[1]]);
  check(!qa.length, 'the question and both answers stand on the chain, word for word', qa);
  // The first bill that was objected to is the example. Which of the two that is depends on whose chat was asked first: Ann's.
  const facts = missing([ready.trip.promise, '2 bills of Cedar were objected to', 'Example: billed ' + tabs.ann.tokens + ' tokens, the receipt shows ' + chats.ann.tokens + '.',
    'In all: billed ' + (tabs.ann.tokens + tabs.dee.tokens) + ', receipts show ' + (chats.ann.tokens + chats.dee.tokens) + '.', 'signed by Cedar\'s own key', 'a public file that anybody can check', 'Nobody was shown a chat.',
    ready.trip.defence, 'First look: a room of 3 voted ' + (ROOM === 1 ? 2 : 1) + ' for']);
  check(!facts.length, 'the evidence on the chain holds the promise, the numbers of both bills, who signed the receipts, the defence and the room\'s vote', facts);
  const outcome = missing(['half is burned, half is split between the 2 objected chats, and the money held for them goes back', 'answer 2 leaves the deposit with Cedar and gives it the money held for those chats']);
  check(!outcome.length, 'and what each answer does to the deposit and to the held money', outcome);
  const sent = [];                                                    // everything written to the chain on this laptop: every transaction and every log
  for (let b = copiedAt + 1n, last = BigInt(await rpc('eth_blockNumber')); b <= last; b++) sent.push(...(await rpc('eth_getBlockByNumber', ['0x' + b.toString(16), true])).transactions.map(x => x.input));
  const leaked = ['salary', '90k, is', 'for a raise', 'landlord', chats.ann.answer, chats.ben.answer, chats.dee.answer].filter(text => onChain(text) || sent.some(d => d.includes(hex(text))));
  check(sent.length > 10 && sent.some(d => d.includes(hex(OPTIONS[0]))) && !leaked.length, 'no word of any chat or answer is on the chain (' + sent.length + ' transactions searched): the Kleros jurors judge without seeing a chat', leaked);
  const paidBen = await until(async () => { const c = (await me(ben)).chat; return c.state === 'paid' ? c : null; }, 60000);
  const collected = async who => (await rpc('eth_getLogs', [{ address: meter, topics: [M.getEvent('Collected').topicHash, ethers.id(chats[who].label)], fromBlock: since, toBlock: 'latest' }]))[0];
  const gained = async (account, log) => { const n = BigInt(log.blockNumber), at = b => rpc('eth_getBalance', [account, '0x' + b.toString(16)]).then(BigInt); return (await at(n)) - (await at(n - 1n)); };   // what one transaction brought an account
  const fee = BigInt(chats.ben.tokens) * PRICE, feeLog = await collected('ben');
  check(!!paidBen && !!feeLog && (await gained(acct[3], feeLog)) === fee && (await read(M, meter, 'balance', [tabs.ben.person]))[0] === HOLD - fee,
    'meanwhile the honest router Alder was paid exactly its receipt: ' + chats.ben.tokens + ' tokens = ' + ethers.formatEther(fee) + ' test ETH; the rest of the held money is Ben\'s again', paidBen);
  const cedar = await read(M, meter, 'providers', [3]);
  s = await state();
  check(s.trip.step === 'court' && s.trip.ruling === null && Number(cedar.status) === 2 && cedar.bond === ETH(1) && (await balance(meter)) === ETH(3) + 2n * HOLD + (HOLD - fee) && (await balance(victims[0])) === 0n,
    'no ruling yet: the deposit and the held money are locked in the contract and Trip waits', [s.trip.step, cedar.status, await balance(meter)]);
  check((await refused(acct[2], C, program, 'rule', [BigInt(k.case), 1])) && (await refused(acct[2], C, program, 'execute', [3])) && (await refused(acct[2], C, program, 'roomRules', [3, 1])),
    'nobody but Kleros can decide it now: the court contract refuses the server, a second room vote, and "carry out the room\'s answer" (dry runs)');

  say('5. The Kleros jury rules: ' + (WANT ? 'answer ' + WANT + ', "' + OPTIONS[WANT - 1] + '"' : 'answer 0, it refuses to decide') + (REAL ? '  (the real court program draws a juror who votes; our own test juror; local clock moved)' : '  (stand-in jury, local only)'));
  if (REAL) {
    const j = realJury(k.case, WANT);
    check(j.ok, 'a juror staked, was drawn by the court at random, voted, and the court carried out its own ruling', j.err);
    const after = await court.status(k.case);
    check(after.period === 'execution' && after.ruled, 'the Kleros court lists case ' + k.case + ' as ruled (stage: ' + after.period + ')', after);
  } else check(await standIn(k.case, WANT), 'the ruling was delivered to Trip\'s court contract, the way the Kleros court program delivers it');

  say('6. The ruling decides the deposit');
  const final = WANT || ROOM;
  s = await until(async () => { const x = await state(); return x.trip.step === 'ruled' ? x : null; }, 60000);
  look = await read(C, program, 'cases', [3]);
  check(look.done && Number(look.klerosRuling) === WANT && Number(look.finalRuling) === final, 'the court contract holds Kleros\' answer (' + WANT + ') and told Trip: ' + OPTIONS[final - 1] + (WANT ? '' : ' (the room\'s answer stands)'), [look.klerosRuling, look.finalRuling]);
  const ruledLog = (await rpc('eth_getLogs', [{ address: meter, topics: [M.getEvent('Ruled').topicHash], fromBlock: '0x' + (copiedAt + 1n).toString(16), toBlock: 'latest' }]))[0];
  const tx = ruledLog ? await rpc('eth_getTransactionByHash', [ruledLog.transactionHash]) : {};
  const ours = acct.slice(0, 6).map(a => a.toLowerCase());
  if (REAL) check(String(tx.to).toLowerCase() === NET.core.toLowerCase() && !ours.includes(String(tx.from).toLowerCase()),
    'the transaction that made Trip rule was a call to the Kleros court program ("carry out the ruling"), sent by none of Trip\'s own accounts', [tx.from, tx.to]);
  else check(String(tx.from).toLowerCase() === NET.core.toLowerCase(), 'the transaction that made Trip rule came from the Kleros court program\'s address (played by us: stand-in)', [tx.from, tx.to]);
  const after = await read(M, meter, 'providers', [3]);
  const got = [await balance(victims[0]), await balance(victims[1])], burned = (await balance(BURN)) - burnedBefore, inside = await balance(meter);
  const [a, b, d] = [(await me(ann)).chat, (await me(ben)).chat, (await me(dee)).chat];
  if (final === 1) {
    check(got[0] === ETH('0.25') + HOLD && got[1] === ETH('0.25') + HOLD && burned === ETH('0.5') && after.bond === 0n && Number(after.status) === 3 && inside === ETH(2) + (HOLD - fee),
      'on the chain: Cedar lost its deposit of 1 test ETH: 0.25 to each of the two people it overcharged, plus their held 0.001, and half is burned', [got, burned, after.status, inside]);
    check(!!s && s.trip.ruling === 1 && s.trip.each === '0.251' && s.trip.paidTo === 2 && s.trip.burned === '0.5' && s.trip.kleros.ruling === WANT, 'the big screen: Cedar pays back the people it overcharged, 0.251 test ETH each to 2 people', s && s.trip);
    check(a.state === 'refunded' && a.won === '0.251' && d.state === 'refunded' && d.won === '0.251' && b.state === 'paid' && b.won === null, 'Ann\'s and Dee\'s phones show +0.251 test ETH; Ben (asked through Alder) shows his fair bill', [a, b, d]);
  } else {
    const wins = [await collected('ann'), await collected('dee')];
    check(got[0] === 0n && got[1] === 0n && burned === 0n && after.bond === ETH(1) && Number(after.status) === 1 && inside === ETH(3) + (HOLD - fee), 'on the chain: Cedar keeps its deposit of 1 test ETH, nobody was paid out and nothing was burned', [got, burned, after.status, inside]);
    check(!!wins[0] && !!wins[1] && (await gained(acct[5], wins[0])) === HOLD && (await gained(acct[5], wins[1])) === HOLD, 'and Cedar got the money held for the two chats, 0.001 test ETH each: a wrong objection is not free');
    check(!!s && s.trip.ruling === 2 && s.trip.each === null && s.trip.paidTo === 0 && s.trip.providers[2].status === 'cleared' && s.trip.kleros.ruling === WANT, 'the big screen: not proven, Cedar keeps its deposit', s && s.trip);
    check(a.state === 'lost' && a.won === null && d.state === 'lost' && d.won === null && b.state === 'paid', 'Ann\'s and Dee\'s phones show no payout; Ben shows his fair bill', [a, b, d]);
  }
  const a1 = (await read(M, meter, 'providers', [1])).bond, a2 = (await read(M, meter, 'providers', [2])).bond;
  check(a1 === ETH(1) && a2 === ETH(1), 'the two other routers still hold their full deposits');
  check(!tripErr.trim(), 'Trip printed no error', tripErr.slice(-600));
  await end(failed ? 1 : 0);
} catch (e) {
  console.log('FAIL  the play itself broke: ' + ((e && e.stack) || e));
  if (tripOut) console.log('What Trip printed:\n' + tripOut);
  failed++;
  await end(1);
}
