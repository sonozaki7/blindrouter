'use strict';
// Phone inputs: long text, emoji, Japanese, control chars, links, bad types, huge body, rude name.
const { web, host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log } = require('./lib');
const http = require('http');

(async () => {
  await waitReady();
  await resetShow();

  const hits = [];
  const canary = http.createServer((req, res) => { hits.push({ url: req.url, ua: req.headers['user-agent'] }); res.end('ok'); });
  await new Promise(r => canary.listen(41230, '127.0.0.1', r));

  try {
    const cases = [];

    async function askCase(name, text, provider, extra) {
      const ph = phone(name);
      if (extra && extra.rename) {
        await say(ph, { t: 'hello' });
        await web('POST', '/api/msg', { key: ph.key, name: extra.rename, msg: { t: 'name', name: extra.rename } });
      } else await say(ph, { t: 'hello' });
      const t0 = Date.now();
      await say(ph, Object.assign({ t: 'ask', text, provider }, extra && extra.msg || {}));
      let chat = null, err = null;
      try {
        await until(async () => { const m = await mine(ph); return m.chat && m.chat.state !== 'sending' ? m : null; }, 20000, name);
        chat = (await mine(ph)).chat;
      } catch (e) { err = e.message; chat = (await mine(ph)).chat || null; }
      cases.push({ name, ms: Date.now() - t0, err, chat, asked: (await trip()).asked });
      return ph;
    }

    await askCase('Long', 'A'.repeat(400), 1);
    await askCase('Emoji', 'Is this 💊 lump serious? 👩‍⚕️', 1);
    await askCase('JP', '首のしこりは大丈夫ですか', 2);
    await askCase('Ctrl', 'hello\u0000world\nnext\tline', 1);
    await askCase('Link', 'See http://127.0.0.1:41230/from-alder please', 1);
    const birch = await askCase('BirchLink', 'See http://127.0.0.1:41230/from-birch please', 2);
    await askCase('CedarLink', 'See http://127.0.0.1:41230/from-cedar please', 3);
    await askCase('BadProv', 'hello', 'nope');
    await askCase('ObjProv', 'hello', { id: 2 });
    const rude = phone('Rude');
    await web('POST', '/api/msg', { key: rude.key, name: 'fuckface', msg: { t: 'hello' } });
    await say(rude, { t: 'ask', text: 'normal question', provider: 1 });
    await until(async () => (await mine(rude)).chat && (await mine(rude)).chat.state === 'armed', 20000, 'rude armed');
    const rudeMine = await mine(rude);
    const rudeState = await trip();

    const huge = await web('POST', '/api/msg', { key: 'x'.repeat(20), name: 'H', msg: { t: 'ask', text: 'Z'.repeat(20000), provider: 1 } });
    const badProof = phone('Proof');
    await say(badProof, { t: 'hello' });
    await say(badProof, { t: 'proof', proof: 'nope', publicSignals: 'nope' });
    await say(badProof, { t: 'proof', proof: {}, publicSignals: [1, 2, 3] });
    await say(badProof, { t: 'vote', id: 'c1', option: '0' });
    await say(badProof, { t: 'vote', option: 99 });

    log('input cases', cases);
    log('canary hits after answers (Birch browses while answering)', hits.slice());
    log('rude name on screen', { mineName: rudeMine.chat && rudeMine.chat, people: rudeState.providers[0].people });
    log('huge body', { status: huge.status, json: huge.json });

    await host({ t: 'next' });
    await sleep(9000);
    log('canary hits after night', hits.slice());
  } finally {
    canary.close();
  }
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });
