'use strict';
// meter-test.js: every rule of chain/src/Meter.sol ("pay on receipt"), tried on a real local test chain.
//   node meter-test.js
// It builds the contracts with forge (the small helper programs are in chain/src/test/MeterHelpers.sol), starts its own
// anvil chain on a free port of 127.0.0.1 and stops it at the end. Nothing leaves this computer.
// After every case it adds up all the money the contract owes and compares that with the contract's own balance.

const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn, execFileSync } = require('child_process');
const { ethers } = require('ethers');

const HOST = '127.0.0.1';
const BIN = path.join(process.env.HOME || '', '.foundry/bin');
const at = (...p) => path.join(__dirname, ...p);
const load = f => JSON.parse(fs.readFileSync(at(f), 'utf8'));

const BILL = 1000n, OBJECT = 100n, EXIT = 50n;             // seconds used by these tests
const PRICE = 1000n, HOLD = 1000000n, BOND = 10n ** 18n;   // wei
const PLEDGE = ethers.id('our promise');
const RECEIPT = ethers.id('a receipt file');
const ZERO = ethers.ZeroHash, NOBODY = ethers.ZeroAddress;
const BURN = '0x000000000000000000000000000000000000dEaD';
const GOOD = 1, INCOURT = 2, BROKE = 3, LEFT = 4;
const OPEN = 1, BILLED = 2, OBJECTED = 3, PAID = 4, RETURNED = 5;
const ACCEPT = 0, REFUSE = 1, CALLBACK = 2, BURNGAS = 3, HUGE = 4;

let METER, COURT, ACTOR, I, CI, AI, chain, url, w;
let n = 0, failed = 0, moneyChecks = 0, rpcId = 0;
const gas = [];

// ---------------------------------------------------------------- the chain
async function rpc(method, params = []) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(method + ': ' + (j.error.message || JSON.stringify(j.error)));
  return j.result;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hex = v => '0x' + BigInt(v).toString(16);
const free = port => new Promise(res => { const s = net.createServer(); s.once('error', () => res(false)); s.listen(port, HOST, () => s.close(() => res(true))); });

async function startChain() {
  let port = 41301;
  while (!(await free(port))) if (++port > 41340) throw new Error('no free port between 41301 and 41340');
  url = 'http://' + HOST + ':' + port;
  chain = spawn(path.join(BIN, 'anvil'), ['--host', HOST, '--port', String(port), '--accounts', '20', '--silent'], { stdio: 'ignore' });
  let gone = false;
  chain.once('exit', () => { gone = true; });
  for (let i = 0; i < 100; i++) {
    if (gone) throw new Error('anvil stopped at once');
    try { await rpc('web3_clientVersion'); return; } catch (e) { await sleep(100); }
  }
  throw new Error('anvil did not start');
}
async function stopChain() {
  const c = chain; chain = null;
  if (!c || c.exitCode !== null || c.signalCode !== null) return;
  const exited = new Promise(r => c.once('exit', r));
  c.kill('SIGTERM');
  if (await Promise.race([exited.then(() => false), sleep(3000).then(() => true)])) { c.kill('SIGKILL'); await exited; }
}

// Sends one transaction. A refused one throws an Error whose `reason` is the contract's own sentence.
async function send(from, to, data, value = 0n, limit = 15000000n) {
  const hash = await rpc('eth_sendTransaction', [{ from, ...(to ? { to } : {}), data, value: hex(value), gas: hex(limit) }]);
  let rc = null;
  for (let i = 0; !rc && i < 200; i++) { rc = await rpc('eth_getTransactionReceipt', [hash]); if (!rc) await sleep(10); }
  if (!rc) throw new Error('no receipt of transaction ' + hash);
  if (rc.status === '0x1') return rc;
  const trace = await rpc('debug_traceTransaction', [hash, { tracer: 'callTracer' }]);
  let reason = trace.error || 'refused';
  if ((trace.output || '').startsWith('0x08c379a0')) reason = ethers.AbiCoder.defaultAbiCoder().decode(['string'], '0x' + trace.output.slice(10))[0];
  const e = new Error('refused: ' + reason); e.reason = reason; throw e;
}
const wealth = async a => BigInt(await rpc('eth_getBalance', [a, 'latest']));
const now = async () => BigInt((await rpc('eth_getBlockByNumber', ['latest', false])).timestamp);
const nextAt = t => rpc('evm_setNextBlockTimestamp', [Number(t)]);      // the next transaction happens at exactly this second
async function wait(seconds) { await nextAt(await now() + BigInt(seconds)); await rpc('evm_mine'); }

function same(got, want, what) { if (String(got).toLowerCase() !== String(want).toLowerCase()) throw new Error(what + ': got ' + got + ', expected ' + want); }

// ---------------------------------------------------------------- one Meter contract with its accounts
let A;   // names for the test accounts
let label = 0;
const newChat = () => ethers.id('trip-test-' + (++label));
const stranger = () => ethers.Wallet.createRandom().address;

class World {
  static async make(court = A.court) {
    const x = new World();
    const rc = await send(A.maker, null, METER.bytecode + I.encodeDeploy([A.app, court, BILL, OBJECT, EXIT]).slice(2));
    x.addr = rc.contractAddress; x.fromBlock = rc.blockNumber;
    return x;
  }
  data(fn, args) { return I.encodeFunctionData(fn, args); }
  tx(from, fn, args = [], value = 0n, limit) { return send(from, this.addr, this.data(fn, args), value, limit); }
  async no(reason, from, fn, args = [], value = 0n, limit) {
    try { await this.tx(from, fn, args, value, limit); } catch (e) {
      if (e.reason === undefined) throw e;
      same(e.reason, reason, fn + ' was refused for another reason'); return;
    }
    throw new Error(fn + ' was accepted, it should be refused with "' + reason + '"');
  }
  async see(fn, args = []) { return I.decodeFunctionResult(fn, await rpc('eth_call', [{ to: this.addr, data: this.data(fn, args) }, 'latest'])); }
  router(id) { return this.see('providers', [id]).then(r => r.toObject()); }
  tab(chat) { return this.see('tabs', [chat]).then(r => r.toObject()); }
  async balance(a) { return (await this.see('balance', [a]))[0]; }
  async state(chat, want) { same((await this.tab(chat)).state, want, 'state of the tab'); }
  events(rc, name) { return rc.logs.filter(l => l.address.toLowerCase() === this.addr.toLowerCase()).map(l => I.parseLog(l)).filter(e => e && (!name || e.name === name)).map(e => e.args.toObject()); }

  async join(id, owner = A.alder, bond = BOND, price = PRICE) { await this.tx(owner, 'pledge', [id, PLEDGE, price], bond); return id; }
  async opened(id, person = A.ann, hold = HOLD) { const c = newChat(); await this.tx(A.app, 'openFor', [c, person, id, hold], hold); return c; }
  async billed(id, person, tokens = 100, owner = A.alder, hold) { const c = await this.opened(id, person, hold); await this.tx(owner, 'bill', [c, tokens, RECEIPT]); return c; }
  async objected(id, person, tokens = 1000, owner) { const c = await this.billed(id, person, tokens, owner); await this.tx(A.app, 'object', [c]); return c; }
  async judged(id, ruling) { await this.tx(A.stranger, 'openCase', [id]); return this.tx(A.court, 'rule', [id, ruling]); }

  // The money adds up: deposits + free balances + held money + shares and burns not sent yet == what the contract has.
  // The list of routers, people and chats is read from the contract's own events, not from this test's memory.
  async money() {
    const logs = (await rpc('eth_getLogs', [{ address: this.addr, fromBlock: this.fromBlock, toBlock: 'latest' }])).map(l => I.parseLog(l));
    const ids = new Set(), people = new Set(), chats = new Set();
    for (const { name, args } of logs) {
      if (name === 'Promised') { ids.add(args.provider); people.add(args.owner); }
      if (name === 'Funded' || name === 'Opened') people.add(args.person);
      if (name === 'Opened') chats.add(args.chat);
    }
    let owed = 0n;
    for (const p of people) owed += await this.balance(p);
    for (const c of chats) { const t = await this.tab(c); if ([OPEN, BILLED, OBJECTED].includes(Number(t.state))) owed += t.held; }
    for (const id of ids) {
      const p = await this.router(id);
      owed += p.bond + p.burn;
      if (Number(p.status) !== BROKE) continue;
      const list = (await this.see('chatsOf', [id]))[0];
      for (let i = 0; i < list.length; i++) if (Number((await this.tab(list[i])).state) === OBJECTED) owed += p.each + (i ? 0n : p.rest);
    }
    moneyChecks++;
    same(await wealth(this.addr), owed, 'THE MONEY DOES NOT ADD UP, contract balance');
  }
}

// ---------------------------------------------------------------- small helper programs (chain/src/test/MeterHelpers.sol)
async function actor() {
  const addr = (await send(A.maker, null, ACTOR.bytecode)).contractAddress;
  return {
    addr,
    set: (mode, target = NOBODY, data = '0x') => send(A.maker, addr, AI.encodeFunctionData('set', [mode, target, data])),
    act: (fn, args, value = 0n) => send(A.maker, addr, AI.encodeFunctionData('act', [w.addr, w.data(fn, args)]), value),
    callBack(fn, args) { return this.set(CALLBACK, w.addr, w.data(fn, args)); },
    // It did try while it was being paid, and the contract refused it for the reason we expect.
    async triedInVain(reason) {
      const read = async f => AI.decodeFunctionResult(f, await rpc('eth_call', [{ to: addr, data: AI.encodeFunctionData(f) }, 'latest']))[0];
      if (await read('tries') === 0n) throw new Error('the helper was never paid, so it never tried');
      same(await read('wins'), 0, 'calls that got through while being paid');
      same(ethers.toUtf8String(await read('reason')).replace(/\0+$/, ''), reason, 'refused for another reason');
    },
  };
}

// ---------------------------------------------------------------- running cases
async function group(name, fresh = true) { console.log('\n' + name); if (fresh) w = await World.make(); }
async function test(what, fn) {
  n++;
  try { await fn(); await w.money(); console.log('  ok    ' + what); } catch (e) { failed++; console.log('  FAIL  ' + what + '   -> ' + e.message); }
}
const used = rc => Number(BigInt(rc.gasUsed));

async function run() {
  const a = await rpc('eth_accounts');
  A = { maker: a[0], app: a[1], court: a[2], alder: a[3], birch: a[4], cedar: a[5], ann: a[6], ben: a[7], cat: a[8], dan: a[9], stranger: a[10] };
  let c, d, e, t0;

  // ================================================================
  await group('Setting up');
  await test('the file chain/Meter.json is exactly what the source code builds to', async () => {
    const built = load('chain/out/Meter.sol/Meter.json');
    same(METER.bytecode, built.bytecode.object, 'bytecode'); same(JSON.stringify(METER.abi), JSON.stringify(built.abi), 'abi');
  });
  await test('the contract remembers its app, its court and its three waiting times', async () => {
    for (const [f, v] of [['app', A.app], ['court', A.court], ['billSeconds', BILL], ['objectSeconds', OBJECT], ['exitDelay', EXIT], ['BURN_PERCENT', 50], ['BURN_ADDRESS', BURN]]) same((await w.see(f))[0], v, f);
  });
  await test('a contract without a court, or with a waiting time of 0, cannot be made', async () => {
    for (const [args, why] of [[[A.app, NOBODY, 1, 1, 1], 'no court'], [[A.app, A.court, 0, 1, 1], 'a time is 0'], [[A.app, A.court, 1, 0, 1], 'a time is 0'], [[A.app, A.court, 1, 1, 0], 'a time is 0']]) {
      let got = 'accepted';
      try { await send(A.maker, null, METER.bytecode + I.encodeDeploy(args).slice(2)); } catch (x) { got = x.reason; }
      same(got, why, 'answer');
    }
  });
  await test('money sent to the contract without saying what it is for is refused', async () => {
    let got = 'accepted'; try { await send(A.ann, w.addr, '0x', 5n); } catch (x) { got = 'refused'; } same(got, 'refused', 'plain payment');
  });

  // ================================================================
  await group('Joining: a router locks a deposit');
  await test('a router joins with a deposit, a promise and a price, and all three are written down', async () => {
    const rc = await w.tx(A.alder, 'pledge', [1, PLEDGE, PRICE], BOND);
    const p = await w.router(1);
    same(p.owner, A.alder, 'owner'); same(p.bond, BOND, 'deposit'); same(p.pledgeHash, PLEDGE, 'promise'); same(p.price, PRICE, 'price'); same(p.status, GOOD, 'status');
    const [ev] = w.events(rc, 'Promised'); same(ev.provider, 1, 'event router'); same(ev.bond, BOND, 'event deposit'); same(ev.price, PRICE, 'event price');
  });
  await test('router number 0 is refused', () => w.no('taken', A.birch, 'pledge', [0, PLEDGE, PRICE], BOND));
  await test('a number that is taken cannot be taken by somebody else', () => w.no('taken', A.birch, 'pledge', [1, PLEDGE, PRICE], BOND));
  await test('a router cannot join again under its own number to change its price', () => w.no('taken', A.alder, 'pledge', [1, PLEDGE, 1], BOND));
  await test('joining without a deposit is refused', () => w.no('no bond', A.birch, 'pledge', [2, PLEDGE, PRICE], 0n));
  await test('joining with a price of 0 is refused', () => w.no('no price', A.birch, 'pledge', [2, PLEDGE, 0], BOND));
  await test('the highest number, 255, works', () => w.join(255, A.cedar));
  await test('one owner may run two routers with two separate deposits', async () => { await w.join(3, A.alder, 7n); same((await w.router(3)).bond, 7, 'second deposit'); same((await w.router(1)).bond, BOND, 'first deposit'); });

  // ================================================================
  await group("A person's own money");
  await test("anyone can top up a person's balance", async () => {
    const rc = await w.tx(A.stranger, 'fund', [A.ann], 500n);
    same(await w.balance(A.ann), 500, 'balance'); same(w.events(rc, 'Funded')[0].amount, 500, 'event');
  });
  await test('topping up with no money is refused', () => w.no('no money sent', A.ann, 'fund', [A.ann], 0n));
  await test('topping up the empty address is refused, because nobody could ever take it out', () => w.no('no address', A.ann, 'fund', [NOBODY], 5n));
  await test('a person takes out part of the free money and receives exactly that', async () => {
    const before = await wealth(A.ann);
    const rc = await w.tx(A.ann, 'withdraw', [200]);
    same(await wealth(A.ann), before + 200n - BigInt(rc.gasUsed) * BigInt(rc.effectiveGasPrice), 'money at home'); same(await w.balance(A.ann), 300, 'left');
  });
  await test('taking out more than the balance is refused', () => w.no('not enough money', A.ann, 'withdraw', [301]));
  await test('taking out 0 is refused', () => w.no('not enough money', A.ann, 'withdraw', [0]));
  await test("a stranger cannot take out a person's money", () => w.no('not enough money', A.stranger, 'withdraw', [300]));
  await test("even the app cannot take out a person's money", () => w.no('not enough money', A.app, 'withdraw', [300]));
  await test('the rest can be taken out, and then nothing is left', async () => { await w.tx(A.ann, 'withdraw', [300]); same(await w.balance(A.ann), 0, 'balance'); await w.no('not enough money', A.ann, 'withdraw', [1]); });

  // ================================================================
  await group('Tabs: money held for one chat');
  await w.join(1); await w.join(2, A.birch);
  await w.tx(A.ann, 'fund', [A.ann], 3n * HOLD);
  await test('a person opens a tab from their own balance', async () => {
    c = newChat(); const rc = await w.tx(A.ann, 'open', [c, 1, HOLD]);
    const t = await w.tab(c); same(t.person, A.ann, 'person'); same(t.provider, 1, 'router'); same(t.held, HOLD, 'held'); same(t.state, OPEN, 'state');
    same(await w.balance(A.ann), 2n * HOLD, 'free money'); same(w.events(rc, 'Opened')[0].at, t.openedAt, 'time in the event');
  });
  await test('the same chat cannot get a second tab', () => w.no('chat used already', A.ann, 'open', [c, 1, HOLD]));
  await test("nobody else can open a tab on a chat that is already used", () => w.no('chat used already', A.app, 'openFor', [c, A.ben, 2, HOLD], HOLD));
  await test('a tab with nothing held is refused', () => w.no('nothing held', A.ann, 'open', [newChat(), 1, 0]));
  await test('a person cannot hold more than their balance', () => w.no('not enough money', A.ann, 'open', [newChat(), 1, 2n * HOLD + 1n]));
  await test('money that is already held cannot be held or taken out again', async () => { await w.tx(A.ann, 'open', [newChat(), 1, 2n * HOLD]); await w.no('not enough money', A.ann, 'open', [newChat(), 1, 1]); await w.no('not enough money', A.ann, 'withdraw', [1]); });
  await test('a tab with a router that does not exist is refused', () => w.no('no such router', A.app, 'openFor', [newChat(), A.ann, 9, HOLD], HOLD));
  await test('a tab with router number 0 is refused', () => w.no('no such router', A.app, 'openFor', [newChat(), A.ann, 0, HOLD], HOLD));
  await test('the app opens a tab for a person and brings the money along', async () => { c = await w.opened(2, A.ben); same((await w.tab(c)).person, A.ben, 'person'); same(await w.balance(A.ben), 0, 'free money'); });
  await test('money the app brings beyond the hold stays in the free balance of the person', async () => { await w.tx(A.app, 'openFor', [newChat(), A.ben, 2, 10], 25n); same(await w.balance(A.ben), 15, 'free money'); });
  await test('the app can open a tab from money the person already had', async () => { await w.tx(A.app, 'openFor', [newChat(), A.ben, 2, 15], 0n); same(await w.balance(A.ben), 0, 'free money'); });
  await test('nobody but the app can open a tab for somebody else', async () => { await w.tx(A.ben, 'fund', [A.ben], 50n); await w.no('only the app', A.stranger, 'openFor', [newChat(), A.ben, 2, 50]); });
  await test('a router cannot open tabs for people to get at their balance', () => w.no('only the app', A.birch, 'openFor', [newChat(), A.ben, 2, 50]));
  await test('the app cannot open a tab for the empty address', () => w.no('no address', A.app, 'openFor', [newChat(), NOBODY, 2, 5], 5n));

  // ================================================================
  await group('Bills: no receipt, no pay');
  await w.join(1); await w.join(2, A.birch);
  c = await w.opened(1);
  await test('a chat nobody opened cannot be billed', () => w.no('not your chat', A.alder, 'bill', [newChat(), 100, RECEIPT]));
  await test("a router cannot bill another router's chat", () => w.no('not your chat', A.birch, 'bill', [c, 100, RECEIPT]));
  await test('the app cannot bill in the name of a router', () => w.no('not your chat', A.app, 'bill', [c, 100, RECEIPT]));
  await test('a bill without a receipt is refused', () => w.no('no receipt, no pay', A.alder, 'bill', [c, 100, ZERO]));
  await test('a bill for 0 tokens is refused', () => w.no('nothing to bill', A.alder, 'bill', [c, 0, RECEIPT]));
  await test('a bill one token above the held money is refused', () => w.no('more than was held', A.alder, 'bill', [c, HOLD / PRICE + 1n, RECEIPT]));
  await test('the router bills the tokens of its receipt, and the bill is written down', async () => {
    const rc = await w.tx(A.alder, 'bill', [c, 100, RECEIPT]);
    const t = await w.tab(c); same(t.state, BILLED, 'state'); same(t.tokens, 100, 'tokens'); same(t.receipt, RECEIPT, 'receipt');
    const [ev] = w.events(rc, 'Billed'); same(ev.amount, 100n * PRICE, 'amount'); same(ev.at, t.billedAt, 'time'); same((await w.router(1)).lastBillAt, t.billedAt, 'newest bill');
  });
  await test('billing alone moves no money to the router', async () => { same((await w.tab(c)).held, HOLD, 'held'); same(await w.balance(A.alder), 0, 'router balance'); });
  await test('the same chat cannot be billed twice', () => w.no('not open', A.alder, 'bill', [c, 100, RECEIPT]));
  await test('a bill cannot be raised afterwards', () => w.no('not open', A.alder, 'bill', [c, 900, RECEIPT]));
  await test('a bill of exactly the held money is accepted', async () => { const x = await w.billed(1, A.ann, HOLD / PRICE); same((await w.tab(x)).state, BILLED, 'state'); });
  await test('an enormous price times many tokens does not wrap around to a small number', async () => {
    await w.join(3, A.cedar, 1n, 2n ** 255n);
    await w.no('more than was held', A.cedar, 'bill', [await w.opened(3), 2, RECEIPT]);
    await w.no('more than was held', A.cedar, 'bill', [await w.opened(3), 2 ** 32 - 1, RECEIPT]);
  });
  await test('a bill in the last second of the billing time is accepted', async () => { const x = await w.opened(1); await nextAt((await w.tab(x)).openedAt + BILL - 1n); await w.tx(A.alder, 'bill', [x, 5, RECEIPT]); });
  await test('a bill one second later is refused', async () => { const x = await w.opened(1); await nextAt((await w.tab(x)).openedAt + BILL); await w.no('too late to bill', A.alder, 'bill', [x, 5, RECEIPT]); });

  // ================================================================
  await group('Objections');
  await w.join(1); await w.join(2, A.birch);
  c = await w.billed(1, A.ann); d = await w.billed(1, A.ben); e = await w.opened(1, A.cat);
  await test("a stranger cannot object to a person's bill", () => w.no('not your chat', A.stranger, 'object', [c]));
  await test("a person cannot object to somebody else's bill", () => w.no('not your chat', A.ben, 'object', [c]));
  await test('the router cannot object to its own bill', () => w.no('not your chat', A.alder, 'object', [c]));
  await test('a chat that was not billed yet cannot be objected to', () => w.no('no open bill', A.cat, 'object', [e]));
  await test('a chat that does not exist cannot be objected to, not even by the app', () => w.no('not your chat', A.app, 'object', [newChat()]));
  await test('a person objects to their own bill', async () => { const rc = await w.tx(A.ann, 'object', [c]); await w.state(c, OBJECTED); same((await w.router(1)).objections, 1, 'objections'); same(w.events(rc, 'Objected')[0].person, A.ann, 'person'); });
  await test('nobody can object twice to the same bill', async () => { await w.no('no open bill', A.ann, 'object', [c]); await w.no('no open bill', A.app, 'object', [c]); });
  await test('the app objects for a person, and the person is the one in the list', async () => { await w.tx(A.app, 'object', [d]); same((await w.see('objectorsOf', [1]))[0].join(), [A.ann, A.ben].join(), 'people'); });
  await test('the list of chats has the same order, and the old name of the list still works', async () => { same((await w.see('chatsOf', [1]))[0].join(), [c, d].join(), 'chats'); same((await w.see('victimsOf', [1]))[0].join(), [A.ann, A.ben].join(), 'old name'); });
  await test('an objection against one router leaves the other router alone', async () => { same((await w.router(2)).objections, 0, 'objections'); same((await w.see('chatsOf', [2]))[0].length, 0, 'chats'); });
  await test('an objection in the last second is accepted', async () => { const x = await w.billed(2, A.ann, 5, A.birch); await nextAt((await w.tab(x)).billedAt + OBJECT - 1n); await w.tx(A.ann, 'object', [x]); });
  await test('an objection one second later is refused, for the person and for the app', async () => { const x = await w.billed(2, A.ann, 5, A.birch); await nextAt((await w.tab(x)).billedAt + OBJECT); await w.no('too late to object', A.ann, 'object', [x]); await w.no('too late to object', A.app, 'object', [x]); });

  // ================================================================
  await group('Collecting: the router gets its fee');
  await w.join(1);
  c = await w.billed(1, A.ann, 100);
  await test('collecting one second before the time to object is over is refused', async () => { await nextAt((await w.tab(c)).billedAt + OBJECT - 1n); await w.no('too early', A.alder, 'collect', [c]); });
  await test('one second later anyone can collect: the fee goes to the router, the rest to the person', async () => {
    await nextAt((await w.tab(c)).billedAt + OBJECT);
    const before = await wealth(A.alder);
    const rc = await w.tx(A.stranger, 'collect', [c]);
    same(await wealth(A.alder), before + 100n * PRICE, 'router'); same(await w.balance(A.ann), HOLD - 100n * PRICE, 'person');
    const [ev] = w.events(rc, 'Collected'); same(ev.toRouter, 100n * PRICE, 'event fee'); same(ev.back, HOLD - 100n * PRICE, 'event rest'); await w.state(c, PAID);
  });
  await test('the same chat cannot be collected twice', () => w.no('nothing to collect', A.alder, 'collect', [c]));
  await test('a collected chat can no longer be billed, objected to or given back', async () => { await w.no('not open', A.alder, 'bill', [c, 1, RECEIPT]); await w.no('no open bill', A.ann, 'object', [c]); await w.no('nothing to give back', A.ann, 'giveBack', [c]); });
  await test('a tab that was never billed cannot be collected', async () => w.no('nothing to collect', A.alder, 'collect', [await w.opened(1)]));
  await test('a chat that does not exist cannot be collected', () => w.no('nothing to collect', A.alder, 'collect', [newChat()]));
  await test('a bill of the whole hold leaves nothing over, and that is fine', async () => { const x = await w.billed(1, A.dan, HOLD / PRICE); await wait(OBJECT); await w.tx(A.alder, 'collect', [x]); same(await w.balance(A.dan), 0, 'rest'); });
  await test('an objected chat cannot be collected before the court has spoken, however long ago it was billed', async () => { d = await w.objected(1, A.ben); await wait(OBJECT * 5n); await w.no('nothing to collect', A.alder, 'collect', [d]); });
  await test('an objected chat cannot be collected while the case is open', async () => { await w.tx(A.stranger, 'openCase', [1]); await w.no('nothing to collect', A.alder, 'collect', [d]); });

  // ================================================================
  await group('Giving money back');
  await w.join(1);
  c = await w.opened(1);
  await test('held money cannot be called back while the router still has time to bill', async () => { await nextAt((await w.tab(c)).openedAt + BILL - 1n); await w.no('the router still has time', A.ann, 'giveBack', [c]); });
  await test('a chat that was never billed in time goes back in full, and anyone may press the button', async () => { await nextAt((await w.tab(c)).openedAt + BILL); const rc = await w.tx(A.stranger, 'giveBack', [c]); same(await w.balance(A.ann), HOLD, 'balance'); same(w.events(rc, 'GivenBack')[0].amount, HOLD, 'event'); await w.state(c, RETURNED); });
  await test('money cannot be given back twice', () => w.no('nothing to give back', A.ann, 'giveBack', [c]));
  await test('a chat that was given back cannot be billed any more', () => w.no('not open', A.alder, 'bill', [c, 1, RECEIPT]));
  await test('a chat that was given back cannot be opened again', () => w.no('chat used already', A.ann, 'open', [c, 1, 1]));
  await test('a billed chat cannot be taken back by the person, not even much later', async () => { d = await w.billed(1); await wait(BILL * 3n); await w.no('the router still has time', A.ann, 'giveBack', [d]); });
  await test('a chat that was already paid to the router cannot be given back', async () => { await w.tx(A.alder, 'collect', [d]); await w.no('nothing to give back', A.ann, 'giveBack', [d]); });
  await test('an objected chat cannot be given back: it waits for the court', async () => { e = await w.objected(1); await wait(BILL); await w.no('nothing to give back', A.ann, 'giveBack', [e]); });
  await test('a chat that does not exist cannot be given back', () => w.no('nothing to give back', A.ann, 'giveBack', [newChat()]));

  // ================================================================
  await group('The case, and a ruling "overcharged"');
  await w.join(1); await w.join(2, A.birch);
  const early = await w.billed(1, A.cat, 100); await wait(OBJECT);         // time to object over, not collected yet
  c = await w.objected(1, A.ann); d = await w.objected(1, A.ben);
  const late = await w.billed(1, A.cat, 1000), openTab = await w.opened(1, A.dan), other = await w.opened(2, A.dan);
  await test('a router with no objections cannot be taken to court', () => w.no('nothing to judge', A.stranger, 'openCase', [2]));
  await test('a router that does not exist cannot be taken to court', () => w.no('nothing to judge', A.stranger, 'openCase', [77]));
  await test('the court cannot rule when there is no case', () => w.no('no open case', A.court, 'rule', [1, 1]));
  await test('anyone can open the case once there is an objection', async () => { const rc = await w.tx(A.stranger, 'openCase', [1]); const [ev] = w.events(rc, 'CaseOpened'); same(ev.objections, 2, 'objections'); same(ev.bond, BOND, 'deposit'); same((await w.router(1)).status, INCOURT, 'status'); });
  await test('a case cannot be opened twice', () => w.no('nothing to judge', A.stranger, 'openCase', [1]));
  await test('a router in court cannot send bills', () => w.no('in court or gone', A.alder, 'bill', [openTab, 1, RECEIPT]));
  await test('a router in court gets no new chats', () => w.no('no such router', A.app, 'openFor', [newChat(), A.ann, 1, HOLD], HOLD));
  await test('nobody can add an objection while the case is open', () => w.no('in court or gone', A.cat, 'object', [late]));
  await test('a router in court cannot say that it leaves', () => w.no('cannot leave', A.alder, 'leave', [1]));
  await test('the other router works on as if nothing happened', () => w.tx(A.birch, 'bill', [other, 10, RECEIPT]));
  await test('the router, the app, a person and a stranger cannot rule', async () => { for (const x of [A.alder, A.app, A.ann, A.stranger]) await w.no('only court', x, 'rule', [1, 0]); });
  await test('nobody can be paid before the ruling', () => w.no('not found to overcharge', A.ann, 'pay', [1, 0, 2]));
  await test('the court rules "overcharged": the deposit is split on paper, and no money moves yet', async () => {
    const before = await wealth(w.addr); const rc = await w.tx(A.court, 'rule', [1, 1]); gas.push(['rule, 2 objected chats', used(rc)]);
    const p = await w.router(1); same(p.status, BROKE, 'status'); same(p.bond, 0, 'deposit'); same(p.burn, BOND / 2n, 'to burn'); same(p.each, BOND / 4n, 'share');
    const [ev] = w.events(rc, 'Ruled'); same(ev.ruling, 1, 'ruling'); same(ev.people, 2, 'people'); same(await wealth(w.addr), before, 'contract');
  });
  await test('the court cannot rule a second time', () => w.no('no open case', A.court, 'rule', [1, 0]));
  await test('a router that lost cannot collect a bill nobody objected to', async () => { await w.no('the router overcharged', A.alder, 'collect', [early]); await w.no('the router overcharged', A.alder, 'collect', [late]); });
  await test('a router that lost cannot collect the objected chats', () => w.no('nothing to collect', A.alder, 'collect', [c]));
  await test('people whose bills were not judged get all their held money back', async () => { await w.tx(A.stranger, 'giveBack', [late]); await w.tx(A.stranger, 'giveBack', [early]); same(await w.balance(A.cat), 2n * HOLD, 'balance'); });
  await test('a chat that was still open goes back at once, without waiting for the billing time', async () => { await w.tx(A.stranger, 'giveBack', [openTab]); same(await w.balance(A.dan), HOLD, 'balance'); });
  await test('an objected chat cannot be given back as well as paid out', () => w.no('nothing to give back', A.ann, 'giveBack', [c]));
  await test('a router that lost cannot bill, leave, take its deposit or be sued again', async () => { await w.no('cannot leave', A.alder, 'leave', [1]); await w.no('not leaving', A.alder, 'takeBack', [1]); await w.no('nothing to judge', A.ann, 'openCase', [1]); await w.no('no such router', A.app, 'openFor', [newChat(), A.ann, 1, 5], 5n); });
  await test('a router that lost cannot join again under the same number', () => w.no('taken', A.alder, 'pledge', [1, PLEDGE, PRICE], BOND));

  // ================================================================
  await group('Paying out and burning', false);
  await test('the first payout burns half the deposit once, even if nobody is in the chosen range', async () => { const b = await wealth(BURN); const rc = await w.tx(A.stranger, 'pay', [1, 0, 0]); same(await wealth(BURN), b + BOND / 2n, 'burned'); same(w.events(rc, 'Burned').length, 1, 'burn events'); same(w.events(rc, 'Paid').length, 0, 'payments'); });
  await test('each person gets a share plus their own held money, sent to their address', async () => { const b = await wealth(A.ann), burned = await wealth(BURN); const rc = await w.tx(A.stranger, 'pay', [1, 0, 1]); same(await wealth(A.ann), b + BOND / 4n + HOLD, 'Ann'); same(w.events(rc, 'Paid')[0].amount, BOND / 4n + HOLD, 'event'); same(await wealth(BURN), burned, 'burned again'); await w.state(c, RETURNED); });
  await test('a range that covers a paid person again pays only the others', async () => { const ann = await wealth(A.ann), ben = await wealth(A.ben); await w.tx(A.stranger, 'pay', [1, 0, 2]); same(await wealth(A.ann), ann, 'Ann'); same(await wealth(A.ben), ben + BOND / 4n + HOLD, 'Ben'); });
  await test('paying again pays nobody', async () => { const b = await wealth(w.addr); const rc = await w.tx(A.ann, 'pay', [1, 0, 2]); same(w.events(rc).length, 0, 'events'); same(await wealth(w.addr), b, 'contract'); });
  await test('a range far past the end of the list, or upside down, does no harm', async () => { await w.tx(A.ann, 'pay', [1, 0, ethers.MaxUint256]); await w.tx(A.ann, 'pay', [1, 5, 2]); await w.tx(A.ann, 'pay', [1, ethers.MaxUint256, ethers.MaxUint256]); });
  await test('a router that is not found guilty cannot be paid out', () => w.no('not found to overcharge', A.ann, 'pay', [2, 0, 9]));
  await test('money that does not divide evenly is not lost: the first chat gets the last few wei', async () => {
    await w.join(10, A.cedar, 101n); const people = [stranger(), stranger(), stranger()];
    for (const x of people) await w.objected(10, x, 1000, A.cedar);
    await w.judged(10, 1); const p = await w.router(10); same(p.burn, 50, 'burn'); same(p.each, 17, 'share'); same(p.rest, 0, 'rest');
    await w.tx(A.ann, 'pay', [10, 0, 3]); for (const x of people) same(await wealth(x), 17n + HOLD, 'person');
    await w.join(11, A.cedar, 100n); for (const x of people) await w.objected(11, x, 1000, A.cedar);
    await w.judged(11, 1); same((await w.router(11)).rest, 2, 'rest'); await w.tx(A.ann, 'pay', [11, 0, 3]);
    same(await wealth(people[0]), 17n + 18n + 2n * HOLD, 'first'); same(await wealth(people[1]), 17n + 16n + 2n * HOLD, 'second');
  });
  await test('a deposit of 1 wei with 3 objections still pays every held amount back', async () => { await w.join(12, A.cedar, 1n); const people = [stranger(), stranger(), stranger()]; for (const x of people) await w.objected(12, x, 1000, A.cedar); await w.judged(12, 1); await w.tx(A.ann, 'pay', [12, 0, 3]); same(await wealth(people[0]), HOLD + 1n, 'first'); same(await wealth(people[2]), HOLD, 'third'); });
  await test('a person with three overcharged chats is listed three times and gets three shares', async () => { await w.join(13, A.cedar, 800n); const x = stranger(); for (const y of [x, x, stranger(), x]) await w.objected(13, y, 1000, A.cedar); await w.judged(13, 1); await w.tx(A.ann, 'pay', [13, 0, 4]); same(await wealth(x), 3n * (100n + HOLD), 'three shares'); });
  const mute = await actor(); await mute.set(REFUSE);
  await test('a person whose address refuses money stays unpaid and does not block the others', async () => {
    await w.join(14, A.cedar, 600n); const x = stranger(), y = stranger(); e = [];
    for (const z of [x, mute.addr, y]) e.push(await w.objected(14, z, 1000, A.cedar));
    await w.judged(14, 1); await w.tx(A.ann, 'pay', [14, 0, 3]); same(await wealth(x), 100n + HOLD, 'before'); same(await wealth(y), 100n + HOLD, 'after'); await w.state(e[1], OBJECTED);
  });
  await test('the unpaid money of that person can go to nobody else', async () => { await w.no('nothing to collect', A.cedar, 'collect', [e[1]]); await w.no('nothing to give back', A.cedar, 'giveBack', [e[1]]); });
  await test('that person can be paid later, once the address accepts money, and only once', async () => { await mute.set(ACCEPT); await w.tx(A.ann, 'pay', [14, 0, 3]); await w.tx(A.ann, 'pay', [14, 0, 3]); same(await wealth(mute.addr), 100n + HOLD, 'paid'); await w.state(e[1], RETURNED); });

  // ================================================================
  await group('A ruling "billed right"');
  await w.join(1);
  for (const r of [0, 2, 3, 255]) await test('ruling ' + r + ' means "billed right": the deposit stays and a new round starts', async () => {
    const round = (await w.router(1)).round; c = await w.objected(1, A.ann, 10); const rc = await w.judged(1, r); const p = await w.router(1);
    same(p.status, GOOD, 'status'); same(p.bond, BOND, 'deposit'); same(p.objections, 0, 'objections'); same(p.round, round + 1n, 'round'); same(w.events(rc, 'Ruled')[0].people, 0, 'people');
  });
  await test('a wrong objection costs the person all the money held for that chat', async () => { const b = await wealth(A.alder), ann = await w.balance(A.ann); const rc = await w.tx(A.stranger, 'collect', [c]); same(await wealth(A.alder), b + HOLD, 'router'); same(await w.balance(A.ann), ann, 'Ann'); same(w.events(rc, 'Collected')[0].back, 0, 'rest'); await w.state(c, PAID); });
  await test('that chat cannot be collected twice either', () => w.no('nothing to collect', A.alder, 'collect', [c]));
  await test('nobody is paid out after "billed right"', () => w.no('not found to overcharge', A.ann, 'pay', [1, 0, 1]));
  await test('an old objection cannot be used to open another case', () => w.no('nothing to judge', A.ann, 'openCase', [1]));
  await test('a judged chat cannot be objected to again', async () => { d = await w.objected(1, A.ben); await w.judged(1, 2); await w.no('no open bill', A.ben, 'object', [d]); });
  await test('the next round has a list of its own, without the old chats', async () => { e = await w.objected(1, A.cat); same((await w.see('chatsOf', [1]))[0].join(), e, 'chats'); same((await w.router(1)).objections, 1, 'objections'); });
  await test('a chat from the open round cannot be collected as if it belonged to an old round', () => w.no('nothing to collect', A.alder, 'collect', [e]));
  await test('losing a later case pays only the people of that round', async () => { await w.judged(1, 1); same((await w.router(1)).each, BOND / 2n, 'share'); const ben = await wealth(A.ben); await w.tx(A.stranger, 'pay', [1, 0, 99]); same(await wealth(A.ben), ben, 'Ben'); await w.state(e, RETURNED); });
  await test('a chat that was judged "billed right" stays earned, even after the router loses a later case', async () => { const b = await wealth(A.alder); await w.tx(A.stranger, 'collect', [d]); same(await wealth(A.alder), b + HOLD, 'router'); });

  // ================================================================
  await group('The time to object stands still during a case');
  await w.join(1);
  await test('a router cannot run out the clock of other people by getting itself sued', async () => {
    c = await w.billed(1, A.ann, 1000);                                     // the real person
    await w.objected(1, A.stranger);                                        // a pretend person of the router
    t0 = (await w.tab(c)).billedAt; await nextAt(t0 + 40n); await w.tx(A.alder, 'openCase', [1]);
    await nextAt(t0 + 190n); await w.no('too early', A.alder, 'collect', [c]);
    await nextAt(t0 + 200n); await w.tx(A.court, 'rule', [1, 0]);           // 160 seconds in court
    await nextAt(t0 + 160n + OBJECT - 1n); await w.no('too early', A.alder, 'collect', [c]);
    await w.tx(A.ann, 'object', [c]);
  });
  await test('after the case the clock runs on from where it stopped, to the second', async () => {
    const x = await w.billed(1, A.ben, 10); t0 = (await w.tab(x)).billedAt;
    await nextAt(t0 + 30n); await w.tx(A.stranger, 'openCase', [1]); await nextAt(t0 + 80n); await w.tx(A.court, 'rule', [1, 0]);
    await nextAt(t0 + 50n + OBJECT); await w.no('too late to object', A.ben, 'object', [x]); await w.tx(A.alder, 'collect', [x]);
  });
  await test('two cases in a row are both left out of the time', async () => {
    const s1 = await w.billed(1, A.dan), s2 = await w.billed(1, A.dan), x = await w.billed(1, A.ben, 10); t0 = (await w.tab(x)).billedAt;
    await w.tx(A.dan, 'object', [s1]); await nextAt(t0 + 10n); await w.tx(A.dan, 'openCase', [1]); await nextAt(t0 + 60n); await w.tx(A.court, 'rule', [1, 0]);
    await w.tx(A.dan, 'object', [s2]); await nextAt(t0 + 70n); await w.tx(A.dan, 'openCase', [1]); await nextAt(t0 + 140n); await w.tx(A.court, 'rule', [1, 0]);
    await nextAt(t0 + 120n + OBJECT - 1n); await w.no('too early', A.alder, 'collect', [x]);
    await nextAt(t0 + 120n + OBJECT); await w.tx(A.alder, 'collect', [x]);
  });
  await test('a bill sent after a case gets the ordinary time, not more', async () => { const x = await w.billed(1, A.ben, 10); await nextAt((await w.tab(x)).billedAt + OBJECT); await w.tx(A.alder, 'collect', [x]); });
  await test('a bill whose time was over before the case began can be collected during the case', async () => { const x = await w.billed(1, A.ben, 10); await wait(OBJECT); await w.objected(1, A.dan); await w.tx(A.dan, 'openCase', [1]); await w.tx(A.alder, 'collect', [x]); await w.tx(A.court, 'rule', [1, 0]); });
  await test('the time to bill does not stand still: after a long case the held money goes back', async () => { const x = await w.opened(1, A.ben); await w.objected(1, A.dan); await w.tx(A.dan, 'openCase', [1]); await wait(BILL); await w.tx(A.ben, 'giveBack', [x]); await w.tx(A.court, 'rule', [1, 0]); await w.state(x, RETURNED); });

  // ================================================================
  await group('A court that stays silent');
  await w.join(1);
  await test('a case that is not open cannot lapse', () => w.no('no open case', A.alder, 'lapse', [1]));
  await test('a case cannot lapse one second before four exit delays are over', async () => { c = await w.objected(1); await w.tx(A.ann, 'openCase', [1]); await nextAt((await w.router(1)).caseAt + 4n * EXIT - 1n); await w.no('the court still has time', A.alder, 'lapse', [1]); });
  await test('after four exit delays anyone can close the case, and it counts as "billed right"', async () => { await nextAt((await w.router(1)).caseAt + 4n * EXIT); const rc = await w.tx(A.stranger, 'lapse', [1]); const p = await w.router(1); same(p.status, GOOD, 'status'); same(p.bond, BOND, 'deposit'); same(p.round, 1, 'round'); same(w.events(rc, 'Lapsed').length, 1, 'event'); });
  await test('a ruling that comes after that is refused', () => w.no('no open case', A.court, 'rule', [1, 1]));
  await test('a case cannot lapse twice', () => w.no('no open case', A.stranger, 'lapse', [1]));
  await test('the router can then collect the objected chat', async () => { await w.tx(A.alder, 'collect', [c]); await w.state(c, PAID); });
  await test('a court that is late but not too late can still rule', async () => { await w.objected(1); await w.tx(A.ann, 'openCase', [1]); await wait(4n * EXIT + 10n); await w.tx(A.court, 'rule', [1, 1]); same((await w.router(1)).status, BROKE, 'status'); });

  // ================================================================
  await group('Leaving');
  await w.join(1);
  c = await w.opened(1); d = await w.opened(1, A.ben);
  await test('only the owner can say that the router leaves', () => w.no('cannot leave', A.birch, 'leave', [1]));
  await test('the deposit cannot be taken without saying so first', () => w.no('not leaving', A.alder, 'takeBack', [1]));
  await test('the owner says it leaves, and the event names the earliest moment', async () => { const rc = await w.tx(A.alder, 'leave', [1]); same(w.events(rc, 'Leaving')[0].freeAt, (await w.router(1)).leaveAt + OBJECT + EXIT, 'moment'); });
  await test('saying it twice is refused', () => w.no('cannot leave', A.alder, 'leave', [1]));
  await test('a router that leaves gets no new chats', () => w.no('no such router', A.app, 'openFor', [newChat(), A.ann, 1, HOLD], HOLD));
  await test('it can still bill a chat it already has, and that makes the wait longer', async () => { const p = await w.router(1); await nextAt(p.leaveAt + 120n); await w.tx(A.alder, 'bill', [c, 10, RECEIPT]); await nextAt(p.leaveAt + OBJECT + EXIT); await w.no('too early', A.alder, 'takeBack', [1]); });
  await test('people can still object to that last bill, and an objection blocks the deposit', async () => { await w.tx(A.ann, 'object', [c]); await wait(1000); await w.no('answer the objections first', A.alder, 'takeBack', [1]); });
  await test('after a case the wait starts again, so nobody is rushed', async () => { await w.judged(1, 0); const t = (await w.see('caseClosedAt', [1]))[0]; await nextAt(t + OBJECT + EXIT - 1n); await w.no('too early', A.alder, 'takeBack', [1]); });
  await test('a stranger cannot take the deposit, to no address', async () => { await wait(10); await w.no('not leaving', A.stranger, 'takeBack', [1]); await w.no('not leaving', A.stranger, 'takeBackTo', [1, A.stranger]); });
  await test('sending the deposit to the empty address is refused', () => w.no('no address', A.alder, 'takeBackTo', [1, NOBODY]));
  await test('sending it to an address that refuses money changes nothing', async () => { await mute.set(REFUSE); await w.no('refused', A.alder, 'takeBackTo', [1, mute.addr]); same((await w.router(1)).status, GOOD, 'status'); same((await w.router(1)).bond, BOND, 'deposit'); });
  await test('after the wait the whole deposit goes to the address the owner names', async () => { const x = stranger(); const rc = await w.tx(A.alder, 'takeBackTo', [1, x]); same(await wealth(x), BOND, 'deposit'); same((await w.router(1)).status, LEFT, 'status'); same(w.events(rc, 'Left')[0].bond, BOND, 'event'); });
  await test('the deposit cannot be taken twice', () => w.no('not leaving', A.alder, 'takeBack', [1]));
  await test('a router that left cannot bill a chat that is still open', () => w.no('in court or gone', A.alder, 'bill', [d, 10, RECEIPT]));
  await test('that chat goes back to the person', async () => { await w.tx(A.stranger, 'giveBack', [d]); await w.state(d, RETURNED); });
  await test('a chat judged "billed right" can still be collected after leaving', async () => { await w.tx(A.alder, 'collect', [c]); await w.state(c, PAID); });
  await test('a billed chat the router forgot to collect is closed once: by collecting or by giving back, never both', async () => {
    await w.join(2); const x = await w.billed(2, A.dan, 100), y = await w.billed(2, A.dan, 100); await w.tx(A.alder, 'leave', [2]); await wait(OBJECT + EXIT); await w.tx(A.alder, 'takeBack', [2]);
    await w.no('in court or gone', A.dan, 'object', [x]);
    await w.tx(A.dan, 'giveBack', [x]); await w.no('nothing to collect', A.alder, 'collect', [x]); await w.tx(A.alder, 'collect', [y]); await w.no('nothing to give back', A.dan, 'giveBack', [y]);
    same(await w.balance(A.dan), 2n * HOLD - 100n * PRICE, 'Dan');
  });
  await test('the number of a router that left stays used', () => w.no('taken', A.alder, 'pledge', [1, PLEDGE, PRICE], BOND));

  // ================================================================
  await group('Attempts to take money that is not yours, and calling back while being paid');
  await w.join(1);
  const evil = await actor();
  const fundEvil = async v => { await evil.set(ACCEPT); await w.tx(A.ann, 'fund', [evil.addr], v); };
  await test('a person program that takes out money and asks again while being paid gets it only once', async () => {
    await fundEvil(1000n); await evil.callBack('withdraw', [1000]); const b = await wealth(evil.addr);
    await evil.act('withdraw', [1000]); same(await wealth(evil.addr), b + 1000n, 'received'); await evil.triedInVain('not enough money');
  });
  await test('taking out money to a program that refuses it leaves the balance as it was', async () => { await fundEvil(1000n); await evil.set(REFUSE); let r; try { await evil.act('withdraw', [1000]); } catch (x) { r = x.reason; } same(r, 'refused', 'answer'); same(await w.balance(evil.addr), 1000, 'balance'); });
  await test('an objector that calls "pay" again while being paid gets one share, and the others get theirs', async () => {
    await w.join(2, A.birch, 600n); const x = stranger(), y = stranger(); await evil.callBack('pay', [2, 0, 9]); const b = await wealth(evil.addr);
    for (const z of [x, evil.addr, y]) await w.objected(2, z, 1000, A.birch); await w.judged(2, 1); await w.tx(A.ann, 'pay', [2, 0, 9]);
    same(await wealth(evil.addr), b + 100n + HOLD, 'the caller-back'); same(await wealth(x), 100n + HOLD, 'first'); same(await wealth(y), 100n + HOLD, 'last');
    await w.tx(A.ann, 'pay', [2, 0, 9]); same(await wealth(evil.addr), b + 100n + HOLD, 'the caller-back, second round');
  });
  await test('an objector that asks for its chat to be given back while being paid is refused', async () => { await w.join(3, A.birch, 600n); const x = await w.objected(3, evil.addr, 1000, A.birch); await evil.callBack('giveBack', [x]); await w.judged(3, 1); await w.tx(A.ann, 'pay', [3, 0, 1]); await evil.triedInVain('nothing to give back'); });
  await evil.set(ACCEPT); await evil.act('pledge', [4, PLEDGE, PRICE], BOND);
  const evilBill = async (tokens = 100) => { const x = await w.opened(4, A.dan); await evil.act('bill', [x, tokens, RECEIPT]); return x; };
  await test('a router program that collects the same chat again while being paid gets one fee', async () => { const x = await evilBill(); await wait(OBJECT); await evil.callBack('collect', [x]); const b = await wealth(evil.addr); await w.tx(A.ann, 'collect', [x]); same(await wealth(evil.addr), b + 100n * PRICE, 'fee'); await evil.triedInVain('nothing to collect'); });
  await test('a router program that refuses its fee cannot keep the rest of the person locked: the fee waits in its balance', async () => { const x = await evilBill(); await wait(OBJECT); await evil.set(REFUSE); const dan = await w.balance(A.dan), b = await w.balance(evil.addr); await w.tx(A.dan, 'collect', [x]); same(await w.balance(A.dan), dan + HOLD - 100n * PRICE, 'Dan'); same(await w.balance(evil.addr), b + 100n * PRICE, 'router'); await w.state(x, PAID); });
  await test('a router program that burns all its gas cannot block the person either', async () => { const x = await evilBill(); await wait(OBJECT); await evil.set(BURNGAS); await w.tx(A.dan, 'collect', [x], 0n, 400000n); await w.state(x, PAID); });
  await test('nobody can make a fee fail on purpose by bringing too little gas', async () => { const x = await evilBill(); await wait(OBJECT); await evil.set(ACCEPT); await w.no('send more gas', A.dan, 'collect', [x], 0n, 200000n); await w.state(x, BILLED); await w.tx(A.dan, 'collect', [x]); });
  await test('people who burn gas or send back a huge answer cannot stop the payout of the others', async () => {
    const burner = await actor(), shouter = await actor(), y = stranger(); await burner.set(BURNGAS); await shouter.set(HUGE);
    await w.join(5, A.birch, 600n); for (const z of [burner.addr, shouter.addr, y]) await w.objected(5, z, 1000, A.birch); await w.judged(5, 1);
    await w.tx(A.ann, 'pay', [5, 0, 3], 0n, 1000000n); same(await wealth(y), 100n + HOLD, 'the last person'); same(await wealth(burner.addr), 0, 'gas burner'); same(await wealth(shouter.addr), 0, 'huge answer');
  });
  await test('a payout with too little gas stops as a whole and can simply be repeated', async () => { await w.join(6, A.birch, 600n); const people = []; for (let i = 0; i < 6; i++) { people.push(stranger()); await w.objected(6, people[i], 1000, A.birch); } await w.judged(6, 1); await w.no('send more gas', A.ann, 'pay', [6, 0, 6], 0n, 380000n); same(await wealth(people[0]), 0, 'nobody yet'); await w.tx(A.ann, 'pay', [6, 0, 6]); same(await wealth(people[5]), 50n + HOLD, 'last'); });
  await test('a router program that takes its deposit home twice in one go gets it once', async () => { await evil.set(ACCEPT); await evil.act('leave', [4]); await wait(OBJECT + EXIT); await evil.callBack('takeBack', [4]); const b = await wealth(evil.addr); await evil.act('takeBack', [4]); same(await wealth(evil.addr), b + BOND, 'deposit'); await evil.triedInVain('not leaving'); });
  await test('a router program that cannot receive money can send its deposit to another address', async () => { await evil.set(ACCEPT); await evil.act('pledge', [7, PLEDGE, PRICE], 5000n); await evil.act('leave', [7]); await wait(OBJECT + EXIT); await evil.set(REFUSE); let r; try { await evil.act('takeBack', [7]); } catch (x) { r = x.reason; } same(r, 'refused', 'to itself'); const x = stranger(); await evil.act('takeBackTo', [7, x]); same(await wealth(x), 5000, 'deposit'); });
  await test('a router that sues itself through a pretend person always loses at least half of its deposit', async () => { await w.join(8, A.cedar, 1000n); const x = stranger(); await w.objected(8, x, 1000, A.cedar); await w.judged(8, 1); await w.tx(A.cedar, 'pay', [8, 0, 1]); same(await wealth(x), 500n + HOLD, 'back in its own pocket'); });

  // ================================================================
  // The Kleros adapter as it is today (chain/TripCourt.json). No copy of a public network: stand-in addresses take the
  // places of the Kleros programs, and only the path "room's answer, nobody appeals, carry it out" is used.
  await group('The court is a program: chain/src/TripCourt.sol, unchanged');
  const APPEAL = 60n, room = A.court;
  const courtAddr = (await send(A.maker, null, COURT.bytecode + CI.encodeDeploy([A.cat, A.dan, room, APPEAL]).slice(2))).contractAddress;
  const courtTx = (from, fn, args) => send(from, courtAddr, CI.encodeFunctionData(fn, args));
  const courtNo = async (from, fn, args, why) => { let r = 'accepted'; try { await courtTx(from, fn, args); } catch (x) { r = x.reason; } same(r, why, fn); };
  w = await World.make(courtAddr);
  await test('TripCourt is made first, then Meter with TripCourt as its court, then the two are bound', async () => { await courtTx(A.maker, 'bind', [w.addr]); same((await w.see('court'))[0], courtAddr, 'court'); await courtNo(A.maker, 'bind', [w.addr], 'bound already'); });
  await w.join(1); await w.join(2, A.birch);
  c = await w.objected(1, A.ann); d = await w.objected(2, A.ben, 1000, A.birch);
  await w.tx(A.stranger, 'openCase', [1]); await w.tx(A.stranger, 'openCase', [2]);
  await test('the room cannot rule on Meter directly any more', () => w.no('only court', room, 'rule', [1, 1]));
  await test("the room's answer is only written down first; Meter does not change", async () => { await courtTx(room, 'roomRules', [1, 1]); await courtTx(room, 'roomRules', [2, 2]); same((await w.router(1)).status, INCOURT, 'status'); });
  await test('it cannot be carried out while an appeal is still possible', () => courtNo(A.stranger, 'execute', [1], 'the appeal time is not over'));
  await test('after the appeal time TripCourt delivers "overcharged" to Meter, and the person is paid', async () => { await wait(APPEAL + 1n); const rc = await courtTx(A.stranger, 'execute', [1]); same(w.events(rc, 'Ruled')[0].ruling, 1, 'ruling'); same((await w.router(1)).status, BROKE, 'status'); const b = await wealth(A.ann); await w.tx(A.stranger, 'pay', [1, 0, 1]); same(await wealth(A.ann), b + BOND / 2n + HOLD, 'Ann'); });
  await test('TripCourt delivers "billed right" (its answer 2) to Meter, and the router collects', async () => { const rc = await courtTx(A.stranger, 'execute', [2]); same(w.events(rc, 'Ruled')[0].ruling, 2, 'ruling'); same((await w.router(2)).status, GOOD, 'status'); await w.tx(A.birch, 'collect', [d]); await w.state(d, PAID); });
  await test('the same answer cannot be carried out twice', () => courtNo(A.stranger, 'execute', [1], 'nothing to carry out'));

  // ================================================================
  await group('A big case, and what each call costs');
  await test('200 people object, one ruling, and everybody is paid in slices of 1, 39 and 160', async () => {
    await w.join(1); await w.join(2, A.birch);
    const people = Array.from({ length: 200 }, stranger); let last;
    for (const [i, x] of people.entries()) {
      const ch = newChat(); const o = await w.tx(A.app, 'openFor', [ch, x, 1, HOLD], HOLD); const b = await w.tx(A.alder, 'bill', [ch, 1000, RECEIPT]); const j = await w.tx(A.app, 'object', [ch]);
      if (i === 199) last = [o, b, j];
    }
    gas.push(['openFor', used(last[0])], ['bill', used(last[1])], ['object', used(last[2])]);
    const ch = await w.billed(2, A.ann, 100, A.birch); await wait(OBJECT); gas.push(['collect', used(await w.tx(A.stranger, 'collect', [ch]))]);
    gas.push(['openCase', used(await w.tx(A.stranger, 'openCase', [1]))]);
    const r = used(await w.tx(A.court, 'rule', [1, 1])); gas.push(['rule, 200 objected chats', r]);
    if (Math.abs(r - gas.find(g => g[0] === 'rule, 2 objected chats')[1]) > 2000) throw new Error('the cost of a ruling depends on the number of people');
    const burned = await wealth(BURN);
    for (const [from, to] of [[0, 1], [1, 40], [40, 200]]) await w.tx(A.stranger, 'pay', [1, from, to]);
    const share = BOND / 400n + HOLD; for (const x of people) same(await wealth(x), share, 'person');
    same(await wealth(BURN), burned + BOND / 2n, 'burned'); same(await wealth(w.addr), await w.balance(A.ann) + BOND, 'left in the contract');
  });
  await test('paying 1, 40 and 200 people in one call each fits in a block', async () => {
    for (const [k, id] of [[1, 11], [40, 12], [200, 13]]) {
      await w.join(id, A.cedar); for (let i = 0; i < k; i++) await w.objected(id, stranger(), 1000, A.cedar);
      await w.judged(id, 1); const rc = await w.tx(A.stranger, 'pay', [id, 0, k]); same(w.events(rc, 'Paid').length, k, 'payments'); gas.push(['pay, ' + k + (k === 1 ? ' person' : ' people') + ' (and the burn)', used(rc)]);
    }
  });
  await test('the money added up after every single case above', async () => { if (moneyChecks < n - 1 - failed) throw new Error('only ' + moneyChecks + ' checks for ' + (n - 1) + ' cases'); });
}

(async () => {
  let crashed = false;
  const stop = () => { if (chain) chain.kill('SIGKILL'); process.exit(1); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  try {
    execFileSync(path.join(BIN, 'forge'), ['build', '--offline'], { cwd: at('chain'), stdio: 'pipe' });
    METER = load('chain/Meter.json'); COURT = load('chain/TripCourt.json');
    const act = load('chain/out/MeterHelpers.sol/Actor.json'); ACTOR = { abi: act.abi, bytecode: act.bytecode.object };
    I = new ethers.Interface(METER.abi); CI = new ethers.Interface(COURT.abi); AI = new ethers.Interface(ACTOR.abi);
    await startChain();
    await run();
  } catch (e) { crashed = true; console.error('\nThe test itself stopped: ' + (e && e.stack || e)); } finally { await stopChain(); }
  if (gas.length) { console.log('\nGas (units of work on the chain)'); for (const [k, v] of gas) console.log('  ' + k.padEnd(34) + String(v).padStart(9)); }
  console.log('The money was added up ' + moneyChecks + ' times.');
  if (crashed) { n++; failed++; }
  console.log('\n' + (failed ? failed + ' OF ' + n + ' CASES FAILED' : 'ALL ' + n + ' CASES PASSED'));
  process.exit(failed ? 1 : 0);
})();
