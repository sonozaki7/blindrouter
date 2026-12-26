// The website of BlindRouter: front page, models, one model, routers, chat, activity, credits. No library, no tracking.
// Everything shown comes from the server's own record (/api/routes, /api/account, /api/chat) or from this browser.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); }, main = $('main'), query = new URLSearchParams(location.search);
  var page = location.pathname.slice(1); if (['models', 'model', 'routers', 'chat', 'activity', 'credits'].indexOf(page) < 0) page = 'home';
  var GIT = 'https://github.com/sonozaki7/blindrouter';
  var ICON = {
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>', plus: '<path d="M12 5v14M5 12h14"/>', menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    bill: '<path d="M4 2v20l2.700-1.500L9.300 22l2.700-1.500 2.700 1.500 2.600-1.500L20 22V2l-2.700 1.500L14.700 2 12 3.500 9.300 2 6.700 3.500z"/><path d="M8 8.500h8M8 13h8"/>',
    check: '<path d="M20 6 9 17l-5-5"/>', cross: '<path d="M18 6 6 18M6 6l12 12"/>', dot: '<circle cx="12" cy="12" r="5"/>', up: '<path d="M12 19V5M5 12l7-7 7 7"/>', right: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    alert: '<path d="M12 9v4M12 17h.01M10.300 3.900 1.800 18a2 2 0 0 0 1.700 3h17a2 2 0 0 0 1.700-3L13.700 3.900a2 2 0 0 0-3.400 0z"/>',
    scale: '<path d="M16 16l3-8 3 8a5 5 0 0 1-6 0zM2 16l3-8 3 8a5 5 0 0 1-6 0zM7 21h10M12 3v18M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
    eyeoff: '<path d="M17.900 17.900A10 10 0 0 1 12 20c-7 0-11-8-11-8a18.500 18.500 0 0 1 5.100-5.900M9.900 4.200A9 9 0 0 1 12 4c7 0 11 8 11 8a18.500 18.500 0 0 1-2.200 3.200M1 1l22 22"/>',
    coins: '<circle cx="8" cy="8" r="6"/><path d="M18.100 10.400A6 6 0 1 1 10.300 18M7 6h1v4"/>', eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
    card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>', dollar: '<circle cx="12" cy="12" r="10"/><path d="M15.500 8.500c-.6-1-1.800-1.500-3.500-1.500-2 0-3.300.9-3.300 2.400 0 3.400 7 1.500 7 5 0 1.600-1.500 2.600-3.700 2.600-1.900 0-3.300-.7-3.800-1.900M12 5v14"/>',
    gem: '<path d="M12 2 5 12.500 12 16l7-3.500zM5 15.500 12 22l7-6.500L12 19z"/>', wallet: '<path d="M20 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5"/><path d="M16.500 14h.01"/>'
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
  function showPurse() { var p = $('purse'); p.textContent = ''; p.appendChild(ic('wallet')); p.appendChild(el('span', '', '$' + (Math.floor(Number(purse.credits) * 100 + 1e-6) / 100).toFixed(2))); }
  function refresh() { return web('GET', '/api/account').then(function (a) { purse = a; showPurse(); return a; }); }

  // What each model is. The names of the demo models say what they are.
  function model(r) {
    if (r.real) return { name: 'DeepSeek: DeepSeek Chat', slug: 'deepseek/deepseek-chat', say: 'The real DeepSeek, asked over its ordinary web address. ' + r.name + ' carries the chat and cannot read it. Answers in this demo are at most 90 tokens long.' };
    if (r.cheats) return { name: r.name + ' Demo', slug: r.name.toLowerCase() + '/scripted-answers', say: 'A router that cheats on purpose: it bills ten times what its own receipt shows. Ask it something and watch your app catch it. Answers are scripted.' };
    return { name: r.name + ' Demo', slug: r.name.toLowerCase() + '/scripted-answers', say: 'An honest router with a stand-in for the AI company behind it. Answers are scripted; the connection, the receipt and the payment work like the real one.' };
  }
  function kind(r) { return r.real ? el('span', 'tag ok', 'real AI') : r.cheats ? el('span', 'tag bad', 'demo, overcharges') : el('span', 'tag', 'demo'); }
  function av(r, big) { return el('span', 'av p' + r.id + (big ? ' big' : ''), r.name.charAt(0)); }
  var perM = function () { return usd(Number(info.price) * 1e6); };

  // ---------------------------------------------------------------- the chat box (front page and chat page)
  var IDEAS = ['Is this lump on my neck serious?', 'How do I ask my boss for a raise?', 'Should I tell my co-founder I want out?'];
  function composer(onSend) {
    var ta = el('textarea'); ta.rows = 2; ta.maxLength = 160; ta.placeholder = 'Ask something private'; ta.setAttribute('aria-label', 'Your question');
    var go = tip(button('send', ic('up'), fire), 'Send'); go.setAttribute('aria-label', 'Send');
    var chips = el('div', 'chips'); chips.setAttribute('role', 'radiogroup'); chips.setAttribute('aria-label', 'Model');
    info.routes.forEach(function (r) {
      var b = button('chip', [av(r), r.name, el('small', '', r.real ? 'DeepSeek' : r.cheats ? 'overcharges' : 'demo')], function () { chosen = r.id; box.paint(); ta.focus(); });
      b.dataset.r = r.id; b.setAttribute('role', 'radio'); chips.appendChild(tip(b, model(r).name + ' through ' + r.name));
    });
    function fire() { var t = ta.value.trim(); if (!t) { ta.focus(); return; } onSend(t, chosen, ta); }
    ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); fire(); } });
    var box = el('div', 'box', [ta, el('div', 'row', [chips, go])]); box.ta = ta; box.go = go;
    box.paint = function () { Array.prototype.forEach.call(chips.children, function (b) { b.setAttribute('aria-checked', String(Number(b.dataset.r) === chosen)); }); }; box.paint(); return box;
  }
  var warn = function () { return el('p', 'fine', 'Demo: our server plays your app. Do not type real secrets.'); };

  function record(r) { var x = r.record; return el('span', '', !x.matched && !x.lost ? el('span', 'muted', 'no bills yet') : [x.matched ? el('span', 'up', many(x.matched, 'bill') + ' matched') : null, x.matched && x.lost ? ', ' : null, x.lost ? el('span', 'down', x.lost + ' caught') : null]); }

  // ---------------------------------------------------------------- front page
  // Other private routers, as their own pages describe them. Every line was read on 27 December 2026 at the address it links to.
  var OTHERS = [
    ['OpenRouter, :tee models', 'https://openrouter.ai/blog/announcements/tee-encrypted-inference/', 'Yes. It then seals it for the provider\'s protected chip', 'Only models that run in such chips', 'No automatic refund described'],
    ['OLLM with Phala', 'https://docs.phala.com/phala-cloud/confidential-ai/faqs', 'Only inside a protected chip', 'Only models that run in such chips', 'No automatic refund described'],
    ['Reclaim llm-x402', 'https://github.com/reclaimprotocol/llm-x402', 'Yes. It proves which model answered', 'Yes', 'Fixed price per request'],
    ['Routstr', 'https://docs.routstr.com/client/payments/', 'Yes, except in its Tinfoil mode', 'Yes', 'Unused money comes back. No refund for a padded bill described']
  ];
  function versus() {
    var b = el('tbody'), L = ['Router', 'Reads your chat', 'Ordinary AI API', 'Padded bill'];
    var tr = function (cls, cells) { return el('tr', cls, cells.map(function (c, i) { return i ? kv(L[i], c) : el('td', '', c); })); };
    b.appendChild(tr('us', [el('b', '', 'BlindRouter'), 'No. It holds half of a key', 'Yes', 'Receipt, deposit, money back']));
    OTHERS.forEach(function (o) { b.appendChild(tr('', [link('', o[1], o[0]), o[2], o[3], o[4]])); });
    return el('div', 'card scroll vs', table('stack', ['Router', 'Can the router read your chat?', 'Works with an ordinary AI company API', 'If the bill is padded'], b));
  }
  function home() {
    document.title = 'BlindRouter: the AI router you don\'t have to trust';
    var w = el('div', 'wrap'), box = composer(function (t, r) { try { sessionStorage.setItem('blindrouter.ask', JSON.stringify({ t: t, r: r })); } catch (e) { /* the chat page then opens empty */ } location.href = '/chat'; });
    var words = info.routes.reduce(function (a, r) { return a + r.record.words; }, 0), stat = function (b, t) { return el('li', 'num', [el('b', '', b), el('span', '', t)]); };
    var go = link('btn main', '/chat', 'Start chatting');
    w.appendChild(el('div', 'hero', [el('div', '', [el('h1', '', 'The AI router you don\'t have to trust'), el('p', 'sub', 'Pick a model and chat, like on any AI router. But this one cannot read your chats, and it is only paid against a receipt. The code is open, so you can check that for yourself.'),
      el('div', 'acts', [go, link('btn line', '/credits', [ic('plus'), 'Add credits'])]), el('ul', 'stats', [stat(words, 'words read by a router'), stat(usd(info.deposit), 'deposit behind every bill'), stat(usd(info.start), 'free test credit')])]),
      el('div', 'stage', [box, warn()])]));
    var fact = function (i, b, t) { return el('li', '', [ic(i), el('span', '', [el('b', '', b), el('span', '', t)])]); };
    w.appendChild(el('ul', 'facts', [fact('eyeoff', 'Reads 0 words', 'The router holds only half of the key to your chat.'), fact('bill', 'No receipt, no pay', 'A router is paid only against a signed receipt.'), fact('coins', 'Overcharged? Money back', 'Your app objects by itself. The router\'s deposit pays.')]));
    w.appendChild(el('section', '', [el('div', 'head', [el('div', '', [el('h2', 'h', 'Every router puts money behind its bill'), el('p', '', 'Same price list as anywhere. Plus what a router loses if it cheats.')]), link('more', '/models', ['All models', ic('right')])]),
      el('div', 'three', info.routes.map(function (r) { var x = r.record; return link('card mini', '/model?r=' + r.id, [av(r, true), el('span', '', [el('b', '', model(r).name), el('small', '', model(r).slug)]), el('span', 'right num', [perM() + ' / 1M', el('small', x.lost ? 'down' : 'up', x.lost ? x.lost + ' caught' : x.matched ? x.matched + ' matched' : '')])]); }))]));
    var img = el('img'); img.src = '/how.svg'; img.alt = 'Your app and the router each hold half the key of one connection to the AI company. The router signs a receipt that shows only the token count. If the bill matches, it is paid. If it is higher, a jury rules and the router loses its deposit.'; img.width = 1600; img.height = 860; img.loading = 'lazy';
    w.appendChild(el('section', 'how', [el('div', 'head', el('div', '', [el('h2', 'h', 'One connection, its key cut in two'), el('p', '', 'No special chips. The AI company changes nothing.')])), img, el('ul', 'steps3', [
      fact('lock', 'You and the router share one connection', 'Each holds half the key. The router carries the chat and cannot open it.'), fact('bill', 'The router signs a receipt', 'It shows how many tokens were used. The words stay blacked out.'), fact('scale', 'Bill and receipt are compared', 'Same number: paid. Higher: a jury rules, and the router loses its deposit.')])]));
    var liar = info.routes.filter(function (r) { return r.cheats; })[0];
    if (liar) w.appendChild(el('div', 'card caught', [el('div', '', [el('h2', 'h', 'See a router get caught'), el('p', '', liar.name + ' bills ten times what its own receipt shows. Your app notices, objects, and gets your money back.'), link('btn main', '/chat?r=' + liar.id + '&demo=1', ['Try to be cheated', ic('right')])]),
      el('div', 'versus num', [el('div', '', [el('b', 'x', '10×'), el('small', '', 'the bill')]), el('span', 'ne', '≠'), el('div', '', [el('b', '', '1×'), el('small', '', 'the receipt')])])]));
    w.appendChild(el('section', '', [el('div', 'head', el('div', '', [el('h2', 'h', 'How it differs from other private routers'), el('p', '', 'As their own pages describe them on 27 December 2026.')])), versus()]));
    w.appendChild(el('section', '', el('div', 'head', [el('div', '', [el('h2', 'h', 'Don\'t trust us: read the code'), el('p', '', 'Run the checker yourself: it needs no account and no network. MIT licence.')]), link('btn line', 'https://github.com/sonozaki7/blindrouter', ['Open source', ic('right')])])));
    w.appendChild(el('section', '', [el('div', 'head', el('div', '', [el('h2', 'h', 'Why a court, and why it stays cheap'), el('p', '', 'The plan is an open network: anyone can join as a router by putting down a deposit. A contract holds that deposit but cannot read a receipt, so when bill and receipt differ, somebody has to decide.')])), el('ul', 'truth', [
      fact2('eyeoff', 'Not us', 'We would be the judge in our own case.'), fact2('coins', 'Not a normal court', 'The bill is a few cents, and you and the router may live in different countries.'), fact2('scale', 'Kleros, an online jury', 'Its jurors are drawn at random. Its own program carries out the ruling on our contract.')]),
      el('div', 'sees court', [el('div', 'card pad', [el('b', '', 'Built, in our stage show'), el('ul', '', [el('li', '', [ic('check'), 'One case covers everybody a router overcharged in that round, not one case per chat.']), el('li', '', [ic('check'), 'The first decision is quick. Only an appeal goes to Kleros, and whoever appeals pays the jury fee.'])])]),
        el('div', 'card pad', [el('b', '', 'Next, not built yet'), el('ul', '', [el('li', '', [ic('plus'), 'The winner gets the jury fee back from the loser\'s deposit.']), el('li', '', [ic('plus'), 'All disputed receipts of a router\'s day go into one case.']), el('li', '', [ic('plus'), 'Clear cases are settled by math alone.'])])])]),
      el('p', 'fine', 'On this website each chat is its own case, and a small program that compares the two numbers stands in for the jury. In the show, Kleros is its real program on a local copy of its test network.')]));
    w.appendChild(el('section', '', el('ul', 'truth', [fact2('eye', 'The AI company reads your chat', 'It must, to answer. The router still sees who asks, when and how much.'), fact2('bill', 'The receipt keeps the router honest', 'It shows the count the AI company reported. It cannot catch an AI company that miscounts.'), fact2('coins', 'This is a demo', 'Test money on our own test chain. ' + (liar ? liar.name + '\'s cheating is scripted. ' : '') + 'Demo models give scripted answers.')])));
    w.appendChild(el('section', '', [el('div', 'head', el('div', '', [el('h2', 'h', 'Next: catching an AI company that miscounts'), el('p', '', 'Not built yet. The receipt shows the count the AI company itself reported.')])), el('ul', 'truth', [
      fact2('scale', 'Your app recounts', 'It counts the visible tokens again on your own device.'), fact2('alert', 'A speed limit', 'Hidden tokens billed faster than any AI can write get flagged.'), fact2('eye', 'A public scoreboard', 'Tokens per byte and regular test questions make an inflating company stand out.')])]));
    function fact2(i, b, t) { return el('li', '', [ic(i), el('span', '', [el('b', '', b), t])]); }
    main.appendChild(w);
  }

  // ---------------------------------------------------------------- models
  function models() {
    document.title = 'Models - BlindRouter';
    var pick = { real: false, demo: false, clean: false, caught: false }, view = 'list', find = (query.get('q') || '').slice(0, 60), sort = 'price';
    var out = el('div'), input = el('input'); input.type = 'search'; input.placeholder = 'Search models'; input.value = find; input.setAttribute('aria-label', 'Search models'); input.oninput = function () { find = input.value; draw(); };
    var sel = el('select'); sel.setAttribute('aria-label', 'Sort by'); [['price', 'Listed order'], ['record', 'Best record'], ['used', 'Most used'], ['fast', 'Fastest receipt']].forEach(function (o) { var x = el('option', '', o[1]); x.value = o[0]; sel.appendChild(x); }); sel.onchange = function () { sort = sel.value; draw(); };
    var seg = el('div', 'seg', ['list', 'table'].map(function (v) { var b = button('', v === 'list' ? 'List' : 'Table', function () { view = v; draw(); }); b.dataset.v = v; return b; }));
    var tick = function (k, t) { var i = el('input'); i.type = 'checkbox'; i.onchange = function () { pick[k] = i.checked; draw(); }; return el('label', '', [i, t]); };
    var side = el('aside', 'filters', [el('fieldset', '', [el('legend', '', 'AI behind it'), tick('real', 'Real AI company'), tick('demo', 'Demo, scripted')]), el('fieldset', '', [el('legend', '', 'Router\'s record'), tick('clean', 'Never caught'), tick('caught', 'Caught overcharging')])]);
    main.appendChild(el('div', 'shelf', [side, el('div', 'stock', [el('h1', 'title', 'Models'), el('div', 'tools', [input, sel, seg]), out])]));
    function draw() {
      Array.prototype.forEach.call(seg.children, function (b) { b.setAttribute('aria-pressed', String(b.dataset.v === view)); });
      var list = info.routes.filter(function (r) {
        var m = model(r), hay = (m.name + ' ' + m.slug + ' ' + r.name + ' ' + m.say).toLowerCase();
        return hay.indexOf(find.trim().toLowerCase()) >= 0 && (pick.real === pick.demo || (pick.real ? r.real : !r.real)) && (pick.clean === pick.caught || (pick.caught ? r.record.lost > 0 : !r.record.lost));
      });
      var fast = function (r) { return r.record.receipts ? r.record.sec / r.record.receipts : 1e9; };
      if (sort !== 'price') list.sort(function (a, b) { return sort === 'used' ? b.record.chats - a.record.chats : sort === 'fast' ? fast(a) - fast(b) : (a.record.lost - b.record.lost) || (b.record.matched - a.record.matched); });
      out.textContent = '';
      if (!list.length) out.appendChild(el('div', 'card empty', el('p', 'muted', 'No model matches. This demo has three.')));
      else if (view === 'table') {
        var b = el('tbody'); list.forEach(function (r) { var m = model(r); b.appendChild(el('tr', '', [el('td', '', el('div', 'who', [av(r), el('div', '', [link('', '/model?r=' + r.id, m.name), el('small', '', m.slug)])])), kv('Router', r.name), kv('Price / 1M', perM(), 'num'), kv('Deposit', usd(info.deposit), 'num'), kv('Record', record(r), 'num'), el('td', 'r', link('btn line small', '/chat?r=' + r.id, 'Chat'))])); });
        out.appendChild(el('div', 'card scroll', table('stack', ['Model', 'Router', 'Price / 1M tokens', 'Router\'s deposit', 'Record', ''], b)));
      } else list.forEach(function (r) {
        var m = model(r), bits = el('div', 'bits num', [el('span', '', 'by ' + r.name), el('span', '', perM() + '/M tokens'), el('span', 'own', usd(info.deposit) + ' deposit'), el('span', '', record(r))]);
        out.appendChild(link('card item', '/model?r=' + r.id, [el('div', 'l1', [av(r), el('b', '', m.name), kind(r), el('span', 'end num', many(r.record.tokens, 'token'))]), el('p', '', m.say), bits]));
      });
    }
    draw();
  }
  function oneModel() {
    var r = route(chosen), m = model(r), x = r.record, box = function (s, b) { return el('div', 'card num', [el('small', '', s), el('b', '', b)]); }, li = function (i, t) { return el('li', '', [ic(i), t]); };
    document.title = m.name + ' - BlindRouter';
    var b = el('tbody'); b.appendChild(el('tr', '', [el('td', '', el('div', 'who', [av(r), el('b', '', r.name)])), kv('Price / 1M', perM(), 'num'), kv('Deposit', usd(info.deposit), 'num'), kv('Receipt time', x.receipts ? (x.sec / x.receipts).toFixed(1) + ' s' : '–', 'num'), kv('Record', record(r), 'num')]));
    main.appendChild(el('div', 'wrap sheet', [el('div', 'head', [el('div', 'who', [av(r, true), el('h1', 'title', m.name)]), link('btn main small', '/chat?r=' + r.id, r.cheats ? 'Catch it' : 'Try this model')]),
      el('div', 'slug', [el('span', 'mono', m.slug), kind(r)]), el('p', '', m.say),
      el('div', 'five', [box('Price, in and out', perM() + ' / 1M'), box('Router\'s deposit', usd(info.deposit)), box('Held per chat', usd(info.hold)), box('Chats carried', x.chats), box('Words it could read', x.words)]),
      el('h3', '', 'Router'), el('p', '', 'The router carries your chat to ' + r.host + '. Your app opens the connection with that address only, so nobody else can read it.'), el('div', 'card scroll', table('stack', ['Router', 'Price / 1M tokens', 'Deposit', 'Receipt made in', 'Record'], b)),
      el('h3', '', 'What the router can see'), el('p', '', ''), el('div', 'sees', [el('div', 'card pad no', [el('b', '', 'Never'), el('ul', '', [li('eyeoff', 'What you ask'), li('eyeoff', 'What the AI answers')])]), el('div', 'card pad yes', [el('b', '', 'Always'), el('ul', '', [li('eye', 'That you asked, and when'), li('eye', 'Which AI company, and how many tokens')])])]),
      el('h3', '', 'Receipt key'), el('p', '', 'Every receipt of ' + r.name + ' is signed with this key, so nobody can swap a receipt later.'), el('div', 'card pad mono', el('span', '', r.key || 'off'))]));
    main.lastChild.lastChild.style.overflowWrap = 'anywhere';
  }
  function routers() {
    document.title = 'Routers - BlindRouter';
    var list = info.routes.slice().sort(function (a, b) { return (a.record.lost - b.record.lost) || (b.record.matched - a.record.matched); }), b = el('tbody');
    list.forEach(function (r, i) { var x = r.record; b.appendChild(el('tr', '', [kv('Rank', i + 1, 'num'), el('td', '', el('div', 'who', [av(r, true), el('div', '', [link('', '/model?r=' + r.id, r.name), el('small', '', 'to ' + r.host)])])), kv('Matched', el('span', x.matched ? 'up' : '', x.matched), 'num'), kv('Caught', el('span', x.lost ? 'down' : '', x.lost), 'num'), kv('Tokens', x.tokens.toLocaleString('en'), 'num'), kv('Words read', x.words, 'num'), kv('Deposit', usd(info.deposit), 'num')])); });
    main.appendChild(el('div', 'wrap desk', [el('div', 'head', el('div', '', [el('h1', 'title', 'Routers'), el('p', '', 'Ranked by one thing: does the bill match the receipt?')])), el('div', 'card scroll', table('stack', ['Rank', 'Router', 'Bills matched', 'Caught', 'Tokens carried', 'Words it could read', 'Deposit'], b)), el('p', 'fine', 'Counted on this website since the server last started. Every caught bill costs the router its whole deposit; for this demo Cedar then joins again with a new one.')]));
    main.lastChild.lastChild.style.marginTop = '14px';
  }

  // ---------------------------------------------------------------- activity: every chat with its receipt
  var STATE = { paid: ['ok', 'check', 'Paid'], refunded: ['bad', 'coins', 'Refunded'], unbilled: ['', 'eyeoff', 'No receipt, not paid'], failed: ['', 'alert', 'Did not finish'] };
  function stateTag(c) { var s = STATE[c.state] || ['sun', 'bill', 'Running']; return el('span', 'tag ' + s[0], [ic(s[1]), s[2]]); }
  function activity() {
    document.title = 'Activity - BlindRouter';
    var w = el('div', 'wrap desk'), sum = function (f) { return mine.reduce(function (a, c) { return a + (f(c) || 0); }, 0); }, box = function (s, b) { return el('div', 'card num', [el('small', '', s), el('b', '', b)]); };
    w.appendChild(el('div', 'head', el('div', '', [el('h1', 'title', 'Activity'), el('p', '', 'The bill of every chat, next to what its receipt shows.')]))); main.appendChild(w);
    if (!mine.length) { w.appendChild(el('div', 'card empty', [el('p', 'muted', 'Your first chat puts a receipt here.'), link('btn main', '/chat', 'Start a chat')])); return; }
    w.appendChild(el('div', 'four', [box('Spent', usd(purse.spent)), box('Tokens used', sum(function (c) { return c.tokens; }).toLocaleString('en')), box('Overcharged bills caught', sum(function (c) { return c.state === 'refunded' ? 1 : 0; })), box('Paid back to you', usd(purse.refunded))]));
    var last = mine.filter(function (c) { return c.tokens && c.billed; }).slice(-14), top = Math.max.apply(null, last.map(function (c) { return c.billed; }).concat(1));
    if (last.length) {
      var k = function (t, c) { var i = el('i', '', t); i.style.setProperty('--c', c); return i; };
      w.appendChild(el('div', 'card bars', [el('h3', '', ['Used and billed, in tokens', k('used', '#b9ad9b'), k('billed', 'var(--ok)'), k('billed too much', 'var(--accent)')]), el('div', 'plot', last.map(function (c) {
        var u = el('i'), b = el('i', 'b' + (c.billed > c.tokens ? ' over' : '')), a = link('', '/chat?id=' + c.id, [u, b]); u.style.height = 100 * c.tokens / top + '%'; b.style.height = 100 * c.billed / top + '%'; a.setAttribute('aria-label', c.name + ': used ' + c.tokens + ', billed ' + c.billed); return tip(a, c.name + ': used ' + c.tokens + ', billed ' + c.billed); }))]));
    }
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
    var WAYS = [['card', 'card', 'Card', 'test card'], ['usdc', 'dollar', 'USDC', 'stablecoin'], ['crypto', 'gem', 'ETH', 'other crypto']];
    main.appendChild(el('div', 'wrap desk', [el('div', 'head', [el('div', '', [el('h1', 'title', 'Credits'), el('p', '', 'Your credits lie in a contract. A router is paid from them only against a receipt. In this demo our server signs for your test wallet.')]), el('span', 'tag sun', 'Demo: test money')]), el('div', 'pay', [left, right]),
      el('section', '', [el('div', 'head', el('h2', 'title', 'Where your money goes')), el('ol', 'card flow', [flow('plus', 'You add credits', 'They go into your own contract.'), flow('lock', usd(info.hold) + ' is held per chat', 'Before a word is sent. The most one chat can cost.'), flow('bill', 'Receipt in, fee out', 'The router gets what its receipt shows. The rest comes back.'), flow('coins', 'Bill too high? Money back', 'What was held, plus a share of the router\'s deposit.')])]),
      log, el('details', '', [el('summary', '', 'With real money, how would this work?'), real()])]));
    function flow(i, b, t) { return el('li', '', [ic(i), el('b', '', b), el('span', '', el('span', '', t))]); }
    function real() {
      var d = el('div', 'card pad'); d.style.marginTop = '10px'; var row = function (b, t) { var p = el('p', '', [el('b', '', b + ' '), t]); p.style.margin = '0 0 9px'; return p; };
      [row('Card.', 'A card company checks and charges the card, turns the money into USDC, and pays it into your contract. Today: a test card that no bank sees.'), row('USDC.', 'Your own wallet pays into the contract. Today: a play coin on our test chain, with the same three steps.'), row('ETH and other crypto.', 'The wallet swaps it into USDC on the way in, so your credits do not swing with a price. Today: test ETH, counted as $1 each.'), row('Not built yet.', 'Real payments, sign-in, an outside check of the contract, and the paperwork a payment service needs.')].forEach(function (p) { d.appendChild(p); }); return d;
    }
    function drawLeft() {
      left.textContent = ''; var row = function (t, v, cls) { return el('div', '', [el('dt', '', t), el('dd', 'num ' + (cls || ''), v)]); };
      left.appendChild(el('span', 'muted', 'Your credits')); left.appendChild(el('b', 'big num', usd(purse.credits)));
      left.appendChild(el('p', 'fine', purse.contract ? 'Read from the contract after every payment and chat.' : 'A gift to start with. Your contract opens with your first chat or payment.'));
      var dl = el('dl', '', [row('Held for running chats', usd(purse.held)), row('Paid to routers', usd(purse.spent)), row('Paid back to you', usd(purse.refunded))]);
      if (purse.contract) { dl.appendChild(row('Your contract', purse.contract, 'mono')); dl.appendChild(row('Your test wallet', purse.wallet, 'mono')); }
      left.appendChild(dl);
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
          busy = false; if (a.error) oops.textContent = a.error; else { purse = a; showPurse(); drawLeft(); drawLog(); done.appendChild(el('div', 'verdict ok', [ic('check'), usd(amount) + ' added. Your credits: ' + usd(a.credits)])); done.appendChild(el('ol', 'path', a.steps.map(function (s) { return el('li', 'done', [ic('check'), el('span', '', [s.text, el('small', 'mono', 'transaction ' + short(s.tx))])]); }))); } paint();
        }).catch(function () { busy = false; oops.textContent = 'No connection to the server. Look at your credits before you try again.'; paint(); });
      }
      [el('h2', 'title', 'Add credits'), ways, sums, part, pay, oops, done, el('p', 'fine', way === 'card' ? 'The card fields are locked on purpose. Real cards are not accepted here.' : 'Never send real coins: this wallet exists only on our test chain.')].forEach(function (k, i) { if (i === 1) k.style.marginTop = '16px'; right.appendChild(k); }); paint();
    }
    var KIND = { start: ['Welcome credit', 'up', '+'], topup: ['Credits added', 'up', '+'], chat: ['Chat', '', '−'], refund: ['Overcharged, paid back', 'up', '+'], cashout: ['Taken out to your test wallet', '', '−'], back: ['No bill came, hold given back', 'up', '+'] }, BY = { card: 'test card', usdc: 'test USDC', crypto: 'test ETH' };
    function drawLog() {
      log.textContent = ''; if (!purse.log.length) return; var b = el('tbody');
      purse.log.slice().reverse().forEach(function (l) { var k = KIND[l.kind]; b.appendChild(el('tr', '', [kv('Time', clock(l.at), 'num'), el('td', '', [el('b', '', k[0]), el('span', 'muted', l.method ? ' with ' + BY[l.method] : l.route ? ' through ' + l.route : '')]), kv('Transaction', short(l.tx), 'mono'), kv('Amount', el('span', k[1] + ' strong', k[2] + usd(l.amount)), 'r num')])); });
      log.appendChild(el('div', 'head', el('h2', 'title', 'History'))); log.appendChild(el('div', 'card scroll', table('stack', ['Time', 'What', 'Transaction on the test chain', '>Amount'], b)));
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
    function empty() { var ideas = el('div', 'ideas'); IDEAS.forEach(function (i) { ideas.appendChild(button('', i, function () { box.ta.value = i; box.ta.focus(); })); }); log.appendChild(el('div', 'empty', [el('h1', 'h', 'Ask something private'), ideas])); }
    function ask(t, r, ta) {
      oops.textContent = ''; box.go.disabled = true;
      web('POST', '/api/chat', { route: r, text: t }).then(function (x) {
        box.go.disabled = false;
        if (!x.id) { oops.textContent = x.error || 'That did not go through. Try again.'; if (x.credits) oops.appendChild(link('', '/credits', ' Add credits')); return; }
        if (ta) ta.value = '';
        var c = { id: x.id, at: Date.now(), route: r, name: route(r).name, real: route(r).real, text: t, state: 'waiting' };
        put(c); here.push(c); shown = c.id; draw(); follow(c.id);
      }).catch(function () { box.go.disabled = false; oops.textContent = 'No connection to the server. Try again.'; });
    }
    function follow(id) {
      if (polling[id]) return; polling[id] = true; var misses = 0;
      (function again() {
        web('GET', '/api/chat?id=' + id).then(function (c) {
          misses = 0;
          if (c.error) { for (var j = 0; j < here.length; j++) if (here[j].id === id && !end[here[j].state]) { here[j].state = 'failed'; here[j].failed = 'The server was restarted during this chat.'; put(here[j]); } delete polling[id]; draw(); return; }
          var changed = false; for (var i = 0; i < here.length; i++) if (here[i].id === id && here[i].state + !!here[i].saw !== c.state + !!c.saw) { here[i] = c; changed = true; }
          if (changed) { put(c); draw(); }
          if (end[c.state]) { delete polling[id]; refresh(); } else setTimeout(again, 350);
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
        if (c.answer) t.appendChild(el('div', 'a', [who, el('div', '', [el('div', 'by', [el('b', '', c.name), c.real ? ' · DeepSeek' : ' · scripted answer']), el('div', 'say', c.answer)])]));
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
      if (c && c.saw) [el('div', 'bytes', c.saw.sample), el('div', 'zero num', [el('b', '', c.saw.words), el('span', '', (c.saw.words === 1 ? 'word' : 'words') + ' readable in ' + c.saw.bytes.toLocaleString('en') + ' bytes')]), el('p', '', 'It does see that you asked ' + (c.saw.sees || 'this AI company') + ', when, and how much.')].forEach(function (k) { saw.appendChild(k); });
      else saw.appendChild(el('p', '', c && c.state !== 'failed' ? 'Scrambled bytes are on their way through.' : 'After you ask, the router\'s own copy of your chat shows here.'));
      side.appendChild(saw);
      // 2. the receipt
      var rc = el('div', 'pan paper', el('h3', '', [ic('bill'), 'Receipt'])), over = c && c.billed && c.tokens && c.billed > c.tokens;
      if (!c || !c.answer) rc.appendChild(el('p', '', c && c.state === 'failed' ? c.failed : 'Used, billed and paid. Never what you said.'));
      else {
        rc.appendChild(el('dl', '', [row('Used', c.tokens, '', 'What the signed receipt shows: the count the AI company reported'), row('Billed', c.billed, over ? 'over' : '', 'What the router asks for'), row('Paid', c.paid, '', 'What the router really got')]));
        if (c.state === 'paid') rc.appendChild(el('div', 'verdict ok', [ic('check'), 'Bill matches receipt. ' + c.name + ' is paid ' + usd(c.cost) + '.']));
        else if (c.state === 'unbilled') rc.appendChild(el('div', 'verdict', [ic('eyeoff'), 'No receipt, no pay.']));
        else if (c.state === 'failed') rc.appendChild(el('div', 'verdict', [ic('alert'), c.failed]));
        else if (!over) rc.appendChild(el('div', 'verdict', [el('span', 'spin'), c.billed ? 'Same number. Paying ' + c.name + '.' : 'Waiting for the bill.']));
        else {
          rc.appendChild(el('div', 'verdict ' + (c.state === 'refunded' ? 'ok' : 'bad'), c.state === 'refunded' ? [ic('coins'), 'Refunded, plus ' + usd(c.share) + ' from ' + c.name + '\'s deposit.'] : [ic('alert'), 'Billed ' + c.billed + ', receipt says ' + c.tokens + '.']));
          var at = { objected: 1, jury: 2, refunded: 4 }[c.state] || 0, li = function (i, b, small) { return el('li', at > i ? 'done' : at === i ? 'now' : '', [at === i ? el('span', 'spin') : ic(at > i ? 'check' : 'dot'), el('span', '', [b, small ? el('small', '', small) : null])]); };
          rc.appendChild(el('ol', 'path', [li(0, 'Your app objected by itself'), li(1, 'The case goes to a jury', 'It sees two numbers, never your chat'), li(2, at > 2 ? 'Jury: overcharged' : 'The jury compares', 'A demo jury. In the live show: the room, then Kleros on appeal'), li(3, 'Money back in your credits', at > 3 ? usd(c.refund) + ' held for this chat, and ' + usd(c.share) : null)]));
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
    else if (query.get('demo') && !here.length) { history.replaceState(null, '', '/chat?r=' + chosen); ask(IDEAS[1], chosen); }
    else if (innerWidth > 820) box.ta.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- top bar
  Array.prototype.forEach.call(document.querySelectorAll('#nav a'), function (a) { if (a.getAttribute('href') === '/' + (page === 'model' ? 'models' : page)) { a.classList.add('on'); a.setAttribute('aria-current', 'page'); } });
  $('menu').appendChild(ic('menu')); $('menu').onclick = function () { var o = $('nav').classList.toggle('open'); $('menu').setAttribute('aria-expanded', String(o)); };
  document.addEventListener('keydown', function (e) { if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && $('find').offsetParent) { e.preventDefault(); $('find').q.focus(); } });
  var strip = $('strip'), closed = null; try { closed = sessionStorage.getItem('blindrouter.strip'); } catch (e) { /* shown */ }
  strip.hidden = page !== 'home' && page !== 'models' || !!closed; strip.lastChild.appendChild(ic('cross')); strip.lastChild.onclick = function () { strip.hidden = true; try { sessionStorage.setItem('blindrouter.strip', '1'); } catch (e) { /* until the next page */ } };

  (function start() {
    Promise.all([web('GET', '/api/routes'), web('GET', '/api/account')]).then(function (x) {
      info = x[0]; purse = x[1]; showPurse(); if (!route(chosen)) chosen = (info.routes.filter(function (r) { return r.real; })[0] || info.routes[0]).id;
      if (!purse.key) save('blindrouter.key', null);
      main.textContent = ''; ({ home: home, models: models, model: oneModel, routers: routers, chat: chat, activity: activity, credits: credits })[page]();
    }).catch(function (e) { if (info) throw e; main.textContent = ''; main.appendChild(el('div', 'wrap', el('div', 'empty', el('p', 'muted', 'The server is starting. One moment.')))); setTimeout(start, 1500); });
  })();
})();
