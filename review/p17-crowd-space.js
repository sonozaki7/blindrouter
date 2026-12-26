'use strict';
// A room of 18 asks Cedar. Presenter presses Space as soon as the first names appear.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');

(async () => {
  await waitReady();
  await resetShow();
  const phones = [];
  for (let i = 0; i < 18; i++) {
    const ph = phone('R' + i);
    phones.push(ph);
    await say(ph, { t: 'hello' });
  }
  await Promise.all(phones.map((ph, i) => say(ph, { t: 'ask', text: 'Room question ' + i, provider: 3 })));
  await until(async () => (await trip()).providers[2].dots.filter(d => d === 'armed').length >= 3, 20000, 'first few armed');
  const before = await trip();
  log('Space as soon as a few are sealed', { asked: before.asked, sealed: before.sealed, dots: before.providers[2].dots });
  await host({ t: 'next' });
  await until(async () => (await trip()).providers[2].dots.every(d => d !== 'sending'), 25000, 'done sending');
  await sleep(8000);
  const after = await trip();
  const states = {};
  for (const ph of phones) {
    const s = ((await mine(ph)).chat || {}).state;
    states[s] = (states[s] || 0) + 1;
  }
  log('after night', { step: after.step, tripped: after.providers[2].tripped, proven: after.providers[2].proven, dots: after.providers[2].dots, phoneStates: states });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });
