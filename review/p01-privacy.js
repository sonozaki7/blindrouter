'use strict';
// Anyone on the laptop (and on --lan, anyone on the Wi-Fi) can read these URLs.
const { web, host, trip, phone, say, mine, until, waitReady, resetShow, log } = require('./lib');

(async () => {
  await waitReady();
  await resetShow();
  const ann = phone('Ann');
  await say(ann, { t: 'hello' });
  await say(ann, { t: 'ask', text: 'Is this lump on my neck serious?', provider: 3 });
  await until(async () => (await mine(ann)).chat && (await mine(ann)).chat.state === 'armed', 20000, 'armed');

  const stAsk = await web('GET', '/api/state');
  const techAsk = await web('GET', '/api/tech');
  const caseAsk = await web('GET', '/api/case');
  const phoneView = await say(ann);
  log('ask /api/state people+peek', {
    status: stAsk.status,
    keeper: stAsk.json.trip.keeper,
    cedarPeople: stAsk.json.trip.providers[2].people,
    phoneHasPeople: !!(phoneView.state && phoneView.state.app && phoneView.state.app.trip.providers[0].people),
    phoneChat: phoneView.you && phoneView.you.mine && phoneView.you.mine.chat,
  });
  log('ask /api/tech', { status: techAsk.status, keys: Object.keys(techAsk.json), keeper: techAsk.json.keeper, sample: techAsk.json.sample, notary: techAsk.json.zktls && techAsk.json.zktls.notary });
  log('ask /api/case', { status: caseAsk.status, trap: caseAsk.json.trap, deliveries: caseAsk.json.deliveries, notaryKey: caseAsk.json.zktls && caseAsk.json.zktls.notaryKey });

  await host({ t: 'next' });
  await until(async () => (await mine(ann)).chat && ['tripped', 'proven'].includes((await mine(ann)).chat.state), 20000, 'tripped');
  const stNight = await web('GET', '/api/state');
  const techNight = await web('GET', '/api/tech');
  const caseNight = await web('GET', '/api/case');
  const cedar = stNight.json.trip.providers[2];
  log('night /api/state peek', { keeper: stNight.json.trip.keeper, people: cedar.people, feedTrip: (stNight.json.trip.feed || []).filter(e => e.k === 'trip') });
  log('night /api/tech sample', techNight.json.sample);
  log('night /api/case deliveries', caseNight.json.deliveries);

  const m = await mine(ann);
  log('phone mine after trip (own chat only?)', { chat: m.chat, proveKeys: m.prove ? Object.keys(m.prove) : null, proveShow: m.prove && m.prove.show });

  const ben = phone('Ben');
  await say(ben, { t: 'hello' });
  const benMine = await mine(ben);
  log('late joiner Ben mine', benMine);

  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });
