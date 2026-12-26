'use strict';
// Fetch the three pages and look for obvious empty-state holes. Also time one seal.
const { web, trip, phone, say, mine, until, waitReady, resetShow, log } = require('./lib');

(async () => {
  await waitReady();
  const pages = {};
  for (const p of ['/', '/p', '/tech.html', '/screen.html', '/phone.html']) {
    const r = await web('GET', p);
    pages[p] = { status: r.status, len: r.text.length, hasUndefinedLiteral: />undefined</.test(r.text), title: (r.text.match(/<title>([^<]+)/) || [])[1] };
  }
  log('pages', pages);
  const t = await trip();
  log('fresh state fields', {
    step: t.step, ready: t.ready, asked: t.asked, keeper: t.keeper, facts: t.facts, ruling: t.ruling, each: t.each,
    note: t.note, contract: t.contract, providers: t.providers.map(p => ({ name: p.name, chats: p.chats, people: p.people, dots: p.dots, status: p.status })),
  });
  const tech = await web('GET', '/api/tech');
  log('fresh tech', { sample: tech.json.sample, counts: tech.json.counts, ruling: tech.json.ruling, each: tech.json.each, proofSec: tech.json.proofSec });

  await resetShow();
  const ph = phone('Timer');
  await say(ph, { t: 'hello' });
  const t0 = Date.now();
  await say(ph, { t: 'ask', text: 'How long does sealing take?', provider: 1 });
  await until(async () => (await mine(ph)).chat && (await mine(ph)).chat.state === 'armed', 30000, 'armed');
  log('one chat seal time ms (phone page gives up at 8000)', { ms: Date.now() - t0, chat: (await mine(ph)).chat });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });
