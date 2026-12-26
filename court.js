'use strict';
/*
 The shared "Court" shape from FACTS.md, with the room as the jury (everyone votes from their phone):
     open(question, options, evidence) -> id
     ruling(id) -> option or null        (null = still open, or a tie, or nobody voted)
 Tomorrow the real Kleros jury can replace this file and keep the same two functions.
*/
function makeCourt(room) {
  const cases = new Map();
  let seq = 0, current = null;

  function view(c) {
    if (!c) return null;
    const tally = c.options.map(() => 0);
    for (const i of c.votes.values()) tally[i]++;
    return { id: c.id, question: c.question, options: c.options, evidence: c.evidence, open: c.open, tally, total: c.votes.size, ruling: c.ruling, closesAt: c.closesAt };
  }
  function publish() { room.state.court = view(current); room.changed(); }

  function open(question, options, evidence, o = {}) {
    const opts = (Array.isArray(options) ? options : []).map((s) => String(s).trim().slice(0, 60)).filter(Boolean).slice(0, 6);
    if (opts.length < 2) throw new Error('A case needs at least 2 options.');
    const c = { id: 'c' + (++seq), question: String(question || '').slice(0, 200), options: opts, evidence: String(evidence || '').slice(0, 500), votes: new Map(), open: true, ruling: null, closesAt: null, timer: null };
    const secs = Math.min(3600, Number(o.seconds) || 0); // at most one hour
    if (secs > 0) { c.closesAt = Date.now() + secs * 1000; c.timer = setTimeout(() => close(c.id), secs * 1000); }
    cases.set(c.id, c); current = c;
    publish();
    for (const p of room.people.values()) room.tell(p); // clears "my vote" on every phone
    return c.id;
  }
  function close(id) {
    const c = cases.get(id || (current && current.id));
    if (!c) return null;
    if (c.open) {
      c.open = false; clearTimeout(c.timer);
      const tally = view(c).tally, top = Math.max(...tally);
      const winners = tally.map((n, i) => (n === top ? i : -1)).filter((i) => i >= 0);
      c.ruling = top > 0 && winners.length === 1 ? c.options[winners[0]] : null; // a tie gives no ruling
      publish();
    }
    return c.ruling;
  }
  function ruling(id) { const c = cases.get(id); return c ? c.ruling : null; }
  function get(id) { return view(cases.get(id)); }
  function vote(person, id, index) {
    const c = cases.get(id || (current && current.id));
    if (!c || !c.open || !person || !Number.isInteger(index) || index < 0 || index >= c.options.length) return false;
    c.votes.set(person.id, index); // one vote per person; voting again changes it
    room.tell(person);
    if (c === current) publish();
    return true;
  }
  // What one phone is told about itself.
  function mine(person) { return { caseId: current ? current.id : null, vote: current && current.votes.has(person.id) ? current.votes.get(person.id) : null }; }

  // Messages over the live link: phones vote, the host screen opens and closes cases.
  function onMessage(person, msg, ctx) {
    if (msg.t === 'vote' && person) return vote(person, msg.id, msg.option);
    if (!ctx.host) return;
    if (msg.t === 'open') { try { open(msg.question, msg.options, msg.evidence, { seconds: msg.seconds }); } catch (e) { /* bad input: ignore */ } }
    if (msg.t === 'close') close(msg.id);
  }
  // The same over plain web requests, so another demo on this laptop can use the room as its jury.
  function httpRoutes(req, res, url, h) {
    const p = url.pathname;
    if (req.method === 'GET' && p === '/api/court/ruling') {
      const c = get(url.searchParams.get('id') || (current && current.id));
      h.json(res, c ? c : { error: 'No such case.' }, c ? 200 : 404); return true;
    }
    if (req.method === 'POST' && (p === '/api/court/open' || p === '/api/court/close')) {
      if (!h.ctx.host) { h.json(res, { error: 'Host only. Call from this laptop or add ?host=CODE.' }, 403); return true; }
      h.body(req, res, (b) => {
        try {
          if (p.endsWith('/open')) h.json(res, { id: open(b.question, b.options, b.evidence, { seconds: b.seconds }) });
          else { const id = b.id || (current && current.id); h.json(res, { id, ruling: close(id) }); }
        } catch (e) { h.json(res, { error: e.message }, 400); }
      });
      return true;
    }
    return false;
  }
  return { open, close, ruling, get, vote, mine, onMessage, http: httpRoutes };
}

module.exports = { makeCourt };
