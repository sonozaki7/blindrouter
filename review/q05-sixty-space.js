'use strict';
// e. 60 phones ask at once, Space after 1 second. Are all keeper chats caught? Does the note clear?
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');

(async () => {
  await waitReady();
  await resetShow();
  const phones = [];
  for (let i = 0; i < 60; i++) {
    const ph = phone('S' + i);
    phones.push(ph);
    await say(ph, { t: 'hello' });
  }
  const t0 = Date.now();
  const asks = phones.map((ph, i) => say(ph, { t: 'ask', text: 'Crowd question ' + i, provider: 3 }));
  await sleep(1000);
  const before = await trip();
  log('1s after 60 asks, before Space', {
    asked: before.asked, sealed: before.sealed, sending: (before.providers[2].dots || []).filter(d => d === 'sending').length,
    armed: (before.providers[2].dots || []).filter(d => d === 'armed').length, note: before.note, step: before.step,
  });

  const notes = [];
  let polling = true;
  const poll = (async () => {
    while (polling) {
      try {
        const t = await trip();
        const last = notes[notes.length - 1];
        if (!last || last.note !== t.note || last.step !== t.step || last.sealed !== t.sealed) {
          notes.push({ ms: Date.now() - t0, step: t.step, note: t.note, sealed: t.sealed, asked: t.asked,
            sending: (t.providers[2].dots || []).filter(d => d === 'sending').length });
        }
      } catch (e) {}
      await sleep(150);
    }
  })();

  const nextAt = Date.now();
  const nextRes = await host({ t: 'next' });
  const waited = Date.now() - nextAt;
  polling = false;
  await poll;
  await Promise.all(asks);
  log('Space returned', { waitedMs: waited, json: nextRes.json, notes });

  await until(async () => {
    const t = await trip();
    return t.step === 'night' && (t.providers[2].dots || []).every(d => d !== 'sending') ? t : null;
  }, 30000, 'night settled');
  await sleep(12000);
  const after = await trip();
  const states = {};
  let missed = 0;
  for (const ph of phones) {
    const c = (await mine(ph)).chat;
    const s = c ? c.state : 'none';
    states[s] = (states[s] || 0) + 1;
    if (!c || c.state === 'armed' || c.state === 'sending') missed++;
  }
  log('after night', {
    step: after.step, note: after.note, asked: after.asked, sealed: after.sealed,
    cedar: { chats: after.providers[2].chats, tripped: after.providers[2].tripped, proven: after.providers[2].proven, dots: after.providers[2].dots },
    phoneStates: states, missed, noteCleared: !after.note,
  });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });
