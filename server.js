'use strict';
/*
 BlindRouter: the router in the middle cannot read your chat, and it is paid only against a receipt that shows it could not.

   node server.js            only this laptop        (big screen: http://127.0.0.1:41160/)
   node server.js --lan      phones on the same Wi-Fi can join by QR

 Who is who (README.md has the long version):
   your app       the program on your own device. It sends your chat, keeps the receipt and checks every bill against it.
                  On this laptop this server plays the app for every phone in the room.
   the router     the middle service (real-life example: OpenRouter). Alder, Birch, Cedar. It carries your chat and cannot read it.
   the AI company behind the router. It must read the chat to answer it. It changes nothing for this: its ordinary web address is used.
   the court      this room, by vote. With COURT set, Kleros (an online jury) on appeal.

 How a chat gets past the router without being read: the SHARED CONNECTION (zkTLS, the program TLSNotary).
   The app and the router TOGETHER hold one secure web connection (TLS) that goes straight to the AI company. Its key is cut in two halves:
   the app has one half and writes the text, the router has the other half and never sees the text. The program that holds the router's half
   is called a notary. The scrambled bytes also travel through the router (a plain pipe, called a tunnel), so the AI company sees the
   router's address and not yours. At the end the router signs a RECEIPT: which AI company, which label, how many tokens. No word of the chat.

 How the router is paid: PAY ON RECEIPT (chain/src/Meter.sol).
   1. A router locks a deposit.  2. Before a chat is sent, money for it is held in the contract (a tab).  3. The router bills the chat against
   its receipt.  4. The app compares the bill with the receipt and objects when the bill is higher.  5. Fair bills are paid.
   6. The court looks at the objections.  7. A router that overcharged loses its deposit: half to the people, half burned.

 What is real here and what is a stand-in:
   real      routers and AI companies are six separate programs (company.js), and each router has its own notary program with its own key
   real      the shared connection is TLSNotary, real two-party computation (needs the program built in zktls/)
   real      each router keeps a copy of every byte it carries, searches it and reports what it could read (nothing)
   real      every step of the money is a transaction on a local test chain. node audit.js rebuilds the case from the chain alone
   stand-in  the AI companies are pretend ones with scripted answers, except with REAL set (below)
   stand-in  this server plays the app for every phone, and it sends each router's bills from that router's own account
   stand-in  the court is the room's vote, carried to the chain by this server

 Ports: PORT the show, +1 the chain, +2..4 the routers' tunnels, +6..8 the pretend AI companies, +9..11 the routers' notaries, +12 the agents' Kleros court (agent-court.js).

   CHEAT=Cedar      this router bills ten times too much (default: one of the pretend ones, by chance)
   OBJECT_SECONDS=3 how long a person has to object to a bill
   ZKTLS=0          no receipts at all. The show still runs, and nobody can bill: no receipt, no pay
   REAL=Alder DEEPSEEK_API_KEY=... node server.js     behind Alder is the real DeepSeek. Needs the internet. The key only ever goes to the
                    program that opens the connection. Pretend phones never use it, and this router is never the cheater.
   COURT=./kleros-court.mjs node server.js     Kleros as the second look (see KLEROS.md; one command plays it all: node kleros-play.mjs)
                    The test chain is then a local copy of the Kleros test network. The room still votes first, the losing side appeals,
                    and the contract takes the final answer from the Kleros court program itself. This server cannot rule then.
*/
// The account key for the real AI company leaves the environment at once, so no other program started here can inherit it.
const REAL_KEY = String(process.env.DEEPSEEK_API_KEY || '').trim(); delete process.env.DEEPSEEK_API_KEY;
const fs = require('fs'), path = require('path'), os = require('os'), https = require('https'), crypto = require('crypto');
const { spawn, fork, execFile, execFileSync } = require('child_process');
const { ethers } = require('ethers');
const { startRoom } = require('./roomkit');
const { makeCourt } = require('./court');
const { isRude } = require('./rude');
const sealed = require('./sealed');                                             // the check of a sealed chip's statement (the chip is a stand-in)
const makeSolo = require('./solo');                                             // the website's chat for one visitor

const PORT = Number(process.env.PORT || 41160);
const CHAIN_PORT = Number(process.env.CHAIN_PORT || PORT + 1);
const RPC = 'http://127.0.0.1:' + CHAIN_PORT;
const NAME = String(process.env.NAME || 'BlindRouter').slice(0, 16);
const JURY_SECONDS = Math.max(0, Number(process.env.JURY_SECONDS || 0));      // 0 = the host closes the vote
const COURT = process.env.COURT ? path.resolve(process.env.COURT) : null;      // unset = the room's vote decides (the default on stage)
const BOND = ethers.parseEther('1');                                            // the deposit of a router
const HOLD = ethers.parseEther('0.001');                                        // held for one chat: the most it can cost
const PRICE = ethers.parseEther('0.000001');                                    // per token, the same for every router
const BILL_SECONDS = Math.max(1, Number(process.env.BILL_SECONDS || 24 * 3600));    // a router has a day to bill a chat, then the held money goes back
const OBJECT_SECONDS = Math.max(1, Math.round(Number(process.env.OBJECT_SECONDS || (COURT ? 15 : 3))));   // the copied Kleros chain is slower, so it gets longer
const EXIT_DELAY = 7 * 24 * 3600;                                               // a router waits a week for its deposit after it says it leaves
const ZKTLS_BIN = path.join(__dirname, 'zktls/tlsn-src/target/release/trip-zktls');
const ZKTLS = process.env.ZKTLS !== '0' && fs.existsSync(ZKTLS_BIN);
const REAL_ROOTS = path.join(__dirname, 'zktls/out/real-roots.pem'), REAL_HOST = 'api.deepseek.com';
const CHAT_PATH = '/chat/completions';                                          // the usual web address for a chat, the same at DeepSeek and at our pretend companies
const PROVIDERS = [{ id: 1, name: 'Alder' }, { id: 2, name: 'Birch' }, { id: 3, name: 'Cedar' }]
  .map(p => Object.assign(p, { port: PORT + 1 + p.id, notaryPort: PORT + 8 + p.id, notaryKey: null, notaryUp: false, real: false, kid: null,   // notaryKey = what this router's receipts are signed with, pledged on the chain
    ai: { name: p.name + '-AI', host: p.name.toLowerCase() + '-ai.test', port: PORT + 5 + p.id } }));   // the AI company behind each router. ".test" can never be a real site
const pick = (name) => PROVIDERS.find(p => p.name.toLowerCase() === String(name || '').toLowerCase());
const PROMISE = 'We cannot read your chat. We are paid only against the receipt of a connection we could not read, and never more than it shows.';
// What a router signs up to on the chain: the promise, the one AI company its chats go to, and the key it signs its receipts with.
const pledgeText = p => PROMISE + ' Sent only to ' + p.ai.host + '. Receipts signed with ' + p.notaryKey;
const DEFENCE = 'Our meter counted more tokens than the receipt shows. The receipt is the user\'s file, not ours.';
const OPTIONS = ['Overcharged', 'Billed right'];
const question = who => 'Did ' + who + ' bill more than its own receipts show?';
const BOT_NAMES = ['Mika', 'Jon', 'Lena', 'Omar', 'Rui', 'Tess', 'Ivo', 'Nia', 'Kai', 'Zoe', 'Sam', 'Ada'];
const BOT_ASKS = ['Is this lump on my neck serious?', 'How do I ask for a raise?', 'Draft a message to my landlord', 'My password hint is my dog, is that bad?',
  'Should I tell my co-founder I want out?', 'How much debt is too much?'];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const short = h => (h ? h.slice(0, 6) + '…' + h.slice(-4) : '');
const clean = t => String(typeof t === 'string' || typeof t === 'number' ? t : '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const eth = wei => ethers.formatEther(wei).replace(/(\.\d{3})\d+$/, '$1').replace(/\.0*$/, '');   // for people: at most three digits after the point
const sum = (list, f) => list.reduce((a, x) => a + (f(x) || 0), 0);
const many = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

// ---------------------------------------------------------------- the local test chain (anvil), no keys: its test accounts sign
const METER = JSON.parse(fs.readFileSync(path.join(__dirname, 'chain/Meter.json'), 'utf8'));
const I = new ethers.Interface(METER.abi);
const events = (rc, name) => rc.logs.map(l => { try { const e = I.parseLog(l); return e && e.name === name ? e.args.toObject() : null; } catch (e) { return null; } }).filter(Boolean);
const seen = (rc, name) => events(rc, name)[0] || null;
let era = 0;                                                                    // counts the starts of the test chain
let anvil = null, acct = [], meterAddr = null, meterBlock = 0, rpcId = 0;
let K = null;                                                                  // the Kleros second look, when COURT is set
const APP = () => acct[1], ROUTER = pid => acct[2 + pid], HELPER = () => acct[0], VOTE = () => acct[2];   // who signs what: 0 does what anyone may do, 1 the app, 2 the room's vote, 3..5 the three routers

async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params: params || [] }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || 'chain error');
  return j.result;
}
// One transaction at a time, so two phones never collide. Returns the chain's record of it; throws when the contract says no.
let line = Promise.resolve();
function onChain(from, to, data, value) {
  const run = line.then(async () => {
    const t = { from, to: to || undefined, data, value: value ? '0x' + value.toString(16) : undefined };
    t.gas = '0x' + (BigInt(await rpc('eth_estimateGas', [t])) * 2n + 200000n).toString(16);   // plenty of gas: a guess made one second before the block can be too low
    const hash = await rpc('eth_sendTransaction', [t]);
    for (const end = Date.now() + (K ? 60000 : 4000); Date.now() < end;) {      // a copied chain fetches what it has not seen yet, so it gets longer
      const rc = await rpc('eth_getTransactionReceipt', [hash]);
      if (rc) { if (rc.status !== '0x1') throw new Error('the contract refused'); return rc; }
      await sleep(20);
    }
    throw new Error('the chain did not answer');
  });
  line = run.catch(() => {});
  return run;
}
// Every call to the contract is also counted for the "under the hood" page: how often, what it cost, the last transaction.
const call = (from, fn, args, value) => onChain(from, meterAddr, I.encodeFunctionData(fn, args), value).then(rc => {
  if (S) { const l = S.ledger[fn] || (S.ledger[fn] = { n: 0 }); l.n++; l.gas = Number(rc.gasUsed); l.tx = rc.transactionHash; }
  return rc;
});

async function startChain() {
  const mod = COURT ? await import(require('url').pathToFileURL(COURT).href) : null;
  if (!/^anvil/i.test(await rpc('web3_clientVersion').catch(() => ''))) {
    const bin = process.env.ANVIL || [path.join(process.env.HOME || '', '.foundry/bin/anvil')].find(p => fs.existsSync(p)) || 'anvil';
    anvil = spawn(bin, ['--port', String(CHAIN_PORT), '--host', '127.0.0.1', '--silent'].concat(mod ? mod.anvilArgs : []), { stdio: 'ignore' });
    anvil.on('exit', () => {
      if (stopping || !S) return;
      console.error('The local test chain stopped. Starting it again with a fresh show.');
      anvil = null; line = Promise.resolve();
      startChain().then(() => reset()).then(() => { S.note = 'The test chain was restarted. This is a fresh show.'; publish(); }).catch(e => { console.error(e); stopAll(); process.exit(1); });
    });
    anvil.on('error', e => { console.error('Could not start anvil (the local test chain from Foundry). Install Foundry or set ANVIL=/path/to/anvil. ' + e.message); process.exit(1); });
    for (let i = 0; ; i++) {
      if (/^anvil/i.test(await rpc('web3_clientVersion').catch(() => ''))) break;
      if (i > (mod ? 600 : 100)) { console.error('anvil did not start on port ' + CHAIN_PORT + (mod ? '. With COURT set it needs the internet once, to copy the Kleros test network.' : '')); stopAll(); process.exit(1); }
      await sleep(100);
    }
  }
  acct = await rpc('eth_accounts'); era++;
  if (mod) { K = mod.make({ rpc, rpcUrl: RPC, onChain }); await K.check(); }
}
async function deploy() {
  // The contract's court: the account that carries the room's vote, or (with Kleros) a program that only the Kleros court can make rule after an appeal.
  const courtAddr = K ? await K.deploy(HELPER(), VOTE()) : VOTE();
  const t = await onChain(HELPER(), null, METER.bytecode + I.encodeDeploy([APP(), courtAddr, BILL_SECONDS, OBJECT_SECONDS, EXIT_DELAY]).slice(2));
  meterAddr = t.contractAddress; meterBlock = Number(t.blockNumber);
  if (K) await K.bind(HELPER(), meterAddr);
  for (const p of PROVIDERS) await call(ROUTER(p.id), 'pledge', [p.id, ethers.id(pledgeText(p)), PRICE], BOND);
}
function stopAll() {
  stopping = true;
  if (anvil) { try { anvil.kill(); } catch (e) { /* gone already */ } anvil = null; }
  for (const k of kids.splice(0)) { try { k.kill(); } catch (e) { /* gone already */ } }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* nothing to remove */ }
}

// ---------------------------------------------------------------- the pretend routers and AI companies (separate programs) and the zkTLS notaries
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-'));                    // throw-away certificates and receipts, removed when the server stops
const tmp = n => path.join(TMP, n);
const kids = [];
let caPem = null, stopping = false;
const run = (bin, args, ms, env) => new Promise((res, rej) => execFile(bin, args, { timeout: ms || 20000, env: env || process.env }, (err, out, errOut) => err ? rej(new Error(String(errOut || err.message).trim().split('\n').pop())) : res(String(out))));
const caFile = p => p.real ? REAL_ROOTS : tmp('ca.der');                         // who must have signed the AI company's certificate

// Starts one helper program and starts it again whenever it stops. args() is asked every time, so a changed setting counts from the next start.
function keepRunning(name, port, args, onReady, onMessage) {
  return new Promise((res, rej) => {
    let started = false;
    const launch = () => {
      const kid = fork(path.join(__dirname, 'company.js'), [name, String(port)].concat(args()));
      kids.push(kid);
      kid.on('message', m => { if (!m.ready) return onMessage && onMessage(m); if (onReady) onReady(kid); started = true; res(kid); });
      kid.once('error', rej);
      kid.once('exit', code => {
        const i = kids.indexOf(kid); if (i >= 0) kids.splice(i, 1);
        if (stopping) return;
        if (!started) return rej(new Error('The pretend service ' + name + ' did not start (' + code + '). Is port ' + port + ' taken?'));
        console.error('The pretend service ' + name + ' stopped; starting it again.');
        setTimeout(() => { if (!stopping) launch(); }, 500);
      });
    };
    launch();
  });
}
async function startCompanies() {
  const ssl = a => execFileSync('openssl', a, { stdio: 'ignore' });
  // A throw-away certificate authority, and one certificate per pretend AI company. In the real thing these are the web's normal certificates.
  ssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', tmp('ca.key'), '-out', tmp('ca.crt'), '-days', '2', '-subj', '/CN=BlindRouter demo root']);
  ssl(['x509', '-in', tmp('ca.crt'), '-outform', 'der', '-out', tmp('ca.der')]);
  caPem = fs.readFileSync(tmp('ca.crt'));
  await Promise.all(PROVIDERS.map(({ ai }) => {
    const b = tmp(ai.name);
    ssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', b + '.key', '-out', b + '.csr', '-subj', '/CN=' + ai.host]);
    fs.writeFileSync(b + '.cnf', 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nsubjectAltName=DNS:' + ai.host + '\n');
    ssl(['x509', '-req', '-in', b + '.csr', '-CA', tmp('ca.crt'), '-CAkey', tmp('ca.key'), '-CAcreateserial', '-out', b + '.crt', '-days', '2', '-sha256', '-extfile', b + '.cnf']);
    return keepRunning(ai.name, ai.port, () => ['ai', b + '.key', b + '.crt']);
  }));
  fs.rmSync(tmp('ca.key'), { force: true });                                     // nobody can make another certificate; the companies' own keys stay in this private folder
  wantReal();
  await Promise.all(PROVIDERS.map(p => keepRunning(p.name, p.port, () => ['tunnel', p.real ? REAL_HOST + ':443' : '127.0.0.1:' + p.ai.port],
    kid => { p.kid = kid; if (S) cue(p, 'show'); },
    m => { if (m.nosy && S && m.nosy.show === S.n) { S.nosy[p.id] = m.nosy; publish(); } })));   // a router's own report of what it kept and what it could read in it
  if (ZKTLS) {
    await Promise.all(PROVIDERS.map(startNotary));
    const missing = PROVIDERS.find(p => !p.notaryUp);
    if (missing) throw new Error('The notary of ' + missing.name + ' did not start. Is port ' + missing.notaryPort + ' taken?');
  } else PROVIDERS.forEach(p => { p.notaryKey = 'none'; });
  await tryReal();
}
const cue = (p, what) => { if (p.kid && p.kid.connected) p.kid.send({ cue: what, show: S.n }); };

// ---- the real AI company behind one router (only with REAL=<router> and the account key)
function wantReal() {
  if (!process.env.REAL) return;
  const p = pick(process.env.REAL), why = !p ? 'there is no router called ' + clean(process.env.REAL).slice(0, 20) : !ZKTLS ? 'the zkTLS program is off or not built' : !REAL_KEY ? 'DEEPSEEK_API_KEY is not set' : null;
  if (why) { console.error('REAL AI IS OFF: ' + why + '. All three routers use their pretend AI companies.'); return; }
  p.real = true; p.pretendHost = p.ai.host; p.ai.host = REAL_HOST;
}
async function tryReal() {                                                       // one short test chat, so a wrong key or no internet shows now and not on stage
  const p = PROVIDERS.find(x => x.real); if (!p) return;
  const label = newLabel(), t0 = Date.now();
  try {
    const sent = await deliver(p, bodyFor(p, label, 'Say hello.'), label, true);
    if (!sent.tokens || !wordsOf(sent.answer)) throw new Error('the test chat came back without an answer or without a bill');
    console.log('Real AI: DeepSeek is behind ' + p.name + ' (test chat: ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s, ' + sent.tokens + ' tokens on the receipt).');
  } catch (e) {
    console.error('REAL AI IS OFF: the test chat to DeepSeek failed (' + e.message + '). ' + p.name + ' uses its pretend AI company instead.');
    p.real = false; p.ai.host = p.pretendHost;
    const old = p.kid; old.kill(); if (p.notaryKid) { p.notaryUp = false; p.notaryKid.kill(); }
    for (let i = 0; i < 100 && p.kid === old; i++) await sleep(50);              // its tunnel comes back pointing at the pretend company
    await sleep(200); await startNotary(p);
  }
}

// Each router has its own notary, the program that holds the router's half of the connection key and signs the receipts. It makes a fresh signing
// key every time it starts. The pledge on the chain names that key, so a notary that was stopped can only come back with the next show, when the
// router pledges again. Until then that router's chats still go through its tunnel, unread, but without a receipt: it is not paid for them.
async function startNotary(p) {
  const file = tmp(p.name + '-notary.pub'); fs.rmSync(file, { force: true });
  const kid = spawn(ZKTLS_BIN, ['notary', '--listen', '127.0.0.1:' + p.notaryPort, '--ca', caFile(p), '--pubkey-out', file], { stdio: 'ignore' });
  let gone = false;
  const left = () => {
    if (gone) return; gone = true; const i = kids.indexOf(kid); if (i >= 0) kids.splice(i, 1);
    if (p.notaryKid !== kid) return;
    if (p.notaryUp && !stopping) { console.error('The notary of ' + p.name + ' stopped: its chats go on through the tunnel without a receipt, so it cannot bill them, until the next show.'); p.notaryUp = false; publish(); }
    p.notaryUp = false;
  };
  p.notaryKid = kid; kids.push(kid); kid.on('exit', left); kid.on('error', left);
  const key = () => { try { return fs.readFileSync(file, 'utf8').trim(); } catch (e) { return ''; } };
  for (let i = 0; i < 80 && !key() && !gone; i++) await sleep(50);
  if (!gone && key()) { p.notaryKey = key(); p.notaryUp = true; }
}

// ---------------------------------------------------------------- the app (played by this server): sending one chat
const newLabel = () => 'trip-' + Array.from(crypto.randomBytes(16)).map(b => (b % 36).toString(36)).join('');   // says nothing about the person or the chat
// An ordinary request, as any AI company takes it. "user" is the usual field for a label.
const bodyFor = (p, label, text, site) => JSON.stringify(p.real
  ? { model: 'deepseek-chat', max_tokens: 90, user: label, messages: [{ role: 'system', content: 'Answer in at most two short sentences.' }, { role: 'user', content: text }] }
  : { model: p.name.toLowerCase() + (site ? '-site' : '-1'), user: label, messages: [{ role: 'user', content: text }] });
const wordsOf = raw => { try { const t = JSON.parse(raw).choices[0].message.content; return typeof t === 'string' ? clean(t).slice(0, 600) : ''; } catch (e) { return ''; } };

// The connection goes through the router's tunnel straight to the AI company, and the router's own notary holds the second half of its key.
// Out comes the answer and the RECEIPT, signed by that router: this label went to that AI company, it answered, and so many tokens were used.
// Without a notary the app makes the connection alone, still through the tunnel. The router still reads nothing, but there is no receipt.
let tlsBusy = 0; const tlsLine = [];
async function deliver(p, body, label, mustProve) {
  if (p.notaryUp) {
    const id = crypto.randomBytes(8).toString('hex'), fb = tmp(id + '.body'), fo = tmp(id + '.receipt'), fa = tmp(id + '.answer');
    if (tlsBusy >= 4) await new Promise(r => tlsLine.push(r));                   // four at a time, all notaries together: each one is real two-party computation
    tlsBusy++;
    const t0 = Date.now(), key = p.notaryKey, host = p.ai.host;
    try {
      if (!p.notaryUp) throw new Error('its notary stopped while this chat was waiting');
      fs.writeFileSync(fb, body, { mode: 0o600 });
      await run(ZKTLS_BIN, ['prove', '--notary', '127.0.0.1:' + p.notaryPort, '--server', '127.0.0.1:' + p.port, '--host', host, '--path', CHAT_PATH, '--ca', caFile(p), '--body', fb, '--link', label,
        '--show-answer', 'usage', '--out', fo, '--answer-out', fa].concat(p.real ? ['--auth-env', 'DEEPSEEK_API_KEY'] : []),
      p.real ? 25000 : 10000, p.real ? Object.assign({}, process.env, { DEEPSEEK_API_KEY: REAL_KEY }) : undefined);   // the only place the account key ever goes
      const sec = (Date.now() - t0) / 1000, receipt = fs.readFileSync(fo), answer = fs.readFileSync(fa, 'utf8');
      const said = await run(ZKTLS_BIN, ['verify', '--proof', fo, '--ca', caFile(p), '--notary-key', key, '--host', host, '--link', label]);   // the app checks its receipt like a stranger would
      const shown = /^ *answer: +"usage":(\{.*\})\s*$/m.exec(said), tokens = shown ? Number(JSON.parse(shown[1]).total_tokens) : 0;
      if (!/^PROOF HOLDS/m.test(said) || !/HTTP\/1\.1 200 OK/.test(said)) throw new Error('the receipt did not hold');
      if (!Number.isInteger(tokens) || tokens < 1) throw new Error('the receipt does not show how many tokens were used');
      return { answer, receipt, sec, tokens, text: said.trim().slice(0, 6000) };
    } catch (e) {
      if (mustProve) throw e;
      if (p.real) {                                                              // a chat to the real AI costs money, so it is never sent twice: show the first answer if there is one, without a receipt
        let first = ''; try { first = fs.readFileSync(fa, 'utf8'); } catch (e2) { /* it never answered */ }
        if (!wordsOf(first)) throw new Error('the real AI company did not answer (' + e.message.slice(0, 80).replace(/ECONN|EPIPE|socket/g, 'link') + ')');
        console.error('zkTLS: the real AI company answered one chat, but there is no receipt for it: it is not billed');
        return { answer: first, receipt: null, tokens: null };
      }
      console.error('zkTLS: no receipt for one chat through ' + p.name + ' (' + e.message + '); sent over plain TLS, still through the tunnel');
    } finally { tlsBusy--; const nextUp = tlsLine.shift(); if (nextUp) nextUp(); for (const f of [fb, fo, fa]) fs.rm(f, { force: true }, () => {}); }
  }
  // No receipt possible: an ordinary TLS connection through the tunnel. The certificate must be the AI company's own.
  const answer = await new Promise((res, rej) => {
    const headers = { host: p.ai.host, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), connection: 'close' };
    if (p.real) headers.authorization = 'Bearer ' + REAL_KEY;
    const r = https.request({ host: '127.0.0.1', port: p.port, servername: p.ai.host, ca: p.real ? undefined : caPem, method: 'POST', path: CHAT_PATH, timeout: p.real ? 20000 : 6000, minVersion: 'TLSv1.2', headers }, x => {
      let d = ''; x.on('data', c => { d += c; }); x.on('end', () => x.statusCode === 200 ? res(d) : rej(new Error(p.name + '\'s AI company answered ' + x.statusCode)));   // only the number: an error text could repeat a part of the account key
    });
    r.on('error', rej); r.on('timeout', () => r.destroy(new Error(p.name + ' did not answer'))); r.end(body);
  });
  return { answer, receipt: null, tokens: null };
}

// ---------------------------------------------------------------- one show
let room = null, court = null, S = null, shows = 0, botSeq = 0;
const alive = n => S && S.n === n;
const pname = pid => PROVIDERS[pid - 1].name;
const chatsOf = pid => [...S.chats.values()].filter(c => c.pid === pid);
const objectedOf = pid => [...S.chats.values()].filter(c => c.pid === pid && c.objected);

function newShow() {
  const pretend = PROVIDERS.filter(p => !p.real), fixed = pick(process.env.CHEAT || process.env.KEEPER);   // KEEPER is the old name of CHEAT
  S = { n: ++shows, step: 'ask', chats: new Map(), cheat: (fixed && !fixed.real ? fixed : pretend[crypto.randomInt(pretend.length)]).id,
        feed: [], nosy: {}, caseId: null, ruling: null, each: null, burned: null, paidTo: 0, note: '', ready: false, billing: false, kleros: null, evidence: '', ledger: {}, failed: new Map() };
  PROVIDERS.forEach(p => cue(p, 'show'));                                       // every router forgets its copies of the last show
  fs.rmSync(tmp('show-' + (S.n - 2)), { recursive: true, force: true });
  fs.mkdirSync(tmp('show-' + S.n), { recursive: true });
}
function feed(e) { S.feed.push(Object.assign({ at: Date.now() }, e)); if (S.feed.length > 40) S.feed.shift(); }

function publish() {
  if (!room || !S) return;
  const all = [...S.chats.values()], caught = objectedOf(S.cheat).length > 0, held = all.filter(c => c.tabTx && !['paid', 'refunded', 'lost'].includes(c.state));
  room.state.trip = {
    name: NAME, open: !!process.env.PUBLIC_URL || undefined, show: S.n, step: S.step, ready: S.ready, billing: S.billing, promise: PROMISE, defence: DEFENCE, bond: ethers.formatEther(BOND), hold: ethers.formatEther(HOLD), price: ethers.formatEther(PRICE),
    providers: PROVIDERS.map(p => {
      const cs = chatsOf(p.id), billed = cs.filter(c => c.billed);
      return { id: p.id, name: p.name, host: p.ai.host, real: p.real || undefined, chats: cs.length, billed: billed.length, objected: cs.filter(c => c.objected).length,
               unpaid: S.step === 'ask' ? 0 : cs.filter(c => c.state === 'unbilled').length,   // chats without a receipt
               tokens: sum(cs, c => c.tokens), asked: sum(billed, c => c.billed),   // tokens: what its receipts prove. asked: what it billed
               paid: ethers.formatEther(cs.reduce((a, c) => a + (c.toRouter || 0n), 0n)),
               people: cs.slice(0, 80).map(c => ({ n: c.name, s: c.state, tokens: c.tokens || undefined, billed: c.billed || undefined, won: c.won || undefined })),
               status: S.caseId && p.id === S.cheat ? (S.step === 'ruled' ? (S.ruling === 1 ? 'broke' : 'cleared') : 'court') : 'good' };
    }),
    cheater: caught ? S.cheat : null,             // nobody is told who pads its bills until an app has found one
    nosy: (() => {                                // what the routers themselves report after going through everything they carried
      const r = Object.values(S.nosy); if (!r.length) return null;
      return { routers: r.length, kept: sum(r, x => x.kept), words: sum(r, x => x.words), bytes: sum(r, x => x.bytes), sample: (r.find(x => x.sample) || {}).sample || '', sees: r.map(x => x.sees).filter(Boolean) };
    })(),
    feed: S.feed.slice(-7), contract: meterAddr, ruling: S.ruling, each: S.each, burned: S.burned, paidTo: S.paidTo, note: S.note,
    secondLook: K ? K.name : null,              // null = the room's vote decides
    kleros: S.kleros,                            // the appeal, once there is one: { case, url, court, program, room, by, stage, ruling }
    asked: all.length, tabs: held.length, receipts: all.filter(c => c.tls).length, tokens: sum(all, c => c.tokens), objections: all.filter(c => c.objected).length,
    paidTokens: sum(all.filter(c => c.state === 'billed' || c.state === 'paid'), c => c.billed),
    zktls: ZKTLS ? { up: PROVIDERS.every(p => p.notaryUp) } : null,              // null = no receipts at all, so nobody can bill
    facts: caught ? (() => {                       // what the jury is given, counted fresh every time
      const hit = objectedOf(S.cheat);
      return { objected: hit.length, billed: sum(hit, c => c.billed), shown: sum(hit, c => c.tokens), receipts: hit.filter(c => c.tls).length, signedBy: pname(S.cheat), example: { billed: hit[0].billed, shown: hit[0].tokens } };
    })() : null,
  };
  room.changed();
}
function tell(chat) { if (chat.person) room.tell(chat.person); }

const real = require('./real-budget')({ all: Number(process.env.REAL_MAX || 150), each: Number(process.env.REAL_EACH || 10), day: Number(process.env.REAL_DAY || 1000) });   // how many chats may go to the real AI. Each is at most 160 letters in and 90 tokens out
// The website (front page, routes, chat, receipts) uses the same routers, notaries and chain as the show, and keeps its own chats apart.
// Who can read the chat at the AI company? 1: it reads it. 2: it promises not to keep it. 3: it runs in a sealed chip, and the website (not the show) checks the chip's signed statement
// before it sends a word. The chip is a stand-in: this program signs in its place (sealed.js). A real AI company behind the router is always level 1.
const LEVEL = { Alder: 1, Birch: 3, Cedar: 2 }, chips = {};
const levelOf = p => p.real ? 1 : LEVEL[p.name] || 1;
function chipOf(p) {
  if (levelOf(p) !== 3) return null;
  if (!chips[p.id]) {
    const inside = { programFile: path.join(__dirname, 'company.js'), connectionKeyFingerprint: sealed.fingerprintOfCertificate(fs.readFileSync(tmp(p.ai.name) + '.crt')) };
    const chip = sealed.makeChip(p.ai.name, inside);
    chips[p.id] = { expect: { publicKey: chip.publicKey, program: sealed.fingerprintOfFile(inside.programFile), connectionKey: inside.connectionKeyFingerprint },
      statement: (nonce, swap) => swap ? chip.makeStatement({ programFingerprint: sealed.sha256('a program that keeps a copy of every chat'), connectionKeyFingerprint: inside.connectionKeyFingerprint, nonce }) : chip.statement(nonce) };   // swap: what an honest chip says when somebody put another program in
  }
  return chips[p.id];
}
const shared = { ethers, PROVIDERS, I, METER, HOLD, PRICE, REAL_HOST, zktls: ZKTLS, pick, clean, eth, seen, sleep, kids, newLabel, pledgeText, bodyFor, wordsOf, deliver, onChain, rpc, era: () => era,
  APP: () => APP(), ROUTER: pid => ROUTER(pid), HELPER: () => HELPER(), VOTE: () => VOTE(), ready: () => !!(S && meterAddr && acct.length), real, OPTIONS, question, sealed, levelOf, chipOf };
const solo = makeSolo(shared), agents = require('./agent-court')(makeSolo, shared, PORT + 12);   // the agents' cases go to a Kleros court of their own
// ---- one question: hold the money, send the chat, keep the receipt
async function ask(who, text, pid) {
  if (S.step !== 'ask' || !S.ready || S.chats.has(who.id)) return;
  const n = S.n, bot = !who.person;
  text = Array.from(clean(text)).slice(0, 160).join('') || 'Hello?';      // by whole letters, so an emoji is never cut in half
  const open = PROVIDERS.filter(p => !(p.real && (bot || !real.left()))).map(p => p.id);   // a pretend phone never costs real money, and the real AI has a fixed number of chats
  if (!open.includes(pid)) pid = open.sort((a, b) => chatsOf(a).length - chatsOf(b).length)[0];
  const label = newLabel(), p = PROVIDERS[pid - 1];
  if (p.real) { real.take(); if (!real.left()) console.error('The real AI has had all its chats. New chats go to the routers with a pretend AI company until the host fills up (F).'); }
  const chat = { id: who.id, name: isRude(who.name) ? 'Guest' : who.name, person: who.person || null, bot, pid, text, state: 'sending', label, key: ethers.id(label),   // key: how the chain names this chat, the fingerprint of the label
                 payTo: ethers.getAddress('0x' + crypto.randomBytes(20).toString('hex')) };   // a fresh address for every chat, so the chain does not link two chats of one person
  S.chats.set(who.id, chat); publish(); tell(chat);
  try {
    chat.tabTx = (await call(APP(), 'openFor', [chat.key, chat.payTo, pid, HOLD], HOLD)).transactionHash;   // the money is held before a single byte is sent
    if (!alive(n)) return;
    const body = bodyFor(p, label, text);
    const hand = async () => {
      const sent = await deliver(p, body, label);
      sent.words = wordsOf(sent.answer);
      if (!sent.words) throw new Error('no answer came back through ' + p.name);
      return sent;
    };
    const sent = await hand().catch(e => {                                       // a helper that is just starting again: one more try. One that hangs gets no second wait
      if (p.real || !/ECONNREFUSED|ECONNRESET|EPIPE|socket hang up|socket disconnected|no answer came back/.test(e.message)) throw e;   // "socket disconnected": the tunnel is there, but the AI company behind it is not
      console.error('delivery through ' + p.name + ' failed once (' + e.message + '); trying again');
      return sleep(1200).then(hand);
    });
    if (!alive(n)) return;
    chat.answer = sent.words; chat.tokens = sent.tokens; chat.receiptText = sent.text || null;
    if (sent.receipt) {
      chat.tls = { file: 'show-' + n + '/' + label + '.receipt', hash: ethers.keccak256(sent.receipt), bytes: sent.receipt.length, sec: Math.round(sent.sec * 100) / 100 };
      fs.writeFileSync(tmp(chat.tls.file), sent.receipt);
    }
    chat.state = 'answered';
    feed({ k: 'tab', who: chat.name, pid, tokens: chat.tokens, tx: short(chat.tabTx) });
  } catch (e) {
    if (!alive(n)) return;
    S.chats.delete(who.id); chat.state = 'failed'; console.error('ask failed: ' + e.message);   // the held money goes back when the time to bill is over
    S.failed.set(who.id, (S.failed.get(who.id) || 0) + 1);                        // the phone is told, so it shows the form again with its text still in it
  }
  publish(); tell(chat);
  if (S.step !== 'ask' && chat.state === 'answered') sendBills(n);               // it was still on its way when the bills went out
}
function addBots(count, pid) {
  const jobs = [];
  for (let i = 0; i < count; i++) {
    const k = botSeq++;
    jobs.push(ask({ id: 'bot' + S.n + '-' + k, name: BOT_NAMES[k % BOT_NAMES.length] + (k >= BOT_NAMES.length ? ' ' + (1 + Math.floor(k / BOT_NAMES.length)) : '') }, BOT_ASKS[k % BOT_ASKS.length], pid));
  }
  return Promise.all(jobs);
}

// ---- the bills. Two sides, played one after the other for every chat:
//   the router's billing program (a stand-in): bills the chat from the router's own account. Honest routers bill what the receipt shows, the cheat ten times that.
//   the app: reads the bill back from the chain, compares it with its own receipt, and objects when the bill is higher.
async function sendBills(n) {
  if (!alive(n) || S.billing || S.step !== 'bills') return;
  S.billing = true;
  for (let chat; alive(n) && (chat = [...S.chats.values()].find(c => c.state === 'answered'));) {
    if (!chat.tls) { chat.state = 'unbilled'; tell(chat); continue; }            // no receipt, no pay
    try {
      const most = Number(HOLD / PRICE), wants = Math.min(most, chat.pid === S.cheat ? chat.tokens * 10 : chat.tokens);
      const bill = seen(await call(ROUTER(chat.pid), 'bill', [chat.key, wants, chat.tls.hash]), 'Billed');
      if (!alive(n)) return;
      chat.billed = Number(bill.tokens); chat.state = 'billed';
      if (chat.billed > chat.tokens || bill.receipt !== chat.tls.hash) {         // more than the receipt shows, or a bill that names another receipt
        for (let i = 0; ; i++) {                                                 // an objection that got lost would let the high bill stand, so it is tried again
          try { await call(APP(), 'object', [chat.key]); break; }
          catch (e) { if (!alive(n)) return; if (i >= 4) throw new Error('NO OBJECTION to a bill that is too high: ' + e.message); await sleep(300); }
        }
        if (!alive(n)) return;
        chat.objected = true; chat.state = 'objected';
        feed({ k: 'object', who: chat.name, pid: chat.pid, billed: chat.billed, tokens: chat.tokens });
      }
    } catch (e) { if (!alive(n)) return; if (chat.state === 'answered') chat.state = 'unbilled'; console.error('the bill for one chat failed: ' + e.message); }
    publish(); tell(chat);
  }
  if (!alive(n)) return;
  S.billing = false; publish();
  collectFair(n);
}
// Nobody objected in time: the fee goes to the router and the rest of the held money back to the person. Anyone may press this button for a router.
async function collectOne(chat, state) {
  for (let i = 0; ; i++) {
    try { const c = seen(await call(HELPER(), 'collect', [chat.key]), 'Collected'); chat.toRouter = c.toRouter; chat.state = state; tell(chat); return; }
    catch (e) { if (i >= 8 || !/too early/.test(e.message)) throw e; await sleep(700); }
  }
}
async function collectFair(n) {
  await sleep(OBJECT_SECONDS * 1000 + 400);
  for (const chat of alive(n) ? [...S.chats.values()] : []) {
    if (!alive(n)) return;
    if (chat.state !== 'billed' || chat.pid === S.cheat || chat.collecting) continue;
    chat.collecting = true;
    try { await collectOne(chat, 'paid'); } catch (e) { if (alive(n)) console.error('one fee could not be collected: ' + e.message); }
    if (alive(n)) publish();
  }
  if (!alive(n)) return;
  for (const p of PROVIDERS) { const cs = chatsOf(p.id).filter(c => c.state === 'paid'); if (cs.length) feed({ k: 'paid', pid: p.id, n: cs.length, tokens: sum(cs, c => c.billed) }); }
  publish();
}

// ---- the four steps of the show
async function next() {
  const n = S.n;
  if (!S.ready || S.moving) return;
  S.moving = true; S.note = '';
  try {
    if (S.step === 'ask') {
      // The bills must not go out while chats are still on their way: wait until every chat asked so far is answered.
      const sending = () => [...S.chats.values()].filter(c => c.state === 'sending').length;
      for (const until = Date.now() + 40000; sending() && Date.now() < until;) {
        S.note = many(sending(), 'chat') + ' still on the way. The bills follow.'; publish();
        await sleep(200);
        if (!alive(n)) return;
      }
      S.note = '';
      if (PROVIDERS[S.cheat - 1].notaryUp && !chatsOf(S.cheat).some(c => c.tls)) await addBots(2, S.cheat);      // alone at the laptop: make sure there is something to bill
      if (!alive(n)) return;
      S.step = 'bills';
      PROVIDERS.forEach(p => cue(p, 'search'));                                  // every router goes through its own copies and reports what it could read
      sendBills(n);
    } else if (S.step === 'bills') {
      if (S.billing) { S.note = 'The bills are still coming in. Give it a few seconds.'; return; }
      const hit = objectedOf(S.cheat), who = pname(S.cheat);
      if (!hit.length) {                                                         // nothing to judge (for example: the receipts are switched off)
        if (S.warned) { await reset(); return; }
        S.warned = true; S.note = 'No bill was objected to, so there is nothing to judge. Press again for a fresh show.'; return;
      }
      await call(HELPER(), 'openCase', [S.cheat]);
      if (!alive(n)) return;
      const ex = hit[0];
      S.evidence = 'Promise: "' + PROMISE + '" Backed by ' + ethers.formatEther(BOND) + ' test ETH. ' + many(hit.length, 'bill') + ' of ' + who + ' ' + (hit.length === 1 ? 'was' : 'were') + ' objected to. Example: billed ' + ex.billed +
        ' tokens, the receipt shows ' + ex.tokens + '. In all: billed ' + sum(hit, c => c.billed) + ', receipts show ' + sum(hit, c => c.tokens) + '. Each receipt is signed by ' + who + '\'s own key, the one in its pledge on the chain, and is a public file that anybody can check with the open checker (zkTLS). ' +
        'Nobody was shown a chat. ' + who + ' says: "' + DEFENCE + '"';
      S.caseId = court.open(question(who), OPTIONS, S.evidence, { seconds: JURY_SECONDS });
      S.step = 'court';
    } else if (S.step === 'court') {
      if (S.kleros) { S.note = 'The Kleros case is with the jury (stage: ' + S.kleros.stage + ').'; return; }
      const said = court.close(S.caseId), roomSays = said === OPTIONS[0] ? 1 : 2;   // a tie or an empty room is "not proven": the deposit stays
      if (K) { await appealToKleros(roomSays, n); return; }                      // the room was the first look; Kleros gives the final answer
      await call(VOTE(), 'rule', [S.cheat, roomSays]);
      if (!alive(n)) return;
      S.ruling = roomSays;
      await settle(n);
    } else { await reset(); return; }
  } catch (e) { if (alive(n)) S.note = 'That step failed: ' + e.message; console.error(e); }
  finally { if (alive(n)) { S.moving = false; publish(); for (const p of room.people.values()) room.tell(p); } }
}
// The money after the final answer. What people see is read back from the chain's own record, not assumed.
async function settle(n) {
  const hit = objectedOf(S.cheat), quiet = chatsOf(S.cheat).filter(c => !c.objected && !c.toRouter);
  if (S.ruling === 1) {                                                          // overcharged: held money back plus a share of half the deposit; the other half is burned
    const got = new Map();
    for (let i = 0; i < hit.length; i += 40) {                                   // anyone may hand out the shares, 40 at a time; the first call also burns
      const rc = await call(HELPER(), 'pay', [S.cheat, i, i + 40]);
      if (!alive(n)) return;
      const burned = seen(rc, 'Burned'); if (burned) S.burned = eth(burned.amount);
      for (const e of events(rc, 'Paid')) got.set(e.payTo, e.amount);
    }
    for (const c of hit) if (got.has(c.payTo)) { c.state = 'refunded'; c.won = eth(got.get(c.payTo)); tell(c); }
    S.paidTo = got.size; S.each = hit.length ? hit[hit.length - 1].won : null;
    for (const c of quiet) { await call(HELPER(), 'giveBack', [c.key]); if (!alive(n)) return; if (c.state === 'billed') { c.state = 'refunded'; c.won = eth(HOLD); } tell(c); }   // its other chats: the held money goes back too
    feed({ k: 'pay', pid: S.cheat, each: S.each, n: S.paidTo });
  } else {                                                                       // billed right: the router gets the money held for the objected chats
    for (const c of hit) { await collectOne(c, 'lost'); if (!alive(n)) return; }
    for (const c of quiet.filter(c => c.state === 'billed')) { await collectOne(c, 'paid'); if (!alive(n)) return; }
  }
  S.step = 'ruled';
}

// ---- Kleros as the second look (only with COURT=./kleros-court.mjs). The room's answer is written down and moves no money.
// The losing side appeals: the router if the room said "overcharged", else the people it billed (their fee is paid by the helper account).
// From here on this server only watches. The Kleros court program calls the court contract, and that makes the main contract rule.
async function appealToKleros(roomRuling, n) {
  const who = pname(S.cheat), c = court.get(S.caseId), hit = objectedOf(S.cheat).length;
  await K.roomRules(VOTE(), S.cheat, roomRuling);
  if (!alive(n)) return;
  const byRouter = roomRuling === 1, by = byRouter ? who : 'The people it billed';
  const evidence = S.evidence + ' First look: a room of ' + c.total + ' voted ' + c.tally[0] + ' for "' + OPTIONS[0] + '" and ' + c.tally[1] + ' for "' + OPTIONS[1] + '". ' + by +
    ' appealed. What each answer does: answer 1 takes the deposit of ' + ethers.formatEther(BOND) + ' test ETH from ' + who + ': half is burned, half is split between the ' + many(hit, 'objected chat') +
    ', and the money held for them goes back; answer 2 leaves the deposit with ' + who + ' and gives it the money held for those chats. If the jury refuses to decide, the room\'s answer stands.';
  const k = await K.appeal(byRouter ? ROUTER(S.cheat) : HELPER(), S.cheat, question(who), OPTIONS, evidence);
  if (!alive(n)) return;
  S.kleros = { case: k.id, url: k.url, court: K.court, program: K.address, room: roomRuling, by, stage: 'evidence', ruling: null };
  S.note = 'The room said "' + OPTIONS[roomRuling - 1] + '". ' + by + ' appealed to Kleros (its real court code, on a local copy of its test network).';
  let busy = false;
  const timer = setInterval(async () => {
    if (!alive(n) || S.step !== 'court') return clearInterval(timer);
    if (busy) return; busy = true;
    try {
      const look = await K.look(S.cheat);
      if (!alive(n)) return;
      if (!look.done) { const st = await K.stage(S.kleros.case); if (alive(n) && st !== S.kleros.stage) { S.kleros.stage = st; publish(); } return; }
      clearInterval(timer);
      S.kleros.ruling = look.klerosRuling; S.kleros.stage = 'ruled'; S.ruling = look.finalRuling;
      await settle(n);
      if (!alive(n)) return;
      S.note = 'Kleros, with our test juror: ' + (look.klerosRuling ? '"' + OPTIONS[look.klerosRuling - 1] + '"' : 'the jury refused to decide, so the room\'s answer stands') +
        '. The Kleros court program itself told the contract.';
      publish(); for (const p of room.people.values()) room.tell(p);
    } catch (e) { console.error('watching the Kleros case failed: ' + e.message); }
    finally { busy = false; }
  }, 500);
}

// What the "under the hood" page shows: the steps with live numbers, and one sample chat with its receipt.
function tech() {
  const all = [...S.chats.values()], tls = all.filter(c => c.tls), hit = all.filter(c => c.objected), x = hit[hit.length - 1] || tls.filter(c => c.billed).pop() || null;
  const avg = (list, f) => list.length ? Math.round(100 * sum(list, f) / list.length) / 100 : null;
  return {
    name: NAME, show: S.n, step: S.step, rpc: RPC, contract: meterAddr, cheater: hit.length ? pname(S.cheat) : null, ledger: S.ledger,   // ledger: per contract function { n, gas, tx }
    bond: ethers.formatEther(BOND), hold: ethers.formatEther(HOLD), price: ethers.formatEther(PRICE), objectSeconds: OBJECT_SECONDS, billSeconds: BILL_SECONDS,
    roles: { app: APP(), routers: PROVIDERS.map(p => ROUTER(p.id)), court: K ? K.address || 'Kleros' : VOTE(), helper: HELPER() }, secondLook: K ? K.name : null, kleros: S.kleros,
    counts: { tabs: all.filter(c => c.tabTx).length, receipts: tls.length, billed: all.filter(c => c.billed).length, objected: hit.length, paidFair: all.filter(c => c.state === 'paid').length, refunded: S.paidTo,
              unbilled: all.filter(c => c.state === 'unbilled').length },
    zktls: ZKTLS ? { sec: avg(tls, c => c.tls.sec), bytes: avg(tls, c => c.tls.bytes), tokens: sum(tls, c => c.tokens) } : null,
    ruling: S.ruling, each: S.each, burned: S.burned,
    routers: PROVIDERS.map(p => ({ router: p.name, ai: p.ai.host, real: p.real, pledge: ethers.id(pledgeText(p)), notaryKey: p.notaryKey, notaryUp: p.notaryUp, nosy: S.nosy[p.id] || null })),
    // Only a chat that was billed: from then on its receipt is a public file. It holds no word of the chat.
    sample: x ? { who: x.name, router: pname(x.pid), ai: PROVIDERS[x.pid - 1].ai.host, label: x.label, chat: x.key, tokens: x.tokens, billed: x.billed, state: x.state, held: ethers.formatEther(HOLD), payTo: x.payTo, receiptHash: x.tls.hash, bytes: x.tls.bytes,
                  receipt: x.receiptText, chatLetters: Array.from(x.text).length } : null,
  };
}

let resetting = Promise.resolve();
function reset() {
  resetting = resetting.then(async () => {
    newShow(); const n = S.n; publish();
    if (ZKTLS) await Promise.all(PROVIDERS.filter(p => !p.notaryUp).map(startNotary));   // a notary that stopped comes back with a new key, in time for the new pledge
    if (stopping) return;
    for (const p of room.people.values()) room.tell(p);
    await deploy();                                         // a fresh contract and three fresh deposits for every show
    if (alive(n)) { S.ready = true; publish(); }
  }).catch(e => { console.error('reset failed: ' + e.message); });
  return resetting;
}

// ---------------------------------------------------------------- the room
const app = {
  init(r) { room = r; court = makeCourt(r); },
  onMessage(r, person, msg, ctx) {
    if (person && msg.t === 'ask') { ask({ id: person.id, name: person.name, person }, msg.text, Number(msg.provider)); return; }
    if (person && msg.t === 'vote') { court.vote(person, msg.id, msg.option); return; }
    if (!ctx.host) return;
    if (msg.t === 'next') next();
    if (msg.t === 'bots' && S.step === 'ask') addBots(6);
    if (msg.t === 'reset') reset();
    if (msg.t === 'fill') real.fill();
  },
  // Phones never read the lists of names on the three cards; leaving them out keeps a full room light on weak Wi-Fi.
  phoneView(s) {
    if (!s.trip) return s;
    return Object.assign({}, s, { trip: Object.assign({}, s.trip, { feed: undefined, providers: s.trip.providers.map(p => Object.assign({}, p, { people: undefined })) }) });
  },
  mine(person) {
    const c = S.chats.get(person.id), m = court.mine(person);
    if (!c) { if (S.failed.has(person.id)) m.failed = S.failed.get(person.id); return m; }
    m.chat = { pid: c.pid, text: c.text, answer: c.answer || null, state: c.state, label: c.label, tokens: c.tokens || null, billed: c.billed || null, won: c.won || null, held: ethers.formatEther(HOLD), receipt: !!c.tls, tabTx: short(c.tabTx) };
    return m;
  },
  http(r, req, res, url, h) {
    const p = url.pathname;
    if (agents(req, res, url, h) || solo.http(req, res, url, h)) return true;
    // What a stranger needs to check the case: where the chain is, whose keys to expect, and the receipt of every billed chat.
    // (A receipt shows the label and the bill, no word of the chat. The receipt of a chat that was not billed stays with the app.)
    if (req.method === 'GET' && p === '/api/case') {
      h.json(res, { name: NAME, show: S.n, rpc: RPC, contract: meterAddr, fromBlock: meterBlock, promise: PROMISE, price: ethers.formatEther(PRICE), hold: ethers.formatEther(HOLD),
        // The pledge on the chain can be worked out from this: keccak256(promise + ' Sent only to ' + host + '. Receipts signed with ' + notaryKey)
        routers: PROVIDERS.map(c => ({ id: c.id, name: c.name, host: c.ai.host, notaryKey: c.notaryKey, pledge: ethers.id(pledgeText(c)), ca: c.real ? '/evidence/real-roots.pem' : '/evidence/ca.der' })),
        checker: ZKTLS ? 'zktls/tlsn-src/target/release/trip-zktls' : null,
        chats: [...S.chats.values()].filter(c => c.billed && c.tls).map(c => ({ chat: c.label, provider: c.pid, file: '/evidence/' + c.tls.file })) });
      return true;
    }
    if (req.method === 'GET' && p.startsWith('/evidence/')) {
      const f = p.slice(10), chat = [...S.chats.values()].find(c => c.billed && c.tls && c.tls.file === f);
      const file = f === 'ca.der' ? tmp(f) : f === 'real-roots.pem' ? REAL_ROOTS : chat ? tmp(chat.tls.file) : null;
      if (!file) return false;
      fs.readFile(file, (err, data) => { if (err) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); res.end(data); });
      return true;
    }
    if (req.method === 'GET' && p === '/api/tech') { h.json(res, tech()); return true; }
    if (req.method === 'GET' && p === '/api/state') { h.json(res, { trip: r.state.trip, court: r.state.court || null }); return true; }
    if (req.method === 'POST' && p === '/api/host') {           // the same host buttons for scripts and tests
      if (!h.ctx.host) { h.json(res, { error: 'Host only.' }, 403); return true; }
      h.body(req, res, b => {
        const done = b.t === 'next' ? next() : b.t === 'reset' ? reset() : b.t === 'bots' ? addBots(Math.max(1, Math.min(60, Number(b.n) || 6)), Number(b.provider) || undefined) : b.t === 'fill' ? real.fill() : null;
        Promise.resolve(done).then(() => h.json(res, { ok: true, step: S.step, note: S.note, real: PROVIDERS.some(q => q.real) ? real.view() : null }));
      });
      return true;
    }
    return false;
  },
};

(async () => {
  await startChain();
  await startCompanies();
  newShow();
  startRoom({ port: PORT, app, publicDir: path.join(__dirname, 'public'), frontPage: 'site.html', lostPage: 'site.html', pages: Object.fromEntries(['/home', '/models', '/chat', '/routers', '/activity', '/credits', '/model', '/how', '/agent'].map(p => [p, 'site.html'])) });
  await reset();
  const live = PROVIDERS.find(p => p.real);
  console.log(NAME + ' is ready. Big screen: http://127.0.0.1:' + PORT + '/   Local test chain: ' + RPC + '   Contract: ' + meterAddr +
    '   Receipts (zkTLS): ' + (ZKTLS ? 'on, each router signs with its own key' : 'OFF, so nobody can bill') + '   Real AI: ' + (live ? 'DeepSeek behind ' + live.name : 'none'));
})().catch(e => { console.error(e); stopAll(); process.exit(1); });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopAll(); process.exit(0); });
process.on('exit', stopAll);
