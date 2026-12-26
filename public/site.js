// The website of BlindRouter: front page, models, one model, routers, chat, activity, credits, how it works. No library, no tracking.
// Everything shown comes from the server's own record (/api/routes, /api/account, /api/chat) or from this browser.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); }, main = $('main'), query = new URLSearchParams(location.search);
  var page = location.pathname.slice(1); if (page && ['home', 'models', 'model', 'routers', 'chat', 'activity', 'credits', 'how', 'agent'].indexOf(page) < 0) page = 'lost'; page = page || 'home';
  var VOTE = 'https://sepolia.arbiscan.io/tx/0xb4e98a97faa992f033103d87577efa4990748607df2940804e0f6c7ee0a2de59', CASE = 'https://v2-testnet.kleros.builders/#/cases/277', RULED = 'https://sepolia.arbiscan.io/tx/0x836d7ebe9532bea894097fb8db82b83ca77d8885484a10f0497c455cf670342d', GIT = 'https://github.com/sonozaki7/blindrouter';
  var ICON = {
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>', plus: '<path d="M12 5v14M5 12h14"/>', menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    bill: '<path d="M4 2v20l2.700-1.500L9.300 22l2.700-1.500 2.700 1.500 2.600-1.500L20 22V2l-2.700 1.500L14.700 2 12 3.500 9.300 2 6.700 3.500z"/><path d="M8 8.500h8M8 13h8"/>',
    check: '<path d="M20 6 9 17l-5-5"/>', cross: '<path d="M18 6 6 18M6 6l12 12"/>', dash: '<path d="M5 12h14"/>', dot: '<circle cx="12" cy="12" r="5"/>', up: '<path d="M12 19V5M5 12l7-7 7 7"/>', right: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    alert: '<path d="M12 9v4M12 17h.01M10.300 3.900 1.800 18a2 2 0 0 0 1.700 3h17a2 2 0 0 0 1.700-3L13.700 3.900a2 2 0 0 0-3.400 0z"/>',
    scale: '<path d="M16 16l3-8 3 8a5 5 0 0 1-6 0zM2 16l3-8 3 8a5 5 0 0 1-6 0zM7 21h10M12 3v18M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
    eyeoff: '<path d="M17.900 17.900A10 10 0 0 1 12 20c-7 0-11-8-11-8a18.500 18.500 0 0 1 5.100-5.900M9.900 4.200A9 9 0 0 1 12 4c7 0 11 8 11 8a18.500 18.500 0 0 1-2.200 3.200M1 1l22 22"/>',
    coins: '<circle cx="8" cy="8" r="6"/><path d="M18.100 10.400A6 6 0 1 1 10.300 18M7 6h1v4"/>', eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
    card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>', dollar: '<circle cx="12" cy="12" r="10"/><path d="M15.500 8.500c-.6-1-1.800-1.500-3.500-1.500-2 0-3.300.9-3.300 2.400 0 3.400 7 1.500 7 5 0 1.600-1.500 2.600-3.700 2.600-1.900 0-3.300-.7-3.800-1.900M12 5v14"/>',
    chip: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 1v4M15 1v4M9 19v4M15 19v4M1 9h4M1 15h4M19 9h4M19 15h4"/><path d="m9 12 2 2 4-4"/>', hand: '<path d="M18 11V6a2 2 0 0 0-4 0v5V4a2 2 0 0 0-4 0v7V6a2 2 0 0 0-4 0v8M18 8a2 2 0 0 1 4 0v6a8 8 0 0 1-8 8h-2c-2.800 0-4.500-.9-6-2.300l-3.600-3.600a2 2 0 0 1 2.800-2.800L7 15"/>',
    gem: '<path d="M12 2 5 12.500 12 16l7-3.500zM5 15.500 12 22l7-6.500L12 19z"/>', play: '<path d="M7 4v16l13-8z"/>', wallet: '<path d="M20 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5"/><path d="M16.500 14h.01"/>'
  };
  function el(tag, cls, kids) { var e = document.createElement(tag); if (cls) e.className = cls; [].concat(kids == null ? [] : kids).forEach(function (k) { if (k != null && k !== false) e.appendChild(typeof k === 'object' ? k : document.createTextNode(String(k))); }); return e; }
  function ic(n) { var s = el('span', 'ic'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + ICON[n] + '</svg>'; return s; }
  function link(cls, href, kids) { var a = el('a', cls, kids); a.href = href; return a; }
  function button(cls, kids, fn) { var b = el('button', cls, kids); b.type = 'button'; b.onclick = fn; return b; }
  function tip(e, text) { e.title = text; return e; }
  function table(cls, heads, body) { return el('table', cls, [el('thead', '', el('tr', '', heads.map(function (h) { var t = el('th', /^>/.test(h) ? 'r' : '', h.replace(/^>/, '')); t.scope = 'col'; return t; }))), body]); }
  function kv(label, value, cls) { return el('td', 'kv ' + (cls || ''), [el('span', 'lbl', label), value != null && typeof value === 'object' ? value : el('span', '', value == null ? '–' : value)]); }
  var many = function (n, word) { return n.toLocaleString('en') + ' ' + word + (n === 1 ? '' : 's'); };
  // Money: whole cents where that is exact, more digits where a chat costs a tiny part of a cent.
  function usd(v) { var n = Number(v) || 0; if (Math.abs(n * 100 - Math.round(n * 100)) < 1e-7) return '$' + n.toFixed(2); return '$' + n.toFixed(6).replace(/0+$/, ''); }
  function clock(t) { return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  var short = function (h) { return h ? h.slice(0, 8) + '…' + h.slice(-6) : '–'; };

  // ---------------------------------------------------------------- this visitor: a long random number for the account, and the chats, both only in this browser
  var mem = {};
  function load(k) { try { var v = localStorage.getItem(k); if (v != null) return JSON.parse(v); } catch (e) { /* private browsing */ } return mem[k] == null ? null : mem[k]; }
  function save(k, v) { mem[k] = v; try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* only this page remembers */ } }
  if (query.get('fresh')) { save('blindrouter.key', null); save('blindrouter.chats', null); history.replaceState(null, '', location.pathname); }
  var mine = load('blindrouter.chats') || [];
  function keep() { mine = mine.slice(-60); save('blindrouter.chats', mine); }
  function put(c) { for (var i = 0; i < mine.length; i++) if (mine[i].id === c.id) { mine[i] = c; keep(); return; } mine.push(c); keep(); }
  function web(method, path, body) {
    var h = { 'content-type': 'application/json' }, k = load('blindrouter.key'); if (k) h['x-account'] = k;
    return fetch(path, { method: method, cache: 'no-store', headers: h, body: body ? JSON.stringify(body) : undefined }).then(function (r) { return r.json(); }).then(function (j) { if (j && j.key && path !== '/api/routes') save('blindrouter.key', j.key); return j; });
  }
  var info = null, purse = null, chosen = Number(query.get('r')) || 0, end = { paid: 1, refunded: 1, unbilled: 1, failed: 1 };
  function route(id) { return info.routes.filter(function (r) { return r.id === id; })[0]; }
  function cents(v) { return '$' + (Math.round(Number(v) * 100) / 100).toFixed(2); }
  function showPurse() { var p = $('purse'); p.textContent = ''; p.appendChild(ic('wallet')); p.appendChild(el('span', '', cents(purse.credits))); }
  function refresh() { return web('GET', '/api/account').then(function (a) { purse = a; showPurse(); return a; }); }

  // A model is named by the AI that answers, and by the example router that carries the chat to it.
  function model(r) {
    if (r.real) return { name: 'DeepSeek Chat', say: 'The real DeepSeek. Answers in this demo are short.' };
    if (r.cheats) return { name: 'Demo AI', say: 'Its router plays a dishonest one and bills ten times too much. Watch your app catch it.' };
    return { name: 'Demo AI', say: 'Scripted answers from a stand-in AI behind an honest router. The receipt and the payment work the same.' };
  }
  var behind = function (r) { return r.real ? 'DeepSeek, real AI' : 'demo AI'; };
  function kind(r) { return r.real ? el('span', 'tag ok', 'real AI') : r.cheats ? el('span', 'tag bad', 'plays a dishonest router') : null; }
  // Who can read the chat at the AI company: the same words on every page.
  var LEVEL = { 1: ['eye', 'AI company reads your chat', 'It must read your chat to answer, and nothing stops it from keeping it.'], 2: ['hand', 'AI company promises not to keep it', 'A promise, not a proof.'],
    3: ['chip', 'Sealed chip, proof checked first', 'Your browser checked the chip\'s signed statement before a word was sent. The chip is a stand-in: our server signs in its place.'] };
  function level(n) { var l = LEVEL[n]; return l ? tip(el('span', 'lvl l' + n, [ic(l[0]), l[1], n === 3 ? el('small', '', 'stand-in chip') : null]), l[2]) : null; }
  // Level 3: this browser picks a random number, gets the chip's statement for it, and checks it. Only then the chat is sent.
  function proof(r, swap) {
    if (r.level !== 3) return Promise.resolve({ ok: true });
    if (!window.crypto || !crypto.subtle) return Promise.resolve({ ok: true, why: 'This browser cannot check here. The server does it before sending.' });
    var a = new Uint8Array(16), nonce = ''; crypto.getRandomValues(a); a.forEach(function (b) { nonce += ('0' + b.toString(16)).slice(-2); });
    return Promise.all([web('GET', '/api/routes'), web('GET', '/api/sealed?route=' + r.id + '&nonce=' + nonce + (swap ? '&swap=1' : ''))]).then(function (x) {
      var now = x[0].routes.filter(function (q) { return q.id === r.id; })[0];
      return window.sealedCheck(x[1].statement, Object.assign({ nonce: nonce }, now.chip)).then(function (v) { return { ok: v.ok, why: v.why, statement: x[1].statement }; });
    });
  }
  function av(r, big) { return el('span', 'av p' + r.id + (big ? ' big' : ''), r.name.charAt(0)); }
  var perM = function () { return usd(Number(info.price) * 1e6) + ' per 1M tokens'; };

  // ---------------------------------------------------------------- the chat box (front page and chat page)
  var DEMO = 'How do I ask my boss for a raise?', IDEAS = [['Explain my blood test', 'Explain my blood test: LDL 162, HbA1c 5.9, vitamin D 18. (Made-up example values)', 'made-up example'], 'Is this lump on my neck serious?', DEMO, 'Should I tell my co-founder I want out?'];
  function composer(onSend) {
    var ta = el('textarea'); ta.rows = 2; ta.maxLength = 160; ta.placeholder = 'Ask a question'; ta.setAttribute('aria-label', 'Your question');
    var go = tip(button('send', ic('up'), fire), 'Send'); go.setAttribute('aria-label', 'Send');
    var chips = el('div', 'chips'); chips.setAttribute('role', 'radiogroup'); chips.setAttribute('aria-label', 'Example router');
    info.routes.forEach(function (r) {
      var b = button('chip p' + r.id, [av(r), r.name, el('small', r.cheats ? 'down' : r.real ? 'up' : '', '→ ' + (r.cheats ? 'demo AI, plays a dishonest router' : behind(r)))], function () { chosen = r.id; box.paint(); ta.focus(); });
      b.dataset.r = r.id; b.setAttribute('role', 'radio'); chips.appendChild(b);
    });
    function fire() { var t = ta.value.trim(); if (!t) { ta.focus(); return; } onSend(t, chosen, ta); }
    ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); fire(); } });
    var box = el('div', 'box', [ta, el('div', 'row', [el('div', 'pickers', [el('small', '', 'Send through an example router'), chips]), go])]); box.ta = ta; box.go = go;
    box.paint = function () { Array.prototype.forEach.call(chips.children, function (b) { b.setAttribute('aria-checked', String(Number(b.dataset.r) === chosen)); }); }; box.paint(); return box;
  }
  var warn = function () { return el('p', 'fine', 'Demo: this website stands in for your app. Do not type real secrets.'); };

  function record(r) { var x = r.record; return el('span', '', !x.matched && !x.lost ? x.missed ? el('span', 'muted', many(x.missed, 'overcharge') + ', nobody objected') : null : [x.matched ? el('span', 'up', many(x.matched, 'bill') + ' matched') : null, x.matched && x.lost ? ', ' : null, x.lost ? el('span', 'down', many(x.lost, 'overcharge') + ' caught') : null]); }

  // ---------------------------------------------------------------- front page
  // Other private routers, as their own pages describe them. Every line was read on 27 December 2026 at the address it links to.
  var OTHERS = [   // the sign in front: 1 good for you, 0 not, 2 partly
    ['OpenRouter, private (:tee) models', 'https://openrouter.ai/blog/announcements/tee-encrypted-inference/', [0, 'No, it reads it before sealing it'], [2, 'Only models in such chips'], [0, 'No automatic refund described']],
    ['OLLM with Phala', 'https://docs.phala.com/phala-cloud/confidential-ai/faqs', [2, 'Except inside a protected chip'], [2, 'Only models in such chips'], [0, 'No automatic refund described']],
    ['Reclaim llm-x402', 'https://github.com/reclaimprotocol/llm-x402', [0, 'No. It proves which model answered'], [1, 'Yes'], [2, 'Fixed price per request']],
    ['Routstr', 'https://docs.routstr.com/client/payments/', [2, 'Only in its Tinfoil mode'], [1, 'Yes'], [2, 'Only unused money comes back']]
  ];
  function versus() {
    var b = el('tbody'), L = ['Router', 'Chat hidden', 'Any AI company', 'Overcharged'];
    var sign = function (c) { return el('span', 'sign s' + c[0], [ic(['cross', 'check', 'dash'][c[0]]), el('span', '', c[1])]); };
    var tr = function (cls, cells) { return el('tr', cls, cells.map(function (c, i) { return i ? kv(L[i], sign(c)) : el('td', '', c); })); };
    b.appendChild(tr('us', [el('b', '', 'BlindRouter'), [1, 'Yes, it holds half of a key'], [1, 'Yes'], [1, 'You get your money back']]));
    OTHERS.forEach(function (o) { b.appendChild(tr('', [link('', o[1], o[0]), o[2], o[3], o[4]])); });
    return el('div', 'card scroll vs', table('stack', ['', 'Is your chat hidden from the router?', 'Works with ordinary AI companies', 'If you are overcharged'], b));
  }
  // Three small drawings, one idea each: sealed on the way, a receipt without words, a bill ten times its receipt.
  var ART = {
    sealed: '<g fill="none" stroke="#191714" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><rect x="22" y="58" width="46" height="78" rx="9"/><path d="M39 124h12"/><rect x="292" y="70" width="50" height="50" rx="9"/><path d="M306 70v-10M328 70v-10M306 130v-10M328 130v-10M292 84h-9M292 106h-9M351 84h-9M351 106h-9"/></g><path d="M317 82l4 9 9 4-9 4-4 9-4-9-9-4 9-4z" fill="#191714"/><rect x="82" y="76" width="188" height="42" rx="21" fill="#fff" stroke="#0b7f57" stroke-width="4"/><text class="flow1" x="176" y="103" text-anchor="middle" font-size="17" font-family="ui-monospace,Menlo,monospace" fill="#6d655a">7f a2 c9 1e b8 04</text><g transform="translate(176 48)"><circle r="21" fill="#0b7f57"/><path d="M-11-3C-6 5 6 5 11-3M-7 3l-3 5M0 5v6M7 3l3 5" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/></g><g font-size="16" font-weight="650" text-anchor="middle" fill="#191714"><text x="45" y="164">You</text><text x="176" y="146">Router</text><text x="317" y="164">AI</text></g>',
    receipt: '<path d="M112 18h136v146l-11.300 9-11.300-9-11.300 9-11.300-9-11.400 9-11.300-9-11.300 9-11.300-9-11.400 9-11.300-9-11.300 9-11.500-9z" fill="#fff" stroke="#191714" stroke-width="4" stroke-linejoin="round"/><g fill="#191714"><rect x="130" y="40" width="100" height="13" rx="3"/><rect x="130" y="60" width="66" height="13" rx="3"/></g><text x="130" y="116" font-size="36" font-weight="800" letter-spacing="-1" fill="#0b7f57">28</text><text x="130" y="138" font-size="16" fill="#6d655a">tokens used</text><g transform="translate(248 150)"><circle r="24" fill="#a8741a"/><path d="M-10 0l7 7 13-14" fill="none" stroke="#fff" stroke-width="4.500" stroke-linecap="round" stroke-linejoin="round"/></g>',
    bars: '<g font-size="16" font-weight="650" fill="#191714"><text x="24" y="38">Receipt</text><text x="24" y="104">Bill</text></g><rect x="24" y="48" width="29" height="26" rx="6" fill="#0b7f57"/><text x="62" y="68" font-size="20" font-weight="800" fill="#0b7f57">28</text><rect x="24" y="114" width="262" height="26" rx="6" fill="#cb3a20"/><text x="296" y="134" font-size="20" font-weight="800" fill="#c9341f">280</text><path d="M66 164h-26m0 0l8-8m-8 8l8 8" transform="translate(0 4)" fill="none" stroke="#0b7f57" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><text x="76" y="174" font-size="17" font-weight="700" fill="#0b7f57">your money comes back</text>'
  };
  function art(n) { var s = el('span', 'art'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = '<svg viewBox="0 0 360 186" font-family="system-ui,-apple-system,sans-serif">' + ART[n] + '</svg>'; return s; }
  function trio() {
    var one = function (cls, pic, b, t) { return el('li', cls, [art(pic), el('b', '', b), el('span', '', t)]); };
    return el('ul', 'trio', [one('go', 'sealed', 'The router cannot read it', 'It holds only half of the key.'), one('sun', 'receipt', 'It must show a receipt', 'How much you used. Never what you said.'), one('stop', 'bars', 'Overcharged? Money back', 'Your app objects by itself. The router\'s deposit pays.')]);
  }
  var top = function (title, line, right) { return el('div', 'head', [el('div', '', [el('h2', 'h', title), line ? el('p', '', line) : null]), right]); };
  function home() {
    document.title = 'BlindRouter: the AI router you don\'t have to trust';
    var w = el('div', 'wrap'), box = composer(function (t, r) { try { sessionStorage.setItem('blindrouter.ask', JSON.stringify({ t: t, r: r })); } catch (e) { /* the chat page then opens empty */ } location.href = '/chat'; });
    w.appendChild(el('div', 'hero', [el('div', '', [el('h1', '', 'The AI router you don\'t have to trust'), el('p', 'sub', ['It carries your chat to an AI company, but cannot read it. ', link('', GIT, 'The code is open'), ', so you can check that for yourself.']),
      el('div', 'acts', link('btn main', '/chat', 'Start chatting'))]),
      el('div', 'stage', [box, warn()])]));
    w.appendChild(trio());
    var liar = info.routes.filter(function (r) { return r.cheats; })[0];
    if (liar) w.appendChild(el('div', 'card caught', [el('div', '', [el('h2', 'h', 'See a router get caught'), el('p', '', liar.name + ', our example cheater, bills ten times what its own receipt shows.'), link('btn main', '/chat?r=' + liar.id + '&demo=1', ['Watch ' + liar.name + ' get caught', ic('right')])]),
      el('div', 'versus num', [el('div', '', [el('b', 'x', '10×'), el('small', '', 'the bill')]), el('span', 'ne', '≠'), el('div', '', [el('b', '', '1×'), el('small', '', 'the receipt')])])]));
    w.appendChild(el('section', '', [top('Three example routers to try', 'Made-up companies that carry your chat to an AI. Each loses its deposit of ' + usd(info.deposit) + ' if it overcharges.', link('more', '/routers', ['Compare', ic('right')])),
      el('div', 'three', info.routes.map(function (r) { var x = r.record; return link('card mini', '/model?r=' + r.id, [av(r, true), el('span', '', [el('b', '', r.name), el('small', r.cheats ? 'down' : r.real ? 'up' : '', r.cheats ? 'plays a dishonest router' : '→ ' + behind(r))]), el('span', 'right num', [el('small', x.lost ? 'down' : 'up', x.lost ? many(x.lost, 'overcharge') + ' caught' : x.matched ? many(x.matched, 'bill') + ' matched' : '')])]); }))]));
    w.appendChild(el('section', '', [top('How it differs from other private routers', 'As their own pages describe them on 27 December 2026.'), versus()]));
    w.appendChild(el('p', 'limits', ['Demo with test money. The AI company still reads your chat. Not audited. ', link('', '/how', 'How it works →')]));
    main.appendChild(w);
  }

  // ---------------------------------------------------------------- how it works: the steps, the limits, the court, what is next
  function how() {
    document.title = 'How it works - BlindRouter';
    var w = el('div', 'story'), part = function (cls, kids) { w.appendChild(el('section', cls, el('div', 'wrap', kids))); }, items = function (i, a) { return el('ul', '', a.map(function (t) { return el('li', '', [ic(i), el('span', '', t)]); })); };
    var img = el('img', 'wide'); img.src = '/how.svg'; img.alt = 'Your app and the router each hold half the key of one connection to the AI company. The router signs a receipt that shows only the token count. If the bill matches, the router is paid. If it is higher, a jury rules and the router loses its deposit.'; img.width = 1600; img.height = 860;
    part('open', [el('h1', '', 'One chat. One key, cut in two.'), el('p', 'sub', 'The company in the middle carries your chat, but cannot open it.'), img, trio()]);
    // who can read what
    var see = function (yes, t) { return el('td', yes ? 'yes' : 'no', el('span', '', [ic(yes ? 'eye' : 'eyeoff'), t || (yes ? 'Sees it' : 'Cannot')])); }, line = function (t, a) { var h = el('th', '', t); h.scope = 'row'; return el('tr', '', [h].concat(a.map(function (y) { return see(y); }))); };
    var grid = el('tbody', '', [line('What you ask', [1, 0, 1]), line('What the AI answers', [1, 0, 1]), line('When, and how much', [1, 1, 1])]);
    part('tint', [el('h2', 'h', 'Who can read your chat?'), el('div', 'who-sees', table('', ['', 'You', 'Router', 'AI company'], grid)), el('p', 'big', ['The router is blind. The AI company is not: ', el('b', '', 'it must read your chat to answer.'), ' A sealed chip would close that gap. ', link('', '/model?r=2', 'Birch shows the check'), ', with a stand-in chip.'])]);
    // what happens to a cheater
    var stop = function (n, i, b, t, cls) { return el('li', cls || '', [el('span', 'dot', ic(i)), el('b', '', b), el('span', '', t)]); };
    part('', [el('h2', 'h', 'What if the router cheats?'), el('p', 'sub', 'It put down a deposit first. That is what it loses.'),
      el('ol', 'road', [stop(1, 'alert', 'Your app objects', 'The bill is higher than the receipt.'), stop(2, 'bill', 'A quick first decision', 'Two numbers to compare. Never your chat.'), stop(3, 'scale', 'Appeal to Kleros', 'Only if somebody disagrees. An online jury, drawn at random.'), stop(4, 'coins', 'The money moves', 'A program pays it out, not us.', 'hot')]),
      el('div', 'split', [el('div', 'half good', [el('b', 'num', '50%'), el('span', '', 'of the deposit goes to the people it overcharged')]), el('div', 'half gone', [el('b', 'num', '50%'), el('span', '', 'is destroyed')])]),
      el('div', 'duo2', [el('div', '', [el('b', 'huge num', '1'), el('p', '', [el('b', '', 'case for everybody'), ' a router overcharged in a round, not one case per chat.'])]), el('div', '', [el('b', 'huge num', '$0'), el('p', '', [el('b', '', 'in jury fees'), ' unless somebody appeals. Whoever appeals pays the fee.'])])]),
      el('p', 'fine', ['Kleros here is its real court program on our own copy of its test network, in the live show and for the agent below. The juror is our test account. In a normal chat on this website a small program plays the jury. ', 'We also took one test case through Kleros\' public test court: ', link('', RULED, 'its program told our contract "Overcharged"'), ', and the deposit moved. The juror there was our test account too. ', link('', CASE, 'A second test case'), ' is in Kleros\' Agentic Commerce Court, made for disputes between AI agents. Its juror is not ours and voted "Overcharged".']), link('btn line', '/agent', [ic('play'), 'Watch an agent catch one'])]);
    // today and next
    part('tint', [el('h2', 'h', 'What works, and what comes next'), el('div', 'plan', [
      el('div', 'now', [el('h3', '', 'Works today'), items('check', ['Chats the router cannot read', 'A signed receipt, no words in it', 'Money back for a padded bill', 'Appeal to Kleros in the live show', 'The check of a sealed chip\'s proof (stand-in chip)'])]),
      el('div', 'next', [el('h3', '', 'Next, not built yet'), items('plus', ['Open network: anyone can join as a router with a deposit', 'An AI company in a real sealed chip, so nobody can read your chat', 'Your app recounts, to catch an AI company that miscounts', 'The winner of an appeal gets the jury fee back', 'One case for a whole day of disputes'])])]),
      el('p', 'fine', 'This is a demo: test money, example routers, one with a scripted false bill, a test wallet that this website holds for you. Not audited.')]);
    part('ink', [el('div', '', [el('h2', '', 'Don\'t trust us. Read the code.'), el('p', '', 'Open source, MIT licence. Run the receipt checker yourself.')]), el('div', 'acts', [link('btn main', GIT, ['Open the code', ic('right')]), link('btn ghost', GIT + '/blob/main/THREAT-MODEL.md', 'Who could cheat'), link('btn ghost', '/tech.html', 'Under the hood')])]);
    main.appendChild(w);
  }

  // ---------------------------------------------------------------- a buyer with no human: runs public/agent.js here, with an account of its own
  function agent() {
    document.title = 'An agent that checks its bills - BlindRouter';
    var board = el('div', 'runs'), total = el('div'), go = button('btn main', [ic('play'), 'Run the agent'], run), key = null, cards = {};
    var judge = el('span', '', 'When you run it here, the court is the real Kleros program on our own copy of its test network, with our own test juror, and the 12 hours of waiting are skipped.');
    main.appendChild(el('div', 'wrap sheet agent', [el('h1', 'title', 'An agent that checks its own bills'), el('p', 'sub', 'A program buys AI answers. It reads each receipt and objects by itself.'), el('div', 'acts', go), board, total,
      el('div', 'card pad juror', [el('h2', '', [ic('scale'), 'An outside juror checked one too']), el('blockquote', '', '\u201cCedar billed 280 tokens for the objected chat while its matching receipt shows 28, so it overcharged.\u201d'),
        el('p', '', 'From our test case in Kleros\' public test court for AI agents. We do not control this juror: its reason is signed as an AI program, and says the check cost about 5 cents.'), el('p', 'links', [link('', CASE, 'The case'), link('', VOTE, 'The vote')])]),
      el('p', 'fine', ['Test money, example routers, scripted answers. The agent is a small program with fixed rules. ', judge]), el('p', 'links', [link('', RULED, 'A finished case with our own test juror'), link('', GIT + '/blob/main/public/agent.js', 'The agent\'s code')])]));
    function web(method, path, body) {
      return fetch(path, { method: method, cache: 'no-store', headers: Object.assign({ 'content-type': 'application/json' }, key ? { 'x-account': key } : {}), body: body ? JSON.stringify(body) : undefined })
        .then(function (r) { return r.json(); }).then(function (j) { if (j.key && path !== '/api/routes') key = j.key; return j; });
    }
    function bar(name, n, max, cls) { var i = el('i', cls); i.style.width = Math.max(3, 100 * n / max) + '%'; return el('div', 'bar', [el('small', '', name), el('span', 'track', i), el('b', 'num ' + cls, n)]); }
    function say(kind, job, text, x) {
      if (kind === 'open') { board.appendChild(el('p', 'opened', [ic('wallet'), text])); return; }
      if (kind === 'done') { setTimeout(function () { look(total); }, 60); total.className = 'half3'; [[x.bills, 'bills checked'], [x.objections, 'overcharge caught'], [0, 'humans needed']].forEach(function (t) { total.appendChild(el('div', '', [el('b', 'num', t[0]), el('span', '', t[1])])); }); return; }
      var c = cards[job];
      if (kind === 'ask') {
        c = cards[job] = { bars: el('div', 'bars'), path: el('ol', 'path') };
        c.box = el('div', 'card pad run p' + x.route.id, [el('div', 'who', [av(x.route), el('div', '', [el('b', '', x.question), el('small', '', 'through ' + x.route.name + (x.route.cheats ? ', plays a dishonest router' : ''))])]), c.bars, c.path]); board.appendChild(c.box);
        text = 'Asked';
      }
      if (kind === 'sealed') text = [text.split(' (')[0], el('small', '', 'A stand-in chip: our server signs in its place')];
      if (kind === 'receipt') { c.bars.appendChild(bar('Receipt', x.used, x.used, 'fair')); text = 'Receipt read'; }
      if (kind === 'match' || kind === 'over') { c.bars.textContent = ''; c.bars.appendChild(bar('Receipt', x.used, x.billed, 'fair')); c.bars.appendChild(bar('Bill', x.billed, x.billed, kind === 'over' ? 'much' : 'fair')); text = kind === 'match' ? 'The bill matches the receipt' : x.used ? 'The bill is ' + Math.round(x.billed / x.used * 10) / 10 + ' times the receipt' : 'The receipt shows no count'; }
      if (kind === 'jury' && !x.kleros) judge.textContent = 'Another small program plays the jury: the copy of the Kleros court is not available right now.';
      if (kind === 'ruling') text = [text, el('small', 'mono', x.tx ? 'transaction ' + short(x.tx) : '')];
      if (kind === 'refund') c.box.classList.add('won');
      var was = c.path.querySelector('.spin'); if (was) was.replaceWith(ic(/bad/.test(c.path.lastChild.className) ? 'alert' : 'check')); if (c.path.lastChild) c.path.lastChild.className = c.path.lastChild.className.replace('now', 'done');
      var last = { paid: 'check', refund: 'coins', none: 'eyeoff' }[kind];
      c.path.appendChild(el('li', (last ? 'done last ' : 'now ') + (kind === 'over' ? 'bad' : last ? 'good' : ''), [last ? ic(last) : el('span', 'spin'), el('span', '', text)]));
      if (kind === 'match') say('wait', job, 'Paid in 15 s, unless someone objects');
      if (kind !== 'paid') look(c.path.lastChild);
    }
    function look(x) { x.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }                 // the newest step is always on the screen
    function run() {
      board.textContent = ''; total.textContent = ''; total.className = ''; key = null; cards = {}; go.disabled = true;
      window.blindBuyer(web, say).catch(function (e) { Array.prototype.forEach.call(board.querySelectorAll('.spin'), function (s) { s.replaceWith(ic('dot')); }); board.appendChild(el('p', 'oops', e.message || 'That did not go through. Try again.')); })
        .then(function () { go.disabled = false; go.lastChild.textContent = 'Run it again'; });
    }
    go.disabled = true; var s = el('script'); s.src = '/agent.js'; s.onload = function () { go.disabled = false; }; s.onerror = function () { board.appendChild(el('p', 'oops', 'The agent did not load. Reload the page.')); }; document.body.appendChild(s);
  }

  // ---------------------------------------------------------------- models
  function models() {
    document.title = 'Models - BlindRouter';
    main.appendChild(el('div', 'wrap desk', [el('div', 'head', el('div', '', [el('h1', 'title', 'Models'), el('p', '', 'The AI that answers, and the example router that carries your chat to it.')])), el('div', 'three', info.routes.map(function (r) {
      return link('item p' + r.id, '/model?r=' + r.id, [av(r, true), el('b', '', model(r).name), el('span', 'thru', ['through ' + r.name, r.cheats || r.real ? kind(r) : el('span', 'tag', 'honest')]), level(r.level), el('span', 'num', perM()), record(r)]);
    }))]));
  }
  function oneModel() {
    var r = route(chosen), m = model(r), x = r.record, box = function (s, b) { return el('div', 'card num', [el('small', '', s), el('b', '', b)]); }, li = function (i, t) { return el('li', '', [ic(i), t]); };
    document.title = m.name + ' - BlindRouter';
    var key = el('div', 'card pad mono', r.key || 'off'); key.style.overflowWrap = 'anywhere'; key.style.marginTop = '10px';
    main.appendChild(el('div', 'wrap sheet', [el('div', 'head', [el('div', 'who', [av(r, true), el('h1', 'title', m.name + ', via ' + r.name)]), link('btn main', '/chat?r=' + r.id + (r.cheats ? '&demo=1' : ''), r.cheats ? 'Watch it get caught' : 'Try this model')]),
      el('div', 'slug', ['example router', kind(r), record(r)]), el('p', '', m.say),
      el('div', 'five num', [box('Price per 1M tokens', usd(Number(info.price) * 1e6)), box('Router\'s deposit', usd(info.deposit)), box('Held per chat', usd(info.hold)), x.receipts ? box('Receipt made in', (x.sec / x.receipts).toFixed(1) + ' s') : null]),
      el('h3', '', 'What the router sees'), el('div', 'sees', [el('div', 'card pad no', [el('b', '', 'Never'), el('ul', '', [li('eyeoff', 'What you ask'), li('eyeoff', 'What the AI answers')])]), el('div', 'card pad yes', [el('b', '', 'Always'), el('ul', '', [li('eye', 'That you asked, and when'), li('eye', 'Which AI company, and how many tokens')])])]),
      el('h3', '', 'Can the AI company read it?'), el('p', '', level(r.level)),
      r.level === 3 ? sealedPart(r) : null, el('details', '', [el('summary', '', 'The key that signs its receipts'), key])]));
  }
  function sealedPart(r) {
    var out = el('div', 'proof'), raw = el('pre'), more = el('details', '', [el('summary', '', 'The signed statement'), raw]); more.hidden = true;
    function go(swap) {
      return function () {
        proof(r, swap).then(function (v) {
          var top = document.querySelector('.sheet .lvl'); if (top) top.classList.toggle('off', !v.ok);                     // a refused proof: the green line above goes grey
          out.textContent = ''; out.appendChild(el('div', 'verdict ' + (v.ok ? 'ok' : 'bad'), [ic(v.ok ? 'check' : 'alert'), v.ok ? v.why || 'Proof is good: signed by the chip, the published program, the AI company\'s own key, just now. The chat may go.' : 'Refused, nothing is sent: ' + v.why + '.']));
          if (v.statement) { raw.textContent = JSON.stringify(v.statement, null, 1); more.hidden = false; }
        }).catch(function () { out.textContent = 'No connection to the server. Try again.'; });
      };
    }
    return el('div', 'card pad sealed', [el('p', '', 'A sealed chip is a computer part that even its owner cannot look into. It signs which program runs inside, and your browser checks that before sending.'),
      el('div', 'acts', [button('btn line small', [ic('chip'), 'Check the proof'], go(false)), button('btn line small', [ic('alert'), 'Swap the program'], go(true))]), out, more,
      el('p', 'fine', ['Stand-in chip: our server signs in its place, so this shows the check, not a real chip. ', link('', GIT + '/blob/main/sealed.js', 'The code')])]);
  }
  function lost() { document.title = 'Not found - BlindRouter'; main.appendChild(el('div', 'empty', [el('h1', 'h', 'This page does not exist'), link('btn main', '/home', 'Go to the front page')])); }
  function routers() {
    document.title = 'Routers - BlindRouter';
    var list = info.routes.slice().sort(function (a, b) { return (a.record.lost - b.record.lost) || (b.record.matched - a.record.matched); }), b = el('tbody');
    var words = list.reduce(function (a, r) { return a + r.record.words; }, 0);
    list.forEach(function (r) { var x = r.record; b.appendChild(el('tr', '', [el('td', '', el('div', 'who', [av(r, true), el('div', '', [el('span', 'duo', [link('', '/model?r=' + r.id, r.name), r.cheats || r.real ? kind(r) : el('span', 'tag', 'honest')]), el('small', '', '→ ' + behind(r))])])), kv('Bills matched', el('span', x.matched ? 'up' : '', x.matched), 'num'), kv('Overcharges', el('span', x.lost ? 'down' : '', x.lost), 'num'), kv('Tokens carried', x.tokens.toLocaleString('en'), 'num')])); });
    main.appendChild(el('div', 'wrap desk', [el('div', 'head', el('div', '', [el('h1', 'title', 'Routers'), el('p', '', 'Example companies for this demo. Each carries your chat to an AI company.')])), el('div', 'split', [el('div', 'half good', [el('b', 'num', words), el('span', '', 'words any router could read')]), el('div', 'half stake', [el('b', 'num', '$' + Number(info.deposit)), el('span', '', 'deposit each one loses if it overcharges')])]), el('div', 'card scroll', table('stack trio3', ['Router', 'Bills matched', 'Overcharges caught', 'Tokens carried'], b)), el('p', 'fine', 'Counted since the server last started. A caught router loses its deposit; in this demo Cedar then joins again with a new one.')]));
    main.lastChild.lastChild.style.marginTop = '14px';
  }

  // ---------------------------------------------------------------- activity: every chat with its receipt
  var STATE = { paid: ['ok', 'check', 'Paid'], refunded: ['ok', 'coins', 'Refunded'], unbilled: ['', 'eyeoff', 'No receipt, not paid'], failed: ['', 'alert', 'Did not finish'] };
  function stateTag(c) { var s = STATE[c.state] || ['sun', 'bill', 'Running']; return el('span', 'tag ' + s[0], [ic(s[1]), s[2]]); }
  function activity() {
    document.title = 'Activity - BlindRouter';
    var w = el('div', 'wrap desk'), sum = function (f) { return mine.reduce(function (a, c) { return a + (f(c) || 0); }, 0); }, box = function (s, b) { return el('div', 'card num', [el('small', '', s), el('b', '', b)]); };
    w.appendChild(el('div', 'head', el('div', '', [el('h1', 'title', 'Activity'), el('p', '', 'The bill of every chat, next to what its receipt shows.')]))); main.appendChild(w);
    if (!mine.length) { w.appendChild(el('div', 'card empty', [el('p', 'muted', 'Your first chat puts a receipt here.'), link('btn main', '/chat', 'Start a chat')])); return; }
    w.appendChild(el('div', 'four', [box('Overcharges caught', sum(function (c) { return c.state === 'refunded' ? 1 : 0; })), box('From routers that overcharged', usd(purse.refunded)), box('Spent', usd(purse.spent)), box('Tokens used', sum(function (c) { return c.tokens; }).toLocaleString('en'))]));
    var body = el('tbody');
    mine.slice().reverse().forEach(function (c) {
      var href = '/chat?id=' + c.id, r = route(c.route) || { id: c.route, name: c.name }, over = c.billed > c.tokens;
      var tr = el('tr', 'go', [kv('Time', clock(c.at), 'num'), el('td', '', el('div', 'who', [av(r), link('', href, c.name)])), el('td', '', el('div', 'cut', c.text)), kv('Used', c.tokens, 'num'), kv('Billed', el('span', over ? 'down strong' : '', c.billed == null ? '–' : c.billed), 'num'), kv('Cost', c.cost == null ? '–' : usd(c.cost), 'num'), kv('Receipt', stateTag(c))]);
      tr.onclick = function (e) { if (e.target.tagName !== 'A') location.href = href; }; body.appendChild(tr);
    });
    w.appendChild(el('div', 'card scroll', table('stack', ['Time', 'Router', 'You asked', 'Used', 'Billed', 'Cost', 'Receipt'], body)));
    var n = el('p', 'fine', 'This list is kept in your browser. The demo server forgets a chat after six hours.'); n.style.marginTop = '14px'; w.appendChild(n);
  }

  // ---------------------------------------------------------------- credits
  function credits() {
    document.title = 'Credits - BlindRouter';
    var way = 'card', amount = 10, left = el('div', 'card pad purse'), right = el('div', 'card pad'), log = el('div'), busy = false, oops = el('p', 'oops'), done = el('div');
    var WAYS = [['card', 'card', 'Card', 'test card'], ['usdc', 'dollar', 'USDC', 'digital dollars'], ['crypto', 'gem', 'ETH', 'crypto']];
    main.appendChild(el('div', 'wrap desk', [el('div', 'head', [el('div', '', [el('h1', 'title', 'Credits'), el('p', '', 'Held by a program that pays a router only against a receipt.')]), el('span', 'tag sun', 'Demo: test money')]), el('div', 'pay', [left, right]),
      el('section', '', [el('div', 'head', el('h2', 'title', 'Where your money goes')), el('ol', 'card flow', [flow('plus', 'You add credits', 'By card, USDC or ETH.'), flow('lock', usd(info.hold) + ' is held per chat', 'The most one chat can cost.'), flow('bill', 'Receipt in, fee out', 'The router gets what its receipt shows. The rest comes back.'), flow('coins', 'Bill too high? Money back', 'Plus half of the router\'s deposit.')])]),
      log, el('details', '', [el('summary', '', 'With real money, how would this work?'), real()])]));
    function flow(i, b, t) { return el('li', '', [ic(i), el('b', '', b), el('span', '', el('span', '', t))]); }
    function real() {
      var d = el('div', 'card pad'); d.style.marginTop = '10px'; var row = function (b, t) { var p = el('p', '', [el('b', '', b + ' '), t]); p.style.margin = '0 0 9px'; return p; };
      [row('Wallet.', 'You sign with your own. Today: this website holds a test wallet for you.'), row('Card.', 'A card company checks and charges the card, turns the money into USDC, and pays it into your contract. Today: a test card that no bank sees.'), row('USDC.', 'Your own wallet pays into the contract. Today: a play coin on our test chain, with the same three steps.'), row('ETH and other crypto.', 'The wallet swaps it into USDC on the way in, so your credits do not swing with a price. Today: test ETH, counted as $1 each.'), row('Not built yet.', 'Real payments, sign-in, an outside check of the contract, and the paperwork a payment service needs.')].forEach(function (p) { d.appendChild(p); }); return d;
    }
    function drawLeft() {
      left.textContent = ''; var row = function (t, v, cls) { return el('div', '', [el('dt', '', t), el('dd', 'num ' + (cls || ''), v)]); };
      left.appendChild(el('span', 'muted', 'Your credits')); left.appendChild(tip(el('b', 'big num', cents(purse.credits)), usd(purse.credits)));
      if (!purse.contract) left.appendChild(el('p', 'fine', 'A gift to start with.'));
      var dl = el('dl', '', [row('Held for chats', usd(purse.held)), row('Paid to routers', usd(purse.spent)), row('From routers that overcharged', usd(purse.refunded))]);
      left.appendChild(dl);
      if (purse.contract) left.appendChild(el('details', '', [el('summary', '', 'Technical details'), el('dl', '', [row('Exact credits', usd(purse.credits)), row('Your contract', purse.contract, 'mono'), row('Your test wallet', purse.wallet, 'mono')])]));
      if (purse.contract && Number(purse.credits) > 0) { var b = tip(button('btn line wide', 'Take it all out', function () { b.disabled = true; web('POST', '/api/cashout', {}).then(function (a) { if (a.error) { oops.textContent = a.error; b.disabled = false; return; } purse = a; showPurse(); drawLeft(); drawLog(); }); }), 'Unused credits stay yours: the contract pays them to your test wallet'); left.appendChild(b); }
    }
    function drawRight() {
      right.textContent = ''; var ways = el('div', 'ways'); ways.setAttribute('role', 'radiogroup'); ways.setAttribute('aria-label', 'Pay with');
      WAYS.forEach(function (w) { var b = button('way', [ic(w[1]), w[2], el('small', '', w[3])], function () { if (busy) return; way = w[0]; done.textContent = ''; drawRight(); }); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(way === w[0])); ways.appendChild(b); });
      var own = el('input', 'num'); own.type = 'number'; own.min = 1; own.max = info.topMax; own.step = '0.01'; own.setAttribute('aria-label', 'Other amount in dollars'); own.placeholder = 'Other'; if ([5, 10, 25].indexOf(amount) < 0) own.value = amount;
      var sums = el('div', 'sums num', [5, 10, 25].map(function (n) { var b = button('', '$' + n, function () { amount = n; own.value = ''; paint(); }); b.dataset.n = n; return b; }).concat(el('label', '', ['$', own]))); own.oninput = function () { amount = Number(own.value) || 0; paint(); };
      var part;
      if (way === 'card') { var f = function (t, v) { var i = el('input', 'num'); i.value = v; i.readOnly = true; i.tabIndex = -1; return el('label', '', [t, i]); }; part = el('div', 'plastic', [f('Test card number', '4242 4242 4242 4242'), f('Expires', '12 / 34'), f('CVC', '123')]); }
      else part = el('div', 'wallet', [ic('wallet'), el('span', '', way === 'usdc' ? 'Test wallet, with play USDC on our own test chain' : 'Test wallet, with test ETH on our own test chain. 1 test ETH counts as $1')]);
      var pay = button('btn main wide', '', fire);
      function paint() { Array.prototype.forEach.call(sums.querySelectorAll('button'), function (b) { b.setAttribute('aria-pressed', String(Number(b.dataset.n) === amount)); }); pay.textContent = 'Add ' + usd(amount) + ' of test credit'; pay.disabled = busy || !(amount >= 1 && amount <= info.topMax); }
      function fire() {
        busy = true; oops.textContent = ''; done.textContent = ''; pay.textContent = ''; pay.appendChild(el('span', 'spin')); pay.appendChild(document.createTextNode(way === 'card' ? 'Paying with the test card' : 'Waiting for the test wallet')); pay.disabled = true;
        web('POST', '/api/credits', { method: way, amount: amount }).then(function (a) {
          busy = false; if (a.error) oops.textContent = a.error; else { purse = a; showPurse(); drawLeft(); drawLog(); done.appendChild(el('div', 'verdict ok', [ic('check'), usd(amount) + ' added. Your credits: ' + cents(a.credits)])); done.appendChild(el('ol', 'path', a.steps.map(function (s) { return el('li', 'done', [ic('check'), el('span', '', [s.text, el('small', 'mono', 'transaction ' + short(s.tx))])]); }))); } paint();
        }).catch(function () { busy = false; oops.textContent = 'No connection to the server. Look at your credits before you try again.'; paint(); });
      }
      [el('h2', 'title', 'Add credits'), ways, sums, part, pay, oops, done, el('p', 'fine', way === 'card' ? 'The card fields are locked on purpose. Real cards are not accepted here.' : 'Never send real coins: this wallet exists only on our test chain.')].forEach(function (k, i) { if (i === 1) k.style.marginTop = '16px'; right.appendChild(k); }); paint();
    }
    var KIND = { start: ['Welcome credit', 'up', '+'], topup: ['Credits added', 'up', '+'], chat: ['Chat', '', '−'], refund: ['Paid you for overcharging', 'up', '+'], cashout: ['Taken out to your test wallet', '', '−'], back: ['No bill came, held money released', '', ''] }, BY = { card: 'test card', usdc: 'test USDC', crypto: 'test ETH' };
    function drawLog() {
      log.textContent = ''; if (!purse.log.length) return; var b = el('tbody');
      purse.log.slice().reverse().forEach(function (l) { var k = KIND[l.kind]; b.appendChild(el('tr', '', [kv('Time', clock(l.at), 'num'), el('td', '', [el('b', '', k[0]), el('span', 'muted', l.method ? ' with ' + BY[l.method] : l.route ? ' · ' + l.route : '')]), kv('Amount', el('span', k[1] + ' strong', k[2] + usd(l.amount)), 'r num')])); });
      log.appendChild(el('div', 'head', el('h2', 'title', 'History'))); log.appendChild(el('div', 'card scroll', table('stack hist', ['Time', 'What', '>Amount'], b)));
    }
    drawLeft(); drawRight(); drawLog();
  }

  // ---------------------------------------------------------------- the chat
  function chat() {
    document.title = 'Chat - BlindRouter'; document.body.classList.add('chatting');
    var log = el('div', 'log'), side = el('aside', 'side'), past = el('aside', 'past'), oops = el('p', 'oops'), shown = null, polling = {}; side.setAttribute('aria-label', 'What the router saw, and the receipt'); past.setAttribute('aria-label', 'Your chats'); log.setAttribute('aria-live', 'polite');
    var box = composer(function (t, r, ta) { ask(t, r, ta); }), foot = el('div', 'foot', [oops, box, warn()]);
    main.appendChild(el('div', 'room', [past, el('div', 'talk', [log, foot]), side]));
    var only = query.get('id'), here = only ? mine.filter(function (c) { return c.id === only; }) : [];
    function drawPast() { past.textContent = ''; past.appendChild(link('btn line small', '/chat', [ic('plus'), 'New chat'])); if (mine.length) past.appendChild(el('h3', '', 'Your chats')); mine.slice(-30).reverse().forEach(function (c) { past.appendChild(link(c.id === shown ? 'on' : '', '/chat?id=' + c.id, [av({ id: c.route, name: c.name }), el('span', '', c.text)])); }); }
    function empty() { var ideas = el('div', 'ideas'); IDEAS.forEach(function (i) { var t = [].concat(i); ideas.appendChild(button('', [t[0], t[2] ? el('small', '', t[2]) : null], function () { box.ta.value = t[1] || t[0]; box.ta.focus(); })); }); log.appendChild(el('div', 'empty', [el('h1', 'h', 'Ask, then see what the router saw'), ideas])); }
    function ask(t, r, ta) {
      oops.textContent = ''; box.go.disabled = true;
      proof(route(r)).then(function (v) { return v.ok ? web('POST', '/api/chat', { route: r, text: t }) : { error: 'Not sent: ' + v.why + '.' }; }).then(function (x) {
        box.go.disabled = false;
        if (!x.id) { oops.textContent = x.error || 'That did not go through. Try again.'; if (x.credits) oops.appendChild(link('', '/credits', ' Add credits')); return; }
        if (ta) ta.value = '';
        var c = { id: x.id, at: Date.now(), route: r, name: route(r).name, real: route(r).real, level: route(r).level, text: t, state: 'waiting' };
        put(c); here.push(c); shown = c.id; draw(); follow(c.id);
      }).catch(function () { box.go.disabled = false; oops.textContent = 'No connection to the server. Try again.'; });
    }
    function follow(id) {
      if (polling[id]) return; polling[id] = true; var misses = 0;
      (function again() {
        web('GET', '/api/chat?id=' + id).then(function (c) {
          misses = 0;
          if (c.error) { for (var j = 0; j < here.length; j++) if (here[j].id === id && !end[here[j].state]) { here[j].state = 'failed'; here[j].failed = 'This chat is no longer available here.'; put(here[j]); } delete polling[id]; draw(); return; }
          var changed = false; for (var i = 0; i < here.length; i++) if (here[i].id === id && here[i].state + !!here[i].saw !== c.state + !!c.saw) { here[i] = c; changed = true; }
          if (changed) { put(c); draw(); }
          if (end[c.state]) { delete polling[id]; refresh(); if (changed && innerWidth <= 820 && shown === id && !box.ta.value) side.scrollIntoView({ behavior: 'smooth' }); } else setTimeout(again, 350);
        }).catch(function () { if (++misses < 40) setTimeout(again, 1500); else delete polling[id]; });
      })();
    }
    function pill(c) {
      if (c.state === 'paid') return ['ok', 'check', 'Bill matches receipt · ' + usd(c.cost)];
      if (c.state === 'refunded') return ['bad', 'coins', 'Overcharged. Refunded'];
      if (c.state === 'objected' || c.state === 'jury') return ['bad', 'alert', 'Overcharged. Your app objected'];
      if (c.state === 'unbilled') return ['', 'eyeoff', 'No receipt, no pay'];
      if (c.state === 'failed') return ['', 'alert', c.failed || 'Did not finish'];
      return c.answer ? ['', null, 'Checking the bill'] : null;
    }
    function draw() {
      log.textContent = ''; if (!here.length) empty();
      here.forEach(function (c) {
        var t = el('div', 'turn' + (c.id === shown ? ' sel' : ''), el('div', 'q', c.text)), who = av({ id: c.route, name: c.name });
        if (c.answer) t.appendChild(el('div', 'a', [who, el('div', '', [el('div', 'by', [el('b', '', c.name), c.real ? ' → DeepSeek, real AI' : ' → demo AI', level(c.level)]), el('div', 'say', c.answer)])]));
        else if (c.state !== 'failed') t.appendChild(el('div', 'a', [who, el('div', 'step', [el('span', 'spin'), c.state === 'waiting' ? 'Holding ' + usd(info.hold) + ' of your credits' : 'Asking through a connection ' + c.name + ' cannot open'])]));
        var p = pill(c); if (p) t.appendChild(tip(button('tag pill ' + p[0], [p[1] ? ic(p[1]) : el('span', 'spin'), p[2]], function () { shown = c.id; draw(); if (innerWidth <= 820) side.scrollIntoView({ behavior: 'smooth' }); }), 'Show its receipt'));
        log.appendChild(t);
      });
      drawPast(); drawSide(here.filter(function (c) { return c.id === shown; })[0]);
      if (innerWidth > 820 && here.length > 1) window.scrollTo(0, document.documentElement.scrollHeight);
    }
    function drawSide(c) {
      var was = side.querySelector('details'), open = was && was.open && side.dataset.id === (c && c.id); side.textContent = ''; side.dataset.id = c ? c.id : '';
      var row = function (name, n, cls, t) { return tip(el('div', cls || '', [el('dt', '', name), el('dd', 'num', n == null ? '–' : [n, el('small', '', ' tokens')])]), t); };
      // 1. what the router saw: the real bytes that went through this router's tunnel for this chat
      var saw = el('div', 'pan', el('h3', '', [ic('eyeoff'), 'What ' + (c ? c.name : 'the router') + ' saw']));
      if (c && c.saw) [el('div', 'bytes', c.saw.sample), el('div', 'zero num', [el('b', '', c.saw.words), el('span', '', (c.saw.words === 1 ? 'word' : 'words') + ' readable in ' + c.saw.bytes.toLocaleString('en') + ' bytes')]), el('p', '', 'It does see which AI company you asked, when, and how much.')].forEach(function (k) { saw.appendChild(k); });
      else saw.appendChild(el('p', '', c && c.state !== 'failed' ? 'Scrambled bytes are on their way through.' : 'After you ask, the router\'s own copy of your chat shows here.'));
      side.appendChild(saw);
      // 2. the receipt
      var rc = el('div', 'pan paper', el('h3', '', [ic('bill'), 'Receipt'])), over = c && c.billed && c.tokens && c.billed > c.tokens;
      if (!c || !c.answer) rc.appendChild(el('p', '', c && c.state === 'failed' ? c.failed : 'Used, billed and paid. Never what you said.'));
      else {
        rc.appendChild(el('dl', '', [row('Used', c.tokens, '', 'What the signed receipt shows: the count the AI company reported'), row('Billed', c.billed, over ? 'over' : '', 'What the router asks for'), el('div', '', [el('dt', '', 'Paid'), el('dd', 'num', c.cost == null ? '–' : usd(c.cost))])]));
        if (c.state === 'paid') rc.appendChild(el('div', 'verdict ok', [ic('check'), 'Bill matches receipt. ' + c.name + ' is paid ' + usd(c.cost) + '.']));
        else if (c.state === 'unbilled') rc.appendChild(el('div', 'verdict', [ic('eyeoff'), 'No receipt, no pay. The held money comes back in about 5 minutes.']));
        else if (c.state === 'failed') rc.appendChild(el('div', 'verdict', [ic('alert'), c.failed]));
        else if (!over) rc.appendChild(el('div', 'verdict', [el('span', 'spin'), c.billed ? 'Same number. Paying ' + c.name + '.' : 'Waiting for the bill.']));
        else {
          rc.appendChild(el('div', 'verdict ' + (c.state === 'refunded' ? 'ok' : 'bad'), c.state === 'refunded' ? [ic('coins'), 'Refunded, plus ' + usd(c.share) + ': half of ' + c.name + '\'s deposit.'] : [ic('alert'), 'Billed ' + c.billed + ', receipt says ' + c.tokens + '.']));
          var at = { objected: 1, jury: 2, refunded: 4 }[c.state] || 0, li = function (i, b, small) { return el('li', at > i ? 'done' : at === i ? 'now' : '', [at === i ? el('span', 'spin') : ic(at > i ? 'check' : 'dot'), el('span', '', [b, small ? el('small', '', small) : null])]); };
          rc.appendChild(el('ol', 'path', [li(0, 'Your app objected by itself'), li(1, 'Sent to a jury', 'It sees two numbers, never your chat'), li(2, at > 2 ? 'Jury: overcharged' : 'The jury compares', 'In this demo a small program plays the jury'), li(3, 'Money back in your credits', null)]));
        }
        if (c.receipt) {
          var facts = ['receipt ' + c.receipt.hash, 'made in ' + c.receipt.sec + ' s, ' + c.receipt.bytes + ' bytes', 'contract ' + c.contract].concat(Object.keys(c.tx || {}).map(function (k) { return k + ' ' + c.tx[k]; }));
          var d = el('details', '', [el('summary', '', 'The signed receipt'), el('pre', '', (c.receipt.text ? c.receipt.text + '\n\n' : '') + facts.join('\n') + '\n\n(on this server\'s own test chain)')]); d.open = !!open; rc.appendChild(d);
        }
      }
      side.appendChild(rc);
    }
    if (here.length) { shown = here[0].id; here.forEach(function (c) { if (!end[c.state]) follow(c.id); }); }
    draw();
    var wait = null; try { wait = JSON.parse(sessionStorage.getItem('blindrouter.ask')); sessionStorage.removeItem('blindrouter.ask'); } catch (e) { /* nothing waiting */ }
    if (wait && wait.t && route(wait.r)) { chosen = wait.r; box.paint(); ask(wait.t, wait.r); }
    else if (query.get('demo') && !here.length) { history.replaceState(null, '', '/chat?r=' + chosen); ask(DEMO, chosen); }
    else if (innerWidth > 820) box.ta.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- top bar
  Array.prototype.forEach.call(document.querySelectorAll('#nav a'), function (a) { if (a.getAttribute('href') === '/' + (page === 'model' ? 'models' : page)) { a.classList.add('on'); a.setAttribute('aria-current', 'page'); } });
  $('menu').appendChild(ic('menu')); $('menu').onclick = function () { var o = $('nav').classList.toggle('open'); $('menu').setAttribute('aria-expanded', String(o)); };

  (function start() {
    Promise.all([web('GET', '/api/routes'), web('GET', '/api/account')]).then(function (x) {
      info = x[0]; purse = x[1]; showPurse(); if (page === 'model' && chosen && !route(chosen)) page = 'lost'; if (!route(chosen)) chosen = (info.routes.filter(function (r) { return r.real && r.left; })[0] || info.routes.filter(function (r) { return !r.real && !r.cheats; })[0] || info.routes[0]).id;
      if (!purse.key) save('blindrouter.key', null);
      main.textContent = ''; ({ home: home, models: models, model: oneModel, routers: routers, chat: chat, activity: activity, credits: credits, how: how, agent: agent, lost: lost })[page]();
    }).catch(function (e) { if (info) throw e; main.textContent = ''; main.appendChild(el('div', 'wrap', el('div', 'empty', el('p', 'muted', 'The server is starting. One moment.')))); setTimeout(start, 1500); });
  })();
})();
