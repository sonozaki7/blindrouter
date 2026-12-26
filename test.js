'use strict';
// test.js: plays whole shows with pretend phones over the network and tries to cheat.   Run: node test.js   (about 70 s)
//   first lane B, the shared connection (the normal way): four full shows and the start of a fifth
//   then  lane A, the locked box (LANE=box): the first show again, and the one where a program is stopped in the middle
//   LANE=shared or LANE=box in front of the command plays only that lane.
// For each lane it starts its own copy of Trip on a free port, with its own local test chain, and stops both at the end.
const net = require('net'), path = require('path'), fs = require('fs'), os = require('os');
const { spawn, spawnSync, execSync } = require('child_process');
const { ethers } = require('ethers');
const zk = require('./zk.js');
const I = new ethers.Interface(JSON.parse(fs.readFileSync(path.join(__dirname, 'chain/Trip.json'), 'utf8')).abi);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let B = true, copies = null;                                                     // B: lane B is being played. copies: the folder where routers and AI companies write what they really carried and got (COPIES, see company.js)
let PORT = 0, child = null, out = '', failed = 0, n = 0, contract = null;
const check = (ok, what, extra) => { n++; console.log((ok ? '  ok    ' : '  FAIL  ') + what + (ok || extra === undefined ? '' : '   -> ' + JSON.stringify(extra))); if (!ok) failed++; };
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const web = async (method, p, body) => { const r = await fetch('http://127.0.0.1:' + PORT + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => ({})) }; };
const host = t => web('POST', '/api/host', t);
const state = async () => (await web('GET', '/api/state')).json;
const phone = name => ({ name, key: 'test-phone-' + name + '-' + Math.random().toString(36).slice(2), seen: '' });
async function say(ph, msg) { const r = await web('POST', '/api/msg', { key: ph.key, name: ph.name, msg }); ph.seen += JSON.stringify(r.json); return r.json; }
const me = async ph => ((await say(ph)).you || {}).mine || {};
async function until(fn, ms, what) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) { check(false, 'waited ' + ms + ' ms for: ' + what); return null; } await sleep(60); } }
const rpc = async (method, params) => { const r = await fetch('http://127.0.0.1:' + (PORT + 1), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); return r.json(); };
const read = async (fn, args) => I.decodeFunctionResult(fn, (await rpc('eth_call', [{ to: contract, data: I.encodeFunctionData(fn, args) }, 'latest'])).result);
const wouldAccept = async (fn, args) => !(await rpc('eth_call', [{ to: contract, data: I.encodeFunctionData(fn, args) }, 'latest'])).error;   // a dry run: nothing is written
const balance = async a => BigInt((await rpc('eth_getBalance', [a, 'latest'])).result);
const logs = async name => (await rpc('eth_getLogs', [{ address: contract, fromBlock: '0x0', toBlock: 'latest', topics: [I.getEvent(name).topicHash] }])).result.map(l => I.parseLog(l).args.toObject());
const get = async p => { const r = await fetch('http://127.0.0.1:' + PORT + p); return { status: r.status, bytes: Buffer.from(await r.arrayBuffer()) }; };
const addr = nonce => ethers.getAddress('0x' + BigInt(nonce).toString(16).padStart(40, '0'));

// ---- what really went over the wire, written down by the two programs themselves
const carried = name => { try { return fs.readFileSync(path.join(copies, name + '.carried')).toString('latin1'); } catch (e) { return ''; } };   // every byte that router carried, both directions
const requests = name => { try { return fs.readFileSync(path.join(copies, name + '-AI.requests'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch (e) { return []; } };
const program = what => { try { return execSync('pgrep -f "' + what + '"', { encoding: 'utf8' }).trim().split('\n').filter(Boolean); } catch (e) { return []; } };
const stop = what => { const p = program(what); p.forEach(pid => process.kill(Number(pid))); return p; };
const backAgain = (what, before, ms) => until(async () => { const now = program(what); return now.length && !before.includes(now[0]); }, ms, 'this program to come back: ' + what);
const listening = port => new Promise(res => { const c = net.connect(port, '127.0.0.1'); c.on('connect', () => { c.destroy(); res(true); }); c.on('error', () => res(false)); });
const theCase = async () => JSON.parse((await get('/api/case')).bytes);
// What each router must have pledged on the chain, worked out here from what the show says about it.
const pledgeFor = (cs, c) => ethers.id(cs.promise + (B ? ' Sent only to ' + c.ai + '. Receipts signed with ' + c.notaryKey : ' Locked for key ' + c.boxKey));
const pledgesHold = async cs => Promise.all(cs.companies.map(async c => (await read('providers', [c.id])).pledgeHash === pledgeFor(cs, c)));
const freshShow = async (what, button = 'next') => { await host({ t: button }); await until(async () => { const t = (await state()).trip; return t.step === 'ask' && t.ready && t.asked === 0 && t.contract !== contract; }, 10000, what); contract = (await state()).trip.contract; };

async function play(lane) {
  B = lane === 'shared'; out = '';
  console.log('\n==== ' + (B ? 'Lane B, the shared connection' : 'Lane A, the locked box') + ' ====');
  PORT = await freePort(); copies = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-copies-'));
  child = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: Object.assign({}, process.env, { PORT: String(PORT), CHAIN_PORT: String(PORT + 1), KEEPER: 'Birch', BROWSER: 'Cedar', PHONE_PROOF_MS: '2500', HOST: '127.0.0.1', LANE: lane, COPIES: copies }) });
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  await until(async () => { try { return (await state()).trip.ready; } catch (e) { return false; } }, 20000, 'the server and its test chain to start');
  contract = (await state()).trip.contract;
  check((await state()).trip.lane === lane, 'the show says which lane it plays', (await state()).trip.lane);

  console.log('Show 1: Birch keeps chats, the jury says it broke its promise');
  const ann = phone('Ann'), ben = phone('Ben'), cho = phone('Cho'), dee = phone('Dee');
  await say(ann, { t: 'ask', text: 'My salary is 90k, is that low?', provider: 2 });
  await say(ben, { t: 'ask', text: 'How do I ask for a raise?', provider: 1 });
  await say(cho, { t: 'ask', text: 'Is this lump serious?', provider: 3 });
  await say(dee, { t: 'ask', text: 'Draft a message to my landlord', provider: 2 });
  await until(async () => (await state()).trip.providers.every(p => p.dots.length && p.dots.every(d => d === 'armed')), 8000, 'all four chats to be sealed');
  const t0 = (await state()).trip, zktls = t0.zktls;
  if (zktls) check(zktls.proofs === 4, 'each of the four chats went out with a zkTLS delivery proof (' + (B ? 'the router signed that it reached the AI company behind it' : 'a notary signed that it reached the router\'s own server') + ')', zktls);
  else console.log('  skip  zkTLS is off (the program in zktls/ is not built, or ZKTLS=0): the chats went over plain TLS');
  check(t0.providers[2].early === 1 && t0.providers[2].tripped === 0 && (await me(cho)).chat.state === 'armed', 'Cedar opened the link in Cho\'s chat while it was still answering: noted, and not a broken promise');
  const early = await logs('Early');
  check(early.length === 1 && Number(early[0].provider) === 3 && !('tripwire' in early[0]), 'on the chain that note names only the lock, so the tripwire stays secret and can still catch Cedar later');
  const case0 = JSON.parse((await get('/api/case')).bytes);
  const sealedNow = (await logs('Sealed')).map(e => String(e.fingerprint)), tries = await Promise.all(sealedNow.map(f => get('/evidence/show-' + case0.show + '/' + f + '.tlsproof')));
  check(case0.deliveries.length === 0 && sealedNow.length === 4 && tries.every(r => r.status === 404), 'no delivery proof can be fetched while its tripwire is quiet, even by its real file name (the file names the tripwire)');
  let a = await me(ann);
  check(a.chat && a.chat.state === 'armed' && !!a.chat.answer && /^0x/.test(a.chat.sealTx), 'Ann got an answer and her chat is sealed on the chain', a.chat);
  check(!a.prove && !/tripwire|salt|\/t\//.test(ann.seen), 'before anything trips, nothing Ann receives holds the tripwire (she could not set it off herself)');
  check((await state()).trip.keeper === null, 'nobody is told behind which router chats are kept');
  const usage = B && t0.providers.every(p => p.tokensProven), caseNow = await theCase();
  if (!B) check(typeof a.chat.box === 'string' && a.chat.box.length === 40 && !Buffer.from(a.chat.box, 'base64url').toString('latin1').includes('salary'), 'what the router was handed for Ann\'s chat is a locked box: no word of her chat is in it', a.chat.box);
  const pledged = await pledgesHold(caseNow), keys = new Set(caseNow.companies.map(c => B ? c.notaryKey : c.boxKey));
  check(pledged.length === 3 && pledged.every(Boolean) && keys.size === 3 && !keys.has(undefined), B ? 'each router pledged on the chain which AI company its chats go to and the key it signs its receipts with: three routers, three different keys'
    : 'the key each router\'s chats are locked for is part of what that router pledged on the chain (a router cannot swap in a key of its own)', pledged);
  const ports = await Promise.all([5, 9, 10, 11].map(d => listening(PORT + d)));
  if (zktls) check(B ? !ports[0] && ports[1] && ports[2] && ports[3] : ports[0] && !ports[1] && !ports[2] && !ports[3], B ? 'each router runs its own notary, and there is no shared one' : 'one shared notary, and none of lane B\'s programs run', ports);
  if (B) {
    const got = requests('Birch').find(r => r.body.includes('salary')), q = got ? JSON.parse(got.body) : {}, back = got ? JSON.parse(got.answer) : {};
    const usual = ['host', 'accept-encoding', 'connection', 'content-type', 'content-length'];
    check(got && got.method === 'POST' && got.url === '/v1/chat' && Object.keys(got.headers).every(h => usual.includes(h)) && Object.keys(q).sort().join() === 'messages,model,user' && q.model === 'birch-1' && /^trip-[0-9a-z]+$/.test(q.user) &&
      q.messages.length === 1 && q.messages[0].role === 'user' && q.messages[0].content.startsWith('My salary is 90k, is that low?\n\nSource: http'), 'the AI company got an ordinary request: the usual fields and headers, no box, nothing special', got && [got.headers, Object.keys(q)]);
    check(a.chat.answer === back.answer && a.chat.box === null && a.chat.lane === 'shared', 'the answer on Ann\'s phone is word for word what the AI company wrote', [a.chat.answer, back.answer]);
    const link = q.messages[0].content.split('Source: ')[1], wire = carried('Birch');
    check(wire.length > 2000 && wire.includes('birch-ai.test'), 'control: the test has every byte the router Birch carried (' + wire.length + '), and its search does find the server name in them', wire.length);
    check(!/salary|90k|landlord/.test(wire) && !wire.includes(link) && !wire.includes(link.split('/t/')[1]) && !wire.includes('/t/') && !wire.includes(q.user) && !wire.includes(back.answer.slice(0, 12)), 'the same search finds no word of a chat, no tripwire link, no label and no answer in them');
    if (usage) check(a.chat.tokensProven && a.chat.tokens === back.usage.total_tokens && t0.providers[1].tokens === requests('Birch').reduce((x, r) => x + JSON.parse(r.answer).usage.total_tokens, 0), 'the bill: the tokens the receipts show for Birch are exactly what the AI company counted, Ann\'s ' + a.chat.tokens + ' among them', [a.chat.tokens, back.usage, t0.providers[1].tokens]);
    else console.log('  skip  this zkTLS program cannot show the bill (no --show-answer): tokens are only counted by the app, and marked as not proven');
  }
  const g = await fetch('http://127.0.0.1:' + PORT + '/t/guess123');
  check(g.status === 404 && (await state()).trip.providers.every(p => p.tripped === 0), 'a guessed tripwire address does nothing');
  check((await web('POST', '/api/msg', { key: ann.key, name: 'Ann', msg: { t: 'next' } })).status === 200 && (await state()).trip.step === 'ask', 'a phone cannot press the host buttons');

  await host({ t: 'next' });
  a = await until(async () => { const m = await me(ann); return m.prove ? m : null; }, 10000, 'Ann\'s tripwire to be opened by Birch\'s crawler');
  const s1 = (await state()).trip;
  check(s1.step === 'night' && s1.keeper === 2, 'the night step names Birch only after a tripwire went off', s1.keeper);
  const nosy = await until(async () => { const t = (await state()).trip.nosy; return t && t.routers === 3 ? t : null; }, 5000, 'the three routers to report what they kept');
  check(nosy && nosy.kept >= 4 && nosy.words === 0 && nosy.links === 0 && nosy.sample.length === 40, 'all three routers kept a copy of everything they carried and searched it: ' + (nosy && nosy.kept) + (B ? ' connections, ' + nosy.bytes + ' bytes' : ' locked boxes') + ', 0 readable words, 0 links', nosy);
  if (B) check(nosy && nosy.sees.slice().sort().join() === 'alder-ai.test,birch-ai.test,cedar-ai.test' && nosy.bytes === ['Alder', 'Birch', 'Cedar'].reduce((x, r) => x + carried(r).length, 0), 'all the routers could see in clear is which AI company they connected to, and their count of bytes is the real one', nosy);
  check(s1.providers[0].tripped === 0 && s1.providers[2].tripped === 0, 'the two honest companies trip nothing');
  check((await me(ben)).chat.state === 'armed' && !(await me(ben)).prove, 'Ben (asked Alder) stays quiet and is handed no proof material');
  check(!(await me(cho)).prove && (await me(cho)).chat.state === 'armed', 'Cho is handed no proof material: a link opened while answering can never be claimed');
  const P = a.prove, honest = { lines: P.lines, salt: P.salt, index: 2, threshold: P.tripwire, nonce: P.nonce, mode: 1 };
  const F = await zk.fingerprint(P.lines, P.salt);
  const good = await zk.prove(honest);
  const args = (b, payTo) => { const [x, y, z] = zk.solidityArgs(b); return [F, P.tripwire, payTo, x, y, z]; };
  const hits = await logs('Tripped');
  check(hits.some(h => String(h.tripwire) === P.tripwire) && hits.every(h => Number(h.provider) === 2), 'on the chain: the watcher reported Ann\'s tripwire, and only tripwires sent to Birch');
  const sealA = (await read('seals', [F])).toObject();
  check(Number(sealA.breachAt) > Number(sealA.answeredAt) && Number(sealA.at) <= Number(sealA.answeredAt), 'on the chain, in order: sealed, answered, then opened (by the chain\'s own clock)', [sealA.at, sealA.answeredAt, sealA.breachAt].map(Number));
  const thief = '0x00000000000000000000000000000000000000aa';
  check(await wouldAccept('claim', args(good, addr(P.nonce))), 'the contract would accept Ann\'s honest proof (dry run)');
  check(!(await wouldAccept('claim', args(good, thief))), 'the contract refuses the same proof with another payout address (a copied proof is useless)');
  check(!(await wouldAccept('claim', [F, String(BigInt(P.tripwire) + 1n), addr(P.nonce)].concat(args(good, thief).slice(3)))), 'the contract refuses a proof about a different tripwire');
  let lied = false; try { await zk.prove(Object.assign({}, honest, { threshold: String(BigInt(P.tripwire) + 1n) })); } catch (e) { lied = true; }
  check(lied, 'no proof can be made for a tripwire that was not in the chat');
  await say(ben, { t: 'proof', proof: good.proof, publicSignals: good.publicSignals, seconds: 1 });
  await say(ann, { t: 'proof', proof: good.proof, publicSignals: ['1', '2', '3', '4', '1'], seconds: 1 });
  await sleep(400);
  check((await me(ben)).chat.state === 'armed' && (await me(ann)).chat.state === 'tripped', 'the server ignores Ann\'s proof sent by Ben, and a proof with changed numbers');
  await say(ann, { t: 'proof', proof: good.proof, publicSignals: good.publicSignals, seconds: good.seconds });
  a = await until(async () => { const m = await me(ann); return m.chat.state === 'proven' ? m : null; }, 5000, 'Ann\'s proof to be accepted');
  check(a && a.chat.proofBy === 'phone' && /^0x/.test(a.chat.claimTx), 'Ann\'s own proof was accepted by the contract', a && a.chat);
  check(!(await wouldAccept('claim', args(good, addr(P.nonce)))), 'the same tripwire cannot be claimed twice');
  const d = await until(async () => { const m = await me(dee); return m.chat.state === 'proven' ? m : null; }, 9000, 'the server to make the proof for Dee, whose phone sent none');
  check(d && d.chat.proofBy === 'server', 'a phone that sends no proof is covered by the server after a short wait');

  if (zktls) {
    const cs = await theCase(), mine = cs.deliveries.find(d => d.fingerprint === F);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-test-')), file = (await get(mine ? mine.file : '/none')).bytes;
    fs.writeFileSync(path.join(dir, 'p'), file); fs.writeFileSync(path.join(dir, 'ca'), (await get(cs.zktls.ca)).bytes);
    const label = mine ? mine.label : '', end = B ? '-ai.test' : '-router.test', key = B ? cs.companies[1].notaryKey : cs.zktls.notaryKey;   // the label is all the proof file shows of the text that was sent
    const verify = (hostName, l, k) => spawnSync(path.join(__dirname, cs.zktls.program), ['verify', '--proof', path.join(dir, 'p'), '--ca', path.join(dir, 'ca'), '--notary-key', k || key, '--host', hostName, '--link', l], { encoding: 'utf8' });
    check(cs.deliveries.length === 2 && ethers.keccak256(file) === sealA.delivery, 'after the tripwire went off, its delivery proof is public, and it is the file whose fingerprint went on the chain when Birch answered');
    const v = verify('birch' + end, label);
    check(v.status === 0 && /PROOF HOLDS/.test(v.stdout), B ? 'zkTLS: Birch itself signed that Ann\'s chat, with this label, was delivered to the server holding the certificate of birch-ai.test' : 'zkTLS: a notary signed that Ann\'s locked box, with this label, was delivered to the server holding the certificate of birch-router.test', v.stderr);
    check(verify('alder' + end, label).status !== 0 && verify('birch' + end, label.slice(0, -1) + (label.slice(-1) === '0' ? '1' : '0')).status !== 0, 'zkTLS: the same file is refused for another ' + (B ? 'AI company' : 'router') + ' and for another label');
    if (B) check([0, 2].every(i => verify('birch-ai.test', label, cs.companies[i].notaryKey).status !== 0), 'zkTLS: the same file is refused with the key of Alder or Cedar: only Birch can have signed it');
    check(!/salary|90k|low/.test(file.toString('latin1')) && !/salary|90k/.test(v.stdout), 'zkTLS: neither the proof file nor what it shows holds a word of Ann\'s chat');
    if (usage) {
      const bill = /^ *answer: +"usage":(\{.*\})\s*$/m.exec(v.stdout), sent = requests('Birch').find(r => r.body.includes('salary'));
      check(bill && JSON.parse(bill[1]).total_tokens === JSON.parse(sent.answer).usage.total_tokens && !v.stdout.includes(JSON.parse(sent.answer).answer.slice(0, 12)), 'zkTLS: of the answer the file shows only the bill, "usage":' + (bill && bill[1]) + ', the number the AI company really sent, and not a word of the answer', v.stdout.slice(0, 400));
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  await host({ t: 'next' });
  const c = (await state()).court;
  check((await state()).trip.step === 'court' && c && c.open && /Did Birch break its promise/.test(c.question), 'the case is open and the jury is asked about Birch');
  check(!/salary|90k|landlord/.test(JSON.stringify(c)), 'what the jury reads holds no words from any chat');
  await say(ann, { t: 'vote', id: c.id, option: 0 }); await say(ben, { t: 'vote', id: c.id, option: 0 }); await say(cho, { t: 'vote', id: c.id, option: 1 });
  await host({ t: 'next' });
  const s2 = (await state()).trip;
  check(s2.step === 'ruled' && s2.ruling === 1 && s2.each === '0.25' && s2.burned === '0.5' && s2.paidTo === 2, 'ruling: Birch broke its promise: half of its deposit is split, 0.25 test ETH each to 2 people, and half is burned', s2);
  check(await balance(addr(P.nonce)) === ethers.parseEther('0.25'), 'on the chain, Ann\'s address really holds 0.25 test ETH');
  check(await balance(contract) === ethers.parseEther('2') && (await logs('Burned')).length === 1 && (await logs('Burned'))[0].amount === ethers.parseEther('0.5'), 'on the chain, the other half was burned once, and the contract holds only the two honest deposits');
  check((await read('providers', [2])).bond === 0n && (await read('providers', [1])).bond === ethers.parseEther('1'), 'on the chain, Birch\'s deposit is 0 and Alder\'s is still 1');
  check((await me(ann)).chat.paid === '0.25' && (await me(ben)).chat.state === 'armed', 'Ann\'s phone shows the payout, Ben\'s shows a quiet tripwire');

  if (B) {
  console.log('Show 2: the jury is not convinced (nobody votes)');
  await freshShow('a fresh show with a fresh contract');
  check(!(await me(ann)).chat, 'the phones start clean in the new show');
  await host({ t: 'next' });                                                     // nobody asked: two pretend phones are sent to the keeper
  await until(async () => (await state()).trip.providers[1].proven === 2, 12000, 'two pretend phones to be caught and proven');
  await host({ t: 'next' }); await host({ t: 'next' });
  const s3 = (await state()).trip;
  check(s3.step === 'ruled' && s3.ruling === 2 && s3.each === null, 'no votes means not proven: no payout', s3);
  check((await read('providers', [2])).bond === ethers.parseEther('1'), 'on the chain, Birch keeps its deposit');
  }

  console.log('Show 3: the program of an AI company is stopped mid-show, and Space is pressed while a chat is still on its way');
  await freshShow('another show with a fresh contract');
  const eve = phone('Eve'), fox = phone('Fox');
  await say(eve, { t: 'ask', text: 'Asked before the program stopped', provider: 2 });
  await until(async () => ((await me(eve)).chat || {}).state === 'armed', 8000, 'Eve\'s chat to be sealed');
  const gone = 'company.js Birch-AI ' + (PORT + 7);
  await backAgain(gone, stop(gone), 8000);                                       // the program of the AI company behind Birch dies; the server starts it again
  await sleep(600);
  await say(fox, { t: 'ask', text: 'Asked one moment before night', provider: 2 });
  await host({ t: 'next' });                                                     // pressed at once: Fox's chat is still being sealed
  check((await state()).trip.step === 'night' && ((await me(fox)).chat || {}).state !== 'sending', 'Space pressed while a chat was still on its way: night waited until that chat was sealed and answered');
  await until(async () => (await state()).trip.providers[1].proven === 2, 20000, 'both chats to be caught and proven');
  check(((await me(eve)).chat || {}).state === 'proven', 'the AI company\'s program that was stopped and started again still opens the links it had kept' + (B ? '' : ', and still holds the key the router pledged') + ': Eve\'s chat is caught');
  check(((await me(fox)).chat || {}).state === 'proven', 'the chat that was still on its way when Space was pressed is caught too');

  const cheat = /claim refused for Ann: not a valid proof for this chat\n?/g;
  check(!/failed|refused|Error/.test(out.replace(cheat, '')), 'the server printed no error (apart from the cheat it refused)', out.slice(-600));

  if (B) {
    console.log('Show 4: a router\'s notary is stopped, another router\'s tunnel is stopped, and people go on asking');
    await freshShow('a fourth show', 'reset');
    const old = (await theCase()).companies[0].notaryKey, notary = 'trip-zktls notary --listen 127.0.0.1:' + (PORT + 9) + ' ';
    check(stop(notary).length === 1, 'the notary of Alder is stopped');
    await until(async () => (await state()).trip.zktls.up === false, 3000, 'the show to notice');
    const gil = phone('Gil'), hal = phone('Hal'), size = carried('Alder').length;
    await say(gil, { t: 'ask', text: 'Asked while the notary was gone', provider: 1 });
    await until(async () => ((await me(gil)).chat || {}).state === 'armed', 8000, 'Gil\'s chat to go through without a notary');
    const g4 = (await me(gil)).chat || {}, wire = carried('Alder').slice(size), sealG = (await logs('Sealed')).find(e => Number(e.provider) === 1);
    check(g4.answer && !g4.tls && !g4.tokensProven && String((await read('seals', [sealG.fingerprint])).delivery) === ethers.ZeroHash, 'Gil\'s chat still got its answer, and it is marked as having no receipt, on the phone and on the chain', g4);
    check(wire.length > 1000 && wire.includes('alder-ai.test') && !/Asked while|notary was/.test(wire) && !wire.includes('/t/') && requests('Alder').some(r => r.body.includes('Asked while')), 'it went through Alder\'s tunnel (' + wire.length + ' bytes), the AI company could read it, and Alder still could not', wire.length);
    const pipe = 'company.js Cedar ' + (PORT + 4), was = stop(pipe);
    check(was.length === 1, 'the tunnel of Cedar is stopped');
    await say(hal, { t: 'ask', text: 'Asked while the tunnel was down', provider: 3 });
    await until(async () => ((await me(hal)).chat || {}).state === 'armed', 12000, 'Hal\'s chat to go through on the second try');
    check(/through Cedar failed once/.test(out) && ((await me(hal)).chat || {}).tls === true, 'the tunnel came back by itself, and Hal\'s chat went through on the second try, with a receipt', (await me(hal)).chat);
    await host({ t: 'next' });
    const n4 = await until(async () => { const x = (await state()).trip.nosy; return x && x.routers === 3 ? x : null; }, 8000, 'the routers to report again');
    check(n4 && n4.words === 0 && n4.links === 0 && n4.kept >= 3, 'at night all three routers search what they kept, with and without a notary: 0 words, 0 links', n4);

    console.log('Show 5: the stopped notary is back with a new key');
    await freshShow('a fifth show', 'reset');
    const cs = await theCase(), ida = phone('Ida');
    check(cs.companies[0].notaryKey !== old && (await pledgesHold(cs)).every(Boolean), 'Alder\'s notary has a new key, and Alder pledged that new key for the new show');
    await say(ida, { t: 'ask', text: 'Is the receipt back?', provider: 1 });
    await until(async () => ((await me(ida)).chat || {}).state === 'armed', 8000, 'Ida\'s chat');
    check(((await me(ida)).chat || {}).tls === true, 'chats through Alder have a receipt again');
    console.log('And the AI company behind Alder is down at the moment somebody asks');
    const aiGone = 'company.js Alder-AI ' + (PORT + 6), jo = phone('Jo'), wasAi = stop(aiGone);
    await say(jo, { t: 'ask', text: 'Asked while the AI was down', provider: 1 });
    await until(async () => ((await me(jo)).chat || {}).state === 'armed', 12000, 'Jo\'s chat to go through on the second try');
    check(wasAi.length === 1 && /through Alder failed once/.test(out) && !!((await me(jo)).chat || {}).answer, 'the AI company came back by itself, and Jo\'s chat went through on the second try', (await me(jo)).chat);
  }
  await stopShow();
}
async function stopShow() {
  if (child) { const c = child; child = null; await new Promise(res => { c.once('exit', res); c.kill(); setTimeout(res, 4000); }); }
  if (copies) { fs.rmSync(copies, { recursive: true, force: true }); copies = null; }
}

(async () => {
  const built = process.env.ZKTLS !== '0' && fs.existsSync(path.join(__dirname, 'zktls/tlsn-src/target/release/trip-zktls'));
  const lanes = ['shared', 'box'].includes(process.env.LANE) ? [process.env.LANE] : ['shared', 'box'];
  for (const lane of lanes) { if (lane === 'shared' && !built) console.log('  skip  lane B: the zkTLS program in zktls/ is not built, or ZKTLS=0'); else await play(lane); }
  console.log(failed ? '\nFAILED: ' + failed + ' of ' + n + ' checks' : '\nALL ' + n + ' CHECKS PASSED');
})().catch(e => { console.error('FAIL', e); failed++; }).finally(async () => {
  await stopShow();
  await zk.close(); process.exit(failed ? 1 : 0);
});
