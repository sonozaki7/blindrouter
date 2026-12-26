'use strict';
/*
 The website: one visitor with credits, no host and no room. The show (server.js) goes on next to it and never notices.

 It uses the same parts as the show: the same three routers and their notaries, the same shared connection (zkTLS), the same receipt,
 the same contract (chain/src/Meter.sol) on the same local test chain. What is different:
   - every visitor gets an account: a fresh contract of their own, in which their credits lie. 1 credit dollar = 1 test coin of our test chain.
     The numbers on the page are read back from that contract, not kept in a list of ours
   - every chat gets its own copy of the router's tunnel (company.js), so "what the router saw" is exactly the bytes of this one chat
   - Cedar always pads its bill ten times. That is scripted, and the page says so. A router that was caught never gets its number back in the
     contract, so for the next visitor's question Cedar joins again under a new number and with a new deposit
   - the jury is a stand-in: this program compares the two numbers, which is all a jury is ever given. In the show it is the room, and Kleros on appeal
   - all money is test money. "Card" is a test card that no bank ever sees; "USDC" is a play coin of our own (chain/src/CreditDesk.sol)

 An account and a chat are known only by long random numbers that the visitor's browser keeps. All of it lives in memory and is forgotten in time.
*/
const crypto = require('crypto'), path = require('path'), fs = require('fs');
const { fork } = require('child_process');

const KEEP_MS = 6 * 3600 * 1000, KEEP_MAX = 600, ACCOUNTS_MAX = 2000, AT_ONCE = 6, PROOFS = 3, WAITING_MAX = 12, PER_MINUTE = 40, LOOK_MS = 1500;   // PROOFS: shared connections at the same time, out of the server's four, so one is always free for the show. LOOK_MS: a moment to read each step of a dispute
const BILL_SECONDS = Number(process.env.SITE_BILL_SECONDS) || 300;                // a router that has not billed by then gives the held money back
const OBJECT_SECONDS = 3, AGENT_SECONDS = 15, AGENT_ACCEPT = 11;                                     // the time to object: when this website's app does it by itself, and when a buyer's own program does (public/agent.js)
const START = '1', TOP_MAX = 100, ACCOUNT_MAX = 500;                              // what a new account starts with, the most in one payment, the most in one account
const random = () => crypto.randomBytes(16).toString('hex');

let proving = 0; const proofLine = [];                                              // shared by the website and the agents, so together they never take the show's place

module.exports = function makeSolo(x) {   // x: what server.js shares, see there
  const { ethers, PROVIDERS, I, METER, HOLD, PRICE } = x, WEI = ethers.WeiPerEther, BOND = 10n * WEI;
  const DESK = JSON.parse(fs.readFileSync(path.join(__dirname, 'chain/CreditDesk.json'), 'utf8')), U = new ethers.Interface(DESK.usdc.abi), D = new ethers.Interface(DESK.desk.abi);
  const chats = new Map(), accounts = new Map(), record = {}, recent = [];
  let running = 0;
  let era = 0, desk = null; const line = [];
  for (const p of PROVIDERS) record[p.id] = { chats: 0, matched: 0, lost: 0, missed: 0, tokens: 0, sec: 0, receipts: 0, words: 0, bytes: 0 };
  const cheat = () => { const p = x.pick('Cedar'); return p && !p.real ? p : PROVIDERS.find(q => !q.real); };
  const realLeft = () => x.real ? x.real.leftSite() : 0;                          // real-budget.js. The agents never get the real AI
  const usd = wei => ethers.formatEther(wei);
  // The test chain was started again (it does that by itself if it ever stops): everything on it is gone, so the accounts are gone too.
  function sameChain() { if (era !== x.era()) { era = x.era(); accounts.clear(); chats.clear(); desk = null; } }

  // ---------------------------------------------------------------- accounts and credits
  const write = (a, from, fn, args, value) => x.onChain(from, a.contract, I.encodeFunctionData(fn, args), value);
  async function refresh(a) { a.credits = I.decodeFunctionResult('balance', await x.rpc('eth_call', [{ to: a.contract, data: I.encodeFunctionData('balance', [a.person]) }, 'latest']))[0]; }
  function note(a, kind, amount, tx, more) { a.log.push(Object.assign({ at: Date.now(), kind, amount: usd(amount), tx }, more)); if (a.log.length > 80) a.log.shift(); }
  async function fill() {                                                         // the chain's own play accounts never run dry
    for (const who of [x.HELPER(), ...PROVIDERS.map(p => x.ROUTER(p.id))]) if (BigInt(await x.rpc('eth_getBalance', [who, 'latest'])) < 3000n * WEI) await x.rpc('anvil_setBalance', [who, '0x' + (10000n * WEI).toString(16)]);
  }
  // An account that is used moves to the end of the list.
  function known(key) { const a = accounts.get(String(key || '')); if (a) { a.seen = Date.now(); accounts.delete(a.key); accounts.set(a.key, a); } return a; }
  function account(key, own) {                                                    // own: the buyer's program objects by itself, this website does not do it for them
    sameChain();
    const old = known(key); if (old) return old;
    for (const [k, a] of accounts) if (accounts.size >= ACCOUNTS_MAX || Date.now() - a.seen > KEEP_MS) accounts.delete(k);   // whoever was away the longest goes first
    const a = { key: random(), person: ethers.getAddress('0x' + crypto.randomBytes(20).toString('hex')), contract: null, credits: ethers.parseEther(START), added: 0n, refunded: 0n, spent: 0n, own: own === true, nextId: 0, seen: Date.now(), log: [] };
    accounts.set(a.key, a);
    a.ready = (async () => {
      await fill();
      if (x.kleros) a.k = await x.kleros.open();                                  // agents only: the court is the Kleros court program (agent-court.js)
      a.contract = (await x.onChain(x.HELPER(), null, METER.bytecode + I.encodeDeploy([x.APP(), a.k ? a.k.address : x.VOTE(), BILL_SECONDS, a.own ? AGENT_SECONDS : OBJECT_SECONDS, 7 * 24 * 3600]).slice(2))).contractAddress;
      if (a.k) await a.k.bind(x.HELPER(), a.contract);
      for (const p of PROVIDERS) if (p !== cheat()) await write(a, x.ROUTER(p.id), 'pledge', [p.id, ethers.id(x.pledgeText(p)), PRICE], BOND);
      a.nextId = PROVIDERS.length + 1;
      await x.rpc('anvil_impersonateAccount', [a.person]);                        // this server signs for the visitor's test wallet. In the real thing that is their own wallet
      await x.onChain(x.HELPER(), a.person, '0x', WEI / 20n);                     // a little for the chain's own fees
      const rc = await write(a, x.HELPER(), 'fund', [a.person], ethers.parseEther(START));
      note(a, 'start', ethers.parseEther(START), rc.transactionHash); await refresh(a);
    })();
    a.ready.catch(e => { console.error('a website account could not be opened: ' + e.message.slice(0, 120)); accounts.delete(a.key); });
    return a;
  }
  async function theDesk() {                                                      // the play USDC and the desk that turns it into credits, made once
    if (!desk) desk = (async () => {
      const usdc = (await x.onChain(x.HELPER(), null, DESK.usdc.bytecode)).contractAddress;
      const at = (await x.onChain(x.HELPER(), null, DESK.desk.bytecode + D.encodeDeploy([usdc]).slice(2))).contractAddress;
      return { usdc, at };
    })();
    const d = await desk.catch(e => { desk = null; throw e; });
    if (BigInt(await x.rpc('eth_getBalance', [d.at, 'latest'])) < 200n * WEI) { await fill(); await x.onChain(x.HELPER(), d.at, '0x', 1000n * WEI); }
    return d;
  }
  // Three ways to pay in. Each one ends with the contract's own function "fund", so the credits lie in the contract and not with us.
  async function addCredits(a, method, dollars) {
    await a.ready; await fill();
    const amount = BigInt(Math.round(dollars * 100)) * WEI / 100n, steps = [];
    const step = (text, rc) => { steps.push({ text, tx: rc.transactionHash }); return rc; };
    let last;
    if (method === 'usdc') {
      const d = await theDesk(), six = amount / 10n ** 12n;
      step('Test wallet gets play USDC', await x.onChain(a.person, d.usdc, U.encodeFunctionData('mint', [a.person, six])));
      step('Wallet approves the amount', await x.onChain(a.person, d.usdc, U.encodeFunctionData('approve', [d.at, six])));
      last = step('USDC goes in, credits lie in the contract', await x.onChain(a.person, d.at, D.encodeFunctionData('deposit', [a.contract, a.person, six])));
    } else if (method === 'crypto') {
      step('Test wallet gets test ETH', await x.onChain(x.HELPER(), a.person, '0x', amount));
      last = step('Wallet pays into the contract', await write(a, a.person, 'fund', [a.person], amount));
    } else last = step('Test card accepted, credits paid into the contract', await write(a, x.HELPER(), 'fund', [a.person], amount));
    a.added += amount; note(a, 'topup', amount, last.transactionHash, { method }); await refresh(a);
    return steps;
  }
  async function cashOut(a) {
    await a.ready; await refresh(a);
    if (a.credits <= 0n) return;
    const amount = a.credits, rc = await write(a, a.person, 'withdraw', [amount]);
    note(a, 'cashout', amount, rc.transactionHash); await refresh(a);
  }
  const accountView = a => {
    const held = a ? [...chats.values()].filter(c => c.key === a.key && c.tx.held && !c.closed).length : 0;
    return a ? { key: a.key, credits: usd(a.credits), held: usd(BigInt(held) * HOLD), added: usd(a.added), spent: usd(a.spent), refunded: usd(a.refunded), contract: a.contract, wallet: a.person, log: a.log }
             : { key: null, credits: ethers.formatEther(ethers.parseEther(START)), held: '0.0', added: '0.0', spent: '0.0', refunded: '0.0', contract: null, wallet: null, log: [] };
  };

  // The router's tunnel for one chat: the same program the show uses, on a free port, carrying this one connection only.
  function tunnel(p) {
    return new Promise((res, rej) => {
      const kid = fork(path.join(__dirname, 'company.js'), [p.name, '0', 'tunnel', p.real ? x.REAL_HOST + ':443' : '127.0.0.1:' + p.ai.port]);
      x.kids.push(kid);
      let onReport = null;
      const t = setTimeout(() => { kid.kill(); rej(new Error('the tunnel did not start')); }, 8000);
      const stop = () => { clearTimeout(t); const i = x.kids.indexOf(kid); if (i >= 0) x.kids.splice(i, 1); kid.kill(); };
      kid.on('error', e => { stop(); rej(e); });
      kid.on('message', m => {
        if (m.nosy && onReport) onReport(m.nosy);
        if (m.ready) { clearTimeout(t); res({ port: m.port, stop, report: () => new Promise(r => { onReport = r; setTimeout(() => r(null), 3000); if (kid.connected) kid.send({ cue: 'search', long: true }); else r(null); }) }); }
      });
    });
  }

  // ---------------------------------------------------------------- one chat
  async function play(c, a) { const leave = x.kleros ? await x.kleros.enter() : () => {}; try { await steps(c, a, leave); } finally { leave(); } }
  async function steps(c, a, leave) {
    const p = PROVIDERS[c.pid - 1], padded = p === cheat();
    // 0. an AI company in a sealed chip: the chip's statement is checked first. No good proof, no money held and no word sent
    const chip = x.chipOf(p);
    if (chip) {
      const nonce = random(), st = chip.statement(nonce, c.swap), r = x.sealed.check(st, Object.assign({ nonce }, chip.expect));
      c.sealed = { ok: r.ok, why: r.why, statement: st };
      if (!r.ok) { c.state = 'failed'; c.failed = 'Not sent: ' + r.why + '.'; return; }
    }
    // 1. the router's deposit lies in the visitor's contract, and a little of the credits is held, before a byte is sent
    await a.ready; await fill(); c.contract = a.contract;
    const call = (from, fn, args) => write(a, from, fn, args);
    let id = p.id;
    if (padded) { id = a.nextId++; if (id > 255) throw new Error('no free router number in this contract'); await write(a, x.ROUTER(p.id), 'pledge', [id, ethers.id(x.pledgeText(p)), PRICE], BOND); }
    const label = c.label = x.newLabel(), key = c.chain = ethers.id(label);
    c.tx.held = (await call(x.APP(), 'openFor', [key, a.person, id, HOLD])).transactionHash; await refresh(a);
    // 2. the chat, over the shared connection, through this router's own tunnel
    c.state = 'sending';
    if (proving >= PROOFS) await new Promise(r => proofLine.push(r));
    proving++;
    let pipe = null, sent;
    try {
      pipe = await tunnel(p);
      const via = Object.create(p, { port: { value: pipe.port } });                 // the same router (its notary, its key), only the door of the tunnel differs
      sent = await x.deliver(via, x.bodyFor(p, label, c.text, true), label);
      const words = x.wordsOf(sent.answer); if (!words) throw new Error('no answer came back');
      const saw = await pipe.report();
      if (saw) c.saw = { bytes: saw.bytes, words: saw.words, sample: saw.long || saw.sample, sees: saw.sees };
      if (saw) { record[p.id].words += saw.words; record[p.id].bytes += saw.bytes; }
      c.answer = words;
    } finally { if (pipe) pipe.stop(); proving--; const next = proofLine.shift(); if (next) next(); }
    const r = record[p.id]; c.tokens = sent.tokens || null; r.chats++;
    if (!sent.receipt) { c.state = 'unbilled'; return; }                            // no receipt, no pay. The held money goes back, see giveBack
    r.receipts++; r.tokens += c.tokens; r.sec += sent.sec;
    c.receipt = { hash: ethers.keccak256(sent.receipt), bytes: sent.receipt.length, sec: Math.round(sent.sec * 10) / 10, text: sent.text || null };
    c.state = 'answered'; await x.sleep(LOOK_MS);
    // 3. the router bills. Cedar bills ten times what its own receipt shows
    const wants = Math.min(Number(HOLD / PRICE), padded ? c.tokens * 10 : c.tokens);
    const bill = x.seen(await call(x.ROUTER(p.id), 'bill', [key, wants, c.receipt.hash]), 'Billed');
    c.billed = Number(bill.tokens);
    const fair = c.billed <= c.tokens && bill.receipt === c.receipt.hash;
    if (a.own) c.leave();                                                           // an agent's time to object is long: meanwhile the next visitor may start
    if (a.own && !fair) {                                                           // the buyer's own program decides. Its objection is taken well before the contract's own limit
      c.state = 'billed'; for (const end = Date.now() + AGENT_ACCEPT * 1000; Date.now() < end && !c.objecting;) await x.sleep(100);
      if (!c.objecting) c.late = true;
      else try { c.tx.object = (await call(x.APP(), 'object', [key])).transactionHash; } catch (e) { if (!/too late/.test(e.message)) throw e; c.late = true; }
    }
    if (fair) leave();
    if (fair || c.late) {                                                           // a buyer who stays silent pays, even a padded bill
      c.state = 'billed'; await x.sleep(c.late ? (AGENT_SECONDS - AGENT_ACCEPT) * 1000 + 300 : (a.own ? AGENT_SECONDS : OBJECT_SECONDS) * 1000 + 300);   // the time to object goes by
      let got;
      for (let i = 0; ; i++) {
        try { got = await call(x.HELPER(), 'collect', [key]); break; }
        catch (e) { if (i >= 6 || !/too early/.test(e.message)) throw e; await x.sleep(600); }
      }
      const fee = x.seen(got, 'Collected').toRouter;
      c.tx.paid = got.transactionHash; c.paid = Number(fee / PRICE); c.cost = usd(fee); c.closed = true; a.spent += fee; note(a, 'chat', fee, got.transactionHash, { route: p.name, chat: c.id });
      await refresh(a); if (fair) r.matched++; else r.missed++; c.state = 'paid'; return;
    }
    // 4. the app (or the buyer's own program) objects, the case is opened, the jury gets the two numbers, the contract moves the money
    if (!c.tx.object) c.tx.object = (await call(x.APP(), 'object', [key])).transactionHash;
    c.state = 'objected'; await x.sleep(LOOK_MS * 1.6);
    await call(x.HELPER(), 'openCase', [id]);
    if (a.k) c.kleros = await x.kleros.decide(a.k, id, p, c.billed, c.tokens, n => { c.kleros = { case: n }; c.state = 'jury'; }, leave).then(r => Object.assign({ case: c.kleros.case }, r));
    else {
      c.state = 'jury'; await x.sleep(LOOK_MS * 1.6);
      const jury = (billed, shown) => billed > shown ? 1 : 2;                         // the stand-in jury: two numbers in, one answer out
      await call(x.VOTE(), 'rule', [id, jury(c.billed, c.tokens)]);
    }
    const rc = await call(x.HELPER(), 'pay', [id, 0, 1]), got = x.seen(rc, 'Paid'), burned = x.seen(rc, 'Burned');
    if (!got) throw new Error('the refund did not go out');
    c.tx.refund = rc.transactionHash;
    await write(a, a.person, 'fund', [a.person], got.amount);                       // it arrived in the visitor's wallet; the app puts it back into the credits
    c.refund = usd(HOLD); c.share = usd(got.amount - HOLD); c.burned = burned ? usd(burned.amount) : null; c.paid = 0; c.cost = '0.0'; c.closed = true;
    a.refunded += got.amount - HOLD; note(a, 'refund', got.amount - HOLD, rc.transactionHash, { route: p.name, chat: c.id });
    await refresh(a); r.lost++; c.state = 'refunded';
  }

  // A chat that was never billed: once the router's time to bill is over, the contract lets anyone send the held money back into the credits.
  async function giveBack(c, a) {
    if (!c.tx.held || c.closed || c.billed) return;
    await x.sleep((BILL_SECONDS + 1) * 1000);
    for (let i = 0; ; i++) {
      if (era !== x.era()) return;
      try { c.tx.back = (await write(a, x.HELPER(), 'giveBack', [c.chain])).transactionHash; break; }
      catch (e) { if (i >= 5) { console.error('held money could not go back: ' + e.message.slice(0, 120)); return; } await x.sleep(2000); }
    }
    c.closed = true; note(a, 'back', HOLD, c.tx.back, { route: PROVIDERS[c.pid - 1].name, chat: c.id }); await refresh(a);
  }

  setInterval(() => { for (const [id, c] of chats) if (Date.now() - c.at > KEEP_MS) chats.delete(id); for (const [k, a] of accounts) if (Date.now() - a.seen > KEEP_MS) accounts.delete(k); }, 600000).unref();

  const busy = () => { const now = Date.now(); while (recent.length && now - recent[0] > 60000) recent.shift(); return !x.ready() ? 'The test chain is starting. Try again in a few seconds.' : recent.length >= PER_MINUTE || line.length >= WAITING_MAX ? 'Many people are here right now. Try again in a minute.' : null; };
  function start(body, key) {
    const p = PROVIDERS.find(q => q.id === Number(body.route)), text = Array.from(x.clean(body.text)).slice(0, 160).join('');
    if (!p) return { error: 'Pick a model first.' };
    if (!text) return { error: 'Type something first.' };
    const no = busy(); if (no) return { error: no };
    if (p.real && !realLeft()) return { error: 'The real AI behind ' + p.name + ' has had all its demo chats. Pick a demo model.' };
    const a = account(key, body.agent), now = Date.now();
    if (a.busy) return { error: 'A payment is still running. Try again in a moment.' };
    if (a.credits < HOLD) return { error: 'Not enough credits. Add some first.', credits: true };
    if (p.real && !x.real.mine(a.key)) return { error: 'You have had your ' + x.real.each + ' real AI chats. The demo models work the same way.' };
    if (p.real) x.real.take(a.key);
    recent.push(now);
    for (const [id, c] of chats) if (now - c.at > KEEP_MS || chats.size >= KEEP_MAX) chats.delete(id);   // the oldest first
    const c = { id: random(), key: a.key, at: now, pid: p.id, real: !!p.real, level: x.levelOf(p), swap: body.swap === true, text, state: 'waiting', tx: {} };
    chats.set(c.id, c);
    let inside = false; c.leave = () => { if (!inside) return; inside = false; running--; const next = line.shift(); if (next) next(); };
    const go = async () => {
      running++; inside = true;
      try { await play(c, a); }
      catch (e) {
        console.error('website chat through ' + p.name + ' failed at "' + c.state + '": ' + String(e.message).slice(0, 120));
        c.failed = c.answer ? 'The answer came, but the money step did not finish. The router was not paid.' : 'No answer came back. Nothing was paid.'; c.state = 'failed';
      } finally { c.leave(); }
      giveBack(c, a).catch(() => {});
    };
    if (running < AT_ONCE) go(); else line.push(go);
    return { id: c.id, key: a.key };
  }

  const view = c => ({ id: c.id, at: c.at, route: c.pid, name: PROVIDERS[c.pid - 1].name, real: c.real, level: c.level, sealed: c.sealed || null, text: c.text, state: c.state, answer: c.answer || null, saw: c.saw || null, tokens: c.tokens || null, billed: c.billed || null,
    paid: c.paid == null ? null : c.paid, cost: c.cost || null, receipt: c.receipt || null, refund: c.refund || null, share: c.share || null, burned: c.burned || null, contract: c.contract || null, tx: c.tx, kleros: c.kleros || null, failed: c.failed || null });
  const routes = () => ({
    price: usd(PRICE), hold: usd(HOLD), deposit: usd(BOND), start: START, topMax: TOP_MAX, ready: x.ready(), receipts: x.zktls,
    routes: PROVIDERS.map(p => ({ id: p.id, name: p.name, real: !!p.real, host: p.ai.host, cheats: p === cheat(), level: x.levelOf(p), chip: x.chipOf(p) ? x.chipOf(p).expect : undefined, up: p.notaryUp, left: p.real ? realLeft() : undefined, key: p.notaryKey, record: record[p.id] })),
  });

  return {
    http(req, res, url, h) {
      const p = url.pathname, key = String(req.headers['x-account'] || ''), post = req.method === 'POST', get = req.method === 'GET';
      const slow = (job, a) => { if (a.busy) return h.json(res, { error: 'One payment at a time.' }, 429); a.busy = true; job().then(more => h.json(res, Object.assign(accountView(a), more)), e => { console.error('a website payment failed: ' + e.message.slice(0, 120)); h.json(res, { error: 'That did not go through. Nothing was taken.' }, 500); }).finally(() => { a.busy = false; }); };
      if (get && p === '/api/routes') { h.json(res, routes()); return true; }
      if (get && p === '/api/sealed') {                                             // the stand-in chip answers: a fresh signed statement for the number the asker picked. swap=1: as if somebody had changed the program
        const q = PROVIDERS.find(r => r.id === Number(url.searchParams.get('route'))), chip = q && x.chipOf(q), nonce = String(url.searchParams.get('nonce') || '');
        if (!chip || !/^[0-9a-f]{16,64}$/.test(nonce)) h.json(res, { error: 'No sealed chip here.' }, 404); else h.json(res, { statement: chip.statement(nonce, url.searchParams.get('swap') === '1') });
        return true;
      }
      if (get && p === '/api/account') { sameChain(); const a = known(key); h.json(res, accountView(a)); return true; }
      if (post && p === '/api/credits') {
        h.body(req, res, b => {
          const amount = Math.round(Number(b.amount) * 100) / 100, no = busy();
          if (no) return h.json(res, { error: no }, 429);
          if (!(amount >= 1 && amount <= TOP_MAX)) return h.json(res, { error: 'Between $1 and $' + TOP_MAX + ', please.' }, 400);
          recent.push(Date.now()); const a = account(key, b.agent);
          if (a.added + ethers.parseEther(String(amount)) > BigInt(ACCOUNT_MAX) * WEI) return h.json(res, { error: 'This demo account is full ($' + ACCOUNT_MAX + ').' }, 400);
          slow(async () => ({ steps: await addCredits(a, String(b.method), amount) }), a);
        });
        return true;
      }
      if (post && p === '/api/cashout') { const a = accounts.get(key); if (!a) h.json(res, { error: 'No credits here yet.' }, 400); else slow(async () => { await cashOut(a); }, a); return true; }
      if (post && p === '/api/object') {
        h.body(req, res, b => {
          const c = chats.get(String(b.id)), a = known(key);
          if (!c || !a || c.key !== key || !a.own) return h.json(res, { error: 'This chat is not here any more.' }, 404);
          if (c.state !== 'billed' || c.late || !(c.billed > c.tokens)) return h.json(res, { error: 'There is nothing to object to.' }, 400);
          c.objecting = true; h.json(res, { ok: true });
        });
        return true;
      }
      if (post && p === '/api/chat') { h.body(req, res, b => { const r = start(b, key); h.json(res, r, r.error ? 429 : 200); }); return true; }
      if (get && p === '/api/chat') { const c = chats.get(url.searchParams.get('id') || ''); if (c && c.key === key) h.json(res, view(c)); else h.json(res, { error: 'This chat is not here any more.' }, 404); return true; }
      return false;
    },
  };
};
