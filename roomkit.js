'use strict';
/*
 Room kit: one small server so an audience can join from their phones by scanning a QR code.
 No install step and no outside packages. Only Node is needed (written on Node 22).

 What it gives an idea:
   - a big-screen page (/) and a phone page (/p), served from ./public
   - a QR code picture of the join address (/qr.svg)
   - a live link to every phone. "WebSocket" = a connection that stays open, so the server can push
     updates at once. If a network blocks WebSockets, phones fall back to asking every 2 seconds.
   - names without sign-up: each phone keeps a random secret key in its own storage and gets a friendly name
   - reconnect: a phone that drops comes back as the same person, with the same name and data

 Use:   const { startRoom } = require('./roomkit');
        const room = startRoom({ port: 41080, app: { onMessage(room, person, msg, ctx) { ... } } });
        room.state.anything = 1; room.changed();      // every screen and phone gets the new state
*/
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const qrcodegen = require('./qr.js');

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'; // fixed text from the WebSocket standard
const MAX_FRAME = 16 * 1024; // biggest message a phone may send, in bytes
const MAX_BODY = 16 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon',
};
const ADJ = ['Calm', 'Brave', 'Quick', 'Kind', 'Bright', 'Lucky', 'Quiet', 'Happy', 'Clever', 'Gentle', 'Bold', 'Sunny', 'Swift', 'Warm', 'Wise', 'Merry'];
const ANIMAL = ['Otter', 'Panda', 'Fox', 'Owl', 'Koala', 'Tiger', 'Whale', 'Gecko', 'Heron', 'Lynx', 'Crane', 'Bison', 'Hare', 'Robin', 'Seal', 'Moth'];
const pick = (a) => a[crypto.randomInt(a.length)];

// Draw a QR code as an SVG picture (text in, picture out). border = the white edge a camera needs.
function qrSvg(text, o = {}) {
  const border = o.border == null ? 4 : o.border;
  const qr = qrcodegen.QrCode.encodeText(String(text), qrcodegen.QrCode.Ecc[o.level || 'MEDIUM']);
  const n = qr.size + border * 2;
  let d = '';
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) if (qr.getModule(x, y)) d += `M${x + border},${y + border}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

// The addresses other devices on the same Wi-Fi could use to reach this laptop. Home/hotspot ranges first.
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const n of list || []) {
      if (n.internal || n.family !== 'IPv4' || n.address.startsWith('169.254.')) continue;
      out.push({ name, address: n.address, local: /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address) });
    }
  }
  return out.sort((a, b) => Number(b.local) - Number(a.local));
}

// Wrap bytes as one WebSocket frame (op 1 = text, 8 = close, 9 = ping, 10 = pong).
function frame(op, payload) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | op, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | op; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | op; head[1] = 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(len, 6); }
  return Buffer.concat([head, payload]);
}

function cleanName(s) {
  return String(typeof s === 'string' || typeof s === 'number' ? s : '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20).trim();
}

function startRoom(opts = {}) {
  const port = Number(opts.port || process.env.PORT || 41080);
  // Safe default: only this laptop can reach the server. "--lan" opens it to phones on the same Wi-Fi.
  const lan = opts.lan != null ? !!opts.lan : (process.argv.includes('--lan') || process.env.HOST === '0.0.0.0');
  // ROOMKIT_BIND overrides where the server listens (the tests use it to try --lan without opening the laptop to the Wi-Fi).
  const bind = opts.bind || process.env.ROOMKIT_BIND || (lan ? '0.0.0.0' : '127.0.0.1');
  let publicUrl = String(opts.publicUrl || process.env.PUBLIC_URL || '').replace(/\/+$/, ''); // e.g. the tunnel address
  const publicDir = opts.publicDir || path.join(__dirname, 'public');
  const app = opts.app || {};
  const maxPeople = opts.maxPeople || Number(process.env.MAX_PEOPLE) || 1000;
  const forgetAfterMs = opts.forgetAfterMs || 60 * 60 * 1000;
  const batchMs = opts.batchMs || 80;
  const sweepMs = Number(opts.sweepMs || process.env.ROOMKIT_SWEEP_MS || 5000);   // how often the heartbeat goes out
  const silentMs = Number(opts.silentMs || process.env.ROOMKIT_SILENT_MS || 30000); // a link this quiet is cut
  // Slow mode ("--slow"): visitors get no live link, they ask every pollMs instead. Needed behind a free
  // Cloudflare quick tunnel with a big room, because it allows only 200 open requests at once and every
  // live link is one open request. The big screen on this laptop keeps its live link.
  const liveOff = opts.live === false || process.argv.includes('--slow') || process.env.ROOMKIT_LIVE === 'off';
  const pollMs = Number(opts.pollMs || process.env.ROOMKIT_POLL_MS || 2000);
  // Host code: lets a screen that is NOT on this laptop run host actions (open http://.../?host=CODE).
  const hostCode = String(opts.hostCode || process.env.HOST_CODE || crypto.randomBytes(8).toString('hex'));

  const people = new Map(); // id -> person
  const conns = new Set(); // open live links
  let version = 0, dirty = false, cache = null;
  const stats = { startedAt: Date.now(), joins: 0, returns: 0, messagesIn: 0, framesOut: 0, slowLinksCut: 0, peakOnline: 0 };

  const room = { state: {}, people, stats, port, hostCode, changed, tell, send, broadcast, joinUrl, origin, info, close, online: onlineCount };

  const safe = (fn) => { try { return fn(); } catch (e) { console.error('[roomkit] app error:', e); } };
  const awayMs = Math.max(8000, pollMs * 4); // a slow-path phone that has not asked for this long counts as away
  const isOnline = (p) => p.conns.size > 0 || Date.now() - p.lastPoll < awayMs;
  function onlineCount() { let n = 0; for (const p of people.values()) if (isOnline(p)) n++; return n; }

  function origin() {
    if (publicUrl) return publicUrl;
    if (lan) { const a = process.env.LAN_IP || (lanAddresses()[0] || {}).address; if (a) return `http://${a}:${port}`; }
    return `http://127.0.0.1:${port}`;
  }
  function joinUrl() { return origin() + '/p'; }
  function info() {
    return {
      joinUrl: joinUrl(), mode: publicUrl ? 'public' : lan ? 'lan' : 'local', live: !liveOff, pollMs, addresses: lanAddresses(), port,
      count: people.size, online: onlineCount(), links: conns.size, version,
      uptimeSec: Math.round((Date.now() - stats.startedAt) / 1000), rssMb: Math.round(process.memoryUsage().rss / 1048576), stats,
    };
  }

  // ---- people: a secret key from the phone becomes a public id, so nobody can pretend to be someone else
  const idFor = (key) => crypto.createHash('sha256').update('roomkit:' + key).digest('hex').slice(0, 10);
  function freshName() {
    const taken = new Set(); for (const p of people.values()) taken.add(p.name);
    for (let i = 0; i < 40; i++) { const n = pick(ADJ) + ' ' + pick(ANIMAL); if (!taken.has(n)) return n; }
    for (let k = 2; ; k++) { const n = pick(ADJ) + ' ' + pick(ANIMAL) + ' ' + k; if (!taken.has(n)) return n; }
  }
  function getPerson(key, name) {
    if (typeof key !== 'string' || key.length < 16 || key.length > 80) return null;
    const id = idFor(key);
    let p = people.get(id);
    if (!p) {
      if (people.size >= maxPeople) return null;
      p = { id, name: cleanName(name) || freshName(), joinedAt: Date.now(), lastSeen: Date.now(), lastPoll: 0, wasOn: false, conns: new Set(), inbox: [], data: {} };
      people.set(id, p); stats.joins++;
      if (app.onJoin) safe(() => app.onJoin(room, p));
      changed();
    } else stats.returns++;
    p.lastSeen = Date.now();
    return p;
  }
  const youMsg = (p) => ({ t: 'you', id: p.id, name: p.name, mine: app.mine ? safe(() => app.mine(p, room)) : undefined });

  // ---- shared state: built once, the same bytes go to every phone (cheap even with hundreds of phones)
  function build() {
    const online = onlineCount(); if (online > stats.peakOnline) stats.peakOnline = online;
    const base = { t: 'state', v: version, now: Date.now(), count: people.size, online };
    const s = room.state;
    const list = []; for (const p of people.values()) list.push({ id: p.id, name: p.name, on: isOnline(p) });
    const screen = JSON.stringify(Object.assign({}, base, { people: list, app: app.screenView ? app.screenView(s, room) : s }));
    const phone = JSON.stringify(Object.assign({}, base, { app: app.phoneView ? app.phoneView(s, room) : s }));
    cache = { screen, phone, screenFrame: frame(1, Buffer.from(screen)), phoneFrame: frame(1, Buffer.from(phone)) };
    return cache;
  }
  function flush() {
    if (!dirty) return;
    dirty = false; version++;
    const c = build();
    for (const conn of conns) if (conn.role) conn.raw(conn.role === 'screen' ? c.screenFrame : c.phoneFrame);
  }
  // Call after changing room.state. Many changes within 80 ms go out as one update.
  function changed() { if (dirty) return; dirty = true; setTimeout(flush, batchMs); }
  const current = () => cache || build();

  // Tell one person their own details again (name, and whatever app.mine returns, e.g. their vote).
  function tell(p) { if (!p) return; const m = youMsg(p); for (const c of p.conns) c.send(m); }
  // Send a one-off message to one person (id or person). Phones on the slow path get it with their next ask.
  function send(who, msg) {
    const p = typeof who === 'string' ? people.get(who) : who; if (!p) return false;
    if (p.conns.size) { for (const c of p.conns) c.send(msg); } else { p.inbox.push(msg); if (p.inbox.length > 20) p.inbox.shift(); }
    return true;
  }
  // Send a one-off message to everyone (role = 'phone' or 'screen' to limit it).
  function broadcast(msg, role) {
    const f = frame(1, Buffer.from(JSON.stringify(msg)));
    for (const c of conns) if (c.role && (!role || c.role === role)) c.raw(f);
    if (!role || role === 'phone') for (const p of people.values()) if (!p.conns.size && Date.now() - p.lastPoll < awayMs) { p.inbox.push(msg); if (p.inbox.length > 20) p.inbox.shift(); }
  }

  function dispatch(person, msg, ctx) {
    if (person) person.lastSeen = Date.now();
    if (msg.t === 'name') {
      if (!person) return;
      const n = cleanName(msg.name);
      if (n && n !== person.name) { person.name = n; tell(person); changed(); }
      return;
    }
    if (app.onMessage) safe(() => app.onMessage(room, person, msg, ctx));
  }

  // A request counts as "from this laptop" only if it did not come through a tunnel or proxy.
  function isLocalReq(req) {
    const ra = req.socket.remoteAddress || '';
    const loop = ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1';
    // Second, independent sign: a browser on this laptop asks for 127.0.0.1 or localhost by name. A visitor who
    // comes through a tunnel asks for the tunnel's public name, even if the tunnel adds no "forwarded" line.
    const name = String(req.headers.host || '').replace(/:\d+$/, '');
    const ownName = name === '127.0.0.1' || name === 'localhost' || name === '[::1]';
    return loop && ownName && !req.headers['x-forwarded-for'] && !req.headers['cf-connecting-ip'] && !req.headers['forwarded'];
  }

  // ---- live links (a small WebSocket server written by hand, so there is nothing to install)
  function attach(socket, req, head) {
    socket.setNoDelay(true); socket.setTimeout(0);
    const local = isLocalReq(req);
    let buf = Buffer.alloc(0), parts = [], partsLen = 0;
    const conn = {
      role: null, person: null, host: false, lastSeen: Date.now(), closed: false, sec: 0, n: 0,
      raw(b) {
        if (conn.closed) return;
        // A phone on bad Wi-Fi that cannot keep up is cut loose; it reconnects and gets the fresh state.
        if (socket.writableLength > 1024 * 1024) { stats.slowLinksCut++; conn.drop(); return; }
        socket.write(b); stats.framesOut++;
      },
      send(obj) { conn.raw(frame(1, Buffer.from(JSON.stringify(obj)))); },
      drop() { if (conn.closed) return; conn.closed = true; socket.destroy(); gone(); },
      end(code) {
        if (conn.closed) return;
        const b = Buffer.alloc(2); b.writeUInt16BE(code || 1000, 0);
        try { socket.write(frame(8, b)); } catch (e) { /* already gone */ }
        conn.closed = true; socket.end(); gone();
      },
    };
    conns.add(conn);
    let goneDone = false;
    function gone() {
      if (goneDone) return; goneDone = true; conn.closed = true;
      conns.delete(conn);
      if (conn.person) { conn.person.conns.delete(conn); conn.person.lastSeen = Date.now(); changed(); }
    }
    socket.on('error', () => {});
    socket.on('close', gone);
    // The other side hung up without the WebSocket goodbye (app killed, tab closed): let go at once,
    // instead of showing that person as online until the 30-second silence rule.
    socket.on('end', () => conn.drop());
    socket.on('data', (chunk) => { buf = buf.length ? Buffer.concat([buf, chunk]) : chunk; parse(); });

    function parse() {
      while (!conn.closed) {
        if (buf.length < 2) return;
        const fin = (buf[0] & 0x80) !== 0, op = buf[0] & 0x0f, masked = (buf[1] & 0x80) !== 0;
        let len = buf[1] & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; if (buf.readUInt32BE(2) !== 0) return conn.end(1009); len = buf.readUInt32BE(6); off = 10; }
        if (len > MAX_FRAME) return conn.end(1009);
        if (!masked) return conn.end(1002); // browsers always scramble ("mask") what they send
        if (buf.length < off + 4 + len) return;
        const mask = buf.subarray(off, off + 4); off += 4;
        const data = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) data[i] = buf[off + i] ^ mask[i & 3];
        buf = buf.subarray(off + len);
        conn.lastSeen = Date.now();
        if (op === 8) return conn.end(1000);
        if (op === 9) { conn.raw(frame(10, data)); continue; }
        if (op === 10) continue;
        if (op === 1 || op === 0) {
          parts.push(data); partsLen += len;
          if (partsLen > MAX_FRAME) return conn.end(1009);
          if (fin) { const text = Buffer.concat(parts).toString('utf8'); parts = []; partsLen = 0; try { onText(text); } catch (e) { conn.end(1008); } }
        }
      }
    }

    function onText(text) {
      stats.messagesIn++;
      const sec = Math.floor(Date.now() / 1000);
      if (sec !== conn.sec) { conn.sec = sec; conn.n = 0; }
      if (++conn.n > 40) return; // speed limit: 40 messages a second from one link
      let msg; try { msg = JSON.parse(text); } catch (e) { return; }
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
      if (msg.t === 'hb') return; // heartbeat: "I am still here"
      if (msg.t === 'echo') { conn.send({ t: 'echo', at: msg.at }); return; } // used to measure delay
      if (!conn.role) {
        if (msg.t !== 'hello') return;
        if (msg.role === 'screen') {
          conn.role = 'screen'; conn.host = local || msg.host === hostCode;
          conn.send({ t: 'you', role: 'screen', host: conn.host });
        } else {
          const p = getPerson(msg.key, msg.name);
          if (!p) { conn.send({ t: 'error', error: 'Cannot join: bad key or the room is full.' }); return conn.end(1008); }
          conn.role = 'phone'; conn.person = p; p.conns.add(conn);
          conn.send(youMsg(p)); changed();
        }
        conn.raw(conn.role === 'screen' ? current().screenFrame : current().phoneFrame);
        return;
      }
      dispatch(conn.person, msg, { role: conn.role, host: conn.host });
    }
    if (head && head.length) { buf = head; parse(); }
  }

  // ---- web pages and the slow path
  function sendJson(res, obj, code) {
    const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
    res.writeHead(code || 200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(body);
  }
  function readBody(req, res, cb) {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { res.writeHead(413); res.end(); req.destroy(); return; } chunks.push(c); });
    req.on('end', () => {
      let b = {}; const raw = Buffer.concat(chunks).toString('utf8');
      if (raw) { try { b = JSON.parse(raw); } catch (e) { return sendJson(res, { error: 'The body must be JSON.' }, 400); } }
      if (!b || typeof b !== 'object') b = {};
      try { cb(b); } catch (e) { if (!res.headersSent) sendJson(res, { error: 'That request makes no sense.' }, 400); }   // a strange body must never stop the server
    });
  }
  function sendFile(res, name, code) {
    const safeName = path.basename(name || ''); // no folders, so nobody can read files outside ./public
    const full = path.join(publicDir, safeName);
    fs.readFile(full, (err, data) => {
      if (err && opts.lostPage && !code && !path.extname(safeName)) return sendFile(res, opts.lostPage, 404);   // a wrong address gets a page with a way back
      if (err || !safeName) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
      res.writeHead(code || 200, { 'Content-Type': TYPES[path.extname(safeName)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  }
  // Slow path ("polling"): the phone asks again every 2 seconds. Same people, same messages, same state.
  function slowReply(res, b, ctx) {
    if (b.role === 'screen') {
      const host = ctx.host || b.host === hostCode;
      if (b.msg && typeof b.msg.t === 'string') { dispatch(null, b.msg, { role: 'screen', host }); flush(); }
      return sendJson(res, '{"you":' + JSON.stringify({ t: 'you', role: 'screen', host }) + ',"inbox":[],"state":' + current().screen + '}');
    }
    const p = getPerson(b.key, b.name);
    if (!p) return sendJson(res, { error: 'Cannot join: bad key or the room is full.' }, 400);
    const was = isOnline(p); p.lastPoll = Date.now(); if (!was) { p.wasOn = true; changed(); }
    if (b.msg && typeof b.msg === 'object' && typeof b.msg.t === 'string' && b.msg.t !== 'hello') { stats.messagesIn++; dispatch(p, b.msg, { role: 'phone', host: false }); }
    flush();
    const inbox = p.inbox; p.inbox = [];
    sendJson(res, '{"you":' + JSON.stringify(youMsg(p)) + ',"inbox":' + JSON.stringify(inbox) + ',"state":' + current().phone + '}');
  }

  const server = http.createServer((req, res) => {
    let url; try { url = new URL(req.url, 'http://x'); } catch (e) { res.writeHead(400); return res.end(); }
    const p = url.pathname;
    const local = isLocalReq(req);
    const ctx = { local, host: local || url.searchParams.get('host') === hostCode || req.headers['x-host-code'] === hostCode };
    if (req.method === 'GET') {
      if (p === '/' && opts.frontPage && !ctx.host) return sendFile(res, opts.frontPage);   // a visitor gets the website, this laptop and the host link the big screen
      if (p === '/' || p === '/screen') return sendFile(res, 'screen.html');
      if (opts.pages && opts.pages[p]) return sendFile(res, opts.pages[p]);
      if (p === '/p' || p === '/phone' || p === '/join') return sendFile(res, 'phone.html');
      if (p === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
      if (p === '/api/info') { const i = info(); if (!local) { delete i.addresses; delete i.rssMb; } return sendJson(res, i); }   // a visitor need not know this laptop's other addresses
      if (p === '/room-config.js') { // tells the page whether it may open a live link
        res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' });
        return res.end('window.ROOMKIT=' + JSON.stringify({ live: !liveOff || local, pollMs }) + ';');
      }
      if (p === '/qr.svg') {
        const text = (url.searchParams.get('text') || joinUrl()).slice(0, 600);
        let svg; try { svg = qrSvg(text); } catch (e) { res.writeHead(400); return res.end('text too long for a QR code'); }
        res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' }); return res.end(svg);
      }
    }
    if (req.method === 'POST' && p === '/api/msg') return readBody(req, res, (b) => slowReply(res, b, ctx));
    // Host only: change the address in the QR code while running, e.g. after starting a tunnel. {"url":""} clears it.
    if (req.method === 'POST' && p === '/api/origin') {
      if (!ctx.host) return sendJson(res, { error: 'Host only.' }, 403);
      return readBody(req, res, (b) => {
        const u = String(b.url || '').trim().replace(/\/+$/, '');
        if (u && !/^https?:\/\/[^\s/]+$/.test(u)) return sendJson(res, { error: 'Give an address like https://name.example.com' }, 400);
        publicUrl = u; sendJson(res, { joinUrl: joinUrl() });
      });
    }
    if (app.http) {
      const handled = safe(() => app.http(room, req, res, url, { json: sendJson, body: readBody, ctx }));
      if (handled) return;
    }
    if (req.method === 'GET') return sendFile(res, p.slice(1));
    res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found');
  });
  server.on('clientError', (err, socket) => { try { socket.destroy(); } catch (e) { /* ignore */ } });
  server.on('upgrade', (req, socket, head) => {
    const key = req.headers['sec-websocket-key'];
    if (req.url.split('?')[0] !== '/ws' || String(req.headers.upgrade || '').toLowerCase() !== 'websocket' || !key) return socket.destroy();
    if (liveOff && !isLocalReq(req)) return socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    const accept = crypto.createHash('sha1').update(key + WS_MAGIC).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    attach(socket, req, head);
  });

  // Every 5 seconds: heartbeat to every link, cut links that went silent, notice slow-path phones that left.
  const HB = frame(1, Buffer.from('{"t":"hb"}'));
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const c of conns) { if (now - c.lastSeen > silentMs) c.drop(); else c.raw(HB); }
    let ch = false;
    for (const p of people.values()) {
      const on = isOnline(p);
      if (on !== p.wasOn) { p.wasOn = on; ch = true; }
      if (!on && now - p.lastSeen > forgetAfterMs) { people.delete(p.id); if (app.onLeave) safe(() => app.onLeave(room, p)); ch = true; }
    }
    if (ch) changed();
  }, sweepMs);

  function close(cb) { clearInterval(sweep); for (const c of [...conns]) c.drop(); server.close(cb); }

  room.server = server;
  if (app.init) safe(() => app.init(room));
  server.listen(port, bind, () => {
    console.log(`Room kit is running.  Big screen: http://127.0.0.1:${port}/   Phones join: ${joinUrl()}`);
    if (!lan && !publicUrl) console.log('Local test mode: only this laptop can open it. For phones on the same Wi-Fi, start with:  node server.js --lan');
    if (liveOff) console.log(`Slow mode: visitors ask every ${pollMs} ms and get no live link (for a quick tunnel with a big room).`);
    if (lan) console.log('Addresses of this laptop: ' + (lanAddresses().map((a) => `${a.address} (${a.name})`).join(', ') || 'none found') + ``);
    console.log(`Host code (only needed when the big screen runs on another device: open /?host=${hostCode})`);
    if (opts.onListening) opts.onListening(room);
  });
  return room;
}

module.exports = { startRoom, qrSvg, lanAddresses, cleanName };
