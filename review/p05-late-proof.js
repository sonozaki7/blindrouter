'use strict';
// Open the court, then rule, while some proofs are still on the way.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');

(async () => {
  await waitReady();
  await resetShow();
  const phones = [];
  for (let i = 0; i < 4; i++) {
    const ph = phone('C' + i);
    phones.push(ph);
    await say(ph, { t: 'hello' });
    await say(ph, { t: 'ask', text: 'Caught question ' + i, provider: 3 });
  }
  await until(async () => phones.every(async () => true) && (await trip()).providers[2].dots.filter(d => d === 'armed').length === 4, 30000, 'all armed');
  await host({ t: 'next' });
  await until(async () => (await trip()).providers[2].tripped >= 1, 20000, 'first trip');
  await until(async () => (await trip()).providers[2].proven >= 1, 25000, 'first proof');
  const beforeCourt = await trip();
  const n1 = await host({ t: 'next' });
  log('first next after some proofs', { json: n1.json, proven: beforeCourt.providers[2].proven, tripped: beforeCourt.providers[2].tripped, dots: beforeCourt.providers[2].dots });
  let t = await trip();
  if (t.step === 'night') {
    const n2 = await host({ t: 'next' });
    log('second next opens court anyway', n2.json);
  }
  t = await trip();
  log('court opened', { step: t.step, proven: t.providers[2].proven, dots: t.providers[2].dots, note: t.note });

  // Vote and rule immediately, before remaining proofs finish.
  const st = await require('./lib').state();
  const caseId = st.court && st.court.id;
  for (const ph of phones) await say(ph, { t: 'vote', id: caseId, option: 0 });
  const rule = await host({ t: 'next' });
  await sleep(500);
  t = await trip();
  const after = [];
  for (const ph of phones) after.push({ name: ph.name, chat: (await mine(ph)).chat });
  log('ruled while proofs pending', { rule: rule.json, step: t.step, ruling: t.ruling, paidTo: t.paidTo, each: t.each, dots: t.providers[2].dots, after });

  // Wait past PHONE_PROOF_MS to see if leftover tripped chats ever become proven.
  await sleep(14000);
  t = await trip();
  const later = [];
  for (const ph of phones) later.push({ name: ph.name, chat: (await mine(ph)).chat });
  log('14s after ruling', { step: t.step, proven: t.providers[2].proven, dots: t.providers[2].dots, later });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });
