'use strict';
// One clean show: ask, night, wait for proofs, court, vote broke, ruling. Check payout numbers.
const { host, trip, phone, say, mine, until, waitReady, resetShow, log, state } = require('./lib');

(async () => {
  await waitReady();
  await resetShow();
  const ann = phone('Ann'), ben = phone('Ben');
  await say(ann, { t: 'hello' }); await say(ben, { t: 'hello' });
  await say(ann, { t: 'ask', text: 'Happy path one', provider: 3 });
  await say(ben, { t: 'ask', text: 'Happy path two', provider: 3 });
  await until(async () => (await trip()).providers[2].dots.filter(d => d === 'armed').length === 2, 20000, 'armed');
  await host({ t: 'next' });
  await until(async () => (await trip()).providers[2].proven === 2, 30000, 'proofs');
  await host({ t: 'next' });
  if ((await trip()).step === 'night') await host({ t: 'next' });
  const st = await state();
  await say(ann, { t: 'vote', id: st.court.id, option: 0 });
  await say(ben, { t: 'vote', id: st.court.id, option: 0 });
  await host({ t: 'next' });
  const t = await trip();
  log('happy payout', { step: t.step, ruling: t.ruling, each: t.each, burned: t.burned, paidTo: t.paidTo, ann: (await mine(ann)).chat, ben: (await mine(ben)).chat });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });
