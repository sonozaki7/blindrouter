'use strict';
// Can a quiet chat's delivery proof be fetched? Path tricks on /evidence.
const { web, host, trip, phone, say, mine, until, waitReady, resetShow, log } = require('./lib');

(async () => {
  await waitReady();
  await resetShow();
  const ann = phone('Ann');
  await say(ann, { t: 'hello' });
  await say(ann, { t: 'ask', text: 'Secret salary question', provider: 1 });
  await until(async () => (await mine(ann)).chat && (await mine(ann)).chat.state === 'armed', 20000, 'armed');
  const cs = (await web('GET', '/api/case')).json;
  const tech = (await web('GET', '/api/tech')).json;
  log('quiet tech sample (should be empty)', tech.sample);
  const tries = [];
  for (const p of [
    '/evidence/ca.der',
    '/evidence/show-' + cs.show + '/1.tlsproof',
    '/evidence/../server.js',
    '/evidence/show-' + cs.show + '/../ca.der',
    '/evidence/ca.key',
    '/zk/../server.js',
    '/zk/slip.zkey',
  ]) {
    const r = await web('GET', p);
    tries.push({ p, status: r.status, len: (r.text || '').length, head: String(r.text || '').slice(0, 40) });
  }
  log('evidence and path tries while quiet', tries);
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });
