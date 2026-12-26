'use strict';
// public-test.js: if the show gets a public web address, what can a visitor from outside do?   Run: node public-test.js   (a few seconds)
// Nothing is made public here. The show runs on this laptop only, and the test sends it the kind of requests a tunnel (a service that passes
// visitors on to this laptop) would send: the public name as "Host", and the visitor's address in cf-connecting-ip or x-forwarded-for.
const net = require('net'), http = require('http'), path = require('path'), crypto = require('crypto');
const { spawn } = require('child_process');
const NAME = 'blindrouter.example', SECRET = 'zebra-salary-90k', sleep = ms => new Promise(r => setTimeout(r, ms));
let PORT = 0, child = null, out = '', n = 0, failed = 0;
const check = (ok, what, extra) => { n++; if (!ok) failed++; console.log((ok ? '  ok    ' : '  FAIL  ') + what + (ok || extra === undefined ? '' : '   -> ' + JSON.stringify(extra))); };
const isFree = p => new Promise(r => { const s = net.createServer(); s.once('error', () => r(false)); s.listen(p, '127.0.0.1', () => s.close(() => r(true))); });
const freePort = async () => { for (const b of [41460, 41480, 41500]) { let ok = true; for (let i = 0; i < 12 && ok; i++) ok = await isFree(b + i); if (ok) return b; } throw new Error('no free block of 12 ports'); };   // a show needs 12 ports in a row
const WAYS = { 'the public name': { host: NAME }, 'the public name and the tunnel\'s lines': { host: NAME, 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '203.0.113.9' }, 'a made-up local name behind the tunnel': { host: '127.0.0.1', 'cf-connecting-ip': '203.0.113.9' } };
const OUT = WAYS['the public name and the tunnel\'s lines'];
const ask = (method, p, body, headers) => new Promise((res, rej) => {
  const r = http.request({ host: '127.0.0.1', port: PORT, method, path: p, headers: Object.assign({ 'content-type': 'application/json' }, headers) }, x => { let t = ''; x.setEncoding('latin1'); x.on('data', d => { t += d; }); x.on('end', () => { let j = null; try { j = JSON.parse(Buffer.from(t, 'latin1').toString()); } catch (e) { /* not JSON */ } res({ status: x.statusCode, text: t, json: j }); }); });
  r.on('error', rej); r.end(body ? JSON.stringify(body) : undefined);
});
const local = t => ask('POST', '/api/host', t), trip = async () => (await ask('GET', '/api/state')).json.trip;
async function until(fn, ms, what) { for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { const v = await Promise.resolve().then(fn).catch(() => null); if (v) return v; } check(false, 'waited ' + ms + ' ms for ' + what); return null; }
// One live link (WebSocket) as a visitor's browser opens it, with headers of our choice.
function link(headers, hello) {
  return new Promise((res, rej) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: '/ws', headers: Object.assign({ connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': crypto.randomBytes(16).toString('base64') }, headers) });
    r.on('error', rej); r.on('response', x => rej(new Error('no live link: ' + x.statusCode)));
    r.on('upgrade', (x, s) => {
      const l = { got: [], send(o) { const d = Buffer.from(JSON.stringify(o)), m = crypto.randomBytes(4); if (d.length > 125) throw new Error('too long for this small test'); s.write(Buffer.concat([Buffer.from([0x81, 0x80 | d.length]), m, d.map((b, i) => b ^ m[i & 3])])); }, close() { s.destroy(); } };
      let buf = Buffer.alloc(0);
      s.on('error', () => {}); s.on('data', d => { buf = Buffer.concat([buf, d]); for (;;) { if (buf.length < 2) return; let len = buf[1] & 127, off = 2; if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { if (buf.length < 10) return; len = buf.readUInt32BE(6); off = 10; } if (buf.length < off + len) return; try { l.got.push(JSON.parse(buf.subarray(off, off + len))); } catch (e) { /* not text */ } buf = buf.subarray(off + len); } });
      l.send(hello); res(l);
    });
    r.end();
  });
}
(async () => {
  PORT = await freePort();
  const env = Object.assign({}, process.env, { PORT: String(PORT), CHAIN_PORT: String(PORT + 1), CHEAT: 'Cedar', HOST: '127.0.0.1', COURT: '', REAL: '', ZKTLS: '', OBJECT_SECONDS: '2', PUBLIC_URL: 'https://' + NAME, MAX_PEOPLE: '6', HOST_CODE: '' });
  delete env.DEEPSEEK_API_KEY;
  child = spawn(process.execPath, ['server.js'], { cwd: __dirname, env }); child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  await until(async () => (await trip()).ready, 25000, 'the show to start');
  check((await ask('GET', '/api/info', null, OUT)).json.joinUrl === 'https://' + NAME + '/p', 'the QR code leads to the public address');
  check(!/address|192\.168|"10\./.test((await ask('GET', '/api/info', null, OUT)).text), 'a visitor is not told this laptop\'s addresses');

  const key = 'visitor-' + crypto.randomBytes(12).toString('hex'), phone = await link(OUT, { t: 'hello', key, name: 'Vera' });
  await until(() => phone.got.find(m => m.t === 'state'), 3000, 'the visitor\'s live link');
  phone.send({ t: 'ask', text: SECRET, provider: 3 });
  const mine = await until(() => phone.got.map(m => m.t === 'you' && m.mine && m.mine.chat).filter(c => c && c.state === 'answered').pop(), 9000, 'the visitor\'s answer');
  check(mine && mine.receipt && mine.text === SECRET, 'a visitor joins over the live link, asks, and gets an answer with a receipt');
  check(phone.got.some(m => m.t === 'state' && m.app.trip.open === true), 'the visitor\'s page is told that this is a public demo, so it warns: do not type real secrets');

  for (const [way, headers] of Object.entries(WAYS)) {
    const before = await trip(), r = [];
    for (const t of ['next', 'bots', 'reset']) { r.push((await ask('POST', '/api/host', { t }, headers)).status); await ask('POST', '/api/msg', { role: 'screen', host: 'abc123', msg: { t } }, headers); await ask('POST', '/api/msg', { key, msg: { t } }, headers); }
    const fake = await link(headers, { t: 'hello', role: 'screen', host: 'abc123' }); await until(() => fake.got.find(m => m.t === 'you'), 3000, 'an answer on the live link');
    for (const t of ['next', 'bots', 'reset']) fake.send({ t }); phone.send({ t: 'next' }); await sleep(250); fake.close();
    r.push((await ask('POST', '/api/origin', { url: 'https://evil.example' }, headers)).status);
    const after = await trip();
    check(r.every(x => x === 403) && fake.got.find(m => m.t === 'you').host === false && after.step === 'ask' && after.show === before.show && after.asked === before.asked, 'a visitor cannot press Next, Add people or Reset, nor change the address (' + way + ')', [r, after.step, after.show]);
  }

  const look = async () => { let t = ''; for (const p of ['/api/case', '/api/state', '/api/tech', '/api/info', '/', '/tech.html']) t += (await ask('GET', p, null, OUT)).text; const c = (await ask('GET', '/api/case', null, OUT)).json; for (const x of c.chats) t += (await ask('GET', x.file, null, OUT)).text; const s = await link(OUT, { t: 'hello', role: 'screen' }); await until(() => s.got.find(m => m.t === 'state'), 3000, 'the screen\'s state'); s.close(); return { text: t + JSON.stringify(s.got), files: c.chats.length }; };
  const a = await look();
  check(!a.text.includes(SECRET) && !a.text.includes(mine.answer), 'before the bill: no page, list or live screen shows a word of the chat or its answer');
  await local({ t: 'next' }); await until(async () => { const t = await trip(); return t.step === 'bills' && !t.billing; }, 9000, 'the bills');
  const b = await look();
  check(b.files === 1 && !b.text.includes(SECRET) && !b.text.includes(mine.answer), 'after the bill: the public receipt and everything else still show no word of it', b.files);
  const other = (await ask('POST', '/api/msg', { key: 'another-visitor-' + key }, OUT)).text;
  check(!other.includes(SECRET) && !other.includes(mine.answer), 'another visitor\'s phone does not get it either');

  const paths = await Promise.all(['/../server.js', '/..%2fserver.js', '/evidence/../ca.key', '/evidence/..%2fca.key', '/evidence/ca.key', '/server.js', '/.env'].map(p => ask('GET', p, null, OUT)));
  check(paths.every(r => r.status === 404), 'no other file of this laptop can be fetched', paths.map(r => r.status));
  const chain = await ask('POST', '/', { jsonrpc: '2.0', id: 1, method: 'eth_accounts', params: [] }, OUT);
  check(chain.status === 404 && !/0x/.test(chain.text), 'the test chain cannot be reached through the show\'s address');
  let full = 0; for (let i = 0; i < 8; i++) if ((await ask('POST', '/api/msg', { key: 'crowd-' + i + '-0123456789abcdef' }, OUT)).status === 400) full++;
  check(full === 4 && (await trip()).step === 'bills', 'when the room is full (MAX_PEOPLE), more visitors are turned away and the show goes on', full);
  check(!/Error|failed/.test(out), 'the server printed no error', out.slice(-300));
  phone.close();
  console.log(failed ? '\nFAILED: ' + failed + ' of ' + n + ' checks' : '\nALL ' + n + ' CHECKS PASSED');
})().catch(e => { console.error('FAIL', e, out.slice(-400)); failed++; }).finally(async () => { if (child) await new Promise(r => { child.once('exit', r); child.kill(); setTimeout(r, 4000); }); process.exit(failed ? 1 : 0); });
