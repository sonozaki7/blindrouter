'use strict';
/*
 The outside auditor of a Trip show. A stranger runs it and does not have to believe the show.

   node audit.js                         the show at http://127.0.0.1:41160
   node audit.js http://127.0.0.1:PORT   another running show
   add --json                            print the result as JSON

 Words used here:
   router     the service in the middle that carries people's chats to an AI company (real-life example: OpenRouter)
   chain      a public list of money moves that nobody can change later. A contract is a small program living on it that holds the money
   pledge     what a router signed up to when it joined: a fingerprint of its promise, its AI company and its receipt key
   fingerprint  a short code worked out from a text or a file (a hash). Change one letter and the code is another one
   label      the random name of one chat. The chain knows a chat only by the fingerprint of its label
   tab        the money held in the contract for one chat until it is billed
   receipt    a file signed by the router's own notary (the program that holds the router's half of the connection key).
              It shows the label and how many tokens the chat used. All other text in it is shut
   tokens     the small pieces of text an AI company counts to make its bill
   deposit    the money a router loses when the court finds that it overcharged. Half of it is burned (sent where nobody can get it)

 From the show this program takes only what a stranger is given (GET /api/case): where the chain and the contract are, the promise,
 the name, AI company and key of each router, and the labels with their receipt files. It works out everything else from the
 chain's own record and from the receipts. Where the show names a number, that number is compared and never used.

 Each line starts with:  ok       checked, and it is right
                         PROBLEM  checked, and it is wrong
                         not yet  this step of the show has not happened
 A router that is caught padding a bill is not a PROBLEM when the app objected: that is how Trip is meant to work.
 The program ends with code 0 only when there is no PROBLEM.
*/
const fs = require('fs'), path = require('path'), os = require('os');
const { execFile } = require('child_process');
const { ethers } = require('ethers');

const art = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'chain', name + '.json'), 'utf8'));
const METER = art('Meter'), COURT = art('TripCourt');
const I = new ethers.Interface(METER.abi), C = new ethers.Interface(COURT.abi);
// Always our own copy of the checker. The show also names one, but a stranger must never run a program because a web page says so.
const CHECKER = path.join(__dirname, 'zktls/tlsn-src/target/release/trip-zktls');
const STATUS = ['not there', 'good', 'in court', 'overcharged', 'left'];
const TAB = { Open: 1, Billed: 2, Objected: 3, Paid: 4, Returned: 5 };

const low = x => String(x).toLowerCase();
const same = (a, b) => low(a) === low(b);
const eth = wei => ethers.formatEther(wei) + ' test ETH';
const many = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
const plain = (t, max) => String(t == null ? '' : t).replace(/[^\x20-\x7e]/g, '?').slice(0, max || 200);   // words that come from the show cannot play tricks with the screen
const sleep = ms => new Promise(r => setTimeout(r, ms));
class StartedOver extends Error {}

// Does the same work for every item, a few at a time.
async function each(list, atOnce, work) {
  const out = new Array(list.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(atOnce, list.length) }, async () => { while (i < list.length) { const k = i++; out[k] = await work(list[k], k); } }));
  return out;
}
async function download(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('the show answered ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}
const readCase = async show => JSON.parse((await download(show + '/api/case')).toString('utf8'));

// ---------------------------------------------------------------- the receipt
// Runs the zkTLS checker on one file. The values are joined to their names with "=", so a value from the show can never count as a setting.
const check = (file, ca, key, host, label) => new Promise(done => execFile(CHECKER,
  ['verify', '--proof=' + file, '--ca=' + ca, '--notary-key=' + key, '--host=' + host, '--link=' + label], { timeout: 30000, maxBuffer: 8 << 20 },
  (err, out, errOut) => done(!err && /^PROOF HOLDS/.test(out) ? { holds: true, text: String(out) } : { holds: false, why: plain(String(errOut || (err && err.message) || out).trim().split('\n').pop().replace(/^Error: /, '')) })));

// A usage part may hold numbers and names of numbers, nothing else.
const onlyNumbers = o => o !== null && typeof o === 'object' && !Array.isArray(o) && Object.entries(o).every(([k, v]) => /^[a-z_]{1,40}$/.test(k) && (v === null || (typeof v === 'number' && Number.isFinite(v)) || onlyNumbers(v)));

// Reads what the checker printed. Returns the proven tokens, or says what is wrong with the receipt.
function readReceipt(text, label) {
  text = text.replace(/\r\n/g, '\n');
  const a = text.indexOf('\n--- what was sent'), b = text.indexOf('\n--- what came back ---');
  if (a < 0 || b < a) return { why: 'the checker printed something this auditor does not know' };
  const shown = s => s.replace(/\u2588+/g, '\n').split('\n').map(x => x.trim()).filter(Boolean);     // a shut byte is printed as a block
  const answer = /^ *answer: +"usage":(\{.*\})\s*$/m.exec(text.slice(0, a));
  if (!answer) return { why: 'the open part of the answer is not the usage' };
  let usage; try { usage = JSON.parse(answer[1]); } catch (e) { return { why: 'the usage cannot be read' }; }
  if (!onlyNumbers(usage)) return { why: 'the usage holds more than numbers' };
  const tokens = usage.total_tokens;
  if (!Number.isSafeInteger(tokens) || tokens < 1) return { why: 'the usage does not say how many tokens in all' };
  const sent = text.slice(text.indexOf('\n', a + 1) + 1, b), cut = sent.indexOf('\n\n');
  if (cut < 0) return { why: 'the request in it cannot be read' };
  const head = shown(sent.slice(0, cut)), body = shown(sent.slice(cut));
  const odd = head.slice(1).find(l => !/^(host|accept-encoding|connection|content-type|content-length): *[\w.\/:; =-]*$/i.test(l) && !/^authorization: *(Bearer)?$/i.test(l));
  if (!/^POST \/[\w\/.-]* HTTP\/1\.1$/.test(head[0] || '') || odd) return { why: 'the request shows a line that should be shut' };
  if (body.length !== 1 || body[0] !== label) return { why: 'the chat shows more than the label' };
  const back = shown(text.slice(b + 1).split('\n').slice(1).join('\n'));
  if (back[0] !== 'HTTP/1.1 200 OK') return { why: 'the AI company did not answer "200 OK"' };
  if (back.length !== 2 || back[1] !== '"usage":' + answer[1]) return { why: 'the answer shows more than the usage' };
  return { tokens };
}

// ---------------------------------------------------------------- the audit
async function audit(show) {
  const lines = [], add = kind => text => { lines.push({ kind, text }); };
  const ok = add('ok'), problem = add('PROBLEM'), notYet = add('not yet');
  const total = { opened: 0, billed: 0, padded: 0, receipts: 0, verdicts: [], paid: 0n, burned: 0n };
  const result = () => ({ lines, total });
  let tmp = null;
  try {
    const given = await readCase(show);
    if (!ethers.isAddress(given.contract) || !Array.isArray(given.routers) || !Array.isArray(given.chats)) { problem('the show does not say where its contract, routers and receipts are'); return result(); }
    const contract = ethers.getAddress(given.contract), fromBlock = Number(given.fromBlock);
    let id = 0;
    const rpc = async (method, params) => {
      const r = await fetch(given.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params: params || [] }), signal: AbortSignal.timeout(30000) });
      const j = await r.json(); if (j.error) throw new Error('the chain said: ' + plain(j.error.message)); return j.result;
    };

    // ---- 1. one moment in time: everything below is read as it was at this block, so a running show cannot confuse the sums
    let top;
    try { top = await rpc('eth_getBlockByNumber', ['latest', false]); } catch (e) { problem('the chain does not answer: ' + plain(e.message)); return result(); }
    const now = await rpc('eth_getBlockByNumber', ['pending', false]).then(b => Math.max(Number(b.timestamp), Number(top.timestamp))).catch(() => Number(top.timestamp));
    const at = top.number;
    const readFrom = async (iface, to, fn, args, block) => iface.decodeFunctionResult(fn, await rpc('eth_call', [{ to, data: iface.encodeFunctionData(fn, args || []) }, block || at]));
    const read = (fn, args) => readFrom(I, contract, fn, args);

    // ---- 2. the contract is really the one whose source is in chain/src/Meter.sol. Without this, nothing it says is worth anything
    const code = await rpc('eth_getCode', [contract, at]);
    if (code === '0x') { problem('there is no contract at ' + contract); return result(); }
    let app, court, billSeconds, objectSeconds, exitDelay;
    try {
      const fixed = []; for (const f of ['app', 'court', 'billSeconds', 'objectSeconds', 'exitDelay']) fixed.push((await read(f))[0]);
      const built = await rpc('eth_call', [{ data: METER.bytecode + I.encodeDeploy(fixed).slice(2) }, at]);   // the chain builds our own copy with the same settings, without keeping it
      if (!same(built, code)) throw new Error('its program is another one');
      [app, court] = fixed; [billSeconds, objectSeconds, exitDelay] = fixed.slice(2).map(Number);
    } catch (e) { problem('the contract at ' + contract + ' is not the pay-on-receipt contract (' + plain(e.message, 90) + ')'); return result(); }
    ok('the contract at ' + contract + ' is exactly the program in chain/src/Meter.sol');
    if (!Number.isInteger(fromBlock) || fromBlock < 0) { problem('the show does not say in which block the contract was made'); return result(); }
    if (fromBlock > 0 && await rpc('eth_getCode', [contract, ethers.toQuantity(fromBlock - 1)]) !== '0x') {
      problem('the show says the record starts at block ' + fromBlock + ', but the contract is older: a part of the record is hidden, so the rest cannot be judged'); return result();
    }

    const logs = await rpc('eth_getLogs', [{ address: contract, fromBlock: ethers.toQuantity(fromBlock), toBlock: at }]);
    const events = logs.map(l => { const e = I.parseLog(l); return { name: e.name, o: e.args.toObject(), block: Number(l.blockNumber), i: Number(l.logIndex), tx: l.transactionHash }; })
      .sort((a, b) => a.block - b.block || a.i - b.i);
    const times = new Map(), txs = new Map();
    await each([...new Set(events.map(e => e.block))], 16, async b => times.set(b, Number((await rpc('eth_getBlockByNumber', [ethers.toQuantity(b), false])).timestamp)));
    await each([...new Set(events.map(e => e.tx))], 16, async h => txs.set(h, await rpc('eth_getTransactionByHash', [h])));
    for (const e of events) e.time = times.get(e.block);
    // Who sent it. An account may itself be a program: then somebody else started the transaction, and the program passed it on.
    const sentBy = (e, who) => { const t = txs.get(e.tx); return who.some(w => same(t.from, w) || (!same(t.to, contract) && same(t.to, w))); };

    // ---- 3. play the record again, step by step, in our own books. Every rule of the contract is checked on the way
    const routers = new Map(), tabs = new Map(), free = new Map(), cases = [];
    const credit = (who, amount) => free.set(low(who), (free.get(low(who)) || 0n) + amount);
    const listed = new Map(given.routers.map(r => [Number(r.id), r]));
    const nameOf = n => listed.has(n) ? plain(listed.get(n).name, 20) : 'router ' + n;
    const labels = new Map();                                                    // chat fingerprint => what the show lists for it
    for (const c of given.chats) {
      const key = ethers.id(String(c.chat));
      if (labels.has(key)) problem('the show lists the chat ' + plain(c.chat, 40) + ' twice');
      labels.set(key, c);
    }
    const chatName = key => labels.has(key) ? plain(labels.get(key).chat, 40) : key.slice(0, 12) + '...';
    let orderly = true; const wrong = t => { orderly = false; problem(t); };
    for (const e of events) {
      const o = e.o, pid = o.provider === undefined ? null : Number(o.provider), r = routers.get(pid), t = tabs.get(o.chat), who = o.chat && 'chat ' + chatName(o.chat);
      if (pid !== null && e.name !== 'Promised' && !r) { wrong(e.name + ' names router ' + pid + ', which never put down a deposit'); continue; }
      if (o.at !== undefined && Number(o.at) !== e.time) wrong(who + ': the time written in ' + e.name + ' is not the time of its block');
      if (['Billed', 'Objected', 'Collected', 'GivenBack'].includes(e.name) && !t) { wrong(who + ': ' + e.name + ', but no money was ever held for it'); continue; }
      switch (e.name) {
        case 'Promised':
          if (r) wrong(nameOf(pid) + ' put down a deposit twice');
          routers.set(pid, { id: pid, owner: o.owner, deposit: o.bond, bond: o.bond, pledge: o.pledgeHash, price: o.price, status: 1, round: 0, court: 0, burn: 0n, share: 0n, rest: 0n, judged: [], objected: [] });
          break;
        case 'Funded': credit(o.person, o.amount); break;
        case 'Withdrawn': credit(o.person, -o.amount); break;
        case 'Opened':
          if (t) wrong(who + ' was opened twice');
          if (r.status !== 1) wrong(who + ' was opened while ' + nameOf(pid) + ' was ' + STATUS[r.status]);
          if (!sentBy(e, [app, o.person])) wrong(who + ' was opened by a stranger');
          credit(o.person, -o.held);
          if (free.get(low(o.person)) < 0n) wrong(who + ': more money was held than its person had');
          tabs.set(o.chat, { chat: o.chat, person: o.person, pid, held: o.held, opened: e.time, state: TAB.Open });
          break;
        case 'Billed':
          if (t.state !== TAB.Open || t.pid !== pid) wrong(who + ' was billed out of order');
          if (!sentBy(e, [r.owner])) wrong(who + ' was not billed by the account of ' + nameOf(pid));
          if (e.time >= t.opened + billSeconds) wrong(who + ' was billed too late');
          if (o.amount !== o.tokens * r.price || o.amount > t.held) wrong(who + ': the bill is above the money held, or is not tokens times price');
          if (o.receipt === ethers.ZeroHash) wrong(who + ' was billed without a receipt');
          Object.assign(t, { state: TAB.Billed, billed: e.time, tokens: Number(o.tokens), amount: o.amount, receipt: o.receipt, courtThen: r.court });
          break;
        case 'Objected':
          if (t.state !== TAB.Billed || t.pid !== pid || r.status !== 1) wrong(who + ' was objected to out of order');
          if (!sentBy(e, [app, t.person])) wrong(who + ' was objected to by a stranger');
          if (e.time >= t.billed + objectSeconds + r.court - t.courtThen) wrong(who + ' was objected to too late');
          Object.assign(t, { state: TAB.Objected, objected: true, round: r.round }); r.objected.push(t);
          break;
        case 'Collected': {
          const fee = t.state === TAB.Objected ? t.held : t.amount, end = r.status === 2 ? r.caseAt : e.time;   // the time to object stands still while the router is in court
          if (t.state === TAB.Billed ? r.status === 3 : !(t.state === TAB.Objected && t.round < r.round)) wrong(who + ' was paid out of order');
          if (t.state === TAB.Billed && end < t.billed + objectSeconds + r.court - t.courtThen) wrong(who + ' was paid before the time to object was over');
          if (o.toRouter !== fee || o.toRouter + o.back !== t.held) wrong(who + ': ' + nameOf(pid) + ' got ' + eth(o.toRouter) + ' and ' + eth(o.back) + ' went back. It should be ' + eth(fee) + ' out of ' + eth(t.held));
          credit(t.person, o.back); Object.assign(t, { state: TAB.Paid, toRouter: o.toRouter });
          break;
        }
        case 'GivenBack': {
          const s = routers.get(t.pid).status;
          if (!(t.state === TAB.Open && e.time >= t.opened + billSeconds) && !([3, 4].includes(s) && [TAB.Open, TAB.Billed].includes(t.state))) wrong(who + ' was given back out of order');
          if (o.amount !== t.held || !same(o.person, t.person)) wrong(who + ': the money given back is not the money held');
          credit(t.person, o.amount); t.state = TAB.Returned;
          break;
        }
        case 'CaseOpened':
          if (r.status !== 1 || !r.objected.length || Number(o.round) !== r.round || o.bond !== r.bond || Number(o.objections) !== r.objected.length) wrong(nameOf(pid) + ' was taken to court out of order');
          r.status = 2; r.caseAt = e.time; r.open = { r, chats: r.objected.slice(), done: false }; cases.push(r.open);
          break;
        case 'Lapsed':
          if (r.status !== 2 || e.time < r.caseAt + 4 * exitDelay) wrong(nameOf(pid) + ': the case was closed without a ruling too early');
          r.silent = true;                                                       // the Ruled line that follows in the same transaction belongs to it
          break;
        case 'Ruled': {
          if (r.status !== 2) { wrong(nameOf(pid) + ' was ruled on without an open case'); break; }
          Object.assign(r.open, { done: true, ruling: Number(o.ruling), silent: !!r.silent, event: e, share: 0n, payments: [] });
          if (Number(o.ruling) === 1) {
            const n = BigInt(r.objected.length), pot = r.bond - r.bond / 2n;
            Object.assign(r, { status: 3, burn: r.bond / 2n, share: pot / n, rest: pot % n, bond: 0n, judged: r.objected });
            r.open.burn = r.burn; r.open.share = r.share; r.open.rest = r.rest;
            if (o.each !== r.share || o.people !== n) wrong(nameOf(pid) + ': the share of each objected chat is ' + eth(o.each) + ' for ' + o.people + ' chats. Half the deposit makes ' + eth(r.share) + ' for ' + n);
          } else { r.status = 1; r.round++; r.objected = []; r.court += e.time - r.caseAt; }
          r.silent = false;
          break;
        }
        case 'Burned':
          if (r.status !== 3 || o.amount !== r.burn || r.burn === 0n) wrong(nameOf(pid) + ': ' + eth(o.amount) + ' was burned, it should be ' + eth(r.burn));
          total.burned += o.amount; r.burn = 0n; if (r.open) r.open.burned = e;
          break;
        case 'Paid': {
          const due = c => r.share + c.held + (c === r.judged[0] ? r.rest : 0n), c = r.judged.find(x => x.state === TAB.Objected && same(x.person, o.payTo) && due(x) === o.amount);
          if (r.status !== 3 || !c) { wrong(nameOf(pid) + ': ' + eth(o.amount) + ' was paid to ' + o.payTo + ', which is not owed that'); break; }
          c.state = TAB.Returned; c.got = o.amount; r.open.payments.push(e); total.paid += o.amount;
          break;
        }
        case 'Leaving': if (r.status !== 1) wrong(nameOf(pid) + ' left out of order'); r.leaving = true; break;
        case 'Left': if (r.status !== 1 || !r.leaving || r.objected.length || o.bond !== r.bond) wrong(nameOf(pid) + ' took its deposit out of order'); r.status = 4; r.bond = 0n; break;
        default: wrong('the record holds a step this auditor does not know: ' + e.name);
      }
    }

    // ---- 4. the routers and their pledges
    const accounts = [app, court, ...[...routers.values()].map(r => r.owner)].map(low);
    if (new Set(accounts).size === accounts.length) ok('the app, the court and the routers all use different accounts: no router judges itself');
    else problem('two of these share one account: the app, the court, the routers. A router must not judge itself');
    if (!routers.size) notYet('no router has put down a deposit');
    for (const n of listed.keys()) if (!routers.has(n)) problem(nameOf(n) + ' is named by the show, but it has no deposit on the chain');
    const billedTabs = [...tabs.values()].filter(t => t.tokens !== undefined), unsigned = [...listed.values()].every(r => r.notaryKey === 'none');
    for (const r of routers.values()) {
      const l = listed.get(r.id), name = nameOf(r.id);
      if (!l) { problem('router ' + r.id + ' has a deposit on the chain, but the show does not name it'); continue; }
      const pledge = ethers.id(given.promise + ' Sent only to ' + l.host + '. Receipts signed with ' + l.notaryKey);
      if (same(pledge, r.pledge)) ok(name + ' pledged this promise, the AI company ' + plain(l.host, 60) + (unsigned ? '' : ' and its receipt key') + '. Deposit ' + eth(r.deposit) + ', price ' + eth(r.price) + ' a token');
      else problem(name + ': the promise, AI company or receipt key the show names is not what this router pledged on the chain');
      if (l.pledge !== undefined && !same(l.pledge, r.pledge)) problem(name + ': the show names another pledge than the chain');
      let price = null; try { price = ethers.parseEther(String(given.price)); } catch (e) { /* not a number */ }
      if (price !== r.price) problem(name + ': the show says ' + plain(given.price, 30) + ' test ETH a token, the chain says ' + eth(r.price));
    }
    const keys = [...listed.values()].map(r => low(r.notaryKey));
    if (unsigned && !billedTabs.length) notYet('this show runs without receipts, so no router can bill');
    else if (new Set(keys).size === keys.length) ok('the ' + keys.length + ' routers sign their receipts with ' + keys.length + ' different keys');
    else problem('two routers share one receipt key, so a receipt does not show who signed it');

    // ---- 5. the tabs, one line for each router
    total.opened = tabs.size; total.billed = billedTabs.length;
    if (!tabs.size) notYet('no money is held for a chat');
    else if (orderly) ok(many(tabs.size, 'chat') + ': the money was held before the bill, and every bill, objection and payment came in the right order, in time and from the right account');
    const heldSaid = (() => { try { return ethers.parseEther(String(given.hold)); } catch (e) { return -1n; } })();
    const otherHold = [...tabs.values()].filter(t => t.held !== heldSaid);
    if (otherHold.length) problem('the show says ' + plain(given.hold, 30) + ' test ETH is held for a chat, but for ' + many(otherHold.length, 'chat') + ' it is another sum (' + eth(otherHold[0].held) + ')');
    for (const r of routers.values()) {
      const waiting = [...tabs.values()].filter(t => t.pid === r.id && t.state === TAB.Open);
      if (waiting.length) notYet(nameOf(r.id) + ' has not billed ' + many(waiting.length, 'chat') + (r.status === 3 || waiting.every(t => now >= t.opened + billSeconds) ? '. It is too late now: the held money can go back' : ''));
    }

    // ---- 6. the receipts: every bill must have one, and it must say what was billed
    const lost = () => billedTabs.filter(t => !labels.has(t.chat));
    for (let i = 0; i < 4 && lost().length; i++) {                               // the show may be billing this very moment: ask again before calling a receipt missing
      await sleep(300); const again = await readCase(show);
      if (!same(again.contract, contract)) throw new StartedOver();
      for (const c of again.chats) if (!labels.has(ethers.id(String(c.chat)))) labels.set(ethers.id(String(c.chat)), c);
    }
    for (const [key, c] of labels) {
      const t = tabs.get(key), state = t && t.tokens !== undefined ? 2 : Number((await readFrom(I, contract, 'tabs', [key], 'latest')).state);
      if (state < TAB.Billed) problem('the show lists a receipt for ' + plain(c.chat, 40) + ', but the chain has no bill for a chat with that label');
      if (t && Number(c.provider) !== t.pid) problem('the show says ' + chatName(key) + ' went to router ' + plain(c.provider, 10) + ', the chain says ' + nameOf(t.pid));
    }
    if (!billedTabs.length) notYet('no bills, so no receipts are public');
    else if (!fs.existsSync(CHECKER)) problem('the receipts cannot be checked: the zkTLS checker is not built (see zktls/README.md)');
    else {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-audit-'));
      const from = p => { const u = new URL(String(p), show); if (u.origin !== new URL(show).origin) throw new Error('the show points to another place'); return u.href; };
      const roots = new Map();
      for (const r of routers.values()) {
        try { const f = path.join(tmp, 'root-' + r.id); fs.writeFileSync(f, await download(from(listed.get(r.id).ca))); roots.set(r.id, f); }
        catch (e) { if (listed.has(r.id)) problem(nameOf(r.id) + ': the file that says who may vouch for its AI company is missing (' + plain(e.message, 80) + ')'); }
      }
      await each(billedTabs, 4, async (t, k) => {
        const entry = labels.get(t.chat), l = listed.get(t.pid), who = 'chat ' + chatName(t.chat) + ' of ' + nameOf(t.pid);
        const bad = why => { problem(who + ': ' + why); };
        if (!entry) return bad('it was billed ' + t.tokens + ' tokens, but the show gives no receipt for it');
        if (!l || !roots.has(t.pid)) return bad('its receipt cannot be checked');
        let bytes; try { bytes = await download(from(entry.file)); } catch (e) { return bad('its receipt cannot be downloaded (' + plain(e.message, 80) + ')'); }
        if (ethers.keccak256(bytes) !== t.receipt) bad('this receipt is not the file the bill was made with (another fingerprint)');
        t.file = path.join(tmp, 'receipt-' + k); fs.writeFileSync(t.file, bytes);
        const seen = await check(t.file, roots.get(t.pid), l.notaryKey, l.host, String(entry.chat));
        if (!seen.holds) return bad('the zkTLS checker refuses its receipt: ' + seen.why);
        const got = readReceipt(seen.text, String(entry.chat));
        if (got.why) return bad('its receipt is not a clean one: ' + got.why);
        if (ethers.keccak256(bytes) === t.receipt) { t.shown = got.tokens; total.receipts++; }
      });
      if (total.receipts) ok(many(total.receipts, 'receipt') + ' of ' + billedTabs.length + ': signed by the router\'s own key, about its own AI company, the file named in the bill, and only the label and the token count can be read');
      // A checker that says yes to everything would be worth nothing. So one good receipt is shown to it with three wrong stories.
      const good = billedTabs.find(t => t.shown);
      if (good) {
        const l = listed.get(good.pid), o = [...listed.values()].find(r => r.id !== l.id && !same(r.notaryKey, l.notaryKey)), ca = roots.get(good.pid), label = String(labels.get(good.chat).chat);
        const lies = await Promise.all([check(good.file, ca, l.notaryKey, l.host, label + '0'), check(good.file, ca, l.notaryKey, 'x' + l.host, label)].concat(o ? [check(good.file, ca, o.notaryKey, l.host, label)] : []));
        if (lies.some(x => x.holds)) problem('the zkTLS checker accepts a receipt with another label, company or key: its answers are worth nothing');
        else ok('the checker refuses the same receipt for another label, another AI company' + (o ? ' and another router\'s key' : ''));
      }
    }

    // ---- 7. each bill against its receipt
    for (const r of routers.values()) {
      const mine = billedTabs.filter(t => t.pid === r.id), known = mine.filter(t => t.shown), name = nameOf(r.id);
      const fair = known.filter(t => t.tokens <= t.shown), padded = known.filter(t => t.tokens > t.shown);
      total.padded += padded.length;
      const sum = (l, f) => l.reduce((a, t) => a + f(t), 0);
      if (fair.length) ok(name + ' billed ' + many(fair.length, 'chat') + ' fairly: ' + sum(fair, t => t.tokens) + ' tokens billed, the receipts show ' + sum(fair, t => t.shown));
      for (const t of padded) {
        const what = name + ' billed ' + t.tokens + ' tokens for ' + chatName(t.chat) + ', its own receipt shows ' + t.shown;
        const clock = r.status === 2 ? r.caseAt : now, open = clock < t.billed + objectSeconds + r.court - t.courtThen;
        if (t.objected) ok('caught: ' + what + '. The app objected in time');
        else if (t.state === TAB.Returned) ok('caught: ' + what + '. Nobody objected, but the money went back');
        else if (t.state === TAB.Paid) problem(what + '. Nobody objected, and it was paid');
        else if (r.status === 3) notYet(what + '. Nobody objected, but the held money can only go back now');
        else if (open) notYet(what + '. Nobody has objected, there is still time');
        else problem(what + '. Nobody objected in time');
      }
      for (const t of fair.filter(t => t.objected)) problem('a wrong objection: ' + chatName(t.chat) + ' was billed fairly by ' + name + ' (' + t.tokens + ' tokens, the receipt shows ' + t.shown + ')');
      const quiet = fair.filter(t => !t.objected), paid = quiet.filter(t => t.state === TAB.Paid), back = quiet.filter(t => t.state === TAB.Returned), open = quiet.filter(t => t.state === TAB.Billed);
      if (paid.length && paid.every(t => t.toRouter === BigInt(t.tokens) * r.price)) ok(name + ' was paid exactly tokens times price for ' + many(paid.length, 'fair bill') + ': ' + eth(paid.reduce((a, t) => a + t.toRouter, 0n)) + '. The rest went back');
      if (back.length) ok(many(back.length, 'unpaid fair bill') + ' of ' + name + ' can no longer be paid: the money held went back');
      if (open.length) notYet(many(open.length, 'fair bill') + ' of ' + name + (r.status === 3 ? ' will not be paid: the held money can go back' : ' not paid out'));
    }

    // ---- 8. the court
    const courtCode = await rpc('eth_getCode', [court, at]);
    if (courtCode !== '0x') {                                                    // with Kleros (an online jury) the court is a program: the room votes first, and the losing side can appeal
      try {
        const a = await Promise.all(['kleros', 'templates', 'room', 'appealSeconds', 'trip'].map(async f => (await readFrom(C, court, f))[0]));
        const maker = '0x' + '5c'.repeat(20), built = await rpc('eth_call', [{ from: maker, data: COURT.bytecode + C.encodeDeploy(a.slice(0, 4)).slice(2) }, at]);
        // The account that made the court is inside its program too, and cannot be asked for. We build with a made-up one and compare all the rest.
        const parts = built.split(maker.slice(2)); let i = 0, match = parts.length > 1 && built.length === courtCode.length;
        for (const part of parts) { match = match && courtCode.startsWith(part, i); i += part.length + 40; }
        if (!match || !same(a[4], contract)) throw new Error('its program or the contract it serves is another one');
        ok('the court is the program in chain/src/TripCourt.sol: the room votes first, and only the jury program at ' + a[0] + ' can decide an appeal');
      } catch (e) { problem('the court is a program, but not the one in chain/src/TripCourt.sol (' + plain(e.message, 80) + ')'); }
    }
    if (!cases.length) notYet('no router was taken to court');
    for (const c of cases) {
      const name = nameOf(c.r.id), padded = c.chats.filter(t => t.shown && t.tokens > t.shown).length, unknown = c.chats.filter(t => !t.shown).length;
      ok(name + ' was taken to court with ' + many(c.chats.length, 'objected chat'));
      const program = courtCode === '0x' ? null : await readFrom(C, court, 'cases', [c.r.id]).catch(() => null);
      if (!c.done) {
        notYet('the court has not ruled on ' + name + (program && Number(program.roomRuling) ? '. The room said "' + (Number(program.roomRuling) === 1 ? 'overcharged' : 'billed right') + '"' + (program.appealed ? ', and Kleros case ' + program.klerosId + ' is open' : ', and this can still be appealed') : ''));
        continue;
      }
      const said = c.ruling === 1 ? 'overcharged' : 'billed right';
      total.verdicts.push(name + ': ' + (c.silent ? 'no answer in time, which counts as "billed right"' : '"' + said + '"'));
      if (c.silent) ok('the court gave no answer on ' + name + ' in time. That counts as "billed right"');
      else if (program) {
        const rc = await rpc('eth_getTransactionReceipt', [c.event.tx]);
        const told = rc.logs.filter(l => same(l.address, court)).map(l => { try { return C.parseLog(l); } catch (e) { return null; } }).find(e => e && e.name === 'Final' && Number(e.args.company) === c.r.id);
        if (told && Number(told.args.ruling) === c.ruling && Number(program.finalRuling) === c.ruling) ok('the court program ruled on ' + name + ': "' + said + '", ' + (told.args.byKleros ? 'as the Kleros jury decided' + (Number(program.klerosRuling) ? '' : ' (it refused to choose, so the room\'s answer stands)') : 'as the room voted, nobody appealed'));
        else problem('the ruling on ' + name + ' is not the one in the court program');
      } else if (sentBy(c.event, [court])) ok('the court, and nobody else, ruled on ' + name + ': "' + said + '"');
      else problem('the ruling on ' + name + ' did not come from the court');
      const show2 = padded + ' of ' + many(c.chats.length, 'objected bill') + (padded === 1 ? ' is' : ' are') + ' above the receipt';
      if (c.ruling === 1 ? padded > 0 : padded === 0 && !unknown) ok('the ruling agrees with the receipts: ' + show2);
      else if (unknown && !padded) problem('nobody can say if the ruling on ' + name + ' is right: ' + many(unknown, 'objected bill') + ' without a good receipt');
      else problem('the ruling disagrees with the receipts: the court said "' + said + '", but ' + show2);

      // ---- 9. who got what
      if (c.ruling !== 1) {
        const got = c.chats.filter(t => t.state === TAB.Paid);
        if (got.length) ok(name + ' got all the money held for ' + many(got.length, 'objected chat') + ', and keeps its deposit');
        if (got.length < c.chats.length) notYet(many(c.chats.length - got.length, 'objected chat') + ' of ' + name + ' not collected');
        continue;
      }
      if (c.burned) ok('half the deposit of ' + name + ' was burned: ' + eth(c.burn)); else notYet('half the deposit of ' + name + ' (' + eth(c.burn) + ') is still to be burned');
      const got = c.chats.filter(t => t.got !== undefined);
      if (got.length) ok(many(got.length, 'objected chat') + ' got a share of the other half (' + eth(c.share) + ' each' + (c.rest ? ', the first one also the few last bits' : '') + ') and the money held for ' + (got.length === 1 ? 'it' : 'them'));
      if (got.length < c.chats.length) notYet(many(c.chats.length - got.length, 'objected chat') + ' of ' + name + ' still to be paid');
      // Did the money really arrive? Compare each account just before and just after the block it was paid in.
      const steps = new Map();
      for (const e of c.payments) { const k = e.block + ' ' + e.o.payTo; steps.set(k, (steps.get(k) || 0n) + e.o.amount); }
      let short = 0;
      await each([...steps], 8, async ([k, sum]) => {
        const [b, a] = k.split(' '), was = await rpc('eth_getBalance', [a, ethers.toQuantity(Number(b) - 1)]), is = await rpc('eth_getBalance', [a, ethers.toQuantity(Number(b))]);
        const spends = c.payments.some(e => e.block === Number(b) && same(txs.get(e.tx).from, a));    // it paid the network fee of this very transaction
        if (!spends && BigInt(is) - BigInt(was) < sum) { short++; problem(a + ' should have got ' + eth(sum) + ', but its account did not grow by that'); }
      });
      if (steps.size && !short) ok('the money reached the accounts of the people');
    }

    // ---- 10. our books against the contract's own books, and against the money it really holds
    let agree = true; const differ = t => { agree = false; problem(t); };
    for (const r of routers.values()) {
      const p = await read('providers', [r.id]);
      if (Number(p.status) !== r.status || p.bond !== r.bond || p.burn !== r.burn || !same(p.owner, r.owner) || p.pledgeHash !== r.pledge || p.price !== r.price || Number(p.round) !== r.round || Number(p.objections) !== r.objected.length)
        differ('the record of ' + nameOf(r.id) + ' does not lead to what the contract says about it now');
    }
    await each([...tabs.values()], 16, async t => {
      const s = await read('tabs', [t.chat]);
      if (Number(s.state) !== t.state || s.held !== t.held || Number(s.provider) !== t.pid || !same(s.person, t.person) || Number(s.tokens) !== (t.tokens || 0)) differ('the record of chat ' + chatName(t.chat) + ' does not lead to what the contract says about it now');
    });
    await each([...free], 16, async ([a, sum]) => { if ((await read('balance', [a]))[0] !== sum) differ('the free money of ' + a + ' is not what the record says'); });
    const add2 = (list, f) => [...list].reduce((a, x) => a + f(x), 0n);
    const deposits = add2(routers.values(), r => r.bond), freeSum = add2(free.values(), x => x), held = add2(tabs.values(), t => t.state <= TAB.Objected ? t.held : 0n);
    const owed = add2(routers.values(), r => r.burn + add2(r.judged, t => t.state === TAB.Objected ? r.share + (t === r.judged[0] ? r.rest : 0n) : 0n));
    const has = BigInt(await rpc('eth_getBalance', [contract, at])), should = deposits + freeSum + held + owed;
    const parts = 'deposits ' + ethers.formatEther(deposits) + ' + free money of people ' + ethers.formatEther(freeSum) + ' + held in tabs ' + ethers.formatEther(held) + ' + shares and burns not sent ' + ethers.formatEther(owed);
    if (has === should) { if (agree) ok('the money adds up to the last bit: the contract holds ' + eth(has) + ' = ' + parts); }
    else problem('the money does not add up: the contract holds ' + eth(has) + ', but it should be ' + eth(should) + ' = ' + parts);

    if (!same((await readCase(show)).contract, contract)) throw new StartedOver();
    return result();
  } catch (e) {
    if (e instanceof StartedOver) throw e;
    problem('the audit had to stop: ' + plain(e.message)); return result();
  } finally { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); }
}

(async () => {
  const args = process.argv.slice(2), json = args.includes('--json');
  const show = (args.find(a => !a.startsWith('-')) || 'http://127.0.0.1:41160').replace(/\/+$/, '');
  let r = null;
  for (let i = 0; !r; i++) {                                                     // the host may start a new show while we are reading: then we read the new one
    try { r = await audit(show); }
    catch (e) { if (i >= 2) r = { lines: [{ kind: 'PROBLEM', text: 'the show keeps starting over, so it cannot be read in peace' }], total: { verdicts: [] } }; }
  }
  const count = k => r.lines.filter(l => l.kind === k).length, bad = count('PROBLEM'), t = r.total;
  const verdict = (bad ? 'THE CASE DOES NOT HOLD: ' + many(bad, 'problem') : 'THE CASE HOLDS: no problems') + ', ' + count('ok') + ' ok, ' + count('not yet') + ' not yet';
  const words = [
    many(t.opened || 0, 'chat') + ', ' + many(t.billed || 0, 'bill') + ', ' + many(t.receipts || 0, 'good receipt') + ', ' + many(t.padded || 0, 'bill') + ' above the receipt.',
    'Court: ' + (t.verdicts.length ? t.verdicts.join('; ') : 'no ruling') + '. Paid to people: ' + eth(t.paid || 0n) + '. Burned: ' + eth(t.burned || 0n) + '.',
    'Not proven here: that the chain the show points to is the public one; that the certificate file it serves is honest; that the zkTLS program is free of faults;',
    'and what the AI company does with a chat it has answered.',
  ];
  if (json) console.log(JSON.stringify({ holds: !bad, problems: bad, lines: r.lines, summary: words, verdict }, null, 2));
  else {
    console.log('Trip audit of ' + plain(show) + ', worked out from the chain and the receipts');
    for (const l of r.lines) console.log('  ' + l.kind.padEnd(8) + ' ' + l.text);
    console.log('\n' + words.join('\n') + '\n' + verdict);
  }
  process.exitCode = bad ? 1 : 0;
})();
