'use strict';
/*
 A pretend service of the show. One program, two parts:
   a ROUTER (the word "tunnel"): the middle service. Real-life example: OpenRouter, a service with many AI companies behind it.
            It is a plain pipe. Raw bytes from the app go in on one side and come out at the AI company on the other side. The bytes are
            one TLS connection (the lock of every https website) between the app and the AI company, so the router carries them and cannot
            read them. Its second job, holding half of the connection's key, is done by the notary program next to it.
            To show that it cannot read, every router here is nosy: it keeps a copy of every byte it carries and searches it.
   an AI COMPANY (the word "ai"): gets an ordinary request, like any AI company's web address does, and answers it. It changes nothing.
            A stand-in with scripted answers. Its only door is HTTPS (TLS 1.2), like a real API.

   node company.js <Name> <port> tunnel <host:port of the AI company>     started by server.js
   node company.js <Name> <port> ai <key.pem> <cert.pem>                  started by server.js
   COPIES=<folder> (only test.js sets it): a router also writes every byte it carries to <folder>/<Name>.carried, and an AI company every
            request and answer to <folder>/<Name>.requests, so the test can search the real bytes itself and not take our word for it.
*/
const net = require('net'), https = require('https'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const [NAME, PORT, PART, A, B] = process.argv.slice(2);
const COPY = process.env.COPIES ? path.join(process.env.COPIES, NAME + (PART === 'tunnel' ? '.carried' : '.requests')) : null;
const copy = b => { if (COPY) fs.appendFileSync(COPY, b, { mode: 0o600 }); };
const ready = function () { if (process.send) process.send({ ready: true, port: this.address().port }); else console.log(NAME + ': on 127.0.0.1:' + PORT); };

// ---------------------------------------------------------------- the router: no key, no certificate, no idea what a chat is
let show = 0, carried = [];
function pipeline(client) {
  const [host, port] = A.split(':');
  const c = { show, up: [], down: [] };                                          // nosy: every byte in both directions, kept apart
  carried.push(c); if (carried.length > 600) carried.shift();
  const ai = net.connect({ host, port: Number(port), allowHalfOpen: true });
  let size = 0;
  const end = () => { client.destroy(); ai.destroy(); };
  const keepCopy = list => b => { list.push(b); copy(b); size += b.length; if (size > 1 << 20) end(); };   // a chat is a few thousand bytes: nothing near a million belongs here
  client.on('data', keepCopy(c.up)); ai.on('data', keepCopy(c.down));
  client.pipe(ai); ai.pipe(client);
  for (const s of [client, ai]) { s.setNoDelay(true); s.on('error', end); s.setTimeout(30000, end); }      // the AI company is not there: the caller sees a closed connection
}
// A TLS connection is a row of records: 1 byte kind, 2 bytes version, 2 bytes length, then the content. Kind 22 is the greeting
// (server name and certificate, readable by anyone on the way), kind 23 is what the two ends say to each other (always scrambled).
function records(bufs) {
  const b = Buffer.concat(bufs), out = [];
  for (let i = 0; i + 5 <= b.length;) { const n = b.readUInt16BE(i + 3); out.push({ kind: b[i], data: b.subarray(i + 5, i + 5 + n) }); i += 5 + n; }
  return out;
}
// The server name out of the first greeting. This is what a router honestly does see: which AI company, though not what was said.
function serverName(recs) {
  try {
    const b = recs.find(r => r.kind === 22).data; if (b[0] !== 1) return '';
    let i = 38; i += 1 + b[i]; i += 2 + b.readUInt16BE(i); i += 1 + b[i]; i += 2;   // skip: header, version, random number, session number, ciphers, compression
    while (i + 4 <= b.length) { const kind = b.readUInt16BE(i), n = b.readUInt16BE(i + 2); if (kind === 0) return b.subarray(i + 9, i + 9 + b.readUInt16BE(i + 7)).toString('latin1'); i += 4 + n; }
  } catch (e) { /* not a greeting */ }
  return '';
}
const WORDS = /[A-Za-z]{4,} [A-Za-z]{2,} [A-Za-z]{2,}/g;                          // three words in a row: what any sentence has, and scrambled bytes do not
function searchCopies() {
  const mine = carried.filter(c => c.show === show);
  let bytes = 0, words = 0, sample = '', long = '', sees = '';
  for (const c of mine) {
    const asked = records(c.up), said = asked.concat(records(c.down)).filter(r => r.kind === 23);
    bytes += c.up.concat(c.down).reduce((a, b) => a + b.length, 0);
    for (const r of said) words += (r.data.toString('utf8').match(WORDS) || []).length;
    if (said.length) sample = said[0].data.subarray(8, 38).toString('base64url');   // the first 8 bytes are only a counter
    if (said.length) long = Buffer.concat(said.map(r => r.data.subarray(8))).subarray(0, 240).toString('base64');
    sees = serverName(asked) || sees;
  }
  return { show, kept: mine.length, bytes, words, sample, long, sees };
}

// ---------------------------------------------------------------- the pretend AI company: the only place where the chat is words
const ANSWERS = [
  'Short version: start with the simplest option, try it for a week, and keep what works.',
  'Three things matter most here: timing, cost, and who it affects. Begin with the one you can change today.',
  'It depends, but most people in your place pick the careful option first and are glad they did.',
  'A plan: write the goal in one line, pick one step for today, and ask again when that step is done.',
  'Yes, with one condition: decide now what would make you stop, so you do not have to decide in the moment.',
];
const SITE_ANSWER = 'This is a scripted answer: no real AI stands behind this example router. The bill and the receipt were made for this very chat.';   // the website says so in the answer itself
function answer(req, res) {
  let body = '';
  req.on('data', d => { body += d; if (body.length > 8192) req.destroy(); });
  req.on('end', () => {
    const send = (code, out) => { res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(out || ''), connection: 'close' }); res.end(out || ''); };
    if (req.method !== 'POST' || req.url !== '/chat/completions') return send(404);
    let ask = null; try { ask = JSON.parse(body); } catch (e) { return send(400); }
    const said = ask && Array.isArray(ask.messages) ? ask.messages.filter(m => m && m.role === 'user' && typeof m.content === 'string').pop() : null;
    if (!said) return send(400);
    const content = /-site$/.test(String(ask.model)) ? SITE_ANSWER : ANSWERS[parseInt(crypto.createHash('sha256').update(said.content).digest('hex').slice(0, 6), 16) % ANSWERS.length];
    const count = t => t.split(/\s+/).filter(Boolean).length, asked = count(said.content), wrote = count(content);
    const out = JSON.stringify({ model: String(ask.model || NAME.toLowerCase()), choices: [{ index: 0, message: { role: 'assistant', content } }],
      usage: { prompt_tokens: asked, completion_tokens: wrote, total_tokens: asked + wrote } });   // the usual bill: how much was read and written, no words
    copy(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, body, answer: out }) + '\n');
    send(200, out);
  });
}

if (PART === 'tunnel') net.createServer({ allowHalfOpen: true }, pipeline).listen(Number(PORT), '127.0.0.1', ready);
else https.createServer({ key: fs.readFileSync(A), cert: fs.readFileSync(B), minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' }, answer).listen(Number(PORT), '127.0.0.1', ready);

// Stage cues for a router. "show": a new show starts, forget the copies of the last one. "search": go through the copies and report.
process.on('message', m => {
  if (m.cue === 'show') { show = m.show; carried = carried.filter(c => c.show === show); }
  if (m.cue === 'search' && PART === 'tunnel' && process.send) { const r = searchCopies(); if (!m.long) delete r.long; process.send({ nosy: r }); }   // long: a bigger piece of the scrambled bytes, for the website
});
process.on('disconnect', () => process.exit(0));
