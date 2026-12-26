// kleros-play.mjs: ONE command that plays a whole Trip show where the Kleros ruling decides what happens to the deposit.
//
//   node kleros-play.mjs                  the room says "broke", the router appeals, the Kleros jury agrees: the deposit goes to the people who were read
//   RULING=2 node kleros-play.mjs         the Kleros jury overturns the room: the deposit stays with the router
//   ROOM=2 node kleros-play.mjs           the room says "kept", the people appeal, the Kleros jury overturns it: they are paid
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
import { ARBITRUM_SEPOLIA as NET, httpRpc, makeCourt } from '../B05/kleros.ts';

const { ethers } = createRequire(import.meta.url)('ethers');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const art = n => new ethers.Interface(JSON.parse(readFileSync(path.join(HERE, 'chain', n + '.json'), 'utf8')).abi);
const T = art('Trip'), C = art('TripCourt');
const PORT = Number(process.env.PORT || 41180), CHAIN_PORT = PORT + 1;      // this play's own block, 41180 to 41191. The normal show takes 41160 to 41171, so 41170 (used before) is no longer free
const RPC_URL = 'http://127.0.0.1:' + CHAIN_PORT;
const WANT = [0, 1, 2].includes(Number(process.env.RULING)) ? Number(process.env.RULING) : 1;   // what the Kleros jury answers
const ROOM = Number(process.env.ROOM) === 2 ? 2 : 1;                                             // what the room answers first
const WATCH = process.env.WATCH === '1';
const REAL = process.env.JURY !== 'standin' && WANT !== 0;
const OPTIONS = ['Broke its promise', 'Kept its promise'];
const rpc = httpRpc(RPC_URL);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const t0 = Date.now();
const secs = () => ((Date.now() - t0) / 1000).toFixed(1) + ' s';
let trip = null, tripOut = '', failed = 0, count = 0, done = false, tripAddr = null, program = null;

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
    console.log('\nKleros case ' + k.case + ' is open on the local copy (court ' + k.court + '). The room said "' + OPTIONS[k.room - 1] + '"; ' + k.by + ' appealed.\nType the jury\'s answer and press Enter:  1 = broke its promise (pay the deposit out)   2 = kept its promise (the deposit stays)   0 = the jury refuses (the room\'s answer stands)'); } }, 400);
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
      KEEPER: WATCH ? (process.env.KEEPER || '') : 'Cedar', PHONE_PROOF_MS: WATCH ? (process.env.PHONE_PROOF_MS || '12000') : '1000', JURY_SECONDS: '0',
      PATH: path.join(os.homedir(), '.foundry', 'bin') + path.delimiter + process.env.PATH }) });
  let gone = false;
  trip.stdout.on('data', c => { tripOut += c; }); trip.stderr.on('data', c => { tripOut += c; });
  trip.on('exit', () => { gone = true; });
  const ready = await until(async () => { if (gone) return 'gone'; const s = await state(); return s.trip && s.trip.ready ? s : null; }, 90000);
  if (!ready || ready === 'gone') { console.log('FAIL  Trip did not start (it needs the internet once, to copy the test network). What it printed:\n' + tripOut); failed++; await end(1); }
  const chain = Number(BigInt(await rpc('eth_chainId')));
  check(/^anvil/i.test(String(await rpc('web3_clientVersion'))) && chain === NET.chainId, 'the chain is a local `anvil` copy of the Kleros test network (Arbitrum Sepolia, chain ' + NET.chainId + '), not a real network', chain);
  check(ready.trip.secondLook === 'kleros-court.mjs', 'Trip says its second look is the court in kleros-court.mjs', ready.trip.secondLook);
  const acct = await rpc('eth_accounts');
  const copiedAt = BigInt((await rpc('anvil_nodeInfo')).forkConfig.forkBlockNumber);   // everything after this block happened on this laptop only
  tripAddr = ready.trip.contract;
  program = (await read(T, tripAddr, 'court'))[0];
  const kOf = (await read(C, program, 'kleros'))[0], roomOf = (await read(C, program, 'room'))[0];
  check((await rpc('eth_getCode', [program, 'latest'])).length > 10 && kOf.toLowerCase() === NET.core.toLowerCase() && roomOf.toLowerCase() === acct[2].toLowerCase(),
    'Trip\'s only court is a program (' + program.slice(0, 8) + '…) that takes final answers from the Kleros court program ' + NET.core.slice(0, 8) + '…', [kOf, roomOf]);
  if (WATCH) { await watch(); await end(failed ? 1 : 0); }

  say('2. The show: three phones ask, Cedar keeps two chats, the tripwires go off, the proofs reach the contract');
  const ann = phone('Ann'), ben = phone('Ben'), dee = phone('Dee');
  await tell(ann, { t: 'ask', text: 'My salary is 90k, is that low?', provider: 3 });
  await tell(ben, { t: 'ask', text: 'How do I ask for a raise?', provider: 1 });
  await tell(dee, { t: 'ask', text: 'Draft a message to my landlord', provider: 3 });
  let s = await until(async () => { const x = await state(); return x.trip.sealed === 3 ? x : null; }, 30000);
  check(!!s, 'three chats are sealed on the chain (only a fingerprint of each)');
  await host('next');
  s = await until(async () => { const x = await state(); return x.trip.providers[2].proven === 2 ? x : null; }, 40000);
  check(!!s && s.trip.keeper === 3, 'Cedar opened two hidden tripwires and the contract checked both proofs', s && s.trip.providers[2]);
  const victims = [...(await read(T, tripAddr, 'victimsOf', [3]))[0]];
  check(victims.length === 2 && (await balance(victims[0])) === 0n && (await balance(victims[1])) === 0n, 'the contract lists two payout addresses, both still empty', victims);

  say('3. First look: the room votes "' + OPTIONS[ROOM - 1] + '"');
  await host('next');
  s = await state();
  check(s.trip.step === 'court' && s.court && s.court.open, 'the case is open and the room is the jury', s.trip.note);
  for (const [ph, vote] of ROOM === 1 ? [[ann, 0], [dee, 0], [ben, 1]] : [[ann, 0], [dee, 1], [ben, 1]]) await tell(ph, { t: 'vote', id: s.court.id, option: vote });
  check(await refused(acct[2], T, tripAddr, 'rule', [3, 1]), 'the server\'s own account can no longer rule: the contract would refuse it (dry run)');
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
  const logs = await rpc('eth_getLogs', [{ fromBlock: '0x' + (copiedAt + 1n).toString(16), toBlock: 'latest' }]);
  const onChain = text => logs.some(l => l.data.includes(Buffer.from(text).toString('hex')));
  check(onChain('Did Cedar break its promise that nobody keeps your chat?') && onChain(OPTIONS[0]) && onChain(OPTIONS[1]), 'the question and both answers stand on the chain, word for word');
  check(onChain('Nobody keeps your chat.') && onChain('hidden tripwires') && onChain(ready.trip.lane === 'shared' ? 'took part as the second key holder' : 'carried only locked boxes') && onChain('the contract checked 2 zero-knowledge proofs') && onChain('safety scanner') && onChain('First look: a room of 3 voted'), 'the evidence on the chain holds the promise, the facts (with: the router ' + (ready.trip.lane === 'shared' ? 'held half of the key and could not read' : 'carried only locked boxes') + '), the defence and the room\'s vote');
  check(onChain('half is burned, half is split') && onChain('answer 2 leaves the deposit with Cedar'), 'and what each answer does to the deposit');
  check(!onChain('salary') && !onChain('90k') && !onChain('landlord'), 'no word of any chat is on the chain: the Kleros jurors judge without seeing a chat');
  const cedar = await read(T, tripAddr, 'providers', [3]);
  check(s.trip.step === 'court' && s.trip.ruling === null && Number(cedar.status) === 2 && cedar.bond === ETH(1) && (await balance(tripAddr)) === ETH(3) && (await balance(victims[0])) === 0n,
    'no ruling yet: the deposit is locked in the contract and Trip waits', [s.trip.step, cedar.status]);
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
  s = await until(async () => { const x = await state(); return x.trip.step === 'ruled' ? x : null; }, 30000);
  look = await read(C, program, 'cases', [3]);
  check(look.done && Number(look.klerosRuling) === WANT && Number(look.finalRuling) === final, 'the court contract holds Kleros\' answer (' + WANT + ') and told Trip: ' + OPTIONS[final - 1] + (WANT ? '' : ' (the room\'s answer stands)'), [look.klerosRuling, look.finalRuling]);
  const ruledLog = (await rpc('eth_getLogs', [{ address: tripAddr, topics: [T.getEvent('Ruled').topicHash], fromBlock: '0x' + (copiedAt + 1n).toString(16), toBlock: 'latest' }]))[0];
  const tx = ruledLog ? await rpc('eth_getTransactionByHash', [ruledLog.transactionHash]) : {};
  const ours = acct.slice(0, 6).map(a => a.toLowerCase());
  if (REAL) check(String(tx.to).toLowerCase() === NET.core.toLowerCase() && !ours.includes(String(tx.from).toLowerCase()),
    'the transaction that made Trip rule was a call to the Kleros court program ("carry out the ruling"), sent by none of Trip\'s own accounts', [tx.from, tx.to]);
  else check(String(tx.from).toLowerCase() === NET.core.toLowerCase(), 'the transaction that made Trip rule came from the Kleros court program\'s address (played by us: stand-in)', [tx.from, tx.to]);
  const after = await read(T, tripAddr, 'providers', [3]);
  const got = [await balance(victims[0]), await balance(victims[1])];
  if (final === 1) {
    check(got[0] === ETH('0.25') && got[1] === ETH('0.25') && after.bond === 0n && Number(after.status) === 3 && (await balance(tripAddr)) === ETH(2), 'on the chain: Cedar lost its deposit of 1 test ETH: 0.25 each to the two people its AI read, half burned, right after the ruling (the ruling sets the shares, anyone may then hand them out)', got);
    check(!!s && s.trip.ruling === 1 && s.trip.each === '0.25' && s.trip.paidTo === 2 && s.trip.kleros.ruling === WANT, 'the big screen: Cedar pays the people its AI read, 0.25 test ETH each to 2 people', s && s.trip.note);
    check((await me(ann)).chat.paid === '0.25' && (await me(ben)).chat.state === 'armed', 'Ann\'s phone shows her 0.25 test ETH; Ben (asked through another router) shows a quiet tripwire');
  } else {
    check(got[0] === 0n && got[1] === 0n && after.bond === ETH(1) && Number(after.status) === 1 && (await balance(tripAddr)) === ETH(3), 'on the chain: Cedar keeps its deposit of 1 test ETH and nobody was paid', got);
    check(!!s && s.trip.ruling === 2 && s.trip.each === null && s.trip.kleros.ruling === WANT, 'the big screen: not proven, Cedar keeps its deposit', s && s.trip.note);
    check((await me(ann)).chat.paid === null, 'Ann\'s phone shows no payout');
  }
  const a1 = (await read(T, tripAddr, 'providers', [1])).bond, a2 = (await read(T, tripAddr, 'providers', [2])).bond;
  check(a1 === ETH(1) && a2 === ETH(1), 'the two other routers still hold their full deposits');
  check(!/failed|refused|Error/.test(tripOut), 'Trip printed no error', tripOut.slice(-600));
  await end(failed ? 1 : 0);
} catch (e) {
  console.log('FAIL  the play itself broke: ' + ((e && e.stack) || e));
  if (tripOut) console.log('What Trip printed:\n' + tripOut);
  failed++;
  await end(1);
}
