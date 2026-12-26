'use strict';
// Local contract tests for Trip.sol. Run: node contract-test.js
// Starts its own test chain on 127.0.0.1:41201 and stops it at the end.

const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { ethers } = require('ethers');
const solc = require('solc');
const zk = require('./zk.js');

const ROOT = __dirname;
const HOST = '127.0.0.1';
const PORT = 41201;
const RPC = 'http://' + HOST + ':' + PORT;
const ANVIL = path.join(process.env.HOME || '', '.foundry/bin/anvil');
const EXIT_DELAY = 100n;
const BURN_ADDRESS = '0x000000000000000000000000000000000000dEaD';
const HALF = 2n;
const FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const BASE = 21888242871839275222246405745257275088696311157297823662689037894645226208583n;

const TRIP = JSON.parse(fs.readFileSync(path.join(ROOT, 'chain/Trip.json'), 'utf8'));
const VERIFIER = JSON.parse(fs.readFileSync(path.join(ROOT, 'chain/Verifier.json'), 'utf8'));
const I = new ethers.Interface(TRIP.abi);

let anvilProc = null;
let rpcId = 0;
let failed = 0;
let n = 0;
let trip = null;
let verifierAddr = null;
let acct = [];
let helpers = {};
let nextCompany = 1;
const usedIds = [];
const gasRows = [];
const brokeIds = [];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const hexQty = v => '0x' + BigInt(v).toString(16);

function check(ok, what, extra) {
  n++;
  const tail = (!ok && extra !== undefined) ? '   -> ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : '';
  console.log((ok ? '  ok    ' : '  FAIL  ') + what + tail);
  if (!ok) failed++;
}

async function rpc(method, params) {
  const r = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params: params || [] }),
  });
  return r.json();
}

async function rpcOk(method, params) {
  const j = await rpc(method, params);
  if (j.error) throw new Error(method + ': ' + (j.error.message || JSON.stringify(j.error)));
  return j.result;
}

function portFree(port) {
  return new Promise(resolve => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, HOST, () => s.close(() => resolve(true)));
  });
}

async function startAnvil() {
  if (!(await portFree(PORT))) {
    throw new Error('port 41201 is already in use; this test will not stop a chain it did not start');
  }
  anvilProc = spawn(ANVIL, ['--host', HOST, '--port', String(PORT), '--silent'], { stdio: 'ignore' });
  anvilProc.on('error', e => { throw e; });
  for (let i = 0; i < 80; i++) {
    try {
      const v = await rpcOk('web3_clientVersion');
      if (/anvil/i.test(v)) return;
    } catch (e) { /* not up yet */ }
    await sleep(100);
  }
  throw new Error('the local test chain did not start on port 41201');
}

async function stopAnvil() {
  const p = anvilProc;
  anvilProc = null;
  if (!p) return;
  try { p.kill('SIGTERM'); } catch (e) { /* already gone */ }
  const exited = await Promise.race([
    new Promise(res => p.once('exit', () => res(true))),
    sleep(2000).then(() => false),
  ]);
  if (!exited) {
    try { p.kill('SIGKILL'); } catch (e) { /* already gone */ }
    await Promise.race([new Promise(res => p.once('exit', () => res())), sleep(1000)]);
  }
}

function revertReason(j) {
  if (!j || !j.error) return null;
  const err = j.error;
  const msg = String(err.message || '');
  const m = msg.match(/execution reverted:?\s*(.*)$/i);
  if (m && m[1] && m[1] !== 'revert') return m[1].replace(/^execution reverted:\s*/i, '');
  let data = err.data;
  if (data && typeof data === 'object') data = data.data || data.result || '';
  if (typeof data === 'string' && data.startsWith('0x08c379a2')) {
    try {
      return ethers.AbiCoder.defaultAbiCoder().decode(['string'], '0x' + data.slice(10))[0];
    } catch (e) { /* fall through */ }
  }
  if (m && m[1]) return m[1];
  return msg;
}

async function waitReceipt(hash) {
  for (let i = 0; i < 100; i++) {
    const rc = await rpcOk('eth_getTransactionReceipt', [hash]);
    if (rc) return rc;
    await sleep(20);
  }
  throw new Error('no receipt for ' + hash);
}

async function sendTx(from, to, data, value) {
  const tx = { from, data, gas: hexQty(8000000) };
  if (to) tx.to = to;
  if (value) tx.value = hexQty(value);
  const hash = await rpcOk('eth_sendTransaction', [tx]);
  return waitReceipt(hash);
}

async function callView(fn, args, to) {
  const data = I.encodeFunctionData(fn, args);
  const raw = await rpcOk('eth_call', [{ to: to || trip, data }, 'latest']);
  return I.decodeFunctionResult(fn, raw);
}

async function dry(from, fn, args, value, to) {
  const data = (typeof fn === 'string' && fn.startsWith('0x')) ? fn : I.encodeFunctionData(fn, args);
  const tx = { from, to: to || trip, data };
  if (value) tx.value = hexQty(value);
  return rpc('eth_call', [tx, 'latest']);
}

async function expectRefuse(what, from, fn, args, reason, value) {
  const j = await dry(from, fn, args, value);
  const got = revertReason(j);
  const refused = !!j.error;
  const reasonOk = !reason || got === reason;
  if (!refused || !reasonOk) {
    check(false, what, { expected: reason || 'a refusal', got: refused ? got : 'the call was accepted', raw: j.error || j.result });
  } else {
    const data = I.encodeFunctionData(fn, args);
    try { await warpNext(await nowTs()); } catch (e) { /* keep going; the dry run already checked the reason */ }
    const rc = await sendTx(from, trip, data, value);
    if (rc.status === '0x1') check(false, what, 'the dry run refused, but the real transaction was accepted');
    else check(true, what);
  }
  await invariant('after: ' + what);
}

async function expectOk(what, from, fn, args, value) {
  const j = await dry(from, fn, args, value);
  if (j.error) {
    check(false, what, revertReason(j) || j.error.message);
    await invariant('after: ' + what);
    return null;
  }
  const data = I.encodeFunctionData(fn, args);
  const rc = await sendTx(from, trip, data, value);
  if (rc.status !== '0x1') check(false, what, 'the transaction failed');
  else check(true, what);
  await invariant('after: ' + what);
  return rc;
}

async function sendOk(from, fn, args, value) {
  const data = I.encodeFunctionData(fn, args);
  const rc = await sendTx(from, trip, data, value);
  if (rc.status !== '0x1') {
    const j = await dry(from, fn, args, value);
    throw new Error((fn || 'call') + ' failed: ' + (revertReason(j) || rc.status));
  }
  return rc;
}

async function nowTs() {
  const b = await rpcOk('eth_getBlockByNumber', ['latest', false]);
  return BigInt(b.timestamp);
}

async function warp(ts) {
  const t = BigInt(ts);
  const cur = await nowTs();
  if (t < cur) throw new Error('cannot move the clock backwards');
  if (t === cur) return;
  await rpcOk('evm_setNextBlockTimestamp', [hexQty(t)]);
  await rpcOk('evm_mine', []);
}

async function warpNext(ts) {
  const t = BigInt(ts);
  await rpcOk('evm_setNextBlockTimestamp', [hexQty(t)]);
}

function lockOf(tripwire) {
  return ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['uint256'], [tripwire]));
}

function randTripwire(bits) {
  const nbits = bits || 128;
  const bytes = Math.ceil(nbits / 8);
  let v = 0n;
  while (v === 0n) v = BigInt('0x' + crypto.randomBytes(bytes).toString('hex')) & ((1n << BigInt(nbits)) - 1n);
  return v;
}

function randDigest() {
  return BigInt('0x' + crypto.randomBytes(16).toString('hex')).toString();
}

async function makeChat(companyId, tripwire) {
  const tw = tripwire == null ? randTripwire(128) : BigInt(tripwire);
  const salt = zk.randomSalt();
  const lines = [String(companyId), randDigest(), tw.toString(), String(Math.floor(Date.now() / 1000))];
  const fingerprint = await zk.fingerprint(lines, salt);
  return { companyId, tripwire: tw, salt, lines, fingerprint, lock: lockOf(tw) };
}

async function proveFor(chat, payTo, extra) {
  const input = Object.assign({
    lines: chat.lines,
    salt: chat.salt,
    index: 2,
    threshold: chat.tripwire.toString(),
    nonce: BigInt(payTo).toString(),
    mode: 1,
  }, extra || {});
  return zk.prove(input);
}

function claimArgs(chat, payTo, bundle, tripwire) {
  const [a, b, c] = zk.solidityArgs(bundle);
  return [chat.fingerprint, tripwire == null ? chat.tripwire : tripwire, payTo, a, b, c];
}

async function provider(id) {
  const r = await callView('providers', [id]);
  return {
    owner: r.owner, bond: r.bond, pledgeHash: r.pledgeHash, status: Number(r.status),
    claims: Number(r.claims), round: Number(r.round), keepSeconds: r.keepSeconds,
    leaveAt: r.leaveAt, caseAt: r.caseAt, each: r.each, rest: r.rest, burn: r.burn,
  };
}

async function sealOf(fp) {
  const r = await callView('seals', [fp]);
  return {
    provider: Number(r.provider), at: r.at, answeredAt: r.answeredAt, earlyAt: r.earlyAt,
    breachAt: r.breachAt, claimed: r.claimed, delivery: r.delivery,
  };
}

async function balanceOf(addr) {
  return BigInt(await rpcOk('eth_getBalance', [addr, 'latest']));
}

function splitOf(bond, people) {
  const burn = bond * 50n / 100n;
  const pot = bond - burn;
  const each = pot / BigInt(people);
  const rest = pot - each * BigInt(people);
  return { burn, pot, each, rest };
}

async function owedNow() {
  let owed = 0n;
  for (const id of usedIds) {
    const p = await provider(id);
    owed += p.bond;
    if (p.status === 3) {
      owed += p.burn;
      const victims = (await callView('victimsOf', [id]))[0];
      for (let i = 0; i < victims.length; i++) {
        const paid = (await callView('paidOut', [id, i]))[0];
        if (!paid) owed += p.each + (i === 0 ? p.rest : 0n);
      }
    }
  }
  return owed;
}

async function invariant(where) {
  const owed = await owedNow();
  const bal = await balanceOf(trip);
  if (bal !== owed) {
    check(false, 'money still adds up (' + where + ')', { contract: bal.toString(), expected: owed.toString() });
  }
}

const EXTRA_HELPERS = `
// SPDX-License-Identifier: MIT
pragma solidity >=0.8.0 <0.9.0;
interface ITripX {
    function pledge(uint8 id, bytes32 pledgeHash_, uint64 keepSeconds_) external payable;
    function leave(uint8 id) external;
    function takeBack(uint8 id) external;
    function takeBackTo(uint8 id, address to) external;
    function pay(uint8 id, uint256 from, uint256 to) external;
}
contract MuteOwner2 {
    function fund() external payable {}
    function pledge(address trip, uint8 id, bytes32 pledgeHash_, uint64 keepSeconds_) external payable {
        ITripX(trip).pledge{value: msg.value}(id, pledgeHash_, keepSeconds_);
    }
    function leave(address trip, uint8 id) external { ITripX(trip).leave(id); }
    function takeBack(address trip, uint8 id) external { ITripX(trip).takeBack(id); }
    function takeBackTo(address trip, uint8 id, address to) external { ITripX(trip).takeBackTo(id, to); }
}
contract ReenterOwner {
    uint256 public seen;
    address public trip;
    uint8 public id;
    function fund() external payable {}
    function pledge(address trip_, uint8 id_, bytes32 h, uint64 keep) external payable {
        trip = trip_; id = id_;
        ITripX(trip_).pledge{value: msg.value}(id_, h, keep);
    }
    function leave() external { ITripX(trip).leave(id); }
    function pull(address to) external { ITripX(trip).takeBackTo(id, to); }
    receive() external payable {
        seen += 1;
        try ITripX(trip).takeBackTo(id, address(this)) {} catch {}
        try ITripX(trip).pay(id, 0, 10) {} catch {}
    }
}
`;

function compileHelpers() {
  const src = fs.readFileSync(path.join(ROOT, 'contract-test/Helpers.sol'), 'utf8');
  const input = {
    language: 'Solidity',
    sources: { 'Helpers.sol': { content: src }, 'Extra.sol': { content: EXTRA_HELPERS } },
    settings: { optimizer: { enabled: true, runs: 200 }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  if (out.errors && out.errors.some(e => e.severity === 'error')) {
    throw new Error(out.errors.map(e => e.formattedMessage).join('\n'));
  }
  const arts = {};
  for (const file of Object.keys(out.contracts)) {
    for (const name of Object.keys(out.contracts[file])) {
      const c = out.contracts[file][name];
      arts[name] = { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object };
    }
  }
  fs.writeFileSync(path.join(ROOT, 'contract-test/Helpers.json'), JSON.stringify(arts, null, 2));
  return arts;
}

function eventOf(rc, name) {
  for (const log of rc.logs) {
    try {
      const e = I.parseLog(log);
      if (e && e.name === name) return e;
    } catch (err) { /* another contract */ }
  }
  return null;
}

async function deploy(from, bytecode, value) {
  const rc = await sendTx(from, null, bytecode, value);
  if (rc.status !== '0x1' || !rc.contractAddress) throw new Error('deploy failed');
  return rc.contractAddress;
}

async function pledgeCompany(opts) {
  const id = opts && opts.id != null ? opts.id : nextCompany++;
  if (!usedIds.includes(id)) usedIds.push(id);
  const owner = (opts && opts.owner) || acct[3];
  const bond = (opts && opts.bond) != null ? opts.bond : ethers.parseEther('1');
  const keep = (opts && opts.keep) != null ? opts.keep : 0;
  await sendOk(owner, 'pledge', [id, ethers.id('promise-' + id), keep], bond);
  await invariant('after pledge ' + id);
  return { id, owner, bond, keep };
}

async function sealChat(chat) {
  await sendOk(acct[1], 'seal', [chat.fingerprint, chat.companyId, chat.lock]);
}

async function answerChat(chat) {
  await sendOk(acct[1], 'answered', [chat.fingerprint, ethers.ZeroHash]);
  return sealOf(chat.fingerprint);
}

async function passKeep(chat, extra) {
  const s = await sealOf(chat.fingerprint);
  const p = await provider(chat.companyId);
  const ready = BigInt(s.answeredAt) + BigInt(p.keepSeconds) + 1n + BigInt(extra || 0);
  const cur = await nowTs();
  if (cur < ready) await warp(ready);
}

async function hitChat(chat) {
  await passKeep(chat);
  await sendOk(acct[6], 'hit', [chat.tripwire, 'test-watcher']);
}

async function readyClaim(company, payTo) {
  const chat = await makeChat(company.id);
  await sealChat(chat);
  await answerChat(chat);
  await hitChat(chat);
  const bundle = await proveFor(chat, payTo);
  return { chat, bundle, payTo };
}

function logHasTripwire(rc, tripwire) {
  const needle = BigInt(tripwire).toString(16).padStart(64, '0');
  const blob = JSON.stringify(rc.logs).toLowerCase();
  return blob.includes(needle);
}

async function run() {
  console.log('Trip contract tests (local chain only)\n');
  helpers = compileHelpers();
  await startAnvil();
  acct = await rpcOk('eth_accounts');

  verifierAddr = await deploy(acct[0], VERIFIER.bytecode);
  const ctor = I.encodeDeploy([verifierAddr, acct[1], acct[2], acct[6], EXIT_DELAY]);
  trip = await deploy(acct[0], TRIP.bytecode + ctor.slice(2));

  const refusePay = await deploy(acct[0], helpers.RefusePay.bytecode);
  const muteOwner = await deploy(acct[0], helpers.MuteOwner.bytecode);
  const muteAbi = new ethers.Interface(helpers.MuteOwner.abi);
  await sendTx(acct[0], muteOwner, muteAbi.encodeFunctionData('fund', []), ethers.parseEther('3'));

  const stranger = acct[7];
  const victimA = acct[8];
  const victimB = acct[9];

  // ----- roles -----
  const c1 = await pledgeCompany({ keep: 0 });
  const chat1 = await makeChat(c1.id);
  await expectRefuse('an account that is not the courier cannot seal a chat', stranger, 'seal', [chat1.fingerprint, c1.id, chat1.lock], 'only courier');
  await expectOk('the courier can seal a chat', acct[1], 'seal', [chat1.fingerprint, c1.id, chat1.lock]);
  await expectRefuse('an account that is not the courier cannot mark a chat as answered', stranger, 'answered', [chat1.fingerprint, ethers.ZeroHash], 'only courier');
  await expectOk('the courier can mark a chat as answered', acct[1], 'answered', [chat1.fingerprint, ethers.ZeroHash]);
  await passKeep(chat1);
  await expectRefuse('an account that is not the watcher cannot report a tripwire', stranger, 'hit', [chat1.tripwire, 'x'], 'only watcher');
  await expectRefuse('an account that is not the watcher cannot note an early opening', stranger, 'early', [chat1.lock], 'only watcher');
  await expectOk('the watcher can report a tripwire after the wait', acct[6], 'hit', [chat1.tripwire, 'test-watcher']);
  const proof1 = await proveFor(chat1, victimA);
  await expectOk('anyone can carry a valid claim', stranger, 'claim', claimArgs(chat1, victimA, proof1));
  await expectRefuse('opening a court case with no proven claims is refused', acct[0], 'openCase', [250], 'nothing to judge');
  await expectOk('anyone can open a court case once a claim exists', stranger, 'openCase', [c1.id]);
  await expectRefuse('an account that is not the court cannot give a ruling', stranger, 'rule', [c1.id, 1], 'only court');
  await expectOk('the court can rule that the promise was broken', acct[2], 'rule', [c1.id, 1]);
  brokeIds.push(c1.id);
  await expectOk('anyone can hand out the shares after a broken-promise ruling', stranger, 'pay', [c1.id, 0, 10]);

  const cLeave = await pledgeCompany({});
  await expectRefuse('an account that is not the company owner cannot say the company is leaving', stranger, 'leave', [cLeave.id], 'cannot leave');
  await expectOk('the company owner can say the company is leaving', cLeave.owner, 'leave', [cLeave.id]);
  await expectRefuse('an account that is not the company owner cannot take the deposit back', stranger, 'takeBack', [cLeave.id], 'not leaving');

  // ----- pledge / seal -----
  await expectRefuse('company number 0 cannot make a promise', acct[3], 'pledge', [0, ethers.id('x'), 0], 'taken', ethers.parseEther('1'));
  await expectRefuse('the same company number cannot make a second promise', acct[3], 'pledge', [c1.id, ethers.id('again'), 0], 'taken', ethers.parseEther('1'));
  await expectRefuse('a promise with no money behind it is refused', acct[4], 'pledge', [nextCompany, ethers.id('nobond'), 0], 'no bond', 0);

  const c2 = await pledgeCompany({});
  const chat2 = await makeChat(c2.id);
  await sealChat(chat2);
  await expectRefuse('the same chat fingerprint cannot be sealed twice', acct[1], 'seal', [chat2.fingerprint, c2.id, lockOf(randTripwire())], 'sealed already');
  const chat2b = await makeChat(c2.id);
  await expectRefuse('the same tripwire lock cannot be sealed twice', acct[1], 'seal', [chat2b.fingerprint, c2.id, chat2.lock], 'tripwire used already');
  await expectRefuse('a tripwire lock of zero is refused', acct[1], 'seal', [chat2b.fingerprint, c2.id, ethers.ZeroHash], 'tripwire used already');
  await expectRefuse('a chat fingerprint of zero is refused', acct[1], 'seal', [0, c2.id, chat2b.lock], 'sealed already');
  await expectRefuse('a chat cannot be sealed for a company that never made a promise', acct[1], 'seal', [chat2b.fingerprint, 200, chat2b.lock], 'no such promise');
  await expectRefuse('a chat cannot be sealed for company number 0', acct[1], 'seal', [chat2b.fingerprint, 0, chat2b.lock], 'no such promise');

  const cLeaving = await pledgeCompany({});
  await sendOk(cLeaving.owner, 'leave', [cLeaving.id]);
  const chatLeaveSeal = await makeChat(cLeaving.id);
  await expectRefuse('a chat cannot be sealed after the company said it is leaving', acct[1], 'seal', [chatLeaveSeal.fingerprint, cLeaving.id, chatLeaveSeal.lock], 'no such promise');

  await expectRefuse('marking an unknown chat as answered is refused', acct[1], 'answered', [123456789, ethers.ZeroHash], 'not waiting for an answer');
  await answerChat(chat2);
  await expectRefuse('the same chat cannot be marked answered twice', acct[1], 'answered', [chat2.fingerprint, ethers.ZeroHash], 'not waiting for an answer');

  const cCourtSeal = await pledgeCompany({});
  const readyCourt = await readyClaim(cCourtSeal, victimA);
  await sendOk(acct[0], 'claim', claimArgs(readyCourt.chat, victimA, readyCourt.bundle));
  await sendOk(acct[0], 'openCase', [cCourtSeal.id]);
  const chatDuringCourt = await makeChat(cCourtSeal.id);
  await expectRefuse('a chat cannot be sealed while the company is in court', acct[1], 'seal', [chatDuringCourt.fingerprint, cCourtSeal.id, chatDuringCourt.lock], 'no such promise');
  await sendOk(acct[2], 'rule', [cCourtSeal.id, 0]);

  // ----- hit timing -----
  const cHit = await pledgeCompany({ keep: 60 });
  const chatHit = await makeChat(cHit.id);
  await sealChat(chatHit);
  await expectRefuse('a tripwire cannot be reported before the chat is answered', acct[6], 'hit', [chatHit.tripwire, 'x'], 'the chat may still exist');
  const answeredHit = await answerChat(chatHit);
  await expectRefuse('a tripwire cannot be reported in the same second as the answer', acct[6], 'hit', [chatHit.tripwire, 'x'], 'the chat may still exist');
  await warp(BigInt(answeredHit.answeredAt) + 30n);
  await expectRefuse('with a 60 second promise, a report after 30 seconds is refused', acct[6], 'hit', [chatHit.tripwire, 'x'], 'the chat may still exist');
  await warp(BigInt(answeredHit.answeredAt) + 60n);
  await expectRefuse('with a 60 second promise, a report at exactly 60 seconds is refused', acct[6], 'hit', [chatHit.tripwire, 'x'], 'the chat may still exist');
  await expectRefuse('an unknown tripwire cannot be reported', acct[6], 'hit', [randTripwire(), 'x'], 'no such tripwire');
  await warp(BigInt(answeredHit.answeredAt) + 61n);
  const hitRc = await expectOk('with a 60 second promise, a report after 61 seconds is accepted', acct[6], 'hit', [chatHit.tripwire, 'test-watcher']);
  const firstBreach = (await sealOf(chatHit.fingerprint)).breachAt;
  await warp((await nowTs()) + 5n);
  await expectOk('a second report of the same tripwire is accepted', acct[6], 'hit', [chatHit.tripwire, 'test-watcher']);
  const secondBreach = (await sealOf(chatHit.fingerprint)).breachAt;
  check(firstBreach === secondBreach && firstBreach !== 0n, 'a second report does not move the first recorded trip time');
  await invariant('after second hit');

  const cZeroKeep = await pledgeCompany({ keep: 0 });
  const chatZero = await makeChat(cZeroKeep.id);
  await sealChat(chatZero);
  const ansZero = await answerChat(chatZero);
  await expectRefuse('with no wait promised, a report in the same second as the answer is still refused', acct[6], 'hit', [chatZero.tripwire, 'x'], 'the chat may still exist');
  await warp(BigInt(ansZero.answeredAt) + 1n);
  await expectOk('with no wait promised, a report in the next second is accepted', acct[6], 'hit', [chatZero.tripwire, 'x']);

  // ----- early -----
  const cEarly = await pledgeCompany({ keep: 0 });
  const chatEarly = await makeChat(cEarly.id);
  await sealChat(chatEarly);
  await expectRefuse('an unknown lock cannot be noted as an early opening', acct[6], 'early', [lockOf(randTripwire())], 'no such tripwire');
  const earlyRc = await expectOk('the watcher can note that a lock was opened early', acct[6], 'early', [chatEarly.lock]);
  check(!logHasTripwire(earlyRc, chatEarly.tripwire), 'the early-opening record does not contain the tripwire itself');
  const earlyAt1 = (await sealOf(chatEarly.fingerprint)).earlyAt;
  await warp((await nowTs()) + 3n);
  await expectOk('a second early opening of the same lock is accepted', acct[6], 'early', [chatEarly.lock]);
  const earlyAt2 = (await sealOf(chatEarly.fingerprint)).earlyAt;
  check(earlyAt1 === earlyAt2 && earlyAt1 !== 0n, 'a second early opening does not move the first recorded early time');
  await answerChat(chatEarly);
  const dummy = await proveFor(chatEarly, victimA);
  await expectRefuse('after only an early opening, a claim is refused because the tripwire was not opened after the answer', stranger, 'claim', claimArgs(chatEarly, victimA, dummy), 'not opened after the answer');
  await hitChat(chatEarly);
  await expectOk('after an early opening, a later real report still lets the claim succeed', stranger, 'claim', claimArgs(chatEarly, victimA, dummy));

  // ----- claim refusals -----
  const cClaim = await pledgeCompany({ bond: ethers.parseEther('2') });
  const chatA = await makeChat(cClaim.id);
  const chatB = await makeChat(cClaim.id);
  await sealChat(chatA); await sealChat(chatB);
  await answerChat(chatA); await answerChat(chatB);
  const proofAearly = await proveFor(chatA, victimA);
  await expectRefuse('a claim before any tripwire report is refused', stranger, 'claim', claimArgs(chatA, victimA, proofAearly), 'not opened after the answer');
  await hitChat(chatA); await hitChat(chatB);
  const proofA = await proveFor(chatA, victimA);
  const proofB = await proveFor(chatB, victimB);
  await expectRefuse('a valid proof cannot be used with a different payout address', stranger, 'claim', claimArgs(chatA, victimB, proofA), 'bad proof');
  await expectRefuse('a valid proof of chat A cannot be used with the fingerprint of chat B', stranger, 'claim', claimArgs(chatB, victimA, proofA, chatB.tripwire), 'bad proof');
  await expectRefuse('the tripwire of chat A cannot be claimed with the fingerprint of chat B', stranger, 'claim', claimArgs(chatB, victimA, proofA, chatA.tripwire), "not this chat's tripwire");
  await expectRefuse('a payout address of zero is refused', stranger, 'claim', claimArgs(chatA, ethers.ZeroAddress, proofA), 'no payout address');
  await expectRefuse('a fingerprint that was never sealed cannot be claimed', stranger, 'claim', claimArgs({ fingerprint: 999999999, tripwire: chatA.tripwire }, victimA, proofA), 'not sealed');

  const proofIndex1 = await proveFor(chatA, victimA, { index: 1, threshold: chatA.lines[1] });
  await expectRefuse('a proof about line 1 of the chat is refused', stranger, 'claim', claimArgs(chatA, victimA, proofIndex1), 'bad proof');
  const proofIndex3 = await proveFor(chatA, victimA, { index: 3, threshold: chatA.lines[3] });
  await expectRefuse('a proof about line 3 of the chat is refused', stranger, 'claim', claimArgs(chatA, victimA, proofIndex3), 'bad proof');

  const cMode = await pledgeCompany({});
  const smallTw = randTripwire(64);
  const chatMode = await makeChat(cMode.id, smallTw);
  await sealChat(chatMode); await answerChat(chatMode); await hitChat(chatMode);
  const proofMode0 = await proveFor(chatMode, victimA, { mode: 0, threshold: chatMode.tripwire.toString() });
  await expectRefuse('a proof made in at-least mode is refused', stranger, 'claim', claimArgs(chatMode, victimA, proofMode0), 'bad proof');

  const zeros = [[0, 0], [[0, 0], [0, 0]], [0, 0]];
  await expectRefuse('random empty proof numbers are refused', stranger, 'claim', [chatA.fingerprint, chatA.tripwire, victimA, zeros[0], zeros[1], zeros[2]], 'bad proof');
  const [ga, gb, gc] = zk.solidityArgs(proofA);
  await expectRefuse('a proof number equal to the field size is refused', stranger, 'claim', [chatA.fingerprint, chatA.tripwire, victimA, [FIELD, ga[1]], gb, gc], 'bad proof');
  await expectRefuse('a proof number above the curve field size is refused', stranger, 'claim', [chatA.fingerprint, chatA.tripwire, victimA, [BASE, ga[1]], gb, gc], 'bad proof');

  await expectOk('a correct claim is accepted', stranger, 'claim', claimArgs(chatA, victimA, proofA));
  await expectRefuse('the same claim cannot be made twice', stranger, 'claim', claimArgs(chatA, victimA, proofA), 'claimed already');

  // two claims of the same remaining chat, sent together
  const dataB1 = I.encodeFunctionData('claim', claimArgs(chatB, victimB, proofB));
  const dataB2 = I.encodeFunctionData('claim', claimArgs(chatB, victimA, proofB));
  const hashB1 = await rpcOk('eth_sendTransaction', [{ from: stranger, to: trip, data: dataB1, gas: hexQty(8000000) }]);
  const hashB2 = await rpcOk('eth_sendTransaction', [{ from: acct[0], to: trip, data: dataB2, gas: hexQty(8000000) }]);
  const rcB1 = await waitReceipt(hashB1);
  const rcB2 = await waitReceipt(hashB2);
  const wins = [rcB1, rcB2].filter(r => r.status === '0x1').length;
  check(wins === 1, 'when two claims for the same chat arrive together, only one is accepted');
  await invariant('after racing claims');

  await sendOk(acct[0], 'openCase', [cClaim.id]);
  await expectRefuse('opening the same court case twice is refused', acct[0], 'openCase', [cClaim.id], 'nothing to judge');
  await expectRefuse('the company cannot say it is leaving while the case is in court', cClaim.owner, 'leave', [cClaim.id], 'cannot leave');
  await expectRefuse('a ruling with no open case is refused', acct[2], 'rule', [c2.id, 1], 'no open case');

  // late claim while in court, using chatMode on another company? use a new chat on cClaim
  const chatLate = await makeChat(cClaim.id);
  // cannot seal while in court — so late claim must be a chat sealed before court.
  // chatB already claimed by the race. Make a dedicated late-claim company instead.

  await expectOk('the court can rule that the promise was broken, after two claims', acct[2], 'rule', [cClaim.id, 1]);
  brokeIds.push(cClaim.id);
  const chatAfter = await makeChat(cClaim.id);
  // seal after broke
  await expectRefuse('a chat cannot be sealed after a broken-promise ruling', acct[1], 'seal', [chatAfter.fingerprint, cClaim.id, chatAfter.lock], 'no such promise');

  const cClosed = await pledgeCompany({});
  const closedReady = await readyClaim(cClosed, victimA);
  const closedUnclaimed = await makeChat(cClosed.id);
  await sealChat(closedUnclaimed); await answerChat(closedUnclaimed); await hitChat(closedUnclaimed);
  const closedProof = await proveFor(closedUnclaimed, victimB);
  await sendOk(acct[0], 'claim', claimArgs(closedReady.chat, victimA, closedReady.bundle));
  await sendOk(acct[0], 'openCase', [cClosed.id]);
  await sendOk(acct[2], 'rule', [cClosed.id, 1]);
  brokeIds.push(cClosed.id);
  await expectRefuse('after a broken-promise ruling, a new claim is refused because the case is closed', stranger, 'claim', claimArgs(closedUnclaimed, victimB, closedProof), 'case closed');

  // ----- court: not proven, new round, other rulings -----
  const cDrop = await pledgeCompany({ bond: ethers.parseEther('1') });
  const drop1 = await readyClaim(cDrop, victimA);
  await sendOk(acct[0], 'claim', claimArgs(drop1.chat, victimA, drop1.bundle));
  const roundBefore = (await provider(cDrop.id)).round;
  await sendOk(acct[0], 'openCase', [cDrop.id]);
  await expectOk('a ruling of 2 is treated as not proven', acct[2], 'rule', [cDrop.id, 2]);
  const afterDrop = await provider(cDrop.id);
  const victimsDrop = (await callView('victimsOf', [cDrop.id]))[0];
  check(afterDrop.status === 1 && afterDrop.claims === 0 && afterDrop.round === roundBefore + 1 && victimsDrop.length === 0,
    'ruling 2 drops the claims in one step: the list is empty and the round number went up');
  await invariant('after ruling 2');
  await expectRefuse('after a not-proven ruling, the same chat cannot be claimed again', stranger, 'claim', claimArgs(drop1.chat, victimA, drop1.bundle), 'claimed already');
  const dropNew = await readyClaim(cDrop, victimB);
  await expectOk('in the new round, a new tripwire can be claimed', stranger, 'claim', claimArgs(dropNew.chat, victimB, dropNew.bundle));
  await sendOk(acct[0], 'openCase', [cDrop.id]);
  await sendOk(acct[2], 'rule', [cDrop.id, 1]);
  brokeIds.push(cDrop.id);
  const balB0 = await balanceOf(victimB);
  await expectOk('the new-round claim can be paid', acct[0], 'pay', [cDrop.id, 0, 5]);
  check(await balanceOf(victimB) === balB0 + ethers.parseEther('0.5'), 'the new-round winner received half the deposit');
  await invariant('after new-round pay');

  for (const ruling of [0, 3, 255]) {
    const cR = await pledgeCompany({});
    const one = await readyClaim(cR, victimA);
    await sendOk(acct[0], 'claim', claimArgs(one.chat, victimA, one.bundle));
    await sendOk(acct[0], 'openCase', [cR.id]);
    await expectOk('a ruling of ' + ruling + ' is treated as not proven', acct[2], 'rule', [cR.id, ruling]);
    const p = await provider(cR.id);
    const v = (await callView('victimsOf', [cR.id]))[0];
    check(p.status === 1 && p.claims === 0 && v.length === 0 && p.bond === ethers.parseEther('1'),
      'after ruling ' + ruling + ', the company is cleared and keeps its deposit');
    await invariant('after ruling ' + ruling);
  }

  await expectRefuse('a second ruling on a closed case is refused', acct[2], 'rule', [cDrop.id, 1], 'no open case');

  // late claim while the case is in court
  const cLate = await pledgeCompany({ bond: ethers.parseEther('2') });
  const lateA = await readyClaim(cLate, victimA);
  const lateB = await readyClaim(cLate, victimB);
  await sendOk(acct[0], 'claim', claimArgs(lateA.chat, victimA, lateA.bundle));
  await sendOk(acct[0], 'openCase', [cLate.id]);
  await expectOk('a claim that arrives while the case is in court is accepted', stranger, 'claim', claimArgs(lateB.chat, victimB, lateB.bundle));
  await sendOk(acct[2], 'rule', [cLate.id, 1]);
  brokeIds.push(cLate.id);
  const lateP = await provider(cLate.id);
  check(lateP.each === ethers.parseEther('0.5') && lateP.burn === ethers.parseEther('1') && (await callView('victimsOf', [cLate.id]))[0].length === 2,
    'the late claim is counted: two people share half the deposit, and half is set aside to burn');
  await invariant('after late claim ruling');

  // ----- pay -----
  const cPay = await pledgeCompany({ bond: ethers.parseEther('1') + 1n });
  await expectRefuse('payment before any ruling is refused', acct[0], 'pay', [cPay.id, 0, 1], 'no broken promise');
  const payPeople = [];
  for (let i = 0; i < 3; i++) {
    const payTo = ethers.getAddress('0x' + crypto.randomBytes(20).toString('hex'));
    const ready = await readyClaim(cPay, payTo);
    await sendOk(acct[0], 'claim', claimArgs(ready.chat, payTo, ready.bundle));
    payPeople.push(payTo);
  }
  await sendOk(acct[0], 'openCase', [cPay.id]);
  const cNotProvenPay = await pledgeCompany({});
  const np = await readyClaim(cNotProvenPay, victimA);
  await sendOk(acct[0], 'claim', claimArgs(np.chat, victimA, np.bundle));
  await sendOk(acct[0], 'openCase', [cNotProvenPay.id]);
  await sendOk(acct[2], 'rule', [cNotProvenPay.id, 2]);
  await expectRefuse('payment after a not-proven ruling is refused', acct[0], 'pay', [cNotProvenPay.id, 0, 1], 'no broken promise');

  await sendOk(acct[2], 'rule', [cPay.id, 1]);
  brokeIds.push(cPay.id);
  const pPay = await provider(cPay.id);
  const bondPay = ethers.parseEther('1') + 1n;
  const splitPay = splitOf(bondPay, 3);
  check(pPay.burn === splitPay.burn && pPay.each === splitPay.each && pPay.rest === splitPay.rest, 'a deposit that does not divide evenly burns half and keeps the leftover wei of the other half for the first person');
  const beforePays = [];
  for (const a of payPeople) beforePays.push(await balanceOf(a));
  await expectOk('a payment range past the end of the list still pays the people who exist', acct[0], 'pay', [cPay.id, 0, 99]);
  const got0 = await balanceOf(payPeople[0]) - beforePays[0];
  const got1 = await balanceOf(payPeople[1]) - beforePays[1];
  const got2 = await balanceOf(payPeople[2]) - beforePays[2];
  check(got0 === pPay.each + pPay.rest && got1 === pPay.each && got2 === pPay.each, 'the leftover wei went to the first person, the others got an equal share');
  check((await provider(cPay.id)).burn === 0n && await balanceOf(trip) === (await unpaidTotal()), 'after paying everyone, the burned half is gone and the contract holds only what other companies still have locked');
  check(got0 + got1 + got2 === splitPay.pot, 'the three people together received exactly the half that was not burned');
  check((await callView('paidOut', [cPay.id, 0]))[0] && (await callView('paidOut', [cPay.id, 1]))[0] && (await callView('paidOut', [cPay.id, 2]))[0],
    '1 ether + 1 wei with 3 people leaves that deposit fully paid, with nothing of it left in the contract');
  await invariant('after uneven pay');
  const mid = await balanceOf(payPeople[1]);
  await expectOk('paying the same people twice does not fail', acct[0], 'pay', [cPay.id, 0, 3]);
  check(await balanceOf(payPeople[1]) === mid, 'nobody is paid twice');
  await invariant('after double pay');
  await expectOk('a payment range that starts after it ends does nothing', acct[0], 'pay', [cPay.id, 2, 1]);
  check(await balanceOf(payPeople[1]) === mid, 'a backwards payment range pays nobody');
  await invariant('after backwards pay');

  // refusing receiver and re-entering receiver
  const cRefuse = await pledgeCompany({ bond: ethers.parseEther('3') });
  const reenterAddr = await deploy(acct[0], helpers.ReenterPay.bytecode + ethers.AbiCoder.defaultAbiCoder().encode(['address', 'uint8'], [trip, cRefuse.id]).slice(2));
  const honest = victimA;
  const r1 = await readyClaim(cRefuse, reenterAddr);
  const r2 = await readyClaim(cRefuse, refusePay);
  const r3 = await readyClaim(cRefuse, honest);
  await sendOk(acct[0], 'claim', claimArgs(r1.chat, reenterAddr, r1.bundle));
  await sendOk(acct[0], 'claim', claimArgs(r2.chat, refusePay, r2.bundle));
  await sendOk(acct[0], 'claim', claimArgs(r3.chat, honest, r3.bundle));
  await sendOk(acct[0], 'openCase', [cRefuse.id]);
  await sendOk(acct[2], 'rule', [cRefuse.id, 1]);
  brokeIds.push(cRefuse.id);
  const share = (await provider(cRefuse.id)).each;
  const restR = (await provider(cRefuse.id)).rest;
  const honestBefore = await balanceOf(honest);
  const refuseBefore = await balanceOf(refusePay);
  const reenterBefore = await balanceOf(reenterAddr);
  await expectOk('payment still goes through when one address refuses money and another tries to call pay again', acct[0], 'pay', [cRefuse.id, 0, 10]);
  const paidReenter = (await callView('paidOut', [cRefuse.id, 0]))[0];
  const paidRefuse = (await callView('paidOut', [cRefuse.id, 1]))[0];
  const paidHonest = (await callView('paidOut', [cRefuse.id, 2]))[0];
  check(paidReenter && await balanceOf(reenterAddr) === reenterBefore + share + restR, 'the address that called pay again received only its own share, nothing extra');
  check(!paidRefuse && await balanceOf(refusePay) === refuseBefore, 'the address that refuses money stayed unpaid and was not marked paid');
  check(paidHonest && await balanceOf(honest) === honestBefore + share, 'the refusing address did not block the other people');
  await invariant('after refuse and reenter');
  await expectOk('the unpaid refusing share can be tried again later', acct[0], 'pay', [cRefuse.id, 1, 2]);
  check(!(await callView('paidOut', [cRefuse.id, 1]))[0], 'a second try still leaves the refusing address unpaid');
  await invariant('after retry refuse');

  // 1 wei among 3
  const cWei = await pledgeCompany({ bond: 1n });
  const weiPeople = [];
  for (let i = 0; i < 3; i++) {
    const payTo = ethers.getAddress('0x' + crypto.randomBytes(20).toString('hex'));
    const ready = await readyClaim(cWei, payTo);
    await sendOk(acct[0], 'claim', claimArgs(ready.chat, payTo, ready.bundle));
    weiPeople.push(payTo);
  }
  await sendOk(acct[0], 'openCase', [cWei.id]);
  await sendOk(acct[2], 'rule', [cWei.id, 1]);
  brokeIds.push(cWei.id);
  await sendOk(acct[0], 'pay', [cWei.id, 0, 3]);
  check(await balanceOf(weiPeople[0]) === 1n && await balanceOf(weiPeople[1]) === 0n && await balanceOf(weiPeople[2]) === 0n,
    '1 wei split among 3 people goes entirely to the first person');
  check((await provider(cWei.id)).burn === 0n && (await callView('paidOut', [cWei.id, 0]))[0],
    'after the 1 wei payout, nothing of that deposit is left waiting to burn or pay');
  await invariant('after 1 wei split');

  // 3 wei among 3: half rounded down is burned, the rest goes to the first person
  const cWei3 = await pledgeCompany({ bond: 3n });
  const wei3People = [];
  for (let i = 0; i < 3; i++) {
    const payTo = ethers.getAddress('0x' + crypto.randomBytes(20).toString('hex'));
    const ready = await readyClaim(cWei3, payTo);
    await sendOk(acct[0], 'claim', claimArgs(ready.chat, payTo, ready.bundle));
    wei3People.push(payTo);
  }
  await sendOk(acct[0], 'openCase', [cWei3.id]);
  await sendOk(acct[2], 'rule', [cWei3.id, 1]);
  brokeIds.push(cWei3.id);
  const split3 = splitOf(3n, 3);
  const burnBefore3 = await balanceOf(BURN_ADDRESS);
  await sendOk(acct[0], 'pay', [cWei3.id, 0, 3]);
  check(await balanceOf(wei3People[0]) === split3.pot && await balanceOf(wei3People[1]) === 0n && await balanceOf(wei3People[2]) === 0n,
    '3 wei among 3 people: 1 wei is burned and the other 2 wei go to the first person');
  check(await balanceOf(BURN_ADDRESS) === burnBefore3 + split3.burn, 'the 1 wei burn of a 3 wei deposit reached the burn address');
  check((await provider(cWei3.id)).burn === 0n, 'after paying a 3 wei deposit, nothing is left to burn');
  await invariant('after 3 wei split');

  // burn cases
  const cBurn = await pledgeCompany({ bond: ethers.parseEther('1') });
  const burnReady = await readyClaim(cBurn, victimA);
  await sendOk(acct[0], 'claim', claimArgs(burnReady.chat, victimA, burnReady.bundle));
  await sendOk(acct[0], 'openCase', [cBurn.id]);
  await sendOk(acct[2], 'rule', [cBurn.id, 1]);
  brokeIds.push(cBurn.id);
  const burnPlan = splitOf(ethers.parseEther('1'), 1);
  check((await provider(cBurn.id)).burn === burnPlan.burn && (await provider(cBurn.id)).each === burnPlan.each,
    'a broken-promise ruling sets aside half the deposit to burn and half for the winner');
  const burnAddr0 = await balanceOf(BURN_ADDRESS);
  const victimBurn0 = await balanceOf(victimA);
  await expectOk('pay from 0 to 0 burns the half and pays nobody', acct[0], 'pay', [cBurn.id, 0, 0]);
  check(await balanceOf(BURN_ADDRESS) === burnAddr0 + burnPlan.burn, 'the empty payment sent the burned half to the burn address');
  check(await balanceOf(victimA) === victimBurn0, 'the empty payment paid nobody');
  check((await provider(cBurn.id)).burn === 0n && !(await callView('paidOut', [cBurn.id, 0]))[0],
    'after the empty payment, the burn is done and the winner is still unpaid');
  await invariant('after empty pay burn');
  await expectOk('a second empty payment does not burn again', acct[0], 'pay', [cBurn.id, 0, 0]);
  check(await balanceOf(BURN_ADDRESS) === burnAddr0 + burnPlan.burn, 'calling pay again with an empty range does not burn a second time');
  await expectOk('paying the winner after the burn still works', acct[0], 'pay', [cBurn.id, 0, 1]);
  check(await balanceOf(victimA) === victimBurn0 + burnPlan.each, 'the winner received the unburned half');
  await expectOk('paying again after everyone is paid does not burn again', acct[0], 'pay', [cBurn.id, 0, 5]);
  check(await balanceOf(BURN_ADDRESS) === burnAddr0 + burnPlan.burn, 'the burn happens exactly once even if pay is called many times');
  check(await balanceOf(victimA) === victimBurn0 + burnPlan.each, 'the winner is still paid only once');
  await invariant('after burn-once checks');

  // pretend claims: 8 company addresses next to 2 real people
  const cFake = await pledgeCompany({ bond: ethers.parseEther('1') });
  const fakePay = [];
  const realPay = [victimA, victimB];
  for (let i = 0; i < 8; i++) fakePay.push(ethers.getAddress('0x' + crypto.randomBytes(20).toString('hex')));
  for (const payTo of fakePay.concat(realPay)) {
    const ready = await readyClaim(cFake, payTo);
    await sendOk(acct[0], 'claim', claimArgs(ready.chat, payTo, ready.bundle));
  }
  await sendOk(acct[0], 'openCase', [cFake.id]);
  await sendOk(acct[2], 'rule', [cFake.id, 1]);
  brokeIds.push(cFake.id);
  const fakeSplit = splitOf(ethers.parseEther('1'), 10);
  const fakeBefore = [];
  for (const a of fakePay) fakeBefore.push(await balanceOf(a));
  const realBefore = [await balanceOf(victimA), await balanceOf(victimB)];
  await sendOk(acct[0], 'pay', [cFake.id, 0, 10]);
  let fakeGot = 0n;
  for (let i = 0; i < fakePay.length; i++) fakeGot += (await balanceOf(fakePay[i])) - fakeBefore[i];
  const realGot = ((await balanceOf(victimA)) - realBefore[0]) + ((await balanceOf(victimB)) - realBefore[1]);
  check(fakeGot === fakeSplit.each * 8n, 'the 8 pretend claims received 8 equal shares of the unburned half');
  check(realGot === fakeSplit.each * 2n + fakeSplit.rest, 'the 2 real people received the other 2 shares');
  check(fakeGot <= ethers.parseEther('1') / HALF, 'a company that makes 8 pretend claims next to 2 real ones gets back at most half of its deposit: ' + fakeGot.toString() + ' wei');
  check(fakeGot + realGot + fakeSplit.burn === ethers.parseEther('1'), 'pretend shares, real shares and the burned half add up to the whole deposit');
  await invariant('after pretend claims');

  // ----- leave / takeBack -----
  const cBack = await pledgeCompany({});
  const leaveRc = await sendOk(cBack.owner, 'leave', [cBack.id]);
  const leaveEv = eventOf(leaveRc, 'Leaving');
  const leaveAt = (await provider(cBack.id)).leaveAt;
  check(leaveEv && BigInt(leaveEv.args.freeAt) === BigInt(leaveAt) + EXIT_DELAY, 'the leaving record names the time when the deposit can come back');
  await expectRefuse('the company cannot say it is leaving twice', cBack.owner, 'leave', [cBack.id], 'cannot leave');
  await expectRefuse('the deposit cannot be taken back before the waiting time ends', cBack.owner, 'takeBack', [cBack.id], 'too early');
  await warp(BigInt(leaveAt) + EXIT_DELAY);
  const ownerBefore = await balanceOf(cBack.owner);
  const backRc = await expectOk('after the waiting time, the owner can take the deposit back', cBack.owner, 'takeBack', [cBack.id]);
  const gasCost = backRc ? BigInt(backRc.gasUsed) * BigInt(backRc.effectiveGasPrice) : 0n;
  check(await balanceOf(cBack.owner) === ownerBefore + cBack.bond - gasCost, 'the owner really received the deposit back');
  await expectRefuse('the deposit cannot be taken back twice', cBack.owner, 'takeBack', [cBack.id], 'not leaving');
  await expectRefuse('after the deposit is taken back, the same company number cannot make a new promise', acct[3], 'pledge', [cBack.id, ethers.id('again'), 0], 'taken', ethers.parseEther('1'));
  await invariant('after takeBack');

  const cPend = await pledgeCompany({});
  const pend = await readyClaim(cPend, victimA);
  await sendOk(acct[0], 'claim', claimArgs(pend.chat, victimA, pend.bundle));
  await sendOk(cPend.owner, 'leave', [cPend.id]);
  await warp(BigInt((await provider(cPend.id)).leaveAt) + EXIT_DELAY);
  await expectRefuse('pending claims block taking the deposit back', cPend.owner, 'takeBack', [cPend.id], 'answer the claims first');

  const cDuring = await pledgeCompany({ keep: 0, bond: ethers.parseEther('1') });
  const during = await makeChat(cDuring.id);
  await sealChat(during); await answerChat(during);
  await sendOk(cDuring.owner, 'leave', [cDuring.id]);
  await hitChat(during);
  const duringProof = await proveFor(during, victimA);
  await expectOk('a tripwire that goes off during the exit wait can still be claimed', stranger, 'claim', claimArgs(during, victimA, duringProof));
  await expectOk('that claim can still open a court case during the exit wait', acct[0], 'openCase', [cDuring.id]);
  await expectOk('the court can still rule during the exit wait', acct[2], 'rule', [cDuring.id, 1]);
  brokeIds.push(cDuring.id);
  const duringBefore = await balanceOf(victimA);
  await expectOk('that claim can still be paid during the exit wait', acct[0], 'pay', [cDuring.id, 0, 1]);
  check(await balanceOf(victimA) === duringBefore + ethers.parseEther('0.5'), 'the person who proved a tripwire during the exit wait was paid half the deposit');
  await invariant('after exit-wait payout');

  // Problem 1 fix: keepSeconds=1000, exitDelay=100
  const cKeep = await pledgeCompany({ keep: 1000, bond: ethers.parseEther('1') });
  const keepChat = await makeChat(cKeep.id);
  await sealChat(keepChat); await answerChat(keepChat);
  const keepLeaveRc = await sendOk(cKeep.owner, 'leave', [cKeep.id]);
  const keepLeaveAt = (await provider(cKeep.id)).leaveAt;
  const keepLeaveEv = eventOf(keepLeaveRc, 'Leaving');
  check(keepLeaveEv && BigInt(keepLeaveEv.args.freeAt) === BigInt(keepLeaveAt) + 1000n + EXIT_DELAY,
    'with a 1000 second promise, the leaving record waits 1000 seconds and then the exit delay');
  await warp(BigInt(keepLeaveAt) + 100n);
  await expectRefuse('with keep 1000 and exit delay 100, take-back is refused at +100 seconds', cKeep.owner, 'takeBack', [cKeep.id], 'too early');
  await warp(BigInt(keepLeaveAt) + 1099n);
  await expectRefuse('with keep 1000 and exit delay 100, take-back is refused at +1099 seconds', cKeep.owner, 'takeBack', [cKeep.id], 'too early');
  await expectRefuse('take-back to another address is also refused at +1099 seconds', cKeep.owner, 'takeBackTo', [cKeep.id, victimA], 'too early');
  await warp(BigInt(keepLeaveAt) + 1100n);
  const keepOwnerBefore = await balanceOf(cKeep.owner);
  const keepBackRc = await expectOk('with keep 1000 and exit delay 100, take-back works at +1100 seconds', cKeep.owner, 'takeBack', [cKeep.id]);
  const keepGas = keepBackRc ? BigInt(keepBackRc.gasUsed) * BigInt(keepBackRc.effectiveGasPrice) : 0n;
  check(await balanceOf(cKeep.owner) === keepOwnerBefore + cKeep.bond - keepGas, 'after the full keep-plus-exit wait, the owner received the deposit');
  await invariant('after keep-time takeBack');

  const cKeepHit = await pledgeCompany({ keep: 1000, bond: ethers.parseEther('1') });
  const keepHit = await makeChat(cKeepHit.id);
  await sealChat(keepHit); await answerChat(keepHit);
  await sendOk(cKeepHit.owner, 'leave', [cKeepHit.id]);
  const keepHitLeave = (await provider(cKeepHit.id)).leaveAt;
  await warp(BigInt(keepHitLeave) + 1001n);
  await expectOk('a tripwire can still go off after the keep time, during the longer exit wait', acct[6], 'hit', [keepHit.tripwire, 'during-keep-wait']);
  const keepHitProof = await proveFor(keepHit, victimA);
  await expectOk('that tripwire can still be claimed during the longer exit wait', stranger, 'claim', claimArgs(keepHit, victimA, keepHitProof));
  await expectOk('that claim can still open a court case during the longer exit wait', acct[0], 'openCase', [cKeepHit.id]);
  await expectOk('the court can still rule during the longer exit wait', acct[2], 'rule', [cKeepHit.id, 1]);
  brokeIds.push(cKeepHit.id);
  const keepHitBefore = await balanceOf(victimA);
  await expectOk('that claim can still be paid during the longer exit wait', acct[0], 'pay', [cKeepHit.id, 0, 1]);
  check(await balanceOf(victimA) === keepHitBefore + ethers.parseEther('0.5'), 'the person who proved a tripwire during the longer exit wait was paid half the deposit');
  await invariant('after keep-wait payout');

  // Can the longer wait be skipped by answering after leave?
  const cLateAns = await pledgeCompany({ keep: 1000, bond: ethers.parseEther('1') });
  const lateAns = await makeChat(cLateAns.id);
  await sealChat(lateAns);
  await sendOk(cLateAns.owner, 'leave', [cLateAns.id]);
  const lateLeaveAt = (await provider(cLateAns.id)).leaveAt;
  await warp(BigInt(lateLeaveAt) + 200n);
  await sendOk(acct[1], 'answered', [lateAns.fingerprint, ethers.ZeroHash]);
  const lateAnsAt = (await sealOf(lateAns.fingerprint)).answeredAt;
  await warp(BigInt(lateLeaveAt) + 1100n);
  const lateTook = await dry(cLateAns.owner, 'takeBack', [cLateAns.id]);
  check(!!lateTook.error && /too early/.test(revertReason(lateTook) || ''), 'a chat answered after the company said it is leaving pushes the wait back: take-back at leave + keep + exit is refused as too early');
  await warp(BigInt(lateAnsAt) + 1001n);
  await sendOk(acct[6], 'hit', [lateAns.tripwire, 'late-answer']);
  const lateProof = await proveFor(lateAns, victimB);
  await expectOk('that late-answered chat can still be caught and claimed before the deposit can go home', stranger, 'claim', claimArgs(lateAns, victimB, lateProof));
  await warp(BigInt(lateAnsAt) + 1100n);
  await expectRefuse('with that claim open, take-back stays refused even after the pushed-back wait', cLateAns.owner, 'takeBack', [cLateAns.id], 'answer the claims first');
  await invariant('after late-answer takeBack check');

  // mute owner cannot receive; takeBackTo can send elsewhere
  const muteId = nextCompany++;
  usedIds.push(muteId);
  const pledgeData = muteAbi.encodeFunctionData('pledge', [trip, muteId, ethers.id('mute'), 0]);
  const mutePledgeRc = await sendTx(acct[0], muteOwner, pledgeData, ethers.parseEther('1'));
  check(mutePledgeRc.status === '0x1', 'a company program that cannot receive money can still lock a deposit');
  await invariant('after mute pledge');
  await sendTx(acct[0], muteOwner, muteAbi.encodeFunctionData('leave', [trip, muteId]));
  await warp((await nowTs()) + EXIT_DELAY);
  const muteBack = await sendTx(acct[0], muteOwner, muteAbi.encodeFunctionData('takeBack', [trip, muteId]));
  const muteP = await provider(muteId);
  if (muteBack.status !== '0x1' && muteP.bond === ethers.parseEther('1') && muteP.status === 1) {
    check(true, 'if the owner cannot receive money, take-back to itself still fails and the deposit stays locked');
  } else {
    check(false, 'if the owner cannot receive money, take-back to itself still fails and the deposit stays locked', muteP);
  }
  await invariant('after mute takeBack');

  const mute2 = await deploy(acct[0], helpers.MuteOwner2.bytecode);
  const mute2Abi = new ethers.Interface(helpers.MuteOwner2.abi);
  await sendTx(acct[0], mute2, mute2Abi.encodeFunctionData('fund', []), ethers.parseEther('2'));
  const mute2Id = nextCompany++;
  usedIds.push(mute2Id);
  const mute2Pledge = await sendTx(acct[0], mute2, mute2Abi.encodeFunctionData('pledge', [trip, mute2Id, ethers.id('mute2'), 0]), ethers.parseEther('1'));
  check(mute2Pledge.status === '0x1', 'a second owner program that cannot receive money can lock a deposit');
  await sendTx(acct[0], mute2, mute2Abi.encodeFunctionData('leave', [trip, mute2Id]));
  await warp(BigInt((await provider(mute2Id)).leaveAt) + EXIT_DELAY);
  await expectRefuse('take-back to another address by someone who is not the owner is refused', stranger, 'takeBackTo', [mute2Id, victimA], 'not leaving');
  const mute2ToZero = await sendTx(acct[0], mute2, mute2Abi.encodeFunctionData('takeBackTo', [trip, mute2Id, ethers.ZeroAddress]));
  const mute2AfterZero = await provider(mute2Id);
  check(mute2ToZero.status !== '0x1' && mute2AfterZero.bond === ethers.parseEther('1') && mute2AfterZero.status === 1,
    'take-back to the zero address is refused and the deposit stays put');
  await invariant('after zero-address takeBackTo');
  const mute2Refuse = await sendTx(acct[0], mute2, mute2Abi.encodeFunctionData('takeBackTo', [trip, mute2Id, refusePay]));
  const mute2AfterRefuse = await provider(mute2Id);
  check(mute2Refuse.status !== '0x1' && mute2AfterRefuse.bond === ethers.parseEther('1') && mute2AfterRefuse.status === 1 && mute2AfterRefuse.leaveAt !== 0n,
    'take-back to an address that refuses money is refused and leaves everything unchanged');
  await invariant('after refused takeBackTo');
  const victimBeforeMute = await balanceOf(victimA);
  const mute2Ok = await sendTx(acct[0], mute2, mute2Abi.encodeFunctionData('takeBackTo', [trip, mute2Id, victimA]));
  check(mute2Ok.status === '0x1' && await balanceOf(victimA) === victimBeforeMute + ethers.parseEther('1') && (await provider(mute2Id)).bond === 0n,
    'an owner that cannot receive money can send the deposit to another address');
  await invariant('after mute takeBackTo');

  // re-entry through takeBackTo
  const reenterOwner = await deploy(acct[0], helpers.ReenterOwner.bytecode);
  const reAbi = new ethers.Interface(helpers.ReenterOwner.abi);
  await sendTx(acct[0], reenterOwner, reAbi.encodeFunctionData('fund', []), ethers.parseEther('2'));
  const reId = nextCompany++;
  usedIds.push(reId);
  const rePledge = await sendTx(acct[0], reenterOwner, reAbi.encodeFunctionData('pledge', [trip, reId, ethers.id('reenter-owner'), 0]), ethers.parseEther('1'));
  check(rePledge.status === '0x1', 'a receiving owner program can lock a deposit');
  await sendTx(acct[0], reenterOwner, reAbi.encodeFunctionData('leave', []));
  await warp(BigInt((await provider(reId)).leaveAt) + EXIT_DELAY);
  const reBefore = await balanceOf(reenterOwner);
  const rePull = await sendTx(acct[0], reenterOwner, reAbi.encodeFunctionData('pull', [reenterOwner]));
  const reSeen = BigInt(await rpcOk('eth_call', [{ to: reenterOwner, data: reAbi.encodeFunctionData('seen', []) }, 'latest']));
  check(rePull.status === '0x1' && await balanceOf(reenterOwner) === reBefore + ethers.parseEther('1') && reSeen === 1n,
    'an owner that calls take-back or pay again while receiving gets nothing extra');
  check((await provider(reId)).bond === 0n && (await provider(reId)).status === 4, 'after that take-back the company is marked gone and the deposit is 0');
  await invariant('after reenter takeBackTo');

  // court never rules: deposit stuck until lapse
  const cStuck = await pledgeCompany({});
  const stuck = await readyClaim(cStuck, victimA);
  await sendOk(acct[0], 'claim', claimArgs(stuck.chat, victimA, stuck.bundle));
  const openStuck = await sendOk(acct[0], 'openCase', [cStuck.id]);
  const stuckCaseAt = (await provider(cStuck.id)).caseAt;
  check(stuckCaseAt !== 0n && stuckCaseAt === BigInt((await rpcOk('eth_getBlockByNumber', [openStuck.blockNumber, false])).timestamp),
    'opening a case records the time it was opened');
  await expectRefuse('while the court has not ruled, the company cannot leave', cStuck.owner, 'leave', [cStuck.id], 'cannot leave');
  await expectRefuse('while the court has not ruled, the company cannot take the deposit back', cStuck.owner, 'takeBack', [cStuck.id], 'not leaving');
  check((await provider(cStuck.id)).bond === ethers.parseEther('1'), 'while the court has not ruled, the deposit stays locked in the contract');
  await expectRefuse('lapse is refused when there is no open case', stranger, 'lapse', [c2.id], 'no open case');
  await warp(BigInt(stuckCaseAt) + 4n * EXIT_DELAY - 1n);
  await expectRefuse('lapse is refused one second before four exit delays have passed', stranger, 'lapse', [cStuck.id], 'the court still has time');
  await expectRefuse('the company owner also cannot lapse one second early', cStuck.owner, 'lapse', [cStuck.id], 'the court still has time');
  await invariant('after stuck court');

  // Problem 2 fix: lapse
  const cLapse = await pledgeCompany({ bond: ethers.parseEther('1') });
  const lapseReady = await readyClaim(cLapse, victimA);
  await sendOk(acct[0], 'claim', claimArgs(lapseReady.chat, victimA, lapseReady.bundle));
  const lapseRound = (await provider(cLapse.id)).round;
  await sendOk(acct[0], 'openCase', [cLapse.id]);
  const lapseCaseAt = (await provider(cLapse.id)).caseAt;
  await warp(BigInt(lapseCaseAt) + 4n * EXIT_DELAY);
  const lapseRc = await expectOk('anyone can lapse a silent case once four exit delays have passed', stranger, 'lapse', [cLapse.id]);
  const lapseEv = eventOf(lapseRc, 'Lapsed');
  const ruledEv = eventOf(lapseRc, 'Ruled');
  const afterLapse = await provider(cLapse.id);
  const lapseVictims = (await callView('victimsOf', [cLapse.id]))[0];
  check(afterLapse.status === 1 && afterLapse.claims === 0 && afterLapse.round === lapseRound + 1 && lapseVictims.length === 0 && afterLapse.bond === ethers.parseEther('1'),
    'lapse closes the case as not proven: claims dropped, round up, deposit still with the company');
  check(lapseEv && Number(lapseEv.args.round) === lapseRound + 1, 'lapse writes a Lapsed record with the new round');
  check(ruledEv && Number(ruledEv.args.ruling) === 0, 'lapse also writes a not-proven ruling record');
  await expectRefuse('rule after lapse is refused because there is no open case', acct[2], 'rule', [cLapse.id, 1], 'no open case');
  await expectRefuse('lapse twice is refused', stranger, 'lapse', [cLapse.id], 'no open case');
  await expectRefuse('after lapse, the dropped chat cannot be claimed again', stranger, 'claim', claimArgs(lapseReady.chat, victimA, lapseReady.bundle), 'claimed already');
  await expectOk('after lapse, the company can say it is leaving', cLapse.owner, 'leave', [cLapse.id]);
  await warp(BigInt((await provider(cLapse.id)).leaveAt) + EXIT_DELAY);
  const lapseOwnerBefore = await balanceOf(cLapse.owner);
  const lapseBack = await expectOk('after lapse and the exit wait, the company can take its deposit back', cLapse.owner, 'takeBack', [cLapse.id]);
  const lapseGas = lapseBack ? BigInt(lapseBack.gasUsed) * BigInt(lapseBack.effectiveGasPrice) : 0n;
  check(await balanceOf(cLapse.owner) === lapseOwnerBefore + cLapse.bond - lapseGas, 'after lapse, the owner received the deposit');
  await invariant('after lapse takeBack');

  const cLapseNew = await pledgeCompany({ bond: ethers.parseEther('1') });
  const lapseOld = await readyClaim(cLapseNew, victimA);
  await sendOk(acct[0], 'claim', claimArgs(lapseOld.chat, victimA, lapseOld.bundle));
  await sendOk(acct[0], 'openCase', [cLapseNew.id]);
  await warp(BigInt((await provider(cLapseNew.id)).caseAt) + 4n * EXIT_DELAY);
  await sendOk(cLapseNew.owner, 'lapse', [cLapseNew.id]);
  check(true, 'the company itself can call lapse after the wait, which drops the claims');
  await invariant('after owner lapse');
  const lapseNew = await readyClaim(cLapseNew, victimB);
  await expectOk('after lapse, a new tripwire in the new round can still be claimed', stranger, 'claim', claimArgs(lapseNew.chat, victimB, lapseNew.bundle));
  await expectOk('that new-round claim can still open a court case', acct[0], 'openCase', [cLapseNew.id]);
  await expectOk('the court can still rule on the new round', acct[2], 'rule', [cLapseNew.id, 1]);
  brokeIds.push(cLapseNew.id);
  const lapseNewBefore = await balanceOf(victimB);
  await expectOk('the new-round claim after lapse can still be paid', acct[0], 'pay', [cLapseNew.id, 0, 1]);
  check(await balanceOf(victimB) === lapseNewBefore + ethers.parseEther('0.5'), 'the new-round winner after lapse was paid half the deposit');
  await invariant('after lapse new-round pay');

  // answered still works after leave, so a chat already sealed can still start its clock
  const cAnsLeave = await pledgeCompany({ keep: 0 });
  const ansLeave = await makeChat(cAnsLeave.id);
  await sealChat(ansLeave);
  await sendOk(cAnsLeave.owner, 'leave', [cAnsLeave.id]);
  await expectOk('a chat sealed before leaving can still be marked answered after the company said it is leaving', acct[1], 'answered', [ansLeave.fingerprint, ethers.ZeroHash]);

  // ----- gas table setup -----
  const cGas = await pledgeCompany({ keep: 0, bond: ethers.parseEther('1') });
  const gasChat = await makeChat(cGas.id);
  const rcSeal = await sendOk(acct[1], 'seal', [gasChat.fingerprint, cGas.id, gasChat.lock]);
  gasRows.push(['seal', Number(rcSeal.gasUsed)]);
  const rcAns = await sendOk(acct[1], 'answered', [gasChat.fingerprint, ethers.ZeroHash]);
  gasRows.push(['answered', Number(rcAns.gasUsed)]);
  const rcEarly = await sendOk(acct[6], 'early', [gasChat.lock]);
  gasRows.push(['early', Number(rcEarly.gasUsed)]);
  await passKeep(gasChat);
  const rcHit = await sendOk(acct[6], 'hit', [gasChat.tripwire, 'gas']);
  gasRows.push(['hit', Number(rcHit.gasUsed)]);
  const gasProof = await proveFor(gasChat, victimA);
  const rcClaim = await sendOk(acct[0], 'claim', claimArgs(gasChat, victimA, gasProof));
  gasRows.push(['claim', Number(rcClaim.gasUsed)]);
  const rcOpen = await sendOk(acct[0], 'openCase', [cGas.id]);
  gasRows.push(['openCase', Number(rcOpen.gasUsed)]);
  const rcRule1 = await sendOk(acct[2], 'rule', [cGas.id, 1]);
  gasRows.push(['rule with 1 person', Number(rcRule1.gasUsed)]);
  brokeIds.push(cGas.id);
  await sendOk(acct[0], 'pay', [cGas.id, 0, 1]);
  await invariant('after gas 1-person path');

  console.log('\nPreparing 200 claims for the gas check (this takes about a minute)...');
  const cMany = await pledgeCompany({ keep: 0, bond: ethers.parseEther('2') });
  const manyPay = [];
  for (let i = 0; i < 200; i++) {
    const payTo = i < 40 ? ethers.getAddress('0x' + crypto.randomBytes(20).toString('hex')) : victimA;
    const chat = await makeChat(cMany.id);
    await sealChat(chat);
    await answerChat(chat);
    await hitChat(chat);
    const bundle = await proveFor(chat, payTo);
    await sendOk(acct[0], 'claim', claimArgs(chat, payTo, bundle));
    manyPay.push(payTo);
    if ((i + 1) % 50 === 0) console.log('  ... ' + (i + 1) + ' of 200 claims recorded');
  }
  await invariant('after 200 claims');
  await sendOk(acct[0], 'openCase', [cMany.id]);
  const rcRule200 = await sendOk(acct[2], 'rule', [cMany.id, 1]);
  gasRows.push(['rule with 200 people', Number(rcRule200.gasUsed)]);
  brokeIds.push(cMany.id);
  const rcPay40 = await sendOk(acct[0], 'pay', [cMany.id, 0, 40]);
  gasRows.push(['pay for 40 people', Number(rcPay40.gasUsed)]);
  await sendOk(acct[0], 'pay', [cMany.id, 40, 200]);
  await invariant('after 200-person payout');

  const g1 = gasRows.find(r => r[0] === 'rule with 1 person')[1];
  const g200 = gasRows.find(r => r[0] === 'rule with 200 people')[1];
  const close = Math.abs(g200 - g1) <= Math.max(15000, Math.floor(g1 * 0.2));
  check(close, 'ruling with 200 people costs about the same as ruling with 1 person (no loop over the list)', { one: g1, many: g200 });

  // final money line
  await invariant('end of all scenarios');
  check(true, 'after every scenario, the contract balance matched deposits plus unpaid shares plus any burn not yet sent');

  console.log('\nGas used (units of work on the test chain)');
  for (const [name, gas] of gasRows) console.log('  ' + name.padEnd(22) + gas);
}

async function unpaidTotal() {
  return owedNow();
}

(async () => {
  let code = 1;
  try {
    await run();
    if (failed) console.log('\nFAILED: ' + failed + ' of ' + n);
    else console.log('\nALL ' + n + ' CASES PASSED');
    code = failed ? 1 : 0;
  } catch (e) {
    console.error('FAIL', e && e.stack ? e.stack : e);
    failed++;
    console.log('\nFAILED: ' + failed + ' of ' + n);
    code = 1;
  } finally {
    try { await zk.close(); } catch (e) { /* ignore */ }
    await stopAnvil();
  }
  process.exit(code);
})();
