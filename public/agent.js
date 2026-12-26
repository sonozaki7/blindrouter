// A buyer with no human: it buys AI answers through BlindRouter, reads every receipt, and objects by itself when the bill is higher.
// A small program with fixed rules, not an AI. The same file runs on the page /agent and in the terminal (agent-demo.mjs).
//   web(method, path, body)  asks the website and gives back its JSON
//   say(kind, job, text, x)  is called for every step
(function (root) {
  'use strict';
  var pause = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var used = function (receipt) { var m = /"total_tokens":\s*(\d+)/.exec(receipt && receipt.text || ''); return m ? Number(m[1]) : null; };   // read from the signed receipt, not from the bill

  async function buyer(web, say) {
    var base = '/api/agent';                                                      // here the Kleros court program decides. Without it: '/api', where a small program plays the jury
    async function ask(path, body) { var r = await web('POST', path, body); if (r.error) throw new Error(r.error); return r; }
    var list = (await web('GET', '/api/routes')).routes, good = list.filter(function (r) { return !r.real && !r.cheats; }), fair = good.filter(function (r) { return r.level === 3; })[0] || good[0], cheat = list.filter(function (r) { return r.cheats; })[0];
    var jobs = [{ r: fair, text: 'Find three quiet hotels near the venue' }, { r: cheat, text: 'Compare the prices of these three hotels' }].filter(function (j) { return j.r; });
    var sum = { bills: 0, objections: 0, back: 0 };
    // "agent: true" opens an account where nobody objects for the buyer. If the buyer stays silent, a padded bill is paid.
    var pay = { method: 'card', amount: 5, agent: true }, acc = await web('POST', base + '/credits', pay);
    if (acc.nocourt) { base = '/api'; acc = await ask(base + '/credits', pay); } else if (acc.error) throw new Error(acc.error);
    say('open', -1, 'The agent\'s own account: $' + Number(acc.credits).toFixed(2) + ' of test credit', { credits: acc.credits });
    async function buy(i, checked) {
      var j = jobs[i], id = (await ask(base + '/chat', { route: j.r.id, text: j.text })).id, c, seen = {}, n = null;
      say('ask', i, 'Asked through ' + j.r.name + ': "' + j.text + '"', { route: j.r, question: j.text });
      for (var stop = Date.now() + 240000; ; await pause(300)) {
        if (Date.now() > stop) throw new Error('This took too long. Try again.');
        c = await web('GET', base + '/chat?id=' + id);
        if (c.error || c.state === 'failed') throw new Error(c.error || c.failed);
        if (c.sealed && !seen.sealed) { seen.sealed = true; say('sealed', i, 'Sealed chip: proof checked before sending (stand-in chip)'); }
        if (c.state === 'unbilled') { say('none', i, 'No receipt came, so nothing is paid'); return; }
        if (c.receipt && !seen.receipt) { seen.receipt = true; n = used(c.receipt); say('receipt', i, 'Receipt: ' + n + ' tokens used', { used: n }); }
        if (c.billed && !seen.bill) {
          seen.bill = true; sum.bills++;
          if (n !== null && c.billed <= n) { say('match', i, 'Bill: ' + c.billed + ' tokens. It matches the receipt', { used: n, billed: c.billed }); checked(); }
          else {
            say('over', i, 'Bill: ' + c.billed + ' tokens. ' + (n ? 'That is ' + Math.round(c.billed / n * 10) / 10 + ' times the receipt' : 'The receipt shows no count'), { used: n, billed: c.billed });
            await ask(base + '/object', { id: id }); sum.objections++;
            say('object', i, 'Objected. No human was asked');
          }
        }
        if (c.state === 'jury' && !seen.jury) { seen.jury = true; say('jury', i, c.kleros ? j.r.name + ' appeals to Kleros: a new case on our copy of its test court' : 'A small program plays the jury: it compares two numbers', { kleros: c.kleros }); }
        if (c.state === 'paid') { say('paid', i, j.r.name + ' is paid $' + Number(c.cost).toFixed(6), { cost: c.cost }); return; }
        if (c.state === 'refunded') { if (c.kleros) say('ruling', i, 'The Kleros court program told the contract: overcharged', { tx: c.kleros.tx }); sum.back += Number(c.share); say('refund', i, 'Money back, plus $' + Number(c.share).toFixed(2) + ' from ' + j.r.name + '\'s deposit', { share: c.share, tx: c.tx.refund }); return; }
      }
    }
    // One question after the other. A bill that matches is paid after the time to object, and the buyer does not wait for that.
    var all = [];
    for (var i = 0; i < jobs.length; i++) await new Promise(function (go, stop) { var whole = buy(i, go); all.push(whole); whole.then(go, stop); });
    await Promise.all(all);
    sum.credits = (await web('GET', base + '/account')).credits;
    say('done', -1, sum.bills + ' bills checked, ' + sum.objections + ' overcharge caught, 0 humans needed', sum);
    return sum;
  }
  root.blindBuyer = buyer;
})(typeof window === 'object' ? window : globalThis);
