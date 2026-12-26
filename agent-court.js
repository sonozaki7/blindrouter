'use strict';
/*
 The court of the buyers with no human (page /agent, agent-demo.mjs): their overcharged bills are decided by the real Kleros court program,
 on a copy of the Kleros test network that belongs to them alone.

 Why a chain of their own: a Kleros case waits 12 hours for appeals. On a copy we move the clock forward, and the show and the website's
 other visitors must not feel that. The chain starts when the first agent comes, from the saved copy kleros-copy.json, so it needs no internet.

 What is real: the Kleros court program and our contracts. It draws the juror, counts the vote, and calls chain/src/TripCourt.sol, which makes
 chain/src/Meter.sol move the deposit. This server cannot give that ruling, the contract would refuse it.
 What is a stand-in: the quick first answer is a small program, the router's appeal is scripted, the juror is our own test account (this
 server compares the two numbers for it, as for the first answer), and we deliver the random number for the draw. See kleros-jury.sh.
*/
const path = require('path'), fs = require('fs'), { spawn, execFile } = require('child_process');
const COPY = path.join(__dirname, 'kleros-copy.json');

module.exports = function makeAgentCourt(makeSolo, x, port) {   // x: the same things server.js gives solo.js, and OPTIONS and question()
  const RPC = 'http://127.0.0.1:' + port, sleep = x.sleep;
  let acct = [], era = 0, solo = null, starting = null, mod = null, rpcId = 0, line = Promise.resolve();
  async function rpc(method, params) {
    const j = await (await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params: params || [] }) })).json();
    if (j.error) throw new Error(j.error.message || 'chain error');
    return j.result;
  }
  function onChain(from, to, data, value) {                                       // one transaction at a time, as in server.js
    const run = line.then(async () => {
      const t = { from, to: to || undefined, data, value: value ? '0x' + value.toString(16) : undefined };
      t.gas = '0x' + (BigInt(await rpc('eth_estimateGas', [t])) * 2n + 200000n).toString(16);
      const hash = await rpc('eth_sendTransaction', [t]);
      for (const end = Date.now() + 30000; Date.now() < end; await sleep(20)) {
        const rc = await rpc('eth_getTransactionReceipt', [hash]);
        if (rc) { if (rc.status !== '0x1') throw new Error('the contract refused'); return rc; }
      }
      throw new Error('the chain did not answer');
    });
    line = run.catch(() => {});
    return run;
  }

  // The clock jumps while a jury sits. So a jury waits until no chat is inside its own time limits, and new chats wait until the jury is done.
  let inside = 0, juries = 0, bench = Promise.resolve();
  async function enter() { while (juries) await sleep(50); inside++; let once = false; return () => { if (!once) { once = true; inside--; } }; }
  function sit(id, answer) {
    juries++;
    const mine = bench.then(async () => {
      while (inside) await sleep(50);
      await line;
      await new Promise((ok, no) => { const kid = execFile('bash', [path.join(__dirname, 'kleros-jury.sh'), String(id), String(answer)], { timeout: 90000, env: Object.assign({}, process.env, { KLEROS_RPC: RPC }) }, (e, out, err) => e ? no(new Error('the jury: ' + String(err || e.message).trim().slice(-160))) : ok(out)); x.kids.push(kid); kid.on('exit', () => { const i = x.kids.indexOf(kid); if (i >= 0) x.kids.splice(i, 1); }); });
    });
    bench = mine.catch(() => {});
    return mine.finally(() => { juries--; });
  }

  const kleros = {
    enter,
    async open() { const k = mod.make({ rpc, rpcUrl: RPC, onChain }); await k.deploy(acct[0], acct[2]); return k; },   // a court contract for one buyer's contract
    // The quick first answer is written down, the router appeals, the Kleros court program decides and tells the contract.
    async decide(k, id, router, billed, shown, said, leave) {
      const right = billed > shown ? 1 : 2, evidence = router.name + ' billed ' + billed + ' tokens for one chat. The receipt that it signed itself shows ' + shown + '.';
      await k.roomRules(acct[2], id, right);
      const c = await k.appeal(acct[2 + router.id], id, x.question(router.name), x.OPTIONS, evidence), from = await rpc('eth_blockNumber');
      said(c.id); leave(); await sleep(1800);                                     // a moment to read it
      await sit(c.id, right);
      const look = await k.look(id);
      if (!look.done || !look.klerosRuling) throw new Error('no ruling came from the Kleros court program');
      const logs = await rpc('eth_getLogs', [{ address: k.address, fromBlock: from, toBlock: 'latest', topics: [x.ethers.id('Final(uint8,uint8,bool)')] }]);
      return { ruling: look.klerosRuling, tx: logs.length ? logs[logs.length - 1].transactionHash : null };
    },
  };

  async function start() {
    mod = await import(require('url').pathToFileURL(path.join(__dirname, 'kleros-court.mjs')).href);
    for (const tool of ['cast', 'jq']) await new Promise((ok, no) => execFile(tool, ['--version'], { env: Object.assign({}, process.env, { PATH: path.join(process.env.HOME || '', '.foundry/bin') + ':' + process.env.PATH }) }, e => e ? no(new Error('the jury needs the program ' + tool)) : ok()));
    if (await rpc('web3_clientVersion').catch(() => '')) throw new Error('port ' + port + ' is taken');
    const bin = process.env.ANVIL || [path.join(process.env.HOME || '', '.foundry/bin/anvil')].find(p => fs.existsSync(p)) || 'anvil';
    const kid = spawn(bin, ['--port', String(port), '--host', '127.0.0.1', '--silent', '--load-state', COPY, '--chain-id', '421614'], { stdio: 'ignore' });
    let gone = false; x.kids.push(kid);
    const over = () => { gone = true; const i = x.kids.indexOf(kid); if (i >= 0) x.kids.splice(i, 1); if (solo) { solo = null; starting = null; line = Promise.resolve(); } };   // the next agent starts it again
    kid.on('exit', over); kid.on('error', over);
    for (let i = 0; !/^anvil/i.test(await rpc('web3_clientVersion').catch(() => '')); i++) { if (gone || i > 150) { kid.kill(); throw new Error('the copy of the Kleros test network did not start'); } await sleep(100); }
    acct = await rpc('eth_accounts'); era++;
    const last = Number(BigInt((await rpc('eth_getBlockByNumber', ['latest', false])).timestamp)), ahead = last - Math.floor(Date.now() / 1000);
    if (ahead >= 0) { await rpc('evm_increaseTime', [ahead + 60]); await rpc('evm_mine', []); }                    // the saved copy remembers a moved clock
    solo = makeSolo(Object.assign({}, x, { rpc, onChain, kleros, era: () => era, ready: () => !gone, realMax: 0, realUsed: () => 0,       // never the real AI
      HELPER: () => acct[0], APP: () => acct[1], VOTE: () => acct[2], ROUTER: pid => acct[2 + pid] }));
    return solo;
  }

  // /api/agent/credits, /chat, /object, /account: the same as the website's own, on the agents' chain
  return function http(req, res, url, h) {
    if (!url.pathname.startsWith('/api/agent/')) return false;
    const inner = new URL(url.href); inner.pathname = '/api/' + url.pathname.slice(11);
    if (!starting) starting = start().catch(e => { console.error('the agents\' court could not start: ' + e.message.slice(0, 160)); solo = null; starting = null; return null; });
    starting.then(s => { if (!s) h.json(res, { error: 'The copy of the Kleros court is not available here.', nocourt: true }, 503); else if (!s.http(req, res, inner, h)) h.json(res, { error: 'Not found' }, 404); })
      .catch(e => { console.error('an agent request failed: ' + e.message.slice(0, 120)); if (!res.headersSent) h.json(res, { error: 'That did not work.' }, 500); });
    return true;
  };
};
