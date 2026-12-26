'use strict';
// f. During the sealing wait: a second Space; a new phone asking; a reset.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');

async function crowd(n, prefix) {
  const phones = [];
  for (let i = 0; i < n; i++) {
    const ph = phone(prefix + i);
    phones.push(ph);
    await say(ph, { t: 'hello' });
  }
  const asks = phones.map((ph, i) => say(ph, { t: 'ask', text: prefix + ' crowd ' + i, provider: 3 }));
  return { phones, asks };
}

(async () => {
  await waitReady();

  // --- second Space during the wait
  await resetShow();
  const a = await crowd(40, 'A');
  await sleep(400);
  const first = host({ t: 'next' });
  await until(async () => /Sealing the last/.test((await trip()).note || ''), 8000, 'wait note');
  const during = await trip();
  const secondAt = Date.now();
  const second = await host({ t: 'next' });
  const secondMs = Date.now() - secondAt;
  const firstRes = await first;
  await Promise.all(a.asks);
  await sleep(8000);
  const afterSecond = await trip();
  log('second Space during wait', {
    during: { step: during.step, note: during.note, sealed: during.sealed },
    secondMs, second: second.json, first: firstRes.json,
    after: { step: afterSecond.step, note: afterSecond.note, tripped: afterSecond.providers[2].tripped, asked: afterSecond.asked },
  });

  // --- new phone asking during the wait
  await resetShow();
  const b = await crowd(40, 'B');
  await sleep(400);
  const waitP = host({ t: 'next' });
  await until(async () => /Sealing the last/.test((await trip()).note || ''), 8000, 'wait note 2');
  const late = phone('LateAsk');
  await say(late, { t: 'hello' });
  const lateAsk = say(late, { t: 'ask', text: 'Asked while night was waiting', provider: 3 });
  const waitRes = await waitP;
  await Promise.all(b.asks.concat([lateAsk]));
  let lateState = null;
  try {
    await until(async () => {
      const c = (await mine(late)).chat;
      return c && c.state !== 'sending' ? c : null;
    }, 20000, 'late chat done');
    lateState = (await mine(late)).chat;
  } catch (e) { lateState = { err: e.message, mine: await mine(late) }; }
  await sleep(10000);
  const afterLate = await trip();
  log('new phone during wait', {
    wait: waitRes.json, lateState, step: afterLate.step, note: afterLate.note,
    asked: afterLate.asked, tripped: afterLate.providers[2].tripped, cedarChats: afterLate.providers[2].chats,
  });

  // --- reset during the wait
  await resetShow();
  const c = await crowd(40, 'C');
  await sleep(400);
  const wait2 = host({ t: 'next' });
  await until(async () => /Sealing the last/.test((await trip()).note || ''), 8000, 'wait note 3');
  const resetAt = Date.now();
  const resetRes = await host({ t: 'reset' });
  await waitReady(20000);
  const wait2Res = await Promise.race([wait2, sleep(5000).then(() => ({ json: { timeout: true } }))]);
  await Promise.all(c.asks.map(p => p.catch(() => null)));
  const afterReset = await trip();
  const post = phone('AfterReset');
  await say(post, { t: 'hello' });
  await say(post, { t: 'ask', text: 'After reset during wait', provider: 1 });
  let postOk = false, postErr = null;
  try {
    await until(async () => (await mine(post)).chat && (await mine(post)).chat.state === 'armed', 15000, 'post armed');
    postOk = true;
  } catch (e) { postErr = e.message; }
  log('reset during wait', {
    resetMs: Date.now() - resetAt, reset: resetRes.json, wait2: wait2Res.json,
    after: { step: afterReset.step, ready: afterReset.ready, asked: afterReset.asked, note: afterReset.note, show: afterReset.show },
    postOk, postErr, postChat: (await mine(post)).chat || null,
  });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });
