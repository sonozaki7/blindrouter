'use strict';
// audit-test.js: starts a show, plays it, and checks that the independent audit holds and catches tampering.
// Run: node audit-test.js      It plays lane B (the shared connection) in full, then a short show in lane A (the locked box).
const net = require('net'), path = require('path'), fs = require('fs'), http = require('http');
const { spawn } = require('child_process');

const ROOT = __dirname;
const PORT = 41210;
const HOST = '127.0.0.1';
const BASE = 'http://' + HOST + ':' + PORT;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let child = null, standins = [], failed = 0, n = 0, out = '';
const check = (ok, what, extra) => {
  n++;
  console.log((ok ? '  ok    ' : '  FAIL  ') + what + (ok || extra === undefined ? '' : '   -> ' + (typeof extra === 'string' ? extra : JSON.stringify(extra))));
  if (!ok) failed++;
};
const web = async (method, p, body) => {
  const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => ({})), buf: null };
};
const host = t => web('POST', '/api/host', t);
const state = async () => (await web('GET', '/api/state')).json;
const phone = name => ({ name, key: 'audit-phone-' + name + '-' + Math.random().toString(36).slice(2) });
async function say(ph, msg) {
  const r = await web('POST', '/api/msg', { key: ph.key, name: ph.name, msg });
  return r.json;
}
const me = async ph => ((await say(ph)).you || {}).mine || {};
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) { check(false, 'waited ' + ms + ' ms for: ' + what); return null; }
    await sleep(80);
  }
}
function runAudit(args) {
  return new Promise(resolve => {
    const p = spawn(process.execPath, ['audit.js'].concat(args), { cwd: ROOT });
    let stdout = '', stderr = '';
    p.stdout.on('data', d => { stdout += d; });
    p.stderr.on('data', d => { stderr += d; });
    p.on('close', code => resolve({ code, stdout, stderr }));
  });
}
function portFree(port) {
  return new Promise(resolve => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, HOST, () => s.close(() => resolve(true)));
  });
}
function startStandin(port, handler) {
  return new Promise((resolve, reject) => {
    const s = http.createServer(handler);
    s.on('error', reject);
    s.listen(port, HOST, () => { standins.push(s); resolve(s); });
  });
}
function stopStandins() {
  for (const s of standins.splice(0)) { try { s.close(); } catch (e) { /* already closed */ } }
}
async function stopShow() {
  if (!child) return;
  const c = child; child = null;
  await new Promise(resolve => {
    const t = setTimeout(() => { try { c.kill('SIGKILL'); } catch (e) {} resolve(); }, 4000);
    c.once('exit', () => { clearTimeout(t); resolve(); });
    try { c.kill('SIGTERM'); } catch (e) { clearTimeout(t); resolve(); }
  });
}

async function startShow(lane) {
  child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: Object.assign({}, process.env, {
      PORT: String(PORT), CHAIN_PORT: String(PORT + 1), KEEPER: 'Cedar',
      PHONE_PROOF_MS: '1500', HOST: HOST, LANE: lane,
    }),
  });
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  const ready = await until(async () => { try { return (await state()).trip && (await state()).trip.ready; } catch (e) { return false; } }, 25000, 'the server and its test chain to start');
  check(!!ready, 'the show started on port ' + PORT);
  return (await web('GET', '/api/case')).json;
}

(async () => {
  const first = await startShow('shared'), B = first.lane === 'shared';          // without the zkTLS program the show can only play lane A: then this whole run is lane A
  console.log(B ? '==== Lane B, the shared connection ====' : '==== Lane A only: the zkTLS program is not there ====');

  console.log('a. empty show');
  let a = await runAudit([BASE]);
  check(a.code === 0 && /CASE HOLDS/.test(a.stdout), 'the empty show holds', a.stdout.slice(-400) + a.stderr.slice(-200));

  console.log('b. three phones and six pretend phones');
  const ann = phone('Ann'), ben = phone('Ben'), cho = phone('Cho');
  await say(ann, { t: 'ask', text: 'Is this lump on my neck serious?', provider: 3 });
  await say(ben, { t: 'ask', text: 'How do I ask for a raise?', provider: 3 });
  await say(cho, { t: 'ask', text: 'Draft a message to my landlord', provider: 1 });
  await host({ t: 'bots', n: 6 });
  await until(async () => {
    const t = (await state()).trip;
    return t && t.asked >= 9 && t.providers.every(p => p.dots.length === 0 || p.dots.every(d => d === 'armed' || d === 'sending' || d === 'failed'));
  }, 25000, 'all chats to be sealed');
  await until(async () => {
    const t = (await state()).trip;
    return t && t.providers.every(p => p.chats === 0 || p.dots.every(d => d === 'armed'));
  }, 25000, 'every chat to be armed');
  await host({ t: 'next' });
  const proven = await until(async () => {
    const t = (await state()).trip;
    if (!t || t.step !== 'night') return false;
    const cedar = t.providers[2];
    const annM = await me(ann), benM = await me(ben);
    const phonesOk = annM.chat && benM.chat && annM.chat.state === 'proven' && benM.chat.state === 'proven';
    const cedarOk = cedar.chats > 0 && cedar.proven === cedar.tripped && cedar.tripped === cedar.chats;
    return phonesOk && cedarOk ? t : null;
  }, 45000, 'Cedar chats and the two phones to be proven');
  check(!!proven, 'the two phones that asked Cedar and Cedar\'s other chats are proven');
  const caseB = (await web('GET', '/api/case')).json;
  const hasZk = !!(caseB && caseB.zktls);
  if (!hasZk) console.log('  note  this show has no delivery proofs (the zkTLS program is missing or the notary did not start)');
  a = await runAudit([BASE]);
  check(a.code === 0 && /CASE HOLDS/.test(a.stdout), 'after the night, the audit holds', a.stdout.slice(-500));
  check(/tripwire/.test(a.stdout) && /proof/.test(a.stdout), 'the audit reports the tripwires and the proofs');
  if (hasZk) check(/delivery proof/.test(a.stdout), 'the audit reports the delivery proof files');
  if (B) check((a.stdout.match(/pledged on the chain that its chats go only to \w+-ai\.test and which key signs its receipts/g) || []).length === 3 && /3 different keys/.test(a.stdout), 'the audit confirms, for all three routers, that the AI company and the receipt key are the ones in their pledge on the chain, and that the three keys differ');
  else check((a.stdout.match(/pledged on the chain the key its chats are locked for/g) || []).length === 3, 'the audit confirms, for all three routers, that the key their chats are locked for is the one in their pledge on the chain');
  if (hasZk && B) {
    check(/holds for cedar-ai\.test/.test(a.stdout) && /of the text only the label is readable/.test(a.stdout) && /refused for another AI company/.test(a.stdout) && /refused with the key of another router/.test(a.stdout) && /one character of the label is changed/.test(a.stdout),
      'the audit checks each receipt with the key of the router that signed it, for the AI company behind it, and sees it refused for another company, another router\'s key and another label');
    if (/show-answer/.test(require('child_process').execFileSync(path.join(ROOT, caseB.zktls.program), ['prove', '--help'], { encoding: 'utf8' }))) {
      const bills = (a.stdout.match(/shows the bill of the AI company: [1-9]\d* tokens/g) || []).length;
      check(bills === caseB.deliveries.length && bills > 0, 'the audit reads the bill out of every receipt (' + bills + ')', bills);
    }
  } else if (hasZk) check(/only the label of the locked box is readable/.test(a.stdout) && /refused for another router/.test(a.stdout), 'the audit checks each delivery proof against the box label it works out from the chain, and sees it refused for another router');
  else check(/delivery proofs were not checked/.test(a.stdout), 'without a notary, delivery proofs are reported as not checked');

  console.log('c. court and ruling');
  await host({ t: 'next' });
  let st = await state();
  if (st.trip && st.trip.note) await host({ t: 'next' });
  await until(async () => (await state()).trip.step === 'court', 8000, 'the court to open');
  const c = (await state()).court;
  check(c && c.open, 'the case is open');
  await say(ann, { t: 'vote', id: c.id, option: 0 });
  await say(ben, { t: 'vote', id: c.id, option: 0 });
  await say(cho, { t: 'vote', id: c.id, option: 0 });
  await host({ t: 'next' });
  await until(async () => (await state()).trip.step === 'ruled', 8000, 'the ruling and payout');
  const ruled = (await state()).trip;
  check(ruled.ruling === 1 && ruled.paidTo > 0, 'the court said Cedar broke its promise and people were paid', ruled);
  a = await runAudit([BASE]);
  check(a.code === 0 && /CASE HOLDS/.test(a.stdout), 'after the ruling, the audit holds', a.stdout.slice(-600));
  check(/paid|Payout/.test(a.stdout), 'the audit reports the payout');
  check(/0\.1666/.test(a.stdout), 'the audit reports each share as 0.1666… (three people share half of 1 test ETH)', a.stdout.slice(-800));
  check(/0\.5 test ETH/.test(a.stdout) && /[Bb]urned/.test(a.stdout), 'the audit reports 0.5 test ETH burned', a.stdout.slice(-800));
  const last12 = a.stdout.trim().split('\n').slice(-12).join('\n');
  console.log('--- last 12 lines of the audit after the ruling ---');
  console.log(last12);
  console.log('--- end ---');

  console.log('d. tamper tests');
  const liveCase = (await web('GET', '/api/case')).json;
  const rpc = liveCase.rpc;
  const realContract = liveCase.contract;
  // The show uses 41210-41221 (see the list of ports in server.js). The stand-ins use the ports after that.
  const tamperPort1 = 41222, tamperPort2 = 41223, tamperPort3 = 41224;

  if (hasZk && liveCase.deliveries && liveCase.deliveries.length) {
    const files = {};
    for (const d of liveCase.deliveries) {
      const r = await fetch(BASE + d.file);
      files[d.file] = Buffer.from(await r.arrayBuffer());
    }
    const ca = Buffer.from(await (await fetch(BASE + liveCase.zktls.ca)).arrayBuffer());
    const firstFile = liveCase.deliveries[0].file;
    const tampered = Buffer.from(files[firstFile]);
    tampered[0] = tampered[0] ^ 0xff;

    await startStandin(tamperPort1, async (req, res) => {
      try {
        const u = new URL(req.url, 'http://x');
        if (u.pathname === '/api/case') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(liveCase));
        }
        if (u.pathname === liveCase.zktls.ca) {
          res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
          return res.end(ca);
        }
        if (files[u.pathname]) {
          const body = u.pathname === firstFile ? tampered : files[u.pathname];
          res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
          return res.end(body);
        }
        res.writeHead(404); res.end();
      } catch (e) { res.writeHead(500); res.end(); }
    });
    const t1 = await runAudit(['http://' + HOST + ':' + tamperPort1]);
    check(t1.code === 1 && /CASE DOES NOT HOLD/.test(t1.stdout) && /FAIL/.test(t1.stdout) && /delivery proof|fingerprint/.test(t1.stdout),
      'a changed delivery file makes the audit fail', t1.stdout.slice(-500));

    const wrong = k => String(k).replace(/.$/, ch => ch === '0' ? '1' : '0');
    const badCase = JSON.parse(JSON.stringify(liveCase));
    if (B) badCase.companies[2].notaryKey = wrong(badCase.companies[2].notaryKey); else badCase.zktls.notaryKey = wrong(badCase.zktls.notaryKey);
    const serveCase = badCase => async (req, res) => {
      try {
        const u = new URL(req.url, 'http://x');
        if (u.pathname === '/api/case') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify(badCase));
        }
        if (u.pathname === liveCase.zktls.ca) {
          res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
          return res.end(ca);
        }
        if (files[u.pathname]) {
          res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
          return res.end(files[u.pathname]);
        }
        res.writeHead(404); res.end();
      } catch (e) { res.writeHead(500); res.end(); }
    };
    await startStandin(tamperPort2, serveCase(badCase));
    const t2 = await runAudit(['http://' + HOST + ':' + tamperPort2]);
    check(t2.code === 1 && /CASE DOES NOT HOLD/.test(t2.stdout) && /FAIL/.test(t2.stdout) && /delivery proof|refused/.test(t2.stdout),
      'a wrong notary key makes the audit fail', t2.stdout.slice(-500));
    if (B) {                                                                     // a show that says "Alder's key signed Cedar's receipts" (and the other way round): both the pledge and the receipts give it away
      const swapped = JSON.parse(JSON.stringify(liveCase)), c = swapped.companies;
      [c[0].notaryKey, c[2].notaryKey] = [c[2].notaryKey, c[0].notaryKey];
      await startStandin(tamperPort3, serveCase(swapped));
      const t4 = await runAudit(['http://' + HOST + ':' + tamperPort3]);
      check(t4.code === 1 && (t4.stdout.match(/FAIL .*are not the ones in its pledge on the chain/g) || []).length === 2 && /FAIL .*delivery proof for chat \d+ was refused for cedar-ai\.test/.test(t4.stdout),
        'two routers\' keys swapped: the audit fails on both pledges and on the receipts', t4.stdout.slice(-500));
    }
  } else {
    console.log('  note  tamper tests for delivery files were skipped: this show has no delivery proofs');
    check(true, 'tamper tests for delivery files skipped because there are no delivery proofs');
  }

  let verifier = null;
  try {
    const I = new (require('ethers').Interface)(JSON.parse(fs.readFileSync(path.join(ROOT, 'chain/Trip.json'), 'utf8')).abi);
    const raw = await (await fetch(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: realContract, data: I.encodeFunctionData('verifier', []) }, 'latest'] }) })).json();
    verifier = I.decodeFunctionResult('verifier', raw.result)[0];
  } catch (e) { verifier = null; }
  check(!!verifier, 'read the proof-checker address to use as a wrong contract');
  const t3 = await runAudit(['--rpc', rpc, '--contract', verifier || '0x0000000000000000000000000000000000000001']);
  check(t3.code === 1 && /CASE DOES NOT HOLD/.test(t3.stdout) && /FAIL/.test(t3.stdout) && !/the audit stopped:/.test(t3.stdout),
    'pointing at a different contract fails cleanly', t3.stdout.slice(-400) + t3.stderr.slice(-200));

  stopStandins();
  if (!B) return;

  console.log('==== Lane A, the locked box (short) ====');
  await stopShow();
  await sleep(400);
  const caseA = await startShow('box');
  check(caseA.lane === 'box' && caseA.companies.every(c => c.boxKey && !c.notaryKey) && !!caseA.zktls.notaryKey, 'this show uses the locked box, with one shared notary');
  const eli = phone('Eli');
  await say(eli, { t: 'ask', text: 'My password hint is my dog, is that bad?', provider: 3 });
  await until(async () => ((await me(eli)).chat || {}).state === 'armed', 15000, 'Eli\'s chat to be armed');
  await host({ t: 'next' });
  await until(async () => ((await me(eli)).chat || {}).state === 'proven', 20000, 'Eli\'s chat to be caught and proven');
  a = await runAudit([BASE]);
  check(a.code === 0 && /CASE HOLDS/.test(a.stdout), 'the audit holds in lane A too', a.stdout.slice(-500));
  check((a.stdout.match(/pledged on the chain the key its chats are locked for/g) || []).length === 3, 'the audit confirms, for all three routers, that the key their chats are locked for is the one in their pledge on the chain');
  check(/holds for cedar-router\.test/.test(a.stdout) && /only the label of the locked box is readable/.test(a.stdout) && /refused for another router/.test(a.stdout), 'the audit checks the delivery proof against the box label it works out from the chain, and sees it refused for another router');
})().catch(e => { console.error('FAIL', e); failed++; }).finally(async () => {
  stopStandins();
  await stopShow();
  await sleep(400);
  let leftover = [];
  for (let p = 41210; p <= 41224; p++) if (!(await portFree(p))) leftover.push(p);
  check(leftover.length === 0, 'nothing is left listening on 41210-41224', leftover);
  console.log(failed ? '\nFAILED: ' + failed + ' of ' + n + ' checks' : '\nALL ' + n + ' CHECKS PASSED');
  process.exit(failed ? 1 : 0);
});
