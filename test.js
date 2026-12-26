'use strict';
// test.js: plays whole shows with pretend phones over the network and tries to cheat.   Run: node test.js   (about 1 minute)
//   Shows 1 to 5 with receipts (zkTLS), then one show with the receipts switched off (ZKTLS=0).
// It starts its own copy of the show on a free block of ports, with its own local test chain, and stops both at the end. Nothing leaves this laptop.
const net = require('net'), path = require('path'), fs = require('fs'), os = require('os');
const { spawn, spawnSync, execFileSync } = require('child_process');
const { ethers } = require('ethers');
const I = new ethers.Interface(JSON.parse(fs.readFileSync(path.join(__dirname, 'chain/Meter.json'), 'utf8')).abi);
const BIN = path.join(__dirname, 'zktls/tlsn-src/target/release/trip-zktls');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let PORT = 0, child = null, out = '', failed = 0, n = 0, contract = null, acct = [], copies = null;   // copies: the folder where routers and AI companies write what they really carried and got (COPIES, see company.js)
const check = (ok, what, extra) => { n++; console.log((ok ? '  ok    ' : '  FAIL  ') + what + (ok || extra === undefined ? '' : '   -> ' + JSON.stringify(extra, (k, v) => typeof v === 'bigint' ? String(v) : v))); if (!ok) failed++; };
const isFree = p => new Promise(r => { const s = net.createServer(); s.once('error', () => r(false)); s.listen(p, '127.0.0.1', () => s.close(() => r(true))); });
const freePort = async () => { for (const b of [41520, 41540, 41560]) { let ok = true; for (let i = 0; i < 12 && ok; i++) ok = await isFree(b + i); if (ok) return b; } throw new Error('no free block of 12 ports'); };   // a show needs 12 ports in a row
const web = async (method, p, body) => { const r = await fetch('http://127.0.0.1:' + PORT + p, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => ({})) }; };
const host = t => web('POST', '/api/host', t);
const state = async () => (await web('GET', '/api/state')).json;
const trip = async () => (await state()).trip;
const phone = name => ({ name, key: 'test-phone-' + name + '-' + Math.random().toString(36).slice(2) });
async function say(ph, msg) { return (await web('POST', '/api/msg', { key: ph.key, name: ph.name, msg })).json; }
const me = async ph => ((await say(ph)).you || {}).mine || {};
const chat = async ph => (await me(ph)).chat || {};
async function until(fn, ms, what) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) { check(false, 'waited ' + ms + ' ms for: ' + what); return null; } await sleep(60); } }
const turns = (ph, st, ms, what) => until(async () => { const c = await chat(ph); return c.state === st ? c : null; }, ms, what || ph.name + '\'s phone to show "' + st + '"').then(c => c || {});
const rpc = async (method, params) => { const r = await fetch('http://127.0.0.1:' + (PORT + 1), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: params || [] }) }); return r.json(); };
const read = async (fn, args) => I.decodeFunctionResult(fn, (await rpc('eth_call', [{ to: contract, data: I.encodeFunctionData(fn, args) }, 'latest'])).result);
const allows = async (from, fn, args) => !(await rpc('eth_call', [{ from, to: contract, data: I.encodeFunctionData(fn, args) }, 'latest'])).error;   // a dry run: nothing is written
const send = async (from, fn, args) => { const r = await rpc('eth_sendTransaction', [{ from, to: contract, data: I.encodeFunctionData(fn, args) }]); return !r.error; };
const balance = async a => BigInt((await rpc('eth_getBalance', [a, 'latest'])).result);
const logs = async name => (await rpc('eth_getLogs', [{ address: contract, fromBlock: '0x0', toBlock: 'latest', topics: [I.getEvent(name).topicHash] }])).result.map(l => I.parseLog(l).args.toObject());
const get = async p => { const r = await fetch('http://127.0.0.1:' + PORT + p); return { status: r.status, bytes: Buffer.from(await r.arrayBuffer()) }; };
const theCase = async () => JSON.parse((await get('/api/case')).bytes);
const ETH = ethers.parseEther, PRICE = ETH('0.000001'), HOLD = ETH('0.001');
const tab = async label => (await read('tabs', [ethers.id(label)])).toObject();

// ---- what really went over the wire, written down by the programs themselves
const carried = name => { try { return fs.readFileSync(path.join(copies, name + '.carried')).toString('latin1'); } catch (e) { return ''; } };   // every byte that router carried, both directions
const requests = name => { try { return fs.readFileSync(path.join(copies, name + '-AI.requests'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch (e) { return []; } };
const program = what => { try { return execFileSync('pgrep', ['-f', what], { encoding: 'utf8' }).trim().split('\n').filter(Boolean); } catch (e) { return []; } };
const stop = what => { const p = program(what); p.forEach(pid => process.kill(Number(pid))); return p; };
const pledgesHold = async cs => (await Promise.all(cs.routers.map(async c => (await read('providers', [c.id])).pledgeHash === ethers.id(cs.promise + ' Sent only to ' + c.host + '. Receipts signed with ' + c.notaryKey)))).every(Boolean);
const freshShow = async (what, button = 'reset') => { await host({ t: button }); await until(async () => { const t = await trip(); return t.step === 'ask' && t.ready && t.asked === 0 && t.contract !== contract; }, 10000, what); contract = (await trip()).contract; };
const billsIn = () => until(async () => { const t = await trip(); return t.step === 'bills' && !t.billing ? t : null; }, 15000, 'all the bills to come in');

// Every coin in the contract, counted from its own books: deposits + people's free money + money held in tabs. It must be exactly what the contract holds.
async function moneyAddsUp(what) {
  let books = 0n; const people = new Set();
  for (const id of [1, 2, 3]) books += (await read('providers', [id])).bond;
  for (const o of await logs('Opened')) { people.add(o.person); const t = (await read('tabs', [o.chat])).toObject(); if ([1, 2, 3].includes(Number(t.state))) books += t.held; }   // 1 open, 2 billed, 3 objected
  for (const a of [...people, ...acct.slice(0, 6)]) books += (await read('balance', [a]))[0];
  const holds = await balance(contract);
  check(books === holds, 'the money adds up ' + what + ': the contract holds ' + ethers.formatEther(holds) + ' test ETH, exactly what its books say', [books, holds]);
}
async function start(env) {
  out = ''; PORT = await freePort(); copies = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-copies-'));
  const full = Object.assign({}, process.env, { PORT: String(PORT), CHAIN_PORT: String(PORT + 1), CHEAT: 'Birch', HOST: '127.0.0.1', COPIES: copies, COURT: '', REAL: '', OBJECT_SECONDS: '2', JURY_SECONDS: '' }, env);
  delete full.DEEPSEEK_API_KEY;                                                  // no test ever talks to the real AI company
  child = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: full });
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  await until(async () => { try { return (await trip()).ready; } catch (e) { return false; } }, 25000, 'the server and its test chain to start');
  contract = (await trip()).contract; acct = (await rpc('eth_accounts')).result;
}
async function stopShow() {
  if (child) { const c = child; child = null; await new Promise(res => { c.once('exit', res); c.kill(); setTimeout(res, 4000); }); }
  if (copies) { fs.rmSync(copies, { recursive: true, force: true }); copies = null; }
}

async function withReceipts() {
  await start({ REAL: 'Alder' });                                                // asked for the real AI, but there is no account key
  check(/REAL AI IS OFF: DEEPSEEK_API_KEY is not set/.test(out) && (await trip()).providers.every(p => !p.real), 'REAL without an account key: the console says so, and that router uses its pretend AI company');
  console.log('Show 1: Birch pads its bills, the jury says it overcharged');
  const ann = phone('Ann'), ben = phone('Ben'), cho = phone('Cho'), dee = phone('Dee');
  await say(ann, { t: 'ask', text: 'My salary is 90k, is that low?', provider: 2 });
  await say(ben, { t: 'ask', text: 'How do I ask for a raise?', provider: 1 });
  await say(cho, { t: 'ask', text: 'Is this lump serious?', provider: 3 });
  await say(dee, { t: 'ask', text: 'Draft a message to my landlord', provider: 2 });
  for (const p of [ann, ben, cho, dee]) await turns(p, 'answered', 10000);
  const a = await chat(ann), t1 = await trip(), cs = await theCase();
  check(t1.receipts === 4 && t1.tabs === 4 && t1.tokens > 0, 'four chats, four receipts, and money held for each of them', [t1.receipts, t1.tabs]);
  check(t1.cheater === null && !/cheat/.test(JSON.stringify(await say(ann)).replace('"cheater":null', '')), 'nobody is told who pads its bills');
  const keys = new Set(cs.routers.map(r => r.notaryKey));
  check(await pledgesHold(cs) && keys.size === 3, 'each router pledged on the chain which AI company its chats go to and the key it signs its receipts with: three routers, three different keys');

  const got = requests('Birch').find(r => r.body.includes('salary')) || { headers: {}, body: '{}', answer: '{}' }, q = JSON.parse(got.body), back = JSON.parse(got.answer);
  const usual = ['host', 'accept-encoding', 'connection', 'content-type', 'content-length'];
  check(got.method === 'POST' && got.url === '/chat/completions' && Object.keys(got.headers).every(h => usual.includes(h)) && Object.keys(q).sort().join() === 'messages,model,user' && q.user === a.label &&
    q.messages.length === 1 && q.messages[0].content === 'My salary is 90k, is that low?', 'the AI company got an ordinary request with exactly what Ann typed: the usual fields and headers, nothing added', [got.headers, q]);
  check(a.answer === back.choices[0].message.content && a.tokens === back.usage.total_tokens, 'Ann\'s phone shows the AI company\'s answer word for word, and the tokens on her receipt are what the AI company counted', [a.answer, a.tokens, back]);
  const wire = carried('Birch');
  check(wire.length > 2000 && wire.includes('birch-ai.test'), 'control: the test has every byte the router Birch carried (' + wire.length + '), and its search does find the server name in them');
  check(!/salary|90k|landlord|messages|total_tokens/.test(wire) && !wire.includes(q.user) && !wire.includes(back.choices[0].message.content.slice(0, 12)), 'the same search finds no word of a chat, no label, no answer and no token count in them');

  const T = await tab(a.label), hash1 = ethers.id('some file');
  check(Number(T.state) === 1 && T.held === HOLD && Number(T.provider) === 2 && a.held === '0.001', 'on the chain: 0.001 test ETH is held for Ann\'s chat, for Birch, and not billed yet', T);
  check(await allows(acct[4], 'bill', [ethers.id(a.label), a.tokens, hash1]), 'the contract would take a bill from Birch for Ann\'s chat (dry run)');
  check(!await allows(acct[4], 'bill', [ethers.id('trip-nobodyaskedthis'), 20, hash1]), 'but not for a chat nobody held money for: a router cannot invent chats');
  check(!await allows(acct[4], 'bill', [ethers.id(a.label), a.tokens, ethers.ZeroHash]), 'not without a receipt');
  check(!await allows(acct[4], 'bill', [ethers.id(a.label), 1001, hash1]) && await allows(acct[4], 'bill', [ethers.id(a.label), 1000, hash1]), 'not above the money held for it');
  check(!await allows(acct[3], 'bill', [ethers.id(a.label), 20, hash1]) && !await allows(acct[1], 'bill', [ethers.id(a.label), 20, hash1]), 'and not from another router or from the app');
  check(cs.chats.length === 0 && (await get('/evidence/show-' + cs.show + '/' + a.label + '.receipt')).status === 404, 'before the bill, Ann\'s receipt is not public');
  check((await say(ann, { t: 'next' })) && (await trip()).step === 'ask', 'a phone cannot press the host buttons');
  await say(ann, { t: 'ask', text: 'A second question', provider: 1 });
  check((await trip()).asked === 4, 'a second question from the same phone is ignored');

  await host({ t: 'next' });
  const t2 = await billsIn();
  const nosy = await until(async () => { const x = (await trip()).nosy; return x && x.routers === 3 ? x : null; }, 5000, 'the three routers to report what they kept');
  check(nosy && nosy.kept >= 4 && nosy.words === 0 && nosy.bytes === ['Alder', 'Birch', 'Cedar'].reduce((x, r) => x + carried(r).length, 0), 'all three routers kept a copy of everything they carried and searched it: ' + (nosy && nosy.kept) + ' connections, ' + (nosy && nosy.bytes) + ' bytes, 0 readable words', nosy);
  check(nosy && nosy.sees.slice().sort().join() === 'alder-ai.test,birch-ai.test,cedar-ai.test', 'all they could see in clear is which AI company they connected to', nosy && nosy.sees);
  check(t2.cheater === 2 && t2.providers[1].objected === 2 && t2.providers[0].objected + t2.providers[2].objected === 0, 'both chats through Birch were objected to, and none of the honest routers\'', t2.providers.map(p => p.objected));
  const a2 = await chat(ann);
  check(a2.state === 'objected' && a2.billed === a.tokens * 10 && a2.tokens === a.tokens, 'Ann\'s app found it by itself: billed ' + a2.billed + ' tokens, the receipt shows ' + a2.tokens, a2);

  const cs2 = await theCase(), mine = cs2.chats.find(c => c.chat === a.label) || {}, TB = await tab(a.label);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trip-test-')), file = (await get(mine.file || '/none')).bytes;
  fs.writeFileSync(path.join(dir, 'p'), file); fs.writeFileSync(path.join(dir, 'ca'), (await get(cs2.routers[1].ca)).bytes);
  const verify = (name, label, key) => spawnSync(BIN, ['verify', '--proof', path.join(dir, 'p'), '--ca', path.join(dir, 'ca'), '--notary-key', key, '--host', name, '--link', label], { encoding: 'utf8' });
  const birch = cs2.routers[1].notaryKey, v = verify('birch-ai.test', a.label, birch), shown = /^ *answer: +"usage":(\{.*\})\s*$/m.exec(v.stdout);
  check(cs2.chats.length === 4 && ethers.keccak256(file) === TB.receipt, 'after the bills every receipt is public, and Ann\'s is the very file whose fingerprint Birch put into its bill');
  check(v.status === 0 && /PROOF HOLDS/.test(v.stdout) && shown && JSON.parse(shown[1]).total_tokens === a.tokens, 'the open checker: Birch itself signed that this chat went to birch-ai.test and used ' + a.tokens + ' tokens', v.stderr);
  check(verify('alder-ai.test', a.label, birch).status !== 0, 'the same receipt is refused for another AI company');
  check(verify('birch-ai.test', a.label.slice(0, -1) + (a.label.slice(-1) === '0' ? '1' : '0'), birch).status !== 0, 'and for another label');
  check([0, 2].every(i => verify('birch-ai.test', a.label, cs2.routers[i].notaryKey).status !== 0), 'and with the key of Alder or Cedar: only Birch can have signed it');
  check(!/salary|90k|is that low/.test(file.toString('latin1') + v.stdout) && !v.stdout.includes(a.answer.slice(0, 12)) && !file.toString('latin1').includes(a.answer.slice(0, 12)), 'neither the receipt nor what it shows holds a word of the chat or of the answer');
  fs.rmSync(dir, { recursive: true, force: true });

  const b = await turns(ben, 'paid', 8000), c = await turns(cho, 'paid', 8000), t3 = await until(async () => { const t = await trip(); return t.tabs === 2 ? t : null; }, 5000, 'the two fair bills to be paid');
  check(b.billed === b.tokens && c.billed === c.tokens, 'the honest routers billed exactly what their receipts show', [b, c]);
  const col = await logs('Collected');
  check(col.length === 2 && [[1, b], [3, c]].every(([id, x]) => col.some(e => Number(e.provider) === id && e.toRouter === BigInt(x.tokens) * PRICE && e.back === HOLD - e.toRouter)), 'on the chain: each was paid exactly its proven tokens, and the rest of the held money went back to the person', col);
  check(t3 && t3.providers[0].paid === ethers.formatEther(BigInt(b.tokens) * PRICE) && t3.paidTokens === b.tokens + c.tokens, 'the big screen shows the same');
  check(!await allows(acct[4], 'bill', [ethers.id(a.label), a.tokens, TB.receipt]) && !await allows(acct[0], 'collect', [ethers.id(a.label)]), 'an objected chat can be neither billed again nor collected before the court has ruled');
  check(!await allows(acct[1], 'object', [ethers.id(b.label)]), 'a bill that is paid cannot be objected to any more');
  await moneyAddsUp('before the court');

  await host({ t: 'next' });
  const j = (await state()).court || {};
  check((await trip()).step === 'court' && j.open && j.question === 'Did Birch bill more than its own receipts show?' && j.options.join() === 'Overcharged,Billed right', 'the case is open and the jury is asked about Birch', j);
  check(!/salary|90k|landlord/.test(JSON.stringify(j)) && j.evidence.includes('billed ' + a2.billed + ' tokens, the receipt shows ' + a.tokens), 'what the jury reads names both numbers and holds no word from any chat', j.evidence);
  check(!await allows(acct[1], 'rule', [2, 1]) && !await allows(acct[4], 'rule', [2, 2]) && await allows(acct[2], 'rule', [2, 1]), 'only the court\'s account can rule: not the app, not Birch');
  await say(ann, { t: 'vote', id: j.id, option: 0 }); await say(ben, { t: 'vote', id: j.id, option: 0 }); await say(cho, { t: 'vote', id: j.id, option: 1 });
  await host({ t: 'next' });
  const t4 = await trip(), a4 = await chat(ann), d4 = await chat(dee);
  check(t4.step === 'ruled' && t4.ruling === 1 && t4.paidTo === 2 && t4.burned === '0.5' && t4.each === '0.251', 'ruling: Birch overcharged. Half of its deposit is burned, half is shared: 0.25 test ETH for each of the 2 chats, plus the 0.001 held for it', [t4.each, t4.burned, t4.paidTo]);
  check(a4.state === 'refunded' && a4.won === '0.251' && d4.won === '0.251' && await balance(TB.person) === ETH('0.251'), 'Ann\'s and Dee\'s phones show it, and Ann\'s address really holds it on the chain', [a4, d4]);
  check((await chat(ben)).state === 'paid' && !(await chat(ben)).won, 'Ben, who was billed fairly, gets nothing extra');
  const bond = async id => (await read('providers', [id])).bond, burned = await logs('Burned');
  check(await bond(2) === 0n && await bond(1) === ETH('1') && await bond(3) === ETH('1') && burned.length === 1 && burned[0].amount === ETH('0.5'), 'on the chain: Birch\'s deposit is gone, the two honest ones are untouched, and half was burned once');
  await moneyAddsUp('after the payout');

  console.log('Show 2: nobody votes');
  await freshShow('a fresh show with a fresh contract', 'next');
  check(!(await me(ann)).chat, 'the phones start clean in the new show');
  await host({ t: 'next' });                                                     // nobody asked: two pretend phones are sent to the cheat
  await until(async () => (await trip()).providers[1].objected === 2, 12000, 'two pretend phones to be overbilled');
  await billsIn();
  await host({ t: 'next' }); await host({ t: 'next' });
  const s2 = await trip(), lost = await logs('Collected');
  check(s2.step === 'ruled' && s2.ruling === 2 && s2.each === null && s2.providers[1].people.every(p => p.s === 'lost'), 'no votes means not proven: nobody is paid', s2.providers[1]);
  check(await bond(2) === ETH('1') && lost.length === 2 && lost.every(e => e.toRouter === HOLD && e.back === 0n), 'on the chain: Birch keeps its deposit and gets the money held for the two chats (a wrong objection is not free)', lost);
  await moneyAddsUp('after "not proven"');

  console.log('Show 3: Space is pressed while a chat is still on its way');
  await freshShow('a third show', 'next');
  const fox = phone('Fox');
  await say(fox, { t: 'ask', text: 'Asked one moment before the bills', provider: 2 });
  await host({ t: 'next' });
  check((await trip()).step === 'bills', 'the bills waited until that chat was answered');
  check((await turns(fox, 'objected', 8000)).billed > 0, 'and it was billed and checked like every other');
  check(!/failed|refused|Error/.test(out), 'the server printed no error so far', out.slice(-600));

  console.log('Show 4: helpers are stopped in the middle of the show, and people go on asking');
  await freshShow('a fourth show');
  const old = (await theCase()).routers[0].notaryKey, gil = phone('Gil'), hal = phone('Hal'), jo = phone('Jo');
  check(stop('trip-zktls notary --listen 127.0.0.1:' + (PORT + 9) + ' ').length === 1, 'the notary of Alder is stopped');
  await until(async () => (await trip()).zktls.up === false, 3000, 'the show to notice');
  const size = carried('Alder').length;
  await say(gil, { t: 'ask', text: 'Asked while the notary was gone', provider: 1 });
  const g = await turns(gil, 'answered', 8000), gw = carried('Alder').slice(size);
  check(g.answer && g.receipt === false && !g.tokens, 'Gil\'s chat still got its answer, and his phone says there is no receipt', g);
  check(gw.length > 1000 && gw.includes('alder-ai.test') && !/Asked while|notary was/.test(gw) && requests('Alder').some(r => r.body.includes('Asked while')), 'it went through Alder\'s tunnel (' + gw.length + ' bytes), and Alder still could not read it');
  check(stop('company.js Cedar ' + (PORT + 4) + ' ').length === 1, 'the tunnel of Cedar is stopped');
  await say(hal, { t: 'ask', text: 'Asked while the tunnel was down', provider: 3 });
  const h = await turns(hal, 'answered', 12000);
  check(/service Cedar stopped; starting it again/.test(out) && h.receipt === true, 'the tunnel came back by itself, and Hal\'s chat went through, with a receipt', h);   // on a busy laptop the tunnel is back before the chat asks for it, so a second try is not always needed
  check(stop('company.js Birch-AI ' + (PORT + 7) + ' ').length === 1, 'the AI company behind Birch is stopped');
  await say(jo, { t: 'ask', text: 'Asked while the AI was down', provider: 2 });
  check((await turns(jo, 'answered', 12000)).receipt === true, 'it came back by itself, and Jo\'s chat went through on the second try');
  await host({ t: 'next' });
  await billsIn();
  const g2 = await chat(gil), gt = await tab(g.label);
  check(g2.state === 'unbilled' && Number(gt.state) === 1 && !(await logs('Billed')).some(e => e.chat === ethers.id(g.label)), 'no receipt, no pay: Alder did not bill Gil\'s chat', g2);
  check((await turns(hal, 'paid', 8000)).billed === h.tokens && (await chat(jo)).state === 'objected', 'Hal\'s router is paid, and Jo\'s app objected to Birch: the show goes on');
  const n4 = await until(async () => { const x = (await trip()).nosy; return x && x.routers === 3 ? x : null; }, 8000, 'the routers to report again');
  check(n4 && n4.words === 0, 'all three routers searched what they kept, with and without a notary: 0 words', n4);
  check(!await allows(acct[7], 'giveBack', [ethers.id(g.label)]), 'the money held for Gil\'s chat stays held while Alder still has time to bill');
  await host({ t: 'next' }); const j4 = (await state()).court; await say(jo, { t: 'vote', id: j4.id, option: 0 }); await host({ t: 'next' });
  check((await chat(jo)).won === '0.501', 'Jo alone was overcharged and gets the whole half of the deposit, and the held money back', await chat(jo));
  await rpc('evm_increaseTime', [24 * 3600 + 5]); await rpc('evm_mine');
  check(!await allows(acct[3], 'bill', [ethers.id(g.label), 20, ethers.id('late')]), 'a day later it is too late for Alder to bill');
  check(await send(acct[7], 'giveBack', [ethers.id(g.label)]) && (await read('balance', [gt.person]))[0] === HOLD, 'and anybody can send the held money back to Gil: all 0.001 of it');
  await moneyAddsUp('after a day');

  console.log('Show 5: the stopped notary is back with a new key');
  await freshShow('a fifth show', 'next');
  const cs5 = await theCase(), ida = phone('Ida');
  check(cs5.routers[0].notaryKey !== old && await pledgesHold(cs5), 'Alder\'s notary has a new key, and Alder pledged that new key for the new show');
  await say(ida, { t: 'ask', text: 'Is the receipt back?', provider: 1 });
  check((await turns(ida, 'answered', 8000)).receipt === true, 'chats through Alder have a receipt again');
  await stopShow();
}

async function withoutReceipts() {
  console.log('\nThe receipts are switched off (ZKTLS=0)');
  await start({ ZKTLS: '0' });
  const kim = phone('Kim'), lee = phone('Lee');
  await say(kim, { t: 'ask', text: 'Is anybody paid for this?', provider: 2 }); await say(lee, { t: 'ask', text: 'And for this?', provider: 1 });
  const k = await turns(kim, 'answered', 8000); await turns(lee, 'answered', 8000);
  check(k.answer && !k.receipt && (await trip()).zktls === null, 'chats are still answered, without a receipt', k);
  check(!/anybody paid/.test(carried('Birch')) && carried('Birch').includes('birch-ai.test'), 'and the router still cannot read them');
  await host({ t: 'next' }); await billsIn();
  check((await chat(kim)).state === 'unbilled' && (await logs('Billed')).length === 0, 'no receipt, no pay: nobody is billed, not even by the cheat');
  await host({ t: 'next' });
  check(/nothing to judge/.test((await trip()).note) && (await trip()).step === 'bills', 'there is nothing to judge, and the screen says so', (await trip()).note);
  const before = contract; await host({ t: 'next' });
  check(await until(async () => { const t = await trip(); return t.step === 'ask' && t.ready && t.contract !== before; }, 10000, 'a fresh show'), 'one more press starts a fresh show');
  check(!/failed|refused|Error/.test(out), 'the server printed no error', out.slice(-600));
  await stopShow();
}

(async () => {
  if (fs.existsSync(BIN)) await withReceipts(); else check(false, 'the zkTLS program is built (see zktls/README.md)');
  await withoutReceipts();
  console.log(failed ? '\nFAILED: ' + failed + ' of ' + n + ' checks' : '\nALL ' + n + ' CHECKS PASSED');
})().catch(e => { console.error('FAIL', e); failed++; }).finally(async () => { await stopShow(); process.exit(failed ? 1 : 0); });
