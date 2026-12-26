'use strict';
/*
 Trip: the router in the middle cannot read your chat, and the AI company behind it loses the router's deposit if it keeps the chat.

   node server.js            only this laptop        (big screen: http://127.0.0.1:41160/)
   node server.js --lan      phones on the same Wi-Fi can join by QR

 Who is who (README.md has the long version):
   your app       hides a one-time tripwire link inside each chat and sends the chat to the AI company behind the router you picked.
                  On this laptop this server plays the app for every phone in the room.
   the router     the middle service (real-life example: a routing service with many AI companies behind it). Alder, Birch, Cedar.
                  It helps to send your chat and cannot read it. It locks a deposit and pledges where its chats go.
   the AI company the one party that must read the chat to answer it. One of the three keeps the chats. Its crawler opens the tripwire.

 How a chat gets past the router without being read. There are two ways ("lanes"):
   LANE=shared    lane B, the normal one. The app and the router TOGETHER hold one secure web connection (TLS) that goes straight to the
                  AI company. Its key is cut in two halves: the app has one half and writes the text, the router has the other half and never
                  sees the text. The program that holds the router's half is called a notary. The scrambled bytes also travel through the
                  router (a plain pipe, called a tunnel), so the AI company sees the router's address and not yours. At the end the router
                  signs a receipt: "this went to that AI company, under this label, and cost so many tokens". The AI company changes nothing.
   LANE=box       lane A, the older one. The app locks each chat for the key of the AI company (seal.js). The router carries a locked box.
                  Used by itself when the zkTLS program is not built, because lane B cannot work without it.

 What is real here and what is a stand-in:
   real      routers and AI companies are six separate programs (company.js). In lane B each router also has its own notary program with
             its own signing key. Each router keeps a copy of all it carries, searches it at night and reports what it could read (nothing)
   real      lane B: the shared connection is TLSNotary (zkTLS), real two-party computation (needs the program built in zktls/)
   real      lane A: X25519, HKDF-SHA256, AES-256-GCM from Node's own crypto, the building blocks of HPKE (RFC 9180). Not audited. One
             shared notary signs that each box reached the router's server (with ZKTLS=0 there is no such proof)
   real      the zero-knowledge proof (made in the phone's browser) and the contract that checks it on a local test chain
   real      every step of the evidence is a transaction on that chain: pledge, seal, answered, tripwire opened, proof, case, ruling,
             payout. node audit.js rebuilds the whole case from the chain alone.
   stand-in  routers and AI companies are pretend ones with scripted answers
   stand-in  the app, the routers and the watcher of the tripwire addresses all run on this laptop (separate roles, separate keys)
   stand-in  the court is the room's vote, carried to the chain by this server (Kleros as the second look: see below)

 Ports: PORT the show, +1 the chain, +2..4 the routers, +5 the shared notary (lane A only), +6..8 the AI companies,
        +9..11 the routers' own notaries (lane B only).

   ZKTLS=0          no zkTLS at all: lane A, over plain TLS to the routers
   KEEPER=Cedar     the AI company behind this router keeps the chats (default: one of the three, by chance)
   BROWSER=Birch    the AI company behind this router opens links WHILE it answers. That is allowed and must not be punished (default Birch; BROWSER= for none)

   COURT=./kleros-court.mjs node server.js     Kleros as the second look (see KLEROS.md; one command plays it all: node kleros-play.mjs)
     The test chain is then a local copy of the Kleros test network. The room still votes first, the losing side appeals,
     and the contract takes the final answer from the Kleros court program itself. This server cannot rule then.
*/
const fs = require('fs'), path = require('path'), os = require('os'), https = require('https'), crypto = require('crypto');
const { spawn, fork, execFile, execFileSync } = require('child_process');
const { ethers } = require('ethers');
const zk = require('./zk.js'), seal = require('./seal');
const { startRoom } = require('./roomkit');
const { makeCourt } = require('./court');
const { isRude } = require('./rude');

const PORT = Number(process.env.PORT || 41160);
const CHAIN_PORT = Number(process.env.CHAIN_PORT || PORT + 1);
const RPC = 'http://127.0.0.1:' + CHAIN_PORT;
const NAME = String(process.env.NAME || 'Trip').slice(0, 12);
const JURY_SECONDS = Math.max(0, Number(process.env.JURY_SECONDS || 0));      // 0 = the host closes the vote
const PHONE_PROOF_MS = Math.max(1000, Number(process.env.PHONE_PROOF_MS || 12000)); // after this the server makes the proof for a slow phone
const COURT = process.env.COURT ? path.resolve(process.env.COURT) : null;      // unset = the room's vote decides (the default on stage)
const BOND = ethers.parseEther('1');
const PROVIDERS = [{ id: 1, name: 'Alder' }, { id: 2, name: 'Birch' }, { id: 3, name: 'Cedar' }]
  .map(p => Object.assign(p, { host: p.name.toLowerCase() + '-router.test', port: PORT + 1 + p.id, router: true,   // the three routers: the middle services you hand your chat to. ".test" can never be a real site
    notaryPort: PORT + 8 + p.id, notaryKey: null, notaryUp: false,               // lane B: this router's own notary. notaryKey = what its receipts are signed with, pledged on the chain
    ai: { name: p.name + '-AI', host: p.name.toLowerCase() + '-ai.test', port: PORT + 5 + p.id, of: p.id, key: null } }));   // the AI company behind each router: it writes the answers. key = its public key, pledged on the chain (lane A)
const NOTARY_PORT = PORT + 5;
const ZKTLS_BIN = path.join(__dirname, 'zktls/tlsn-src/target/release/trip-zktls');
const ZKTLS = process.env.ZKTLS !== '0' && fs.existsSync(ZKTLS_BIN);
// Which way a chat gets past the router (see the top of this file). Lane B needs the zkTLS program, so without it there is only lane A.
const LANE = ZKTLS && String(process.env.LANE || 'shared').toLowerCase() !== 'box' ? 'shared' : 'box', SHARED = LANE === 'shared';
const BROWSER = String(process.env.BROWSER === undefined ? 'Birch' : process.env.BROWSER).toLowerCase();
const EXIT_DELAY = 7 * 24 * 3600;                                               // a company waits a week for its deposit after it says it leaves
const TRAP = 'http://127.0.0.1:' + PORT + '/t/';                               // where the tripwire addresses live (the watcher)
const PROMISE = 'Nobody keeps your chat. We cannot read it, and the AI company we send it to forgets it when the answer is sent.';
// What a router signs up to on the chain. Lane B: the promise, the one AI company its chats go to, and the key it signs its receipts with.
// Lane A: the promise, and the one key its chats are locked for.
const pledgeOf = p => ethers.id(PROMISE + (SHARED ? ' Sent only to ' + p.ai.host + '. Receipts signed with ' + p.notaryKey : ' Locked for key ' + p.ai.key));
const DEFENCE = 'Opening a link does not prove the chat was kept. That was a safety scanner.';
const OPTIONS = ['Broke its promise', 'Kept its promise'];
const BOT_NAMES = ['Mika', 'Jon', 'Lena', 'Omar', 'Rui', 'Tess', 'Ivo', 'Nia', 'Kai', 'Zoe', 'Sam', 'Ada'];
const BOT_ASKS = ['Is this lump on my neck serious?', 'How do I ask for a raise?', 'Draft a message to my landlord', 'My password hint is my dog, is that bad?',
  'Should I tell my co-founder I want out?', 'How much debt is too much?'];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const short = h => (h ? h.slice(0, 6) + '…' + h.slice(-4) : '');
const clean = t => String(t == null ? '' : t).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const mask = t => { const s = Array.from(clean(t)); return s.slice(0, 3).join('') + '▒'.repeat(Math.max(4, Math.min(14, s.length - 3))); };   // by whole letters, so an emoji is never cut in half

// ---------------------------------------------------------------- the local test chain (anvil), no keys: its test accounts sign
const ART = n => JSON.parse(fs.readFileSync(path.join(__dirname, 'chain', n + '.json'), 'utf8'));
const TRIP = ART('Trip'), VERIFIER = ART('Verifier');
const I = new ethers.Interface(TRIP.abi);
const seen = (rc, name) => { for (const l of rc.logs) { try { const e = I.parseLog(l); if (e && e.name === name) return e.args.toObject(); } catch (e) { /* another contract's event */ } } return null; };
let anvil = null, acct = [], tripAddr = null, tripBlock = 0, rpcId = 0;
let K = null;                                                                  // the Kleros second look, when COURT is set

async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params: params || [] }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || 'chain error');
  return j.result;
}
// One transaction at a time, so two phones never collide. Returns the receipt; throws when the contract says no.
let line = Promise.resolve();
function onChain(from, to, data, value) {
  const run = line.then(async () => {
    const hash = await rpc('eth_sendTransaction', [{ from, to: to || undefined, data, value: value ? '0x' + value.toString(16) : undefined }]);
    for (const end = Date.now() + (K ? 60000 : 2000); Date.now() < end;) {    // a copied chain fetches what it has not seen yet, so it gets longer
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
const call = (from, fn, args, value) => onChain(from, tripAddr, I.encodeFunctionData(fn, args), value).then(rc => {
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
      startChain().then(() => reset()).then(() => { S.note = 'The test chain was restarted. This is a fresh show.'; publish(); }).catch(e => { console.error(e); stopChain(); process.exit(1); });
    });
    anvil.on('error', e => { console.error('Could not start anvil (the local test chain from Foundry). Install Foundry or set ANVIL=/path/to/anvil. ' + e.message); process.exit(1); });
    for (let i = 0; ; i++) {
      if (/^anvil/i.test(await rpc('web3_clientVersion').catch(() => ''))) break;
      if (i > (mod ? 600 : 100)) { console.error('anvil did not start on port ' + CHAIN_PORT + (mod ? '. With COURT set it needs the internet once, to copy the Kleros test network.' : '')); stopChain(); process.exit(1); }
      await sleep(100);
    }
  }
  acct = await rpc('eth_accounts'); // 0 carries proofs, 1 the app, 2 court (the room's vote), 3..5 the three routers, 6 the watcher of the tripwire addresses
  if (mod) { K = mod.make({ rpc, rpcUrl: RPC, onChain }); await K.check(); }
}
async function deploy() {
  const v = await onChain(acct[0], null, VERIFIER.bytecode);
  // Trip's court: the account that carries the room's vote, or (with Kleros) a program that only the Kleros court can make rule after an appeal.
  const courtAddr = K ? await K.deploy(acct[0], acct[2]) : acct[2];
  const t = await onChain(acct[0], null, TRIP.bytecode + I.encodeDeploy([v.contractAddress, acct[1], courtAddr, acct[6], EXIT_DELAY]).slice(2));
  tripAddr = t.contractAddress; tripBlock = Number(t.blockNumber);
  if (K) await K.bind(acct[0], tripAddr);
  for (const p of PROVIDERS) await call(acct[2 + p.id], 'pledge', [p.id, pledgeOf(p), 0], BOND);   // 0 = the chat is gone the moment the answer is sent
}
function stopChain() {
  stopping = true;
  if (anvil) { try { anvil.kill(); } catch (e) { /* gone already */ } anvil = null; }
  for (const k of kids.splice(0)) { try { k.kill(); } catch (e) { /* gone already */ } }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* nothing to remove */ }
}

// ---------------------------------------------------------------- the pretend routers and AI companies (separate programs) and the zkTLS notaries
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-'));                    // throw-away certificates and proof files, removed when the server stops
const tmp = n => path.join(TMP, n);
const kids = [];
let companies = [], ais = [], caPem = null, stopping = false, canShowUsage = false;   // canShowUsage: this zkTLS program can also open the bill ("usage") in a receipt
let notaryKey = null, notaryUp = false;                                        // lane A: the one shared notary
const run = (bin, args, ms) => new Promise((res, rej) => execFile(bin, args, { timeout: ms || 20000 }, (err, out, errOut) => err ? rej(new Error(String(errOut || err.message).trim().split('\n').pop())) : res(String(out))));
async function startCompanies() {
  const ssl = a => execFileSync('openssl', a, { stdio: 'ignore' });
  // A throw-away certificate authority, and one certificate per pretend company. In the real thing these are the web's normal certificates.
  ssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', tmp('ca.key'), '-out', tmp('ca.crt'), '-days', '2', '-subj', '/CN=Trip demo root']);
  ssl(['x509', '-in', tmp('ca.crt'), '-outform', 'der', '-out', tmp('ca.der')]);
  caPem = fs.readFileSync(tmp('ca.crt'));
  const start = p => new Promise((res, rej) => {
    const b = tmp(p.name), pipe = SHARED && p.router;                            // a lane B router is a plain pipe: it needs no certificate and has no key
    if (!pipe) ssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', b + '.key', '-out', b + '.csr', '-subj', '/CN=' + p.host]);
    if (!pipe) fs.writeFileSync(b + '.cnf', 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nsubjectAltName=DNS:' + p.host + '\n');
    if (!pipe) ssl(['x509', '-req', '-in', b + '.csr', '-CA', tmp('ca.crt'), '-CAkey', tmp('ca.key'), '-CAcreateserial', '-out', b + '.crt', '-days', '2', '-sha256', '-extfile', b + '.cnf']);
    let started = false;
    const launch = () => {
      const kid = fork(path.join(__dirname, 'company.js'), [p.name, String(p.port), pipe ? '-' : b + '.key', pipe ? '-' : b + '.crt', TRAP, b + '.list']
        .concat(p.router ? ['-', p.ai.port + ',' + p.ai.host + ',' + tmp('ca.crt')].concat(pipe ? ['tunnel'] : []) : [SHARED ? '-' : b + '.boxkey']));   // lane A: an AI company keeps its box key in its own file, so a restart does not change it
      kids.push(kid);
      kid.on('message', m => {
        if (m.nosy) { if (S && m.nosy.show === S.n && p.router) { S.nosy[p.id] = m.nosy; publish(); } return; }   // a router's own report of what it kept and what it could read in it
        if (!m.ready) return;
        if (p.router) companies[p.id - 1] = kid; else { ais[p.of - 1] = kid; p.key = m.pub; }
        if (started && S) {                                                      // a service that came back takes its part again; its crawler's list of links is in its own file
          cueShow(kid, p);
          if (kid === keeperKid() && S.step === 'night') kid.send({ cue: 'night', after: 300 });
        }
        started = true; res(kid);
      });
      kid.once('error', rej);
      kid.once('exit', code => {
        kids.splice(kids.indexOf(kid), 1);
        if (stopping) return;
        if (!started) return rej(new Error('The pretend service ' + p.name + ' did not start (' + code + '). Is port ' + p.port + ' taken?'));
        console.error('The pretend service ' + p.name + ' stopped; starting it again.');
        setTimeout(() => { if (!stopping) launch(); }, 500);
      });
    };
    launch();
  });
  await Promise.all(PROVIDERS.map(p => start(p.ai)));                           // the AI companies first: the routers pass the chats on to them
  await Promise.all(PROVIDERS.map(start));
  fs.rmSync(tmp('ca.key'), { force: true });                                     // nobody can make another certificate; the companies' own keys stay in this private folder
  if (!ZKTLS) return;
  if (SHARED) {
    canShowUsage = /--show-answer/.test(await run(ZKTLS_BIN, ['prove', '--help']).catch(() => ''));
    await Promise.all(PROVIDERS.map(startRouterNotary));
    const missing = PROVIDERS.find(p => !p.notaryUp);
    if (missing) throw new Error('The notary of ' + missing.name + ' did not start. Is port ' + missing.notaryPort + ' taken?');
    return;
  }
  notaryKey = await startNotary(NOTARY_PORT, 'notary', () => { if (notaryUp && !stopping) console.error('The zkTLS notary stopped: chats now go over plain TLS, without a delivery proof. Proofs it already signed stay valid.'); notaryUp = false; });
  notaryUp = !!notaryKey;
  if (!notaryKey) console.error('The zkTLS notary did not start: chats go over plain TLS, without a delivery proof.');
}
// Starts one notary program and returns the key it signs with (it makes a fresh one every time it starts and writes it to a file).
async function startNotary(port, name, onExit) {
  const file = tmp(name + '.pub'); fs.rmSync(file, { force: true });
  const kid = spawn(ZKTLS_BIN, ['notary', '--listen', '127.0.0.1:' + port, '--ca', tmp('ca.der'), '--pubkey-out', file], { stdio: 'ignore' });
  let gone = false; const left = () => { if (gone) return; gone = true; const i = kids.indexOf(kid); if (i >= 0) kids.splice(i, 1); onExit(); };
  kids.push(kid); kid.on('exit', left); kid.on('error', left);
  const key = () => { try { return fs.readFileSync(file, 'utf8').trim(); } catch (e) { return ''; } };
  for (let i = 0; i < 80 && !key() && !gone; i++) await sleep(50);
  return gone ? null : key() || null;
}
// Lane B: each router has its own notary. The key lives in that program's memory only, so a notary that was stopped comes back with a new one.
// The pledge on the chain names the old key, so it can only come back with the next show (reset), when the router pledges again. Until then that
// router's chats still go through its tunnel, unread, but without a receipt. Receipts it already signed stay valid.
async function startRouterNotary(p) {
  const key = await startNotary(p.notaryPort, p.name + '-notary', () => {
    if (p.notaryUp && !stopping) { console.error('The notary of ' + p.name + ' stopped: its chats go on through the tunnel without a receipt until the next show.'); p.notaryUp = false; publish(); }
    p.notaryUp = false;
  });
  if (key) p.notaryKey = key;
  p.notaryUp = !!key;
}
// The app sends one chat. "link" is the label inside it, the only part of the text that a proof file shows.
// Lane B: the connection goes through the router's tunnel to the AI company, and the router's own notary holds the second half of its key.
//         The proof file is the router's receipt: this label went to that AI company, it answered, and (when the program can) the bill.
// Lane A: the locked box goes to the router's server; the shared notary signs that it arrived there.
// Without a notary the app makes the connection alone. In lane B it still goes through the tunnel, so the router still reads nothing.
let tlsBusy = 0; const tlsLine = [];
async function deliver(p, body, link) {
  const host = SHARED ? p.ai.host : p.host, canProve = () => SHARED ? p.notaryUp : notaryUp;
  if (canProve()) {
    const id = crypto.randomBytes(8).toString('hex'), fb = tmp(id + '.body'), fo = tmp(id + '.proof'), fa = tmp(id + '.answer');
    if (tlsBusy >= 4) await new Promise(r => tlsLine.push(r));                   // four at a time, all notaries together: each one is real two-party computation
    tlsBusy++;
    const t0 = Date.now(), key = SHARED ? p.notaryKey : notaryKey, bill = SHARED && canShowUsage;
    try {
      if (!canProve()) throw new Error('its notary stopped while this chat was waiting');
      fs.writeFileSync(fb, body, { mode: 0o600 });
      await run(ZKTLS_BIN, ['prove', '--notary', '127.0.0.1:' + (SHARED ? p.notaryPort : NOTARY_PORT), '--server', '127.0.0.1:' + p.port, '--host', host, '--ca', tmp('ca.der'), '--body', fb, '--link', link, '--out', fo, '--answer-out', fa]
        .concat(bill ? ['--show-answer', 'usage'] : []), 10000);                 // normally well under a second; a company that hangs must not hold the line
      const sec = (Date.now() - t0) / 1000, proof = fs.readFileSync(fo), answer = fs.readFileSync(fa, 'utf8');
      const said = await run(ZKTLS_BIN, ['verify', '--proof', fo, '--ca', tmp('ca.der'), '--notary-key', key, '--host', host, '--link', link]);   // the app checks its own proof like a stranger would
      if (!/PROOF HOLDS/.test(said)) throw new Error('the proof did not hold');
      const shown = /^ *answer: +"usage":(\{.*\})\s*$/m.exec(said);               // the bill, as the receipt shows it: the router can charge for the chat without reading it
      return { answer, proof, sec, tokens: shown ? Number(JSON.parse(shown[1]).total_tokens) : null };
    } catch (e) { console.error('zkTLS: no delivery proof for one chat (' + e.message + '); sent over plain TLS' + (SHARED ? ', still through the tunnel' : '')); }
    finally { tlsBusy--; const nextUp = tlsLine.shift(); if (nextUp) nextUp(); for (const f of [fb, fo, fa]) fs.rm(f, { force: true }, () => {}); }
  }
  // No receipt possible: an ordinary TLS connection. Port p.port is the router: in lane B its tunnel, and the certificate must be the AI company's own.
  const answer = await new Promise((res, rej) => {
    const r = https.request({ host: '127.0.0.1', port: p.port, servername: host, ca: caPem, method: 'POST', path: '/v1/chat', timeout: 6000, minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2',
      headers: { host, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), connection: 'close' } }, x => {
      let d = ''; x.on('data', c => { d += c; }); x.on('end', () => x.statusCode === 200 ? res(d) : rej(new Error(p.name + ' answered ' + x.statusCode)));
    });
    r.on('error', rej); r.on('timeout', () => r.destroy(new Error(p.name + ' did not answer'))); r.end(body);
  });
  return { answer, proof: null, tokens: null };
}

// ---------------------------------------------------------------- one show
let room = null, court = null, S = null, shows = 0, botSeq = 0;
const alive = n => S && S.n === n;

function newShow() {
  const fixed = PROVIDERS.find(p => p.name.toLowerCase() === String(process.env.KEEPER || '').toLowerCase());
  S = { n: ++shows, step: 'ask', chats: new Map(), byPrint: new Map(), keeper: fixed ? fixed.id : 1 + crypto.randomInt(3),
        feed: [], nosy: {}, caseId: null, ruling: null, each: null, burned: null, paidTo: 0, note: '', ready: false, kleros: null, evidence: '', ledger: {}, failed: new Map() };
  // Stage cue: every company forgets the last show and takes its part. Nothing of this goes over the network.
  PROVIDERS.forEach(p => { cueShow(companies[p.id - 1], p); cueShow(ais[p.id - 1], p.ai); });
  fs.rmSync(tmp('show-' + (S.n - 2)), { recursive: true, force: true });
  fs.mkdirSync(tmp('show-' + S.n), { recursive: true });
}
// Stage cues. A router has no part to learn: it only ever carries what it cannot read. The AI company behind this show's keeper router keeps the chats.
function cueShow(kid, p) {
  if (!kid || !kid.connected) return;
  if (p.router) kid.send({ cue: 'show', show: S.n });
  else kid.send({ cue: 'show', show: S.n, keep: p.of === S.keeper, browse: pname(p.of).toLowerCase() === BROWSER });
}
const keeperKid = () => ais[S.keeper - 1];
function feed(e) { S.feed.push(Object.assign({ at: Date.now() }, e)); if (S.feed.length > 40) S.feed.shift(); }
const chatsOf = pid => [...S.chats.values()].filter(c => c.pid === pid);
const pname = pid => PROVIDERS[pid - 1].name;

function publish() {
  if (!room) return;
  const all = [...S.chats.values()], caught = all.some(c => c.trip);
  room.state.trip = {
    name: NAME, lane: LANE, show: S.n, step: S.step, ready: S.ready, promise: PROMISE, defence: DEFENCE, bond: ethers.formatEther(BOND),
    providers: PROVIDERS.map(p => {
      const cs = chatsOf(p.id);
      return { id: p.id, name: p.name, host: p.host, early: cs.filter(c => c.early).length, chats: cs.length, tripped: cs.filter(c => c.trip).length, proven: cs.filter(c => c.state === 'proven' || c.state === 'paid').length,
               tokens: SHARED ? cs.reduce((a, c) => a + (c.tokens || 0), 0) : undefined, tokensProven: SHARED ? canShowUsage : undefined,   // the bill, read from the receipts (tokensProven false: only counted by the app)
               dots: cs.slice(0, 80).map(c => c.state),
               people: cs.slice(0, 80).map(c => ({ n: c.name, s: c.state, peek: c.trip ? mask(c.text) : undefined, sec: c.trip ? c.trip.afterSec : undefined, by: c.proofBy, paid: c.paid, tls: c.tls ? 1 : undefined, early: c.early })),
               status: S.caseId && p.id === S.keeper ? (S.step === 'ruled' ? (S.ruling === 1 ? 'broke' : 'cleared') : 'court') : 'good' };
    }),
    keeper: caught ? S.keeper : null,            // nobody is told behind which router chats are kept until a tripwire goes off
    nosy: (() => {                                // what the routers themselves report after going through everything they carried
      const r = Object.values(S.nosy); if (!r.length) return null;
      return { routers: r.length, kept: r.reduce((a, x) => a + x.kept, 0), words: r.reduce((a, x) => a + x.words, 0), links: r.reduce((a, x) => a + x.links, 0), sample: (r.find(x => x.sample) || {}).sample || '',
        bytes: SHARED ? r.reduce((a, x) => a + x.bytes, 0) : undefined, sees: SHARED ? r.map(x => x.sees).filter(Boolean) : undefined };   // lane B: bytes carried, and the server names the routers could read
    })(),
    feed: S.feed.slice(-7), contract: tripAddr, ruling: S.ruling, each: S.each, burned: S.burned, paidTo: S.paidTo, note: S.note,
    secondLook: K ? K.name : null,              // null = the room's vote decides
    kleros: S.kleros,                            // the appeal, once there is one: { case, url, court, program, room, by, stage, ruling }
    asked: S.chats.size, sealed: all.filter(c => c.sealTx).length, proofs: all.filter(c => c.claimTx).length,
    zktls: SHARED ? { notary: PROVIDERS.map(p => p.name + ' ' + short(p.notaryKey)).join(', '), proofs: all.filter(c => c.tls).length, up: PROVIDERS.every(p => p.notaryUp) }
      : notaryKey ? { notary: short(notaryKey), proofs: all.filter(c => c.tls).length, up: notaryUp } : null,   // null = chats go over plain TLS, no delivery proofs
    facts: caught ? (() => {                       // what the jury is given, counted fresh every time
      const hit = chatsOf(S.keeper).filter(c => c.trip), secs = hit.map(c => c.trip.afterSec);
      return { trips: hit.length, min: Math.min(...secs), max: Math.max(...secs), by: hit[0].trip.by, proofs: hit.filter(c => c.claimTx).length,
               tls: hit.filter(c => c.tls).length, host: PROVIDERS[S.keeper - 1].host, ai: PROVIDERS[S.keeper - 1].ai.host,
               signedBy: SHARED ? pname(S.keeper) : 'a notary' };
    })() : null,
  };
  room.changed();
}
function tell(chat) { if (chat.person) room.tell(chat.person); }

// ---- the app (played by this server): hides a one-time tripwire in the chat, seals a fingerprint on the chain and sends the chat to the
//      AI company behind the router, in a way the router cannot read (lane B: shared connection, lane A: locked box).
//      The asker never sees the tripwire.
async function ask(who, text, pid) {
  if (S.step !== 'ask' || !S.ready || S.chats.has(who.id)) return;
  const n = S.n;
  text = Array.from(clean(text)).slice(0, 160).join('') || 'Hello?';      // by whole letters, so an emoji is never cut in half
  if (![1, 2, 3].includes(pid)) pid = PROVIDERS.map(p => p.id).sort((a, b) => chatsOf(a).length - chatsOf(b).length)[0];
  const chat = { id: who.id, name: isRude(who.name) ? 'Guest' : who.name, person: who.person || null, bot: !who.person, pid, text, state: 'sending',
                 payTo: ethers.getAddress('0x' + crypto.randomBytes(20).toString('hex')) };
  S.chats.set(who.id, chat); publish(); tell(chat);
  try {
    const T = BigInt('0x' + crypto.randomBytes(16).toString('hex'));             // the tripwire: a 128-bit one-time number
    const token = T.toString(36), link = TRAP + token, p = PROVIDERS[pid - 1];
    const lock = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['uint256'], [T]));   // the chain gets the lock, never the tripwire
    const lines = [String(pid), BigInt('0x' + sha(text).slice(0, 62)).toString(), T.toString(), String(Math.floor(Date.now() / 1000))];
    const salt = zk.randomSalt();
    const F = await zk.fingerprint(lines, salt);                                  // fingerprint of (router, chat, tripwire, time)
    if (!alive(n)) return;
    chat.secret = { lines, salt, tripwire: T.toString(), fingerprint: F, lock };
    S.byPrint.set(F, chat);
    chat.sealTx = (await call(acct[1], 'seal', [F, pid, lock])).transactionHash;   // sealed before a single byte is sent
    if (!alive(n)) return;
    const tag = 'trip-' + BigInt(F).toString(36);                                 // the label: the fingerprint that is already on the chain. The only thing a receipt shows of the request's text
    chat.tag = tag;
    const text2 = text + '\n\nSource: ' + link, model = p.name.toLowerCase() + '-1';
    let body, readAnswer;
    if (SHARED) {                                                                 // lane B: an ordinary request, as any AI company takes it. "user" is the usual field for a label that says nothing about the person
      body = JSON.stringify({ model, user: tag, messages: [{ role: 'user', content: text2 }] });
      readAnswer = raw => { const a = JSON.parse(raw); if (typeof a.answer !== 'string') throw new Error('no answer inside'); return a; };
    } else {                                                                      // lane A: locked for the key that router pledged on the chain. The router gets the box and its label, nothing else
      const box = seal.seal(p.ai.key, tag, text2);
      body = JSON.stringify({ model, tag, once: box.once, box: box.box });
      chat.box = box.box.slice(0, 40);
      readAnswer = raw => JSON.parse(box.open(JSON.parse(raw).box));             // only the holder of the pledged key could have locked this answer
    }
    const hand = async () => {                                                    // no readable answer back = the AI company behind the router did not answer
      const sent = await deliver(p, body, tag);
      try { const a = readAnswer(sent.answer); sent.words = a.answer; if (SHARED && !canShowUsage) sent.tokens = Number((a.usage || {}).total_tokens) || null; }   // an older zkTLS program cannot show the bill: then it is only what the app itself counted
      catch (e) { throw new Error('no answer came back through ' + p.name); }
      return sent;
    };
    const sent = await hand().catch(e => {                                       // a pretend service that is just starting again: one more try. A service that hangs gets no second wait
      if (!/ECONNREFUSED|ECONNRESET|EPIPE|socket hang up|socket disconnected|no answer came back/.test(e.message)) throw e;   // "socket disconnected": the tunnel is there, but the AI company behind it is not
      console.error('delivery through ' + p.name + ' failed once (' + e.message + '); trying again');
      return sleep(1200).then(hand);
    });
    if (!alive(n)) return;
    chat.answer = clean(sent.words).slice(0, 400); chat.tokens = sent.tokens;
    if (sent.proof) {                                                             // kept by the app; public once the tripwire goes off
      chat.tls = { file: 'show-' + n + '/' + F + '.tlsproof', hash: ethers.keccak256(sent.proof), bytes: sent.proof.length, sec: Math.round(sent.sec * 100) / 100 };
      fs.writeFileSync(tmp(chat.tls.file), sent.proof);
    }
    const rc = await call(acct[1], 'answered', [F, chat.tls ? chat.tls.hash : ethers.ZeroHash]);
    if (!alive(n)) return;
    chat.answeredAt = Number(seen(rc, 'Answered').at);                           // the chain's clock, in seconds: the promise runs from here
    if (chat.state === 'sending') chat.state = 'armed';
    feed({ k: 'seal', who: chat.name, pid, tx: short(chat.sealTx) });
  } catch (e) {
    if (!alive(n)) return;
    S.chats.delete(who.id); chat.state = 'failed'; console.error('ask failed: ' + e.message);
    S.failed.set(who.id, (S.failed.get(who.id) || 0) + 1);                        // the phone is told, so it shows the form again with its text still in it
  }
  publish(); tell(chat);
}
function addBots(count, pid) {
  const jobs = [];
  for (let i = 0; i < count; i++) {
    const k = botSeq++;
    jobs.push(ask({ id: 'bot' + S.n + '-' + k, name: BOT_NAMES[k % BOT_NAMES.length] + (k >= BOT_NAMES.length ? ' ' + (1 + Math.floor(k / BOT_NAMES.length)) : '') }, BOT_ASKS[k % BOT_ASKS.length], pid));
  }
  return Promise.all(jobs);
}

// ---- the watcher: serves the tripwire addresses. Each exists for one chat only; whoever opens it had that chat.
// It uses nothing the app knows: only the address that was opened, and the chain. The number in the address either fits
// a lock on the chain or it does not. It tells the chain, and the show learns what happened from the chain's own record and clock.
const eye = (fn, args) => rpc('eth_call', [{ to: tripAddr, data: I.encodeFunctionData(fn, args) }, 'latest']).then(raw => I.decodeFunctionResult(fn, raw));
async function opened(token, req) {
  if (!/^[0-9a-z]{1,26}$/.test(token) || !tripAddr) return;
  const n = S.n, agent = clean(req.headers['user-agent']).slice(0, 40) || 'unknown';
  const T = Array.from(token).reduce((a, ch) => a * 36n + BigInt(parseInt(ch, 36)), 0n).toString();
  const lock = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['uint256'], [T]));
  // Look at the chain at the moment the address is opened, not later: a link opened while the company is still answering must
  // count as that, however long the report then waits in line behind other transactions.
  const fingerprint = String((await eye('armed', [lock]))[0]);
  if (fingerprint === '0' || !alive(n)) return;                                  // fits no lock: not a tripwire
  const answeredAt = Number((await eye('seals', [fingerprint])).answeredAt), answeredThen = answeredAt > 0;
  const chat = S.byPrint.get(fingerprint);                                       // only to show it on the right phone and card
  if (!chat || chat.trip || (chat.reports || 0) >= 4) return;
  chat.reports = (chat.reports || 0) + 1;
  const note = async () => {                                                    // opened while the company was still answering: allowed
    await call(acct[6], 'early', [lock]);                                        // only the lock goes on the chain, so the tripwire stays secret and can still catch the company later
    if (!alive(n)) return;
    chat.early = (chat.early || 0) + 1;
    feed({ k: 'early', who: chat.name, pid: chat.pid, by: agent });
    publish(); tell(chat);
  };
  try {
      if (!answeredThen) return await note();
      let rc;
      try { rc = await call(acct[6], 'hit', [T, agent]); }                       // the contract refuses unless the promised time is really over, by its own clock
      catch (e) { return await note(); }
      if (!alive(n) || chat.trip) return;
      chat.trip = { at: Date.now(), by: agent, afterSec: Math.max(1, Number(seen(rc, 'Tripped').at) - answeredAt) };
      chat.state = 'tripped';
      feed({ k: 'trip', who: chat.name, pid: chat.pid, sec: chat.trip.afterSec, peek: mask(chat.text) });
      publish(); tell(chat);
      if (chat.bot) proveHere(chat, n);
      else setTimeout(() => { if (alive(n) && chat.state === 'tripped' && !chat.busy) proveHere(chat, n); }, PHONE_PROOF_MS);
  } catch (e) { if (alive(n)) console.error('the watcher could not report an opened tripwire: ' + e.message); }
}
const want = chat => ({ recordHash: chat.secret.fingerprint, index: 2, threshold: chat.secret.tripwire, nonce: BigInt(chat.payTo).toString(), mode: 1 });
let proving = Promise.resolve();
function proveHere(chat, n) {            // the server makes the proof for pretend phones and for a phone that is too slow
  if (chat.busy) return; chat.busy = true;
  proving = proving.then(async () => {
    if (!alive(n)) return;
    const w = want(chat);
    const b = await zk.prove({ lines: chat.secret.lines, salt: chat.secret.salt, index: 2, threshold: w.threshold, nonce: w.nonce, mode: 1 });
    chat.busy = false;
    await claim(chat, b, 'server', n);
  }).catch(e => { chat.busy = false; console.error('proof failed: ' + e.message); });
}
async function claim(chat, bundle, by, n) {
  if (!alive(n) || chat.state !== 'tripped' || chat.busy) return;
  chat.busy = true;
  try {
    const v = await zk.verify(bundle, want(chat));
    if (!v.ok) throw new Error('not a valid proof for this chat');
    const [a, b, c] = zk.solidityArgs(bundle);
    const rc = await call(acct[0], 'claim', [chat.secret.fingerprint, chat.secret.tripwire, chat.payTo, a, b, c]);
    if (!alive(n)) return;
    chat.claimTx = rc.transactionHash; chat.state = 'proven'; chat.proofBy = by;
    chat.proofSec = Math.round(Math.max(0.1, Math.min(600, Number(bundle.seconds) || 0)) * 10) / 10;
    feed({ k: 'proof', who: chat.name, pid: chat.pid, sec: chat.proofSec, by, tx: short(chat.claimTx) });
  } catch (e) { console.error('claim refused for ' + chat.name + ': ' + e.message); }
  chat.busy = false;
  if (alive(n)) { publish(); tell(chat); }
}

// ---- the four steps of the show
async function next() {
  const n = S.n;
  if (!S.ready || S.moving) return;
  S.moving = true; S.note = '';
  try {
    if (S.step === 'ask') {
      // Night must not fall on chats that are still on their way: wait until every chat asked so far is sealed and answered.
      const sending = () => [...S.chats.values()].filter(c => c.state === 'sending').length;
      for (const until = Date.now() + 40000; sending() && Date.now() < until;) {
        const left = sending();
        S.note = 'Sealing the last ' + left + ' chat' + (left > 1 ? 's' : '') + '. Night falls when ' + (left > 1 ? 'they are' : 'it is') + ' in.'; publish();
        await sleep(200);
        if (!alive(n)) return;
      }
      S.note = '';
      if (!chatsOf(S.keeper).some(c => c.state === 'armed')) await addBots(2, S.keeper);      // alone at the laptop: make sure there is somebody to catch
      if (!alive(n)) return;
      const kid = keeperKid();
      if (!kid || !kid.connected) { S.note = 'A pretend service is starting again. Press once more in a second.'; return; }
      S.step = 'night';
      kid.send({ cue: 'night', after: 1500 });   // stage cue: night falls. What the AI company does with what it kept is its own program
      companies.forEach(k => { if (k && k.connected) k.send({ cue: 'night' }); });   // every router goes through its own copies and reports what it could read
    } else if (S.step === 'night') {
      const proven = chatsOf(S.keeper).filter(c => c.state === 'proven');
      if (!proven.length) { S.note = 'No proof has reached the contract yet. Give it a few seconds.'; return; }
      const waiting = chatsOf(S.keeper).filter(c => c.state === 'armed' || c.state === 'tripped').length;   // chats sent to that company whose proof is not in yet
      if (waiting > 0 && !S.warned) { S.warned = true; S.note = waiting + ' proof' + (waiting > 1 ? 's are' : ' is') + ' still on the way. Press again to open the court anyway.'; return; }
      await call(acct[0], 'openCase', [S.keeper]);
      if (!alive(n)) return;
      const hit = chatsOf(S.keeper).filter(c => c.trip), secs = hit.map(c => c.trip.afterSec), who = pname(S.keeper), tlsN = hit.filter(c => c.tls).length;
      const ai = PROVIDERS[S.keeper - 1].ai.host, many = hit.length > 1, zkFact = ' Fact 2: the contract checked ' + proven.length + ' zero-knowledge proof' + (proven.length > 1 ? 's' : '') +
        ' that such a tripwire was inside a chat sealed before it was sent. Nobody was shown a chat.';
      const start = 'Promise: "' + PROMISE + '" Backed by ' + ethers.formatEther(BOND) + ' test ETH. Fact 1: ' + hit.length + ' hidden tripwire' + (many ? 's' : '') + ', put into chats by the askers\' own app and ';
      const when = 'opened by "' + hit[0].trip.by + '" ' + Math.min(...secs) + ' to ' + Math.max(...secs) + ' s after the answer came back';
      S.evidence = (SHARED ?
        start + 'sent straight to ' + ai + ', the AI company behind ' + who + ', were ' + when + ' (by the chain\'s clock). ' + who +
        ' itself could not read them: it carried only scrambled bytes' + (tlsN ? ', and in ' + (tlsN === hit.length ? (many ? 'all of these connections' : 'this connection') : tlsN + ' of these connections') + ' it took part as the second key holder, with half of the key and no text' : '') + '.' + zkFact +
        (tlsN ? ' Fact 3: for ' + tlsN + ' of them there is a delivery receipt: the chat with this label reached the server holding the certificate of ' + ai + '. It is signed by ' + who + '\'s own key, the one in its pledge on the chain (zkTLS proof).' : '')
        : start + 'locked there for the one key that ' + who + ' pledged on the chain, were ' + when + ' through ' + who + ' (by the chain\'s clock). ' + who +
        ' itself carried only locked boxes: only the holder of that key could read a tripwire.' + zkFact +
        (tlsN ? ' Fact 3: for ' + tlsN + ' of them a notary signed that the locked box was delivered to the server holding the certificate of ' + PROVIDERS[S.keeper - 1].host + ' (zkTLS proof).' : '')) +
        ' ' + who + ' says: "' + DEFENCE + '"';
      S.caseId = court.open('Did ' + who + ' break its promise that nobody keeps your chat?', OPTIONS, S.evidence, { seconds: JURY_SECONDS });
      S.step = 'court';
    } else if (S.step === 'court') {
      if (S.kleros) { S.note = 'Kleros case ' + S.kleros.case + ' is with the jury (stage: ' + S.kleros.stage + ').'; return; }
      const said = court.close(S.caseId);
      const room = said === OPTIONS[0] ? 1 : 2;            // a tie or an empty room is "not proven": the deposit stays
      if (K) { await appealToKleros(room, n); return; }    // the room was the first look; Kleros gives the final answer
      S.ruling = room;
      await call(acct[2], 'rule', [S.keeper, S.ruling]);
      if (!alive(n)) return;
      await settle();
    } else { await reset(); return; }
  } catch (e) { if (alive(n)) S.note = 'That step failed: ' + e.message; console.error(e); }
  finally { if (alive(n)) { S.moving = false; publish(); for (const p of room.people.values()) room.tell(p); } }
}
// What the chain did after the final answer, read back from the chain, not assumed.
async function settle() {
  if (S.ruling === 1) {
    const paid = chatsOf(S.keeper).filter(c => c.state === 'proven');
    for (let i = 0; i < paid.length; i += 40) {                                  // anyone may hand out the shares, 40 at a time; the first call also burns half of the deposit
      const gone = seen(await call(acct[0], 'pay', [S.keeper, i, i + 40]), 'Burned');
      if (gone) S.burned = ethers.formatEther(gone.amount).replace(/(\.\d{3})\d+$/, '$1').replace(/\.0$/, '');
    }
    const got = BigInt(await rpc('eth_getBalance', [paid[0].payTo, 'latest']));
    S.each = ethers.formatEther(got).replace(/(\.\d{3})\d+$/, '$1'); S.paidTo = paid.length;
    for (const c of paid) { c.state = 'paid'; c.paid = S.each; tell(c); }
    feed({ k: 'pay', pid: S.keeper, each: S.each, n: paid.length });
  }
  // The ruling closes the claims. A proof that was still on its way gets no share: say so on that phone, do not leave it waiting.
  for (const c of chatsOf(S.keeper)) if (c.state === 'tripped') { c.state = 'late'; tell(c); }
  S.step = 'ruled';
}

// ---- Kleros as the second look (only with COURT=./kleros-court.mjs). The room's answer is written down and moves no money.
// The losing side appeals: the company if the room said "broke", else the people who were read (their fee is paid by the carrier account).
// From here on this server only watches. The Kleros court program calls the court contract, and that makes Trip pay or not.
async function appealToKleros(roomRuling, n) {
  const who = pname(S.keeper), c = court.get(S.caseId), proven = chatsOf(S.keeper).filter(x => x.state === 'proven').length;
  await K.roomRules(acct[2], S.keeper, roomRuling);
  if (!alive(n)) return;
  const byCompany = roomRuling === 1, by = byCompany ? who : 'The people it read';
  const evidence = S.evidence + ' First look: a room of ' + c.total + ' voted ' + c.tally[0] + ' for "' + OPTIONS[0] + '" and ' + c.tally[1] + ' for "' + OPTIONS[1] + '". ' + by +
    ' appealed. What each answer does: answer 1 takes the deposit of ' + ethers.formatEther(BOND) + ' test ETH from ' + who + ': half is burned, half is split between the ' + proven + ' address' + (proven > 1 ? 'es' : '') +
    ' that proved a tripwire; answer 2 leaves the deposit with ' + who + '. If the jury refuses to decide, the room\'s answer stands.';
  const k = await K.appeal(byCompany ? acct[2 + S.keeper] : acct[0], S.keeper, 'Did ' + who + ' break its promise that nobody keeps your chat?', OPTIONS, evidence);
  if (!alive(n)) return;
  S.kleros = { case: k.id, url: k.url, court: K.court, program: K.address, room: roomRuling, by, stage: 'evidence', ruling: null };
  S.note = 'The room said "' + OPTIONS[roomRuling - 1] + '". ' + by + ' appealed: Kleros case ' + k.id + ' is open.';
  let busy = false;
  const timer = setInterval(async () => {
    if (!alive(n) || S.step !== 'court') return clearInterval(timer);
    if (busy) return; busy = true;
    try {
      const look = await K.look(S.keeper);
      if (!alive(n)) return;
      if (!look.done) { const st = await K.stage(S.kleros.case); if (alive(n) && st !== S.kleros.stage) { S.kleros.stage = st; publish(); } return; }
      clearInterval(timer);
      S.kleros.ruling = look.klerosRuling; S.kleros.stage = 'ruled'; S.ruling = look.finalRuling;
      await settle();
      S.note = 'Kleros case ' + S.kleros.case + ': ' + (look.klerosRuling ? '"' + OPTIONS[look.klerosRuling - 1] + '"' : 'the jury refused to decide, so the room\'s answer stands') +
        '. The Kleros court program itself told the contract.';
      publish(); for (const p of room.people.values()) room.tell(p);
    } catch (e) { console.error('watching the Kleros case failed: ' + e.message); }
    finally { busy = false; }
  }, 500);
}

// What the "under the hood" page shows: the chain of evidence with live numbers, and one caught chat as the chain sees it.
function tech() {
  const all = [...S.chats.values()], hit = all.filter(c => c.trip), tls = all.filter(c => c.tls), x = hit.filter(c => c.claimTx).pop() || hit[hit.length - 1] || null;
  const avg = (list, f) => list.length ? Math.round(100 * list.reduce((a, c) => a + f(c), 0) / list.length) / 100 : null;
  return {
    name: NAME, lane: LANE, show: S.n, step: S.step, rpc: RPC, contract: tripAddr, keeper: hit.length ? pname(S.keeper) : null, ledger: S.ledger,
    roles: { app: acct[1], courier: acct[1], watcher: acct[6], court: K ? K.address || 'Kleros' : acct[2], carrier: acct[0] }, secondLook: K ? K.name : null, kleros: S.kleros,
    counts: { sealed: all.filter(c => c.sealTx).length, delivered: tls.length, answered: all.filter(c => c.answeredAt).length, early: all.filter(c => c.early).length,
              opened: hit.length, proven: all.filter(c => c.claimTx).length, byPhone: all.filter(c => c.proofBy === 'phone').length, paid: S.paidTo },
    zktls: SHARED || notaryKey ? { notary: SHARED ? null : notaryKey, tokens: SHARED && canShowUsage ? all.reduce((a, c) => a + (c.tokens || 0), 0) : null, sec: avg(tls, c => c.tls.sec), bytes: avg(tls, c => c.tls.bytes) } : null,
    proofSec: avg(all.filter(c => c.proofSec), c => c.proofSec), ruling: S.ruling, each: S.each, burned: S.burned,
    // What a judge may want to see of each router: where its chats go, what it pledged, and its own report of what it kept and could read.
    routers: PROVIDERS.map(p => Object.assign({ router: p.name, ai: p.ai.host, pledge: pledgeOf(p), nosy: S.nosy[p.id] || null },
      SHARED ? { tunnelPort: p.port, notaryPort: p.notaryPort, notaryKey: p.notaryKey, notaryUp: p.notaryUp } : { key: p.ai.key })),
    boxed: all.filter(c => c.box).length,
    sample: x ? { who: x.name, company: pname(x.pid), host: PROVIDERS[x.pid - 1].host, ai: PROVIDERS[x.pid - 1].ai.host, box: x.box || null, tag: x.tag, tokens: x.tokens || null, tokensProven: !!(x.tls && canShowUsage && x.tokens), fingerprint: x.secret.fingerprint, lock: x.secret.lock, tripwire: x.secret.tripwire, link: TRAP + BigInt(x.secret.tripwire).toString(36),
                  payTo: x.payTo, afterSec: x.trip.afterSec, by: x.trip.by, delivery: x.tls ? x.tls.hash : null, claimed: !!x.claimTx, chatLetters: Array.from(x.text).length } : null,
  };
}

let resetting = Promise.resolve();
function reset() {
  resetting = resetting.then(async () => {
    newShow(); const n = S.n; publish();
    if (SHARED) await Promise.all(PROVIDERS.filter(p => !p.notaryUp).map(startRouterNotary));   // a notary that stopped comes back with a new key, in time for the new pledge
    if (stopping) return;
    for (const p of room.people.values()) room.tell(p);
    await deploy();                                         // a fresh contract and three fresh deposits for every show
    if (alive(n)) { S.ready = true; publish(); }
  }).catch(e => { console.error('reset failed: ' + e.message); });
  return resetting;
}

// ---------------------------------------------------------------- the room
const ZK_FILES = { 'snarkjs.min.js': 'text/javascript', 'zk.js': 'text/javascript', 'slip.wasm': 'application/wasm', 'slip.zkey': 'application/octet-stream', 'vkey.json': 'application/json' };
const app = {
  init(r) { room = r; court = makeCourt(r); },
  onMessage(r, person, msg, ctx) {
    if (person && msg.t === 'ask') { ask({ id: person.id, name: person.name, person }, msg.text, Number(msg.provider)); return; }
    if (person && msg.t === 'vote') { court.vote(person, msg.id, msg.option); return; }
    if (person && msg.t === 'proof') {
      const chat = S.chats.get(person.id);
      if (chat && msg.proof && Array.isArray(msg.publicSignals)) claim(chat, { proof: msg.proof, publicSignals: msg.publicSignals.map(String), seconds: msg.seconds }, 'phone', S.n);
      return;
    }
    if (person && msg.t === 'proofFail') { const chat = S.chats.get(person.id); if (chat && chat.state === 'tripped') proveHere(chat, S.n); return; }
    if (!ctx.host) return;
    if (msg.t === 'next') next();
    if (msg.t === 'bots' && S.step === 'ask') addBots(6);
    if (msg.t === 'reset') reset();
  },
  // Phones never read the lists of names on the three cards; leaving them out keeps a full room light on weak Wi-Fi.
  phoneView(s) {
    if (!s.trip) return s;
    return Object.assign({}, s, { trip: Object.assign({}, s.trip, { feed: undefined, providers: s.trip.providers.map(p => ({ id: p.id, name: p.name, chats: p.chats, tripped: p.tripped, proven: p.proven, status: p.status })) }) });
  },
  mine(person) {
    const c = S.chats.get(person.id), m = court.mine(person);
    if (!c) { if (S.failed.has(person.id)) m.failed = S.failed.get(person.id); return m; }
    m.chat = { pid: c.pid, text: c.text, answer: c.answer || null, state: c.state, afterSec: c.trip ? c.trip.afterSec : null, proofSec: c.proofSec || null,
               proofBy: c.proofBy || null, paid: c.paid || null, sealTx: short(c.sealTx), claimTx: short(c.claimTx), tls: !!c.tls, early: c.early || 0, box: c.box || null,
               lane: LANE, tokens: c.tokens || null, tokensProven: !!(c.tls && canShowUsage && c.tokens) };
    // Only when its own tripwire has gone off is a phone handed what it needs to make the proof. Before that, not even the asker has the tripwire.
    if (c.state === 'tripped' && !c.busy && c.secret) m.prove = { lines: c.secret.lines, salt: c.secret.salt, tripwire: c.secret.tripwire, nonce: BigInt(c.payTo).toString(), show: S.n };
    return m;
  },
  http(r, req, res, url, h) {
    const p = url.pathname;
    if (req.method === 'GET' && p.startsWith('/t/')) { opened(p.slice(3), req).catch(() => {}); res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); return true; }
    // What a stranger needs to check the case: where the chain is, whose keys to expect, and the delivery proofs of chats whose tripwire went off.
    // (The proof of a quiet chat stays with the app. It shows only the label (and in lane B the bill), but a quiet chat is nobody else's business.)
    if (req.method === 'GET' && p === '/api/case') {
      h.json(res, { name: NAME, lane: LANE, show: S.n, rpc: RPC, contract: tripAddr, fromBlock: tripBlock, trap: TRAP, promise: PROMISE, 
        // The pledge on the chain can be worked out from this. Lane B: keccak256(promise + ' Sent only to ' + ai + '. Receipts signed with ' + notaryKey). Lane A: keccak256(promise + ' Locked for key ' + boxKey).
        companies: PROVIDERS.map(c => Object.assign({ id: c.id, name: c.name, host: c.host, ai: c.ai.host }, SHARED ? { notaryKey: c.notaryKey } : { boxKey: c.ai.key })),
        zktls: SHARED || notaryKey ? { notaryKey: SHARED ? null : notaryKey, ca: '/evidence/ca.der', program: 'zktls/tlsn-src/target/release/trip-zktls' } : null,
        deliveries: [...S.chats.values()].filter(c => c.trip && c.tls).map(c => ({ fingerprint: c.secret.fingerprint, label: c.tag, file: '/evidence/' + c.tls.file })) });
      return true;
    }
    if (req.method === 'GET' && p.startsWith('/evidence/')) {
      const f = p.slice(10), m = /^show-(\d+)\/(\d+)\.tlsproof$/.exec(f);
      const chat = m && Number(m[1]) === S.n ? [...S.chats.values()].find(c => c.trip && c.tls && c.secret.fingerprint === m[2]) : null;
      if (f !== 'ca.der' && !chat) return false;
      fs.readFile(tmp(f), (err, data) => { if (err) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); res.end(data); });
      return true;
    }
    if (req.method === 'GET' && p.startsWith('/zk/')) {
      const f = p.slice(4);
      if (!ZK_FILES[f]) return false;
      fs.readFile(f === 'zk.js' ? path.join(__dirname, 'zk.js') : path.join(__dirname, 'zk', f), (err, data) => {
        if (err) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': ZK_FILES[f], 'Cache-Control': 'public, max-age=3600' }); res.end(data);
      });
      return true;
    }
    if (req.method === 'GET' && p === '/api/tech') { h.json(res, tech()); return true; }
    if (req.method === 'GET' && p === '/api/state') { h.json(res, { trip: r.state.trip, court: r.state.court || null }); return true; }
    if (req.method === 'POST' && p === '/api/host') {           // the same host buttons for scripts and tests
      if (!h.ctx.host) { h.json(res, { error: 'Host only.' }, 403); return true; }
      h.body(req, res, b => {
        const done = b.t === 'next' ? next() : b.t === 'reset' ? reset() : b.t === 'bots' ? addBots(Math.max(1, Math.min(60, Number(b.n) || 6)), Number(b.provider) || undefined) : null;
        Promise.resolve(done).then(() => h.json(res, { ok: true, step: S.step, note: S.note }));
      });
      return true;
    }
    return false;
  },
};

(async () => {
  if (!SHARED && String(process.env.LANE).toLowerCase() === 'shared') console.error('LANE=shared needs the zkTLS program (build it in zktls/, and do not set ZKTLS=0). Going on with LANE=box.');
  await startChain();
  await startCompanies();
  newShow();
  startRoom({ port: PORT, app, publicDir: path.join(__dirname, 'public') });
  await reset();
  console.log(NAME + ' is ready. Big screen: http://127.0.0.1:' + PORT + '/   Local test chain: ' + RPC + '   Contract: ' + tripAddr +
    '   Lane: ' + LANE + '   zkTLS: ' + (SHARED ? 'on (each router signs with its own key' + (canShowUsage ? ', bill shown' : ', this zkTLS program cannot show the bill yet') + ')' : notaryKey ? 'on (notary ' + short(notaryKey) + ')' : ZKTLS ? 'off (the notary did not start)' : 'off'));
})().catch(e => { console.error(e); stopChain(); process.exit(1); });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopChain(); process.exit(0); });
process.on('exit', stopChain);
