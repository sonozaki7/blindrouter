'use strict';
/*
 Independent check of a Trip show. A judge does not have to trust the show's server.

   node audit.js                         the show at http://127.0.0.1:41160
   node audit.js http://127.0.0.1:PORT   another running show
   node audit.js --rpc URL --contract 0x... [--from-block N]
   add --json                            print the result as JSON

 From the server this program takes only places and trust roots (GET /api/case).
 Every fact is rebuilt from the chain, the proof files, and this program's own checks.

 It knows both ways a chat can travel ("lane" in /api/case, see the top of server.js):
   shared  each router signs its own delivery receipts: every one is checked with THAT router's key, for the AI company behind it
   box     one notary signs that the locked box reached the router
*/
const fs = require('fs'), path = require('path'), os = require('os');
const { execFile } = require('child_process');
const { ethers } = require('ethers');
const snarkjs = require('snarkjs');

const ROOT = __dirname;
const ART = JSON.parse(fs.readFileSync(path.join(ROOT, 'chain', 'Trip.json'), 'utf8'));
const IFACE = new ethers.Interface(ART.abi);
const VKEY = JSON.parse(fs.readFileSync(path.join(ROOT, 'zk', 'vkey.json'), 'utf8'));
const CODER = ethers.AbiCoder.defaultAbiCoder();
const STATUS = ['none', 'good', 'in court', 'broke', 'left'];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const hexBlock = n => '0x' + BigInt(n).toString(16);
const asBig = x => BigInt(x);
const asNum = x => Number(x);
const shortAddr = a => String(a);
const eth = w => ethers.formatEther(w);
const lockOf = t => ethers.keccak256(CODER.encode(['uint256'], [asBig(t)]));
const later = (a, b) => a.block > b.block || (a.block === b.block && (a.txi > b.txi || (a.txi === b.txi && a.logi > b.logi)));
const companyName = (id, companies) => {
  const c = (companies || []).find(x => Number(x.id) === Number(id));
  return c ? c.name : ('company ' + id);
};

function parseArgs(argv) {
  const out = { json: false, rpc: null, contract: null, fromBlock: null, url: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--rpc') out.rpc = argv[++i];
    else if (a === '--contract') out.contract = argv[++i];
    else if (a === '--from-block') out.fromBlock = Number(argv[++i]);
    else if (!a.startsWith('-') && !out.url) out.url = a;
  }
  return out;
}

async function fetchJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('could not read ' + url + ' (' + r.status + ')');
  return r.json();
}
async function fetchBytes(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('could not download ' + url + ' (' + r.status + ')');
  return Buffer.from(await r.arrayBuffer());
}

function makeRpc(rpcUrl) {
  let id = 0;
  return async (method, params) => {
    const r = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params: params || [] }),
    });
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || 'the chain returned an error');
    return j.result;
  };
}

function runVerify(bin, args) {
  return new Promise(resolve => {
    execFile(bin, args, { timeout: 20000, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        code: err ? (err.code === 'ENOENT' ? 127 : (typeof err.code === 'number' ? err.code : 1)) : 0,
        out: String(stdout || ''),
        err: String(stderr || (err && err.message) || ''),
      });
    });
  });
}

function parseProofTime(text) {
  const m = /time:\s+(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})\s*UTC/.exec(text);
  if (!m) return null;
  const t = Date.parse(m[1].replace(' ', 'T') + 'Z');
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
}

function undoEthProof(a, b, c) {
  const s = x => asBig(x).toString();
  return {
    pi_a: [s(a[0]), s(a[1]), '1'],
    pi_b: [[s(b[0][1]), s(b[0][0])], [s(b[1][1]), s(b[1][0])], ['1', '0']],
    pi_c: [s(c[0]), s(c[1]), '1'],
    protocol: 'groth16',
    curve: 'bn128',
  };
}

function eventMentionsTripwire(ev, tripwire) {
  const t = asBig(tripwire);
  const dec = t.toString();
  const hex = t.toString(16);
  const pad = hex.padStart(64, '0');
  const blob = ((ev.raw.topics || []).join('') + (ev.raw.data || '')).toLowerCase();
  if (blob.includes(pad)) return true;
  const o = ev.obj;
  for (const v of Object.values(o)) {
    if (v == null) continue;
    if (typeof v === 'bigint' || typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v))) {
      try { if (asBig(v) === t) return true; } catch (e) { /* not a number */ }
    }
    const s = String(v).toLowerCase();
    if (s === dec || s === hex || s === '0x' + hex || s.includes(dec)) return true;
  }
  return false;
}

function changeOneChar(link) {
  const chars = link.split('');
  for (let i = chars.length - 1; i >= 0; i--) {
    if (/[0-9a-z]/i.test(chars[i])) {
      chars[i] = chars[i] === '0' ? '1' : '0';
      return chars.join('');
    }
  }
  return link + '0';
}

async function closeSnark() {
  try { if (globalThis.curve_bn128) await globalThis.curve_bn128.terminate(); } catch (e) { /* already closed */ }
}

async function audit(opts) {
  const lines = [];
  const checks = [];
  let tmpDir = null;
  const say = (kind, text) => {
    checks.push({ kind, text });
    lines.push('  ' + kind.padEnd(4, ' ') + '  ' + text);
  };
  const ok = t => say('ok', t);
  const fail = t => say('FAIL', t);
  const skip = t => say('skip', t);

  let sharedLane = false;                                                        // which way the chats travelled, for the closing words
  const summary = {
    company: null, tripwires: 0, proofs: 0, court: 'no ruling yet', payouts: [], burned: 0n,
  };

  try {
    let showUrl = null, caseInfo = null, rpcUrl, contract, fromBlock, companies = [], trap = null, zktls = null, deliveries = [], shared = false;

    if (opts.rpc && opts.contract) {
      rpcUrl = opts.rpc;
      contract = opts.contract;
      fromBlock = opts.fromBlock == null ? 0 : opts.fromBlock;
    } else {
      showUrl = (opts.url || 'http://127.0.0.1:41160').replace(/\/+$/, '');
      caseInfo = await fetchJson(showUrl + '/api/case');
      rpcUrl = caseInfo.rpc;
      contract = caseInfo.contract;
      fromBlock = opts.fromBlock == null ? Number(caseInfo.fromBlock || 0) : opts.fromBlock;
      companies = caseInfo.companies || [];
      trap = caseInfo.trap;
      zktls = caseInfo.zktls;
      deliveries = caseInfo.deliveries || [];
      shared = sharedLane = caseInfo.lane === 'shared';
    }

    if (!rpcUrl || !contract) {
      fail('no chain address or contract was given');
      return finish();
    }

    const rpc = makeRpc(rpcUrl);
    const call = async (fn, args) => {
      const data = IFACE.encodeFunctionData(fn, args || []);
      const raw = await rpc('eth_call', [{ to: contract, data }, 'latest']);
      if (!raw || raw === '0x') throw new Error('the contract did not answer ' + fn);
      return IFACE.decodeFunctionResult(fn, raw);
    };

    // 1. The contract exists, and the three roles are different people.
    let code;
    try { code = await rpc('eth_getCode', [contract, 'latest']); }
    catch (e) { fail('the chain at ' + rpcUrl + ' did not answer: ' + e.message); return finish(); }
    if (!code || code === '0x' || code === '0x0') {
      fail('there is no contract at ' + contract);
      return finish();
    }

    let courier, court, watcher, verifier, exitDelay, burnPercent, burnAddress;
    try {
      courier = (await call('courier'))[0];
      court = (await call('court'))[0];
      watcher = (await call('watcher'))[0];
      verifier = (await call('verifier'))[0];
      exitDelay = asNum((await call('exitDelay'))[0]);
      burnPercent = asBig((await call('BURN_PERCENT'))[0]);
      burnAddress = (await call('BURN_ADDRESS'))[0];
    } catch (e) {
      fail('the address ' + contract + ' is not the Trip contract (' + e.message + ')');
      return finish();
    }
    ok('the contract is on the chain at ' + contract);
    ok('the app\'s account (named "courier" in the contract) ' + shortAddr(courier) + ', court ' + shortAddr(court) + ', watcher ' + shortAddr(watcher) +
      ', proof checker ' + shortAddr(verifier) + ', wait after leaving: ' + exitDelay + ' seconds');
    ok('after a broken promise, ' + burnPercent + ' percent of the deposit is sent to ' + burnAddress + ', an address nobody controls');
    const roles = [courier, court, watcher].map(a => String(a).toLowerCase());
    if (new Set(roles).size === 3) ok('the app\'s account, the court and the watcher are three different addresses');
    else fail('the app\'s account, the court and the watcher are not three different addresses: ' + roles.join(', '));

    // Read every event from the starting block.
    let rawLogs;
    try {
      rawLogs = await rpc('eth_getLogs', [{ address: contract, fromBlock: hexBlock(fromBlock), toBlock: 'latest' }]);
    } catch (e) {
      fail('could not read the chain record: ' + e.message);
      return finish();
    }
    const events = [];
    for (const log of rawLogs) {
      let parsed;
      try { parsed = IFACE.parseLog(log); } catch (e) { continue; }
      if (!parsed) continue;
      const obj = parsed.args.toObject();
      events.push({
        name: parsed.name,
        obj,
        at: obj.at != null ? asNum(obj.at) : null,
        block: asNum(BigInt(log.blockNumber)),
        txi: asNum(BigInt(log.transactionIndex)),
        logi: asNum(BigInt(log.logIndex)),
        tx: log.transactionHash,
        raw: log,
      });
    }
    events.sort((a, b) => a.block - b.block || a.txi - b.txi || a.logi - b.logi);

    const promised = events.filter(e => e.name === 'Promised');
    const sealed = events.filter(e => e.name === 'Sealed');
    const answered = events.filter(e => e.name === 'Answered');
    const early = events.filter(e => e.name === 'Early');
    const tripped = events.filter(e => e.name === 'Tripped');
    const claimed = events.filter(e => e.name === 'Claimed');
    const opened = events.filter(e => e.name === 'CaseOpened');
    const ruled = events.filter(e => e.name === 'Ruled');
    const paid = events.filter(e => e.name === 'Paid');
    const burned = events.filter(e => e.name === 'Burned');
    const lapsed = events.filter(e => e.name === 'Lapsed');
    const leaving = events.filter(e => e.name === 'Leaving');
    const left = events.filter(e => e.name === 'Left');

    const sealedByFp = new Map();
    for (const e of sealed) sealedByFp.set(asBig(e.obj.fingerprint).toString(), e);
    const answeredByFp = new Map();
    for (const e of answered) {
      const k = asBig(e.obj.fingerprint).toString();
      if (!answeredByFp.has(k)) answeredByFp.set(k, []);
      answeredByFp.get(k).push(e);
    }
    const keepOf = new Map();
    for (const e of promised) keepOf.set(asNum(e.obj.provider), asNum(e.obj.keepSeconds));

    // 2. Each company: deposit, promised seconds, and the money still in the contract.
    const ids = [...new Set(promised.map(e => asNum(e.obj.provider)))].sort((a, b) => a - b);
    if (companies.length) {
      for (const c of companies) if (!ids.includes(Number(c.id))) ids.push(Number(c.id));
      ids.sort((a, b) => a - b);
    }
    if (shared) {
      const keys = companies.map(c => String(c.notaryKey).toLowerCase());
      if (new Set(keys).size === keys.length) ok('each router signs its receipts with a key of its own: ' + keys.length + ' different keys');
      else fail('two routers share one receipt key, so a receipt does not show which of them signed it');
    }
    let expectBal = 0n;
    let moneyOk = true;
    for (const id of ids) {
      const pr = promised.find(e => asNum(e.obj.provider) === id);
      let p;
      try { p = await call('providers', [id]); }
      catch (e) { fail('could not read company ' + id + ' from the contract'); moneyOk = false; continue; }
      const bond = asBig(p.bond);
      const status = asNum(p.status);
      const keepSeconds = asNum(p.keepSeconds);
      const each = asBig(p.each);
      const rest = asBig(p.rest);
      const burnLeft = asBig(p.burn);
      const name = companyName(id, companies);
      if (!pr) fail(name + ' is listed but never put down a deposit');
      else ok(name + ' put down ' + eth(pr.obj.bond) + ' test ETH and promised the chat is gone after ' + asNum(pr.obj.keepSeconds) + ' seconds');
      // The lock: the show says which key each router's chats are locked for. That key must be part of what the router pledged on the chain.
      const co0 = companies.find(x => Number(x.id) === id);
      if (pr && shared) {
        // The shared connection: the pledge names the one AI company the chats go to and the key the router signs its receipts with.
        if (!co0 || !co0.ai || !co0.notaryKey) fail(name + ': the show does not say where its chats go or which key signs its receipts');
        else if (ethers.id(caseInfo.promise + ' Sent only to ' + co0.ai + '. Receipts signed with ' + co0.notaryKey).toLowerCase() === String(pr.obj.pledgeHash).toLowerCase())
          ok(name + ' pledged on the chain that its chats go only to ' + co0.ai + ' and which key signs its receipts: the show cannot swap in another company or key');
        else fail(name + ': the AI company and receipt key the show names (' + co0.ai + ', ' + co0.notaryKey + ') are not the ones in its pledge on the chain');
      } else if (pr && caseInfo && caseInfo.promise && co0 && co0.boxKey) {
        if (ethers.id(caseInfo.promise + ' Locked for key ' + co0.boxKey).toLowerCase() === String(pr.obj.pledgeHash).toLowerCase())
          ok(name + ' pledged on the chain the key its chats are locked for (the key of ' + (co0.ai || 'the AI company behind it') + '): the show cannot swap in another key');
        else fail(name + ': the key the show names (' + co0.boxKey + ') is not the one in its pledge on the chain');
      }
      if (pr && asNum(pr.obj.keepSeconds) !== keepSeconds)
        fail(name + ': promised seconds on the chain are ' + keepSeconds + ', the promise event said ' + asNum(pr.obj.keepSeconds));
      expectBal += bond;
      if (status === 3) {
        let victims;
        try { victims = (await call('victimsOf', [id]))[0]; }
        catch (e) { fail('could not read who is owed money by ' + name); moneyOk = false; continue; }
        for (let i = 0; i < victims.length; i++) {
          let paidFlag;
          try { paidFlag = (await call('paidOut', [id, i]))[0]; }
          catch (e) { fail('could not read whether share ' + i + ' of ' + name + ' was paid'); moneyOk = false; continue; }
          if (!paidFlag) {
            expectBal += each;
            if (i === 0) expectBal += rest;
          }
        }
        expectBal += burnLeft;
      }
      ok(name + ' now holds status "' + (STATUS[status] || status) + '", deposit still in the contract: ' + eth(bond) + ' test ETH');
    }
    let bal;
    try { bal = asBig(await rpc('eth_getBalance', [contract, 'latest'])); }
    catch (e) { fail('could not read the contract balance'); moneyOk = false; bal = -1n; }
    if (moneyOk && bal === expectBal) ok('the contract holds ' + eth(bal) + ' test ETH, which matches every deposit, every unpaid share, and any part still waiting to be burned');
    else if (moneyOk) fail('the contract holds ' + eth(bal) + ' test ETH, but deposits, unpaid shares and unburned parts add up to ' + eth(expectBal));

    for (const id of ids) {
      const name = companyName(id, companies);
      const leaveEv = leaving.filter(e => asNum(e.obj.provider) === id);
      const leftEv = left.filter(e => asNum(e.obj.provider) === id);
      if (!leaveEv.length && !leftEv.length) continue;
      const bits = [];
      if (leaveEv.length) bits.push('said it is leaving (deposit free after time ' + asNum(leaveEv[leaveEv.length - 1].obj.freeAt) + ')');
      if (leftEv.length) bits.push('took back ' + eth(leftEv[leftEv.length - 1].obj.bond) + ' test ETH');
      ok(name + ': ' + bits.join('; '));
    }

    // 3. Each sealed chat has at most one answer, and the answer comes later.
    const counts = {};
    const bump = (id, key) => { counts[id] = counts[id] || { sealed: 0, answered: 0, early: 0, tripped: 0, claimed: 0 }; counts[id][key]++; };
    let orderOk = true;
    for (const s of sealed) {
      const fp = asBig(s.obj.fingerprint).toString();
      const id = asNum(s.obj.provider);
      bump(id, 'sealed');
      const ans = answeredByFp.get(fp) || [];
      if (ans.length > 1) { fail('chat ' + fp + ' was marked answered ' + ans.length + ' times'); orderOk = false; }
      if (ans.length === 1) {
        bump(id, 'answered');
        const a = ans[0];
        if (!later(a, s)) { fail('chat ' + fp + ': the answer is not after the seal in the chain order'); orderOk = false; }
        if (a.obj.at != null && s.obj.at != null && asNum(a.obj.at) < asNum(s.obj.at)) {
          fail('chat ' + fp + ': answer time ' + asNum(a.obj.at) + ' is before seal time ' + asNum(s.obj.at));
          orderOk = false;
        }
      }
    }
    for (const a of answered) {
      const fp = asBig(a.obj.fingerprint).toString();
      if (!sealedByFp.has(fp)) { fail('an answer was written for chat ' + fp + ', which was never sealed'); orderOk = false; }
    }
    for (const e of early) bump(asNum(e.obj.provider), 'early');
    for (const e of tripped) bump(asNum(e.obj.provider), 'tripped');
    for (const e of claimed) bump(asNum(e.obj.provider), 'claimed');
    if (orderOk) ok('every sealed chat has at most one answer, and every answer comes later');
    const countIds = [...new Set([...ids, ...Object.keys(counts).map(Number)])].sort((a, b) => a - b);
    if (!countIds.length) ok('no chats have been sealed yet');
    for (const id of countIds) {
      const c = counts[id] || { sealed: 0, answered: 0, early: 0, tripped: 0, claimed: 0 };
      ok(companyName(id, companies) + ': ' + c.sealed + ' sealed, ' + c.answered + ' answered, ' +
        c.early + ' opened early, ' + c.tripped + ' tripwires went off, ' + c.claimed + ' proofs accepted');
    }

    // 4. Each tripwire that went off fits its lock, came after the promised time, and was secret until then.
    const trippedByFp = new Map();
    for (const t of tripped) {
      const fp = asBig(t.obj.fingerprint).toString();
      if (!trippedByFp.has(fp)) trippedByFp.set(fp, []);
      trippedByFp.get(fp).push(t);
      const tw = asBig(t.obj.tripwire);
      const seal = sealedByFp.get(fp);
      if (!seal) { fail('tripwire ' + tw + ' went off for chat ' + fp + ', which was never sealed'); continue; }
      const want = String(seal.obj.lock).toLowerCase();
      const got = lockOf(tw).toLowerCase();
      if (got !== want) fail('tripwire ' + tw + ' does not fit the lock of chat ' + fp + ' (lock ' + want + ', computed ' + got + ')');
      else ok('tripwire ' + tw + ' fits the lock of chat ' + fp);
      if (asNum(t.obj.provider) !== asNum(seal.obj.provider))
        fail('tripwire ' + tw + ' names company ' + asNum(t.obj.provider) + ', the seal names company ' + asNum(seal.obj.provider));
      const ans = (answeredByFp.get(fp) || [])[0];
      if (!ans) fail('tripwire ' + tw + ' went off, but chat ' + fp + ' was never marked answered');
      else {
        const keep = keepOf.get(asNum(seal.obj.provider)) || 0;
        const limit = asNum(ans.obj.at) + keep;
        if (!(asNum(t.obj.at) > limit))
          fail('tripwire ' + tw + ' went off at time ' + asNum(t.obj.at) + ', which is not later than answer time ' + asNum(ans.obj.at) + ' plus ' + keep + ' seconds');
        else ok('tripwire ' + tw + ' went off at time ' + asNum(t.obj.at) + ', after the promised wait (answer ' + asNum(ans.obj.at) + ' + ' + keep + ' seconds)');
        if (!later(t, ans)) fail('tripwire ' + tw + ' is not after the answer in the chain order');
      }
      const before = events.filter(e => later(t, e));
      const leak = before.find(e => eventMentionsTripwire(e, tw));
      if (leak) fail('tripwire ' + tw + ' already appeared in a ' + leak.name + ' event before it went off');
      else ok('tripwire ' + tw + ' appears in no earlier event, so it stayed secret until it went off');
    }
    for (const e of early) {
      const fp = asBig(e.obj.fingerprint).toString();
      const laterTrip = (trippedByFp.get(fp) || [])[0];
      if (laterTrip && eventMentionsTripwire(e, laterTrip.obj.tripwire))
        fail('an early opening of chat ' + fp + ' already contained the tripwire');
    }
    if (!tripped.length) ok('no tripwire has gone off yet');
    summary.tripwires = tripped.length;

    // 5. Each claim: decode the call, rebuild the public numbers, check the proof ourselves.
    const claimedFps = new Set();
    let proofsOk = 0;
    for (const c of claimed) {
      const fp = asBig(c.obj.fingerprint).toString();
      if (claimedFps.has(fp)) { fail('chat ' + fp + ' was claimed more than once'); continue; }
      claimedFps.add(fp);
      const trips = trippedByFp.get(fp) || [];
      const prior = trips.filter(t => later(c, t));
      if (!prior.length) { fail('chat ' + fp + ' was claimed, but its tripwire had not gone off before the claim'); continue; }
      const tripEv = prior[0];
      if (asBig(c.obj.tripwire) !== asBig(tripEv.obj.tripwire))
        fail('claim for chat ' + fp + ' names tripwire ' + asBig(c.obj.tripwire) + ', the tripwire that went off was ' + asBig(tripEv.obj.tripwire));

      let tx;
      try { tx = await rpc('eth_getTransactionByHash', [c.tx]); }
      catch (e) { fail('could not fetch the claim transaction for chat ' + fp); continue; }
      if (!tx || !tx.input) { fail('the claim transaction for chat ' + fp + ' is missing'); continue; }
      if (String(tx.to || '').toLowerCase() !== String(contract).toLowerCase())
        fail('the claim for chat ' + fp + ' was not sent to this contract');
      let decoded;
      try { decoded = IFACE.parseTransaction({ data: tx.input }); }
      catch (e) { fail('could not read the claim call for chat ' + fp); continue; }
      if (!decoded || decoded.name !== 'claim') { fail('the transaction for chat ' + fp + ' is not a claim call'); continue; }
      const fingerprint = asBig(decoded.args.fingerprint);
      const tripwire = asBig(decoded.args.tripwire);
      const payTo = decoded.args.payTo;
      if (fingerprint !== asBig(c.obj.fingerprint) || tripwire !== asBig(c.obj.tripwire) ||
          String(payTo).toLowerCase() !== String(c.obj.payTo).toLowerCase())
        fail('the claim call for chat ' + fp + ' does not match the claim event');
      if (tripwire !== asBig(tripEv.obj.tripwire))
        fail('the claim call for chat ' + fp + ' uses tripwire ' + tripwire + ', not ' + asBig(tripEv.obj.tripwire));

      const pub = [
        fingerprint.toString(),
        '2',
        tripwire.toString(),
        asBig(payTo).toString(),
        '1',
      ];
      const proof = undoEthProof(decoded.args.a, decoded.args.b, decoded.args.c);
      let holds = false;
      try { holds = await snarkjs.groth16.verify(VKEY, pub, proof); }
      catch (e) { holds = false; }
      if (!holds) fail('the zero-knowledge proof for chat ' + fp + ' does not hold when checked off the chain');
      else {
        proofsOk++;
        ok('the zero-knowledge proof for chat ' + fp + ' holds, names tripwire ' + tripwire + ', and pays ' + payTo);
      }
    }
    if (!claimed.length) ok('no zero-knowledge proof has been claimed yet');
    summary.proofs = proofsOk;

    // 6. Delivery proofs, only with a running show and a notary.
    if (!showUrl) {
      skip('delivery proofs were not checked: this run has no show server, only the chain');
    } else if (!zktls) {
      skip('delivery proofs were not checked: this show has no notary');
    } else {
      const prog = path.isAbsolute(zktls.program) ? zktls.program : path.join(ROOT, zktls.program);
      if (!fs.existsSync(prog)) {
        skip('delivery proofs were not checked: the verify program is not on this laptop');
      } else {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-audit-'));
        let caPath = null;
        try {
          const caBytes = await fetchBytes(showUrl + zktls.ca);
          caPath = path.join(tmpDir, 'ca.der');
          fs.writeFileSync(caPath, caBytes);
        } catch (e) {
          fail('could not download the certificate authority file: ' + e.message);
        }
        const deliveryByFp = new Map(deliveries.map(d => [asBig(d.fingerprint).toString(), d]));
        const need = claimed.filter(c => {
          const ans = (answeredByFp.get(asBig(c.obj.fingerprint).toString()) || [])[0];
          return ans && String(ans.obj.delivery).toLowerCase() !== ethers.ZeroHash.toLowerCase();
        });
        if (!need.length) skip('no claimed chat has a delivery proof on the chain');
        if (need.length && need.length < claimed.length) skip((claimed.length - need.length) + ' claimed chat(s) went out without a delivery proof (the notary was not there at that moment)');
        for (const c of need) {
          const fp = asBig(c.obj.fingerprint).toString();
          const seal = sealedByFp.get(fp);
          const ans = (answeredByFp.get(fp) || [])[0];
          const tripEv = (trippedByFp.get(fp) || [])[0];
          const listed = deliveryByFp.get(fp);
          if (!listed) { fail('chat ' + fp + ' has a delivery fingerprint on the chain, but the show does not list its proof file'); continue; }
          let bytes;
          try { bytes = await fetchBytes(showUrl + listed.file); }
          catch (e) { fail('could not download the delivery proof for chat ' + fp + ': ' + e.message); continue; }
          const hash = ethers.keccak256(bytes).toLowerCase();
          const want = String(ans.obj.delivery).toLowerCase();
          if (hash !== want) fail('delivery proof for chat ' + fp + ' has fingerprint ' + hash + ', the chain recorded ' + want);
          else ok('delivery proof for chat ' + fp + ' matches the fingerprint written on the chain before the tripwire went off (' + bytes.length + ' bytes)');
          if (!caPath || !tripEv || !seal) { fail('cannot check the delivery proof for chat ' + fp + ': missing certificate, tripwire or seal'); continue; }
          const proofPath = path.join(tmpDir, fp + '.tlsproof');
          fs.writeFileSync(proofPath, bytes);
          const id = asNum(seal.obj.provider);
          const co = companies.find(x => Number(x.id) === id);
          const host = co ? (shared ? co.ai : co.host) : null;                    // shared: the receipt is about the AI company itself, not about the router
          const key = shared ? (co || {}).notaryKey : zktls.notaryKey;
          const kind = shared ? 'AI company' : 'router';
          if (!host || !trap) { fail('cannot check the delivery proof for chat ' + fp + ': company host or tripwire base is missing'); continue; }
          const link = 'trip-' + BigInt(fp).toString(36);   // the label inside the chat's request (box: on the locked box): worked out here from the fingerprint on the chain, not taken from the show
          const good = await runVerify(prog, ['verify', '--proof', proofPath, '--ca', caPath, '--notary-key', String(key), '--host', host, '--link', link]);
          if (good.code !== 0 || !/PROOF HOLDS/.test(good.out))
            fail('the delivery proof for chat ' + fp + ' was refused for ' + host + ' and label ' + link);
          else {
            const when = parseProofTime(good.out);
            if (when == null) fail('the delivery proof for chat ' + fp + ' held, but its time line could not be read');
            else if (Math.abs(when - asNum(ans.obj.at)) > 120)
              fail('delivery proof for chat ' + fp + ' is timed ' + when + ', the answer on the chain is ' + asNum(ans.obj.at) + ' (more than 120 seconds apart)');
            else ok('delivery proof for chat ' + fp + ' holds for ' + host + '; its time is within 120 seconds of the answer; file is ' + bytes.length + ' bytes and ' + (shared ? 'of the text only the label is readable' : 'only the label of the locked box is readable'));
            // The bill. The verify program prints whatever part of the answer the file opens, so it only counts when it really is the "usage" part.
            const part = /^ *answer: +(.*)$/m.exec(good.out);
            if (part) {
              const bill = /^"usage":(\{.*\})\s*$/.exec(part[1]);
              let tokens = NaN; try { tokens = Number(JSON.parse(bill[1]).total_tokens); } catch (e) { /* not a bill */ }
              if (Number.isFinite(tokens)) ok('the receipt for chat ' + fp + ' shows the bill of the AI company: ' + tokens + ' tokens, and nothing else of the answer');
              else fail('the receipt for chat ' + fp + ' opens a part of the answer that is not the bill');
            }
          }
          const other = companies.find(x => x.host && Number(x.id) !== id);
          if (other) {
            const otherHost = shared ? other.ai : other.host;
            const badHost = await runVerify(prog, ['verify', '--proof', proofPath, '--ca', caPath, '--notary-key', String(key), '--host', otherHost, '--link', link]);
            if (badHost.code === 0 && /PROOF HOLDS/.test(badHost.out))
              fail('the delivery proof for chat ' + fp + ' was accepted for another ' + kind + ' (' + otherHost + ')');
            else ok('the same delivery proof for chat ' + fp + ' is refused for another ' + kind + ' (' + otherHost + ')');
          }
          if (shared && other) {
            const badKey = await runVerify(prog, ['verify', '--proof', proofPath, '--ca', caPath, '--notary-key', String(other.notaryKey), '--host', host, '--link', link]);
            if (badKey.code === 0 && /PROOF HOLDS/.test(badKey.out)) fail('the delivery proof for chat ' + fp + ' was accepted with the key of another router (' + other.name + ')');
            else ok('the same delivery proof for chat ' + fp + ' is refused with the key of another router (' + other.name + '): only ' + co.name + ' can have signed it');
          }
          const badLink = changeOneChar(link);
          const badL = await runVerify(prog, ['verify', '--proof', proofPath, '--ca', caPath, '--notary-key', String(key), '--host', host, '--link', badLink]);
          if (badL.code === 0 && /PROOF HOLDS/.test(badL.out))
            fail('the delivery proof for chat ' + fp + ' was accepted for a changed label');
          else ok('the same delivery proof for chat ' + fp + ' is refused when one character of the label is changed');
        }
      }
    }

    // 7. Case and money.
    const claimsByRound = {};
    const roundNow = {};
    for (const e of events) {
      if (e.name === 'Promised') roundNow[asNum(e.obj.provider)] = 0;
      if (e.name === 'Claimed') {
        const id = asNum(e.obj.provider);
        const r = roundNow[id] || 0;
        const key = id + ':' + r;
        claimsByRound[key] = claimsByRound[key] || [];
        claimsByRound[key].push(e);
      }
      if (e.name === 'Ruled' && asNum(e.obj.ruling) !== 1) {
        const id = asNum(e.obj.provider);
        roundNow[id] = (roundNow[id] || 0) + 1;
      }
    }
    if (!opened.length && !ruled.length) ok('no case has been opened yet');
    for (const o of opened) {
      const id = asNum(o.obj.provider);
      const round = asNum(o.obj.round);
      const name = companyName(id, companies);
      const r = ruled.find(x => asNum(x.obj.provider) === id && later(x, o));
      if (!r) { ok(name + ': a case is open and the court has not ruled yet'); continue; }
      const ruling = asNum(r.obj.ruling);
      const bond = asBig(o.obj.bond);
      const people = asBig(r.obj.people);
      const each = asBig(r.obj.each);
      const roundClaims = claimsByRound[id + ':' + round] || [];
      summary.company = name;
      if (ruling === 1) {
        summary.court = name + ' broke its promise';
        const burnWant = bond * burnPercent / 100n;
        const pot = bond - burnWant;
        if (people === 0n) fail(name + ': the court said the promise was broken, but counted 0 people');
        else if (each !== pot / people)
          fail(name + ': each share is ' + each + ', but half the deposit (' + pot + ') divided by ' + people + ' people is ' + (pot / people));
        else ok(name + ': the court said the promise was broken; each share is ' + eth(each) + ' test ETH for ' + people + ' people, from half the deposit');
        if (asBig(o.obj.claims) !== people)
          fail(name + ': the case opened with ' + asBig(o.obj.claims) + ' claims, the ruling counted ' + people);
        const pays = paid.filter(p => asNum(p.obj.provider) === id && later(p, r));
        const burns = burned.filter(b => asNum(b.obj.provider) === id && later(b, r));
        const paidSum = pays.reduce((s, p) => s + asBig(p.obj.amount), 0n);
        const burnSum = burns.reduce((s, b) => s + asBig(b.obj.amount), 0n);
        if (pays.length) {
          if (burns.length !== 1)
            fail(name + ': after a broken promise, once anyone was paid there must be exactly one burn, found ' + burns.length);
          else if (asBig(burns[0].obj.amount) !== burnWant)
            fail(name + ': burned amount is ' + asBig(burns[0].obj.amount) + ', half the deposit is ' + burnWant);
          else ok(name + ': half the deposit was burned (' + eth(burnWant) + ' test ETH) once payment started');
        } else if (burns.length) {
          fail(name + ': a burn was written, but nobody has been paid yet');
        } else {
          ok(name + ': nobody has been paid yet, so the burn has not been sent');
        }
        if (burns.length === 1) summary.burned += asBig(burns[0].obj.amount);
        let victims = [];
        try { victims = [...(await call('victimsOf', [id]))[0]]; } catch (e) { fail('could not read who proved a tripwire for ' + name); }
        let allPaid = victims.length > 0;
        for (let i = 0; i < victims.length; i++) {
          try { if (!(await call('paidOut', [id, i]))[0]) allPaid = false; }
          catch (e) { allPaid = false; }
        }
        if (allPaid) {
          if (paidSum + burnSum !== bond) fail(name + ': paid amounts plus burned add up to ' + (paidSum + burnSum) + ', the deposit was ' + bond);
          else ok(name + ': everyone has been paid, and payments plus the burn add up to the deposit of ' + eth(bond) + ' test ETH');
          const payAddrs = pays.map(p => String(p.obj.payTo).toLowerCase()).sort();
          const claimAddrs = roundClaims.map(c => String(c.obj.payTo).toLowerCase()).sort();
          if (payAddrs.join(',') !== claimAddrs.join(','))
            fail(name + ': paid addresses [' + payAddrs.join(', ') + '] are not the same as the claim payout addresses [' + claimAddrs.join(', ') + ']');
          else ok(name + ': the paid addresses are exactly the payout addresses of the claims');
        } else {
          ok(name + ': not everyone has been paid yet; ' + pays.length + ' payments so far, adding up to ' + eth(paidSum) + ' test ETH');
        }
        for (const p of pays) {
          let have;
          try { have = asBig(await rpc('eth_getBalance', [p.obj.payTo, 'latest'])); }
          catch (e) { fail('could not read the balance of ' + p.obj.payTo); continue; }
          if (have < asBig(p.obj.amount))
            fail(p.obj.payTo + ' holds ' + have + ', less than the paid amount ' + asBig(p.obj.amount));
          else ok(p.obj.payTo + ' holds at least the ' + eth(p.obj.amount) + ' test ETH it was paid');
          summary.payouts.push({ to: p.obj.payTo, amount: eth(p.obj.amount) });
        }
      } else {
        const lapseEv = lapsed.find(x => asNum(x.obj.provider) === id && (later(r, x) || (x.tx === r.tx)));
        if (lapseEv) {
          summary.court = 'the court gave no answer in time';
          ok(name + ': the court gave no answer in time');
        } else {
          summary.court = name + ' was not proven to have broken its promise';
        }
        const pays = paid.filter(p => asNum(p.obj.provider) === id);
        if (pays.length) fail(name + ': the court did not find a broken promise, but ' + pays.length + ' payments were made');
        else ok(name + ': the court did not find a broken promise, and nobody was paid');
        let p;
        try { p = await call('providers', [id]); } catch (e) { fail('could not read ' + name + ' after the ruling'); continue; }
        const nowBond = asBig(p.bond);
        if (nowBond !== bond) fail(name + ': deposit is now ' + nowBond + ', it was ' + bond + ' when the case opened');
        else ok(name + ': the deposit is unchanged at ' + eth(nowBond) + ' test ETH');
        let victims = [];
        try { victims = [...(await call('victimsOf', [id]))[0]]; } catch (e) { fail('could not read the victim list of ' + name); }
        if (victims.length) fail(name + ': the victim list is not empty after a "not proven" ruling (' + victims.length + ' addresses)');
        else ok(name + ': the victim list is empty after the "not proven" ruling');
      }
    }
    for (const r of ruled) {
      const id = asNum(r.obj.provider);
      if (!opened.some(o => asNum(o.obj.provider) === id && later(r, o)))
        fail(companyName(id, companies) + ' was ruled on, but no case was opened first');
    }

    const trippedCompanies = [...new Set(tripped.map(e => asNum(e.obj.provider)))];
    if (!summary.company && trippedCompanies.length === 1) summary.company = companyName(trippedCompanies[0], companies);
    if (!summary.company && trippedCompanies.length > 1) summary.company = trippedCompanies.map(id => companyName(id, companies)).join(', ');

    return finish();
  } catch (e) {
    fail('the audit stopped: ' + (e && e.message ? e.message : e));
    return finish();
  } finally {
    if (tmpDir) { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* gone */ } }
    await closeSnark();
  }

  function finish() {
    const failed = checks.filter(c => c.kind === 'FAIL').length;
    const n = checks.length;
    const holds = failed === 0;
    const payText = summary.payouts.length
      ? summary.payouts.map(p => p.to + ' got ' + p.amount + ' test ETH').join('; ')
      : 'nobody was paid';
    const plain = [
      (summary.company ? summary.company : 'No company') + ' is the one this record is about.',
      summary.tripwires + ' tripwire' + (summary.tripwires === 1 ? '' : 's') + ' went off. ' +
        summary.proofs + ' zero-knowledge proof' + (summary.proofs === 1 ? '' : 's') + ' held.',
      'The court said: ' + summary.court + '.',
      'Payout: ' + payText + '.',
      summary.burned > 0n
        ? ('Burned: ' + eth(summary.burned) + ' test ETH. Half is burned so a company can never win its deposit back with pretend users.')
        : 'Burned: nothing.',
      'Trusted, not proven by this audit: that the app ' + (sharedLane ? 'sent each chat only over the connection it shared with the router' : 'locked each chat for the pledged key, gave it to no one else') + ' and opened no link itself; that the watcher reported the true time; that the ' + (sharedLane ? 'router (it signs the receipts)' : 'notary') + ' did not work together with the app; that the proof system\'s one-time setup was done honestly. Not caught by any of this: an AI company that keeps a chat and never touches it.',
    ];
    const verdict = holds ? ('CASE HOLDS: ' + n + ' checks, 0 failed') : ('CASE DOES NOT HOLD: ' + failed + ' of ' + n + ' failed');
    return { holds, failed, n, checks, lines, plain, verdict, summary };
  }
}

(async () => {
  const opts = parseArgs(process.argv.slice(2));
  let result;
  try { result = await audit(opts); }
  catch (e) {
    result = {
      holds: false, failed: 1, n: 1,
      checks: [{ kind: 'FAIL', text: 'the audit stopped: ' + e.message }],
      lines: ['  FAIL  the audit stopped: ' + e.message],
      plain: ['The audit could not finish.'],
      verdict: 'CASE DOES NOT HOLD: 1 of 1 failed',
      summary: {},
    };
  }
  if (opts.json) {
    console.log(JSON.stringify({
      holds: result.holds, failed: result.failed, checks: result.n,
      lines: result.checks, summary: result.plain, verdict: result.verdict,
    }, null, 2));
  } else {
    console.log('Trip audit: rebuilding the case from the public record.');
    for (const line of result.lines) console.log(line);
    console.log('');
    for (const p of result.plain) console.log(p);
    console.log(result.verdict);
  }
  process.exit(result.holds ? 0 : 1);
})();
