'use strict';
/*
 A pretend service that your chat passes through. One program, two parts in the show:
   a ROUTER: the middle service. Real-life example: a routing service with many AI companies behind it. It works in one of two ways:
     lane B, "shared connection" (started with <up> and the word "tunnel"): it is a plain pipe. Raw bytes from the app go in on one side
            and come out at the AI company on the other side. The bytes are one TLS connection between the app and the AI company, so the
            router carries them and cannot read them. (Its second job, holding half of the key, is done by the notary program next to it.)
     lane A, "locked box" (started with <up> only): it gets a LOCKED BOX (see seal.js), passes it on to the AI company behind it and
            hands the locked answer back.
     Either way it cannot read a word. To show that, every router here is nosy: it keeps a copy of everything it carries and searches it.
   an AI COMPANY (started without <up>): in lane B it gets an ordinary request, like any AI company's web address does, and answers it.
            It has to change nothing. In lane A it has a <keyfile>: it opens the box with its private key and locks the answer again.
            It is the one party that has to read the chat. So it is the one that can break the promise to keep nothing.
 Stand-ins for real ones, but a separate program each. An AI company's only door is HTTPS (TLS 1.2), like a real API.

   node company.js <Name> <port> <key.pem|-> <cert.pem|-> <only> <list> <keyfile|-> [up] [tunnel]  started by server.js
   <only>: a stage safety rule. A pretend company opens only links that start with it (the tripwire addresses on this laptop),
           so nobody in the room can make the laptop fetch some other address by typing a link into a chat.
   <list>: a file where an AI company that keeps chats writes the links its crawler still has to visit (links only, no chat text),
           so that if this program is stopped and started again in the middle of a show, its crawler picks up where it was.
   COPIES=<folder> (only test.js sets it): a router also writes every byte it carries to <folder>/<Name>.carried, and an AI company every
           request and answer to <folder>/<Name>.requests, so the test can search the real bytes itself and not take our word for it.

 An AI company has three behaviours, set by the stage for each show (over the channel to the program that started it, never over the network):
   forget   answers and keeps nothing                                       (the promise, kept)
   browse   opens links in the chat WHILE it answers, then keeps nothing    (allowed: the chat still exists then)
   keep     keeps every chat; at "night" its crawler opens the links in them (the promise, broken)
*/
const net = require('net'), https = require('https'), http = require('http'), fs = require('fs'), crypto = require('crypto'), seal = require('./seal');
const [NAME, PORT, KEY, CERT, ONLY, LIST, KEYFILE, UP, HOW] = process.argv.slice(2);
const home = !UP && KEYFILE && KEYFILE !== '-' ? seal.homeKey(KEYFILE) : null;      // lane A: an AI company's own key pair. A router has none, so it cannot open a box
// UP = "port,host,ca.pem" of the AI company behind this router (a tunnel needs the port only). A program started without it IS that AI company.
const tunnel = HOW === 'tunnel';
const up = UP ? (() => { const [port, host, ca] = UP.split(','); return { port: Number(port), host, ca: tunnel ? null : fs.readFileSync(ca) }; })() : null;
const COPY = process.env.COPIES ? require('path').join(process.env.COPIES, NAME + (UP ? '.carried' : '.requests')) : null;
const copy = b => { if (COPY) fs.appendFileSync(COPY, b, { mode: 0o600 }); };
const pass = body => new Promise((done, fail) => {                               // lane A: the router's own HTTPS connection to the AI company
  const r = https.request({ host: '127.0.0.1', port: up.port, servername: up.host, ca: up.ca, method: 'POST', path: '/v1/chat', timeout: 4000,
    headers: { host: up.host, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-via': NAME, connection: 'close' } }, x => {
    let d = ''; x.on('data', c => { d += c; }); x.on('end', () => x.statusCode === 200 ? done(d) : fail(new Error('answer ' + x.statusCode)));
  });
  r.on('error', fail); r.on('timeout', () => r.destroy(new Error('no answer'))); r.end(body);
});
const ANSWERS = [
  'Short version: start with the simplest option, try it for a week, and keep what works.',
  'Three things matter most here: timing, cost, and who it affects. Begin with the one you can change today.',
  'Honest answer: it depends, but most people in your place pick the careful option first and are glad they did.',
  'A plan: write the goal in one line, pick one step for today, and ask again when that step is done.',
  'Yes, with one condition: decide now what would make you stop, so you do not have to decide in the moment.',
];
let keep = false, browse = false, show = 0, kept = [], night = 0, cueAt = 0, carried = [];
const listed = () => { let lines = []; try { lines = fs.readFileSync(LIST, 'utf8').split('\n'); } catch (e) {} return lines.map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(k => k && Array.isArray(k.links)); };   // a half-written last line loses only itself
const visit = (k, ms) => setTimeout(() => { if (k.show === show) links(k.prompt).forEach(u => open(u, NAME + 'Crawler/1.0')); }, Math.max(0, ms));
// The crawler's round. A chat that came in around nightfall is visited once it has been lying there for a few seconds, and once more
// later: the watcher only counts a visit as a broken promise when the chain already shows the chat as answered.
const crawl = (k, turn) => {
  k.done = true;
  if (k.at && k.at > cueAt - 3000) { visit(k, Math.max(turn, k.at + 4000 - Date.now())); visit(k, k.at + 15000 - Date.now()); }
  else visit(k, turn);
};
const un64 = t => Buffer.from(String(t), 'base64url');
const links = text => (String(text).match(/https?:\/\/[^\s"\\]+/g) || []).filter(u => !ONLY || u.startsWith(ONLY));
const open = (url, agent) => new Promise(done => {
  const r = http.get(url, { headers: { 'user-agent': agent }, timeout: 2000 }, res => { res.resume(); res.on('end', done); });
  r.on('error', done); r.on('timeout', () => { r.destroy(); done(); });
});

// ---- lane B: the router as a pipe. No key, no certificate, no idea what a chat is: bytes in, the same bytes out, and a copy for itself.
function pipeline(client) {
  const c = { show, up: [], down: [] };                                          // nosy: every byte in both directions, kept apart
  carried.push(c); if (carried.length > 400) carried.shift();
  const ai = net.connect({ host: '127.0.0.1', port: up.port, allowHalfOpen: true });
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
function searchTunnel() {
  const mine = carried.filter(c => c.show === show);
  let bytes = 0, words = 0, found = 0, sample = '', sees = '';
  for (const c of mine) {
    const asked = records(c.up), said = asked.concat(records(c.down)).filter(r => r.kind === 23);
    bytes += c.up.concat(c.down).reduce((a, b) => a + b.length, 0);
    for (const r of said) { const t = r.data.toString('utf8'); words += (t.match(WORDS) || []).length; found += links(t).length; }
    if (said.length) sample = said[0].data.subarray(0, 30).toString('base64url');
    sees = serverName(asked) || sees;
  }
  return { show, kept: mine.length, bytes, links: found, words, sample, sees };
}
const ready = () => { if (process.send) process.send({ ready: true, pub: home ? home.pub : null }); else console.log(NAME + ': on 127.0.0.1:' + PORT); };

if (tunnel) net.createServer({ allowHalfOpen: true }, pipeline).listen(Number(PORT), '127.0.0.1', ready);
else https.createServer({ key: fs.readFileSync(KEY), cert: fs.readFileSync(CERT), minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' }, (req, res) => {
  let body = '';
  req.on('data', d => { body += d; if (body.length > 8192) req.destroy(); });
  req.on('end', async () => {
    if (req.method !== 'POST' || req.url !== '/v1/chat') { res.writeHead(404, { connection: 'close' }); return res.end(); }
    const send = (code, out) => { res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(out || ''), connection: 'close' }); res.end(out || ''); };
    let env = null;
    try { env = JSON.parse(body); } catch (e) { return send(400); }
    if (!env || typeof env !== 'object') return send(400);
    const boxed = typeof env.box === 'string' && typeof env.once === 'string' && typeof env.tag === 'string';   // lane A
    const said = !up && Array.isArray(env.messages) ? env.messages.filter(m => m && m.role === 'user' && typeof m.content === 'string').pop() : null;   // lane B: an ordinary request
    if (!boxed && !said) return send(400);
    if (up) {                                                                    // ---- a router: all it ever holds is the box
      carried.push({ show, body });                                              // nosy: a full copy of everything it was given
      if (carried.length > 400) carried.shift();
      const out = await pass(body).catch(() => null);
      return out ? send(200, out) : send(502);                                   // it cannot answer by itself: it does not know the question
    }
    let box = null;                                                              // ---- an AI company: the only place where the chat is words again
    if (boxed) try { box = seal.unseal(home, env); } catch (e) { return send(400); }   // not locked for this key, changed on the way, or another label
    const prompt = box ? box.text : said.content;
    if (browse) await Promise.all(links(prompt).slice(0, 3).map(u => open(u, NAME + 'Browse/1.0')));   // a browsing tool reads the link to answer better
    if (keep) {                                                                  // the broken promise: the chat is kept
      const k = { prompt, show, at: Date.now() }; kept.push(k);
      if (LIST) try { fs.appendFileSync(LIST, JSON.stringify({ show, links: links(prompt) }) + '\n', { mode: 0o600 }); } catch (e) {}
      if (night === show) crawl(k, 0);                                           // the crawler is already out: this chat joins its round
    }
    const q = prompt.split('\n')[0];
    const answer = ANSWERS[parseInt(crypto.createHash('sha256').update(q).digest('hex').slice(0, 6), 16) % ANSWERS.length];
    const model = String(env.model || NAME.toLowerCase()), count = t => t.split(/\s+/).filter(Boolean).length;
    const out = JSON.stringify(box ? { model, tag: env.tag, box: box.reply(JSON.stringify({ answer })) }
      : { model, answer, usage: { total_tokens: count(prompt) + count(answer) } });   // the usual bill: how much was read and written, no words
    copy(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, body, answer: out }) + '\n');
    send(200, out);
  });
}).listen(Number(PORT), '127.0.0.1', ready);

// Stage cues. "show": a new show starts, forget everything and take a role. "night": the crawler of a company that kept chats goes through them.
process.on('message', m => {
  if (m.cue === 'show') {
    show = m.show; keep = !!m.keep; browse = !!m.browse; night = 0; cueAt = 0; carried = [];
    kept = keep && LIST ? listed().filter(k => k.show === show).map(k => ({ prompt: k.links.join(' '), show })) : [];   // same show again = this program was restarted
    if (LIST && !kept.length) try { fs.writeFileSync(LIST, '', { mode: 0o600 }); } catch (e) {}
  }
  if (m.cue === 'night' && tunnel) return process.send && process.send({ nosy: searchTunnel() });   // lane B: the nosy router searches its copy of every byte
  if (m.cue === 'night' && up) {                                                // lane A: a nosy router goes through everything it kept, looking for words and links
    const mine = carried.filter(c => c.show === show), all = mine.map(c => c.body).join('\n');
    let words = 0;
    for (const c of mine) { try { words += (un64(JSON.parse(c.body).box).toString('utf8').match(WORDS) || []).length; } catch (e) {} }
    return process.send && process.send({ nosy: { show, kept: mine.length, links: links(all).length, words, sample: mine.length ? JSON.parse(mine[mine.length - 1].body).box.slice(0, 40) : '' } });
  }
  if (m.cue === 'night') {
    const n = show; cueAt = Date.now();
    setTimeout(() => {
      if (n !== show) return;
      night = n;                                                              // from here on a chat that still comes in joins the round too
      const mine = kept.filter(k => k.show === n && !k.done), gap = Math.min(700, 6000 / Math.max(1, mine.length));
      mine.forEach((k, i) => crawl(k, i * gap));
    }, m.after || 0);
  }
});
process.on('disconnect', () => process.exit(0));
