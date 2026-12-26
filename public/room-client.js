// Shared by the big screen and the phone page. Keeps one live link to the server and repairs it when it drops.
//   var room = joinRoom('phone', { state: fn, you: fn, status: fn, message: fn });
//   room.send({ t: 'vote', option: 1 });   room.rename('Sam');
(function () {
  var mem = {};
  // The phone's own storage. Private browsing can refuse it, so there is an in-memory fallback.
  function load(k) { try { var v = localStorage.getItem(k); if (v != null) return v; } catch (e) {} return mem[k] || null; }
  function save(k, v) { mem[k] = v; try { localStorage.setItem(k, v); } catch (e) {} }
  // A random secret key. getRandomValues also works on plain http addresses (randomUUID does not).
  function makeKey() {
    var a = new Uint8Array(16); (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  window.joinRoom = function (role, on) {
    on = on || {};
    var query = new URLSearchParams(location.search);
    // Trying alone on one laptop: /p?as=Ann gives this tab its own identity called Ann.
    // (Normally every tab of one browser is the same person, because they share one storage.)
    var as = (query.get('as') || '').slice(0, 20), slot = as ? '.' + as : '';
    var KEY = 'roomkit.key' + slot, NAME = 'roomkit.name' + slot;
    var key = null;
    if (role === 'phone') { key = load(KEY); if (!key) { key = makeKey(); save(KEY, key); } if (as && !load(NAME)) save(NAME, as); }
    var hostCode = query.get('host') || undefined;
    var ws = null, isOpen = false, tries = 0, lastHeard = 0, timer = null, polling = false, pollTimer = null, outbox = [];
    // The server says in /room-config.js whether a live link is allowed and how often to ask on the slow path.
    var cfg = window.ROOMKIT || {}, liveOk = cfg.live !== false, pollMs = cfg.pollMs || 2000;
    var api = { you: null, state: null, status: 'connecting', key: key, send: send, rename: rename };

    function setStatus(s) { if (api.status !== s) { api.status = s; if (on.status) on.status(s); } }
    function got(msg) {
      lastHeard = Date.now();
      if (!msg || !msg.t) return;
      if (msg.t === 'hb') { rawSend({ t: 'hb' }); return; }
      if (msg.t === 'you') { api.you = msg; if (msg.name) save(NAME, msg.name); if (on.you) on.you(msg); return; }
      if (msg.t === 'state') { api.state = msg; if (on.state) on.state(msg); return; }
      if (on.message) on.message(msg);
    }

    // ---- fast path: the live link
    function connect() {
      clearTimeout(timer);
      var sock;
      try { sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'); } catch (e) { return retry(); }
      ws = sock; isOpen = false;
      sock.onopen = function () {
        if (ws !== sock) return;
        isOpen = true; tries = 0; lastHeard = Date.now(); stopPolling();
        sock.send(JSON.stringify({ t: 'hello', role: role, key: key, name: load(NAME) || undefined, host: hostCode }));
        var q = outbox; outbox = []; q.forEach(rawSend);
        setStatus('live');
      };
      sock.onmessage = function (e) { if (ws !== sock) return; var m; try { m = JSON.parse(e.data); } catch (err) { return; } got(m); };
      sock.onclose = sock.onerror = function () { if (ws !== sock) return; ws = null; isOpen = false; retry(); };
    }
    function retry() {
      tries++;
      // After 3 failed tries, switch to the slow path so the phone keeps working, and keep trying the live link.
      if (tries >= 3 && !polling) startPolling();
      if (!polling) setStatus('reconnecting');
      // Wait a little longer each time, plus a random part so 100 phones do not all retry in the same instant.
      // On the slow path: try the live link again every 3 seconds at first, later every 15 seconds.
      var wait = polling ? (tries < 7 ? 3000 : 15000) : Math.min(5000, 300 * Math.pow(2, tries - 1)) + Math.random() * 400;
      clearTimeout(timer); timer = setTimeout(connect, wait);
    }
    function kick() { // drop whatever we have and connect again now
      if (!liveOk) { poll(); return; }
      if (ws) { var s = ws; ws = null; isOpen = false; try { s.onclose = s.onerror = s.onmessage = s.onopen = null; s.close(); } catch (e) {} }
      tries = 0; connect();
    }
    function rawSend(obj) { if (isOpen && ws) { try { ws.send(JSON.stringify(obj)); return true; } catch (e) {} } return false; }

    // ---- slow path: ask the server every 2 seconds (works where WebSockets are blocked)
    function post(msg) {
      return fetch('/api/msg', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
        body: JSON.stringify({ key: key, role: role, host: hostCode, name: load(NAME) || undefined, msg: msg }),
      }).then(function (r) { return r.json(); }).then(function (r) {
        if (!polling) return;
        if (r.you) got(r.you);
        (r.inbox || []).forEach(got);
        if (r.state) got(r.state);
        setStatus('slow');
      }).catch(function () { if (polling) setStatus('reconnecting'); });
    }
    function poll() { clearTimeout(pollTimer); post().then(function () { if (polling) pollTimer = setTimeout(poll, pollMs); }); }
    function startPolling() { polling = true; var q = outbox; outbox = []; q.forEach(post); poll(); }
    function stopPolling() { polling = false; clearTimeout(pollTimer); }

    function send(obj) {
      if (rawSend(obj)) return;
      if (polling) { post(obj); return; }
      outbox.push(obj); if (outbox.length > 20) outbox.shift(); // kept until the link is back
    }
    function rename(name) { save(NAME, name); send({ t: 'name', name: name }); }

    // Watchdog: the server sends a heartbeat every 5 seconds. 15 seconds of silence means the link is dead.
    setInterval(function () { if (isOpen && Date.now() - lastHeard > 15000) kick(); }, 3000);
    // A phone that was locked or lost signal: check the link the moment it is back.
    function wake() { if (document.hidden) return; if (!isOpen || Date.now() - lastHeard > 12000) kick(); }
    // (in slow mode kick() just asks the server at once)
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    window.addEventListener('pageshow', wake);

    if (liveOk) connect(); else startPolling();
    return api;
  };
})();
