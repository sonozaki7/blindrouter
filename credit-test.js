'use strict';
// credit-test.js: CreditDesk turns play dollars (TestUSDC) into Meter credits on a private local chain.
//   node credit-test.js
// It starts its own anvil chain on 127.0.0.1 port 41345 and stops it at the end, also on failure.
// Nothing leaves this computer. Test money only.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ethers } = require('ethers');

const HOST = '127.0.0.1';
const PORT = 41345;
const BIN = path.join(process.env.HOME || '', '.foundry/bin');
const at = (...p) => path.join(__dirname, ...p);
const load = f => JSON.parse(fs.readFileSync(at(f), 'utf8'));

const BILL = 1000n, OBJECT = 100n, EXIT = 50n;   // seconds the Meter constructor needs; unused by these checks
const ONE = 10n ** 6n;                           // 1 tUSDC, because the coin has 6 decimals
const CREDIT = 10n ** 18n;                       // 1 credit in the Meter is 1e18 native coins (wei)

let chain, url, rpcId = 0;
let n = 0, failed = 0;

async function rpc(method, params = []) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(method + ': ' + (j.error.message || JSON.stringify(j.error)));
  return j.result;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hex = v => '0x' + BigInt(v).toString(16);

async function startChain() {
  url = 'http://' + HOST + ':' + PORT;
  chain = spawn(path.join(BIN, 'anvil'), ['--host', HOST, '--port', String(PORT), '--accounts', '10', '--silent'], { stdio: 'ignore' });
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

function same(got, want, what) { if (String(got).toLowerCase() !== String(want).toLowerCase()) throw new Error(what + ': got ' + got + ', expected ' + want); }

async function check(what, fn) {
  n++;
  try { await fn(); console.log('ok    ' + what); }
  catch (e) { failed++; console.log('FAIL  ' + what + '   -> ' + e.message); }
}

async function refused(fn) {
  try { await fn(); } catch (e) {
    if (e.reason === undefined && !String(e.message).startsWith('refused')) throw e;
    return;
  }
  throw new Error('the call was accepted, it should have been refused');
}

(async () => {
  const stop = () => { if (chain) chain.kill('SIGKILL'); process.exit(1); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  try {
    const METER = load('chain/Meter.json');
    const ART = load('chain/CreditDesk.json');
    const MI = new ethers.Interface(METER.abi);
    const UI = new ethers.Interface(ART.usdc.abi);
    const DI = new ethers.Interface(ART.desk.abi);

    await startChain();
    const a = await rpc('eth_accounts');
    const maker = a[0], app = a[1], court = a[2], payer = a[3], person = a[4];

    const meter = (await send(maker, null, METER.bytecode + MI.encodeDeploy([app, court, BILL, OBJECT, EXIT]).slice(2))).contractAddress;
    const usdc = (await send(maker, null, ART.usdc.bytecode)).contractAddress;
    const desk = (await send(maker, null, ART.desk.bytecode + DI.encodeDeploy([usdc]).slice(2))).contractAddress;
    const empty = (await send(maker, null, ART.desk.bytecode + DI.encodeDeploy([usdc]).slice(2))).contractAddress;

    const call = (iface, addr, from, fn, args = [], value = 0n) => send(from, addr, iface.encodeFunctionData(fn, args), value);
    const see = async (iface, addr, fn, args = []) => iface.decodeFunctionResult(fn, await rpc('eth_call', [{ to: addr, data: iface.encodeFunctionData(fn, args) }, 'latest']));
    const meterBal = async who => (await see(MI, meter, 'balance', [who]))[0];
    const coinBal = async who => (await see(UI, usdc, 'balanceOf', [who]))[0];

    await call(UI, usdc, payer, 'mint', [payer, 100n * ONE]);

    await check('an empty desk is refused and no USDC moved', async () => {
      await call(UI, usdc, payer, 'approve', [empty, 25n * ONE]);
      const beforePayer = await coinBal(payer);
      const beforeDesk = await coinBal(empty);
      await refused(() => call(DI, empty, payer, 'deposit', [meter, person, 25n * ONE]));
      same(await coinBal(payer), beforePayer, 'payer USDC');
      same(await coinBal(empty), beforeDesk, 'desk USDC');
      same(await meterBal(person), 0, 'person Meter balance');
    });

    await send(maker, desk, '0x', 30n * CREDIT);   // fill the desk with native test coins, a stand-in for a swap

    await check('mint, approve and deposit of 25 tUSDC gives the person 25e18 in the Meter and the USDC moved', async () => {
      await call(UI, usdc, payer, 'approve', [desk, 25n * ONE]);
      const beforePayer = await coinBal(payer);
      await call(DI, desk, payer, 'deposit', [meter, person, 25n * ONE]);
      same(await meterBal(person), 25n * CREDIT, 'person Meter balance');
      same(await coinBal(payer), beforePayer - 25n * ONE, 'payer USDC');
      same(await coinBal(desk), 25n * ONE, 'desk USDC');
    });

    await check('without approval the deposit is refused', async () => {
      await call(UI, usdc, payer, 'approve', [desk, 0]);
      const before = await coinBal(payer);
      await refused(() => call(DI, desk, payer, 'deposit', [meter, person, 1n * ONE]));
      same(await coinBal(payer), before, 'payer USDC');
      same(await meterBal(person), 25n * CREDIT, 'person Meter balance');
    });

    await check('amount 0 is refused', async () => {
      await call(UI, usdc, payer, 'approve', [desk, 1n * ONE]);
      await refused(() => call(DI, desk, payer, 'deposit', [meter, person, 0]));
      same(await meterBal(person), 25n * CREDIT, 'person Meter balance');
    });

    await check('tiny amount 1 (0.000001 tUSDC) gives 1e12 in the Meter', async () => {
      await call(UI, usdc, payer, 'approve', [desk, 1]);
      const before = await meterBal(person);
      await call(DI, desk, payer, 'deposit', [meter, person, 1]);
      same(await meterBal(person), before + 10n ** 12n, 'person Meter balance');
    });
  } catch (e) {
    failed++; n++;
    console.log('FAIL  the test itself stopped   -> ' + (e && e.stack || e));
  } finally {
    await stopChain();
  }
  console.log(failed ? failed + ' OF ' + n + ' CHECKS FAILED' : 'ALL ' + n + ' CHECKS PASSED');
  process.exit(failed ? 1 : 0);
})();
