'use strict';
// Many phones ask at once. The phone page gives up waiting after 8 seconds.
const { trip, phone, say, mine, waitReady, resetShow, sleep, log } = require('./lib');

(async () => {
  await waitReady();
  await resetShow();
  const N = Number(process.env.N || 60);
  const phones = [];
  for (let i = 0; i < N; i++) {
    const ph = phone('P' + i);
    phones.push(ph);
    await say(ph, { t: 'hello' });
  }
  const t0 = Date.now();
  await Promise.all(phones.map((ph, i) => say(ph, { t: 'ask', text: 'Crowd question ' + i, provider: 1 + (i % 3) })));
  const marks = [];
  for (let k = 0; k < 120; k++) {
    const states = [];
    for (const ph of phones) states.push(((await mine(ph)).chat || {}).state);
    const armed = states.filter(s => s === 'armed').length;
    const sending = states.filter(s => s === 'sending').length;
    const failed = states.filter(s => !s).length;
    marks.push({ ms: Date.now() - t0, armed, sending, missing: failed });
    if (armed + failed === phones.length && sending === 0) break;
    await sleep(250);
  }
  const last = marks[marks.length - 1];
  const at8 = marks.find(m => m.ms >= 8000) || last;
  log('crowd seal', { phones: N, last, at8s: at8, over8s: last.ms > 8000, asked: (await trip()).asked, sealed: (await trip()).sealed });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });
