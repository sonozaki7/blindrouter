'use strict';
// The big screen sends Next over a live link, and does not wait. Two Space presses close together.
const { host, trip, phone, say, mine, until, waitReady, resetShow, sleep, log, PORT } = require('./lib');

function openScreen() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket('ws://127.0.0.1:' + PORT + '/ws');
    const scr = { ws, you: null, state: null };
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', role: 'screen' }));
    ws.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.t === 'hb') { ws.send('{"t":"hb"}'); return; }
      if (m.t === 'you') scr.you = m;
      if (m.t === 'state') scr.state = m;
      if (scr.you && scr.state) resolve(scr);
    };
    ws.onerror = reject;
  });
}

(async () => {
  await waitReady();
  await resetShow();
  const scr = await openScreen();
  log('screen host?', scr.you);

  const ann = phone('Ann');
  await say(ann, { t: 'hello' });
  await say(ann, { t: 'ask', text: 'Websocket double space', provider: 3 });
  await until(async () => (await mine(ann)).chat && (await mine(ann)).chat.state === 'armed', 20000, 'armed');

  scr.ws.send(JSON.stringify({ t: 'next' }));
  scr.ws.send(JSON.stringify({ t: 'next' }));
  await sleep(400);
  let t = await trip();
  log('two Next at once from Ask', { step: t.step, note: t.note });

  await until(async () => (await trip()).providers[2].proven >= 1, 25000, 'proof');
  t = await trip();
  log('before court, proofs in', { step: t.step, proven: t.providers[2].proven, waitingDots: t.providers[2].dots });

  scr.ws.send(JSON.stringify({ t: 'next' }));
  scr.ws.send(JSON.stringify({ t: 'next' }));
  await sleep(800);
  t = await trip();
  log('two Next at once after proofs', { step: t.step, note: t.note, ruling: t.ruling });

  // If still night because of the warning, press twice more.
  if (t.step === 'night') {
    scr.ws.send(JSON.stringify({ t: 'next' }));
    scr.ws.send(JSON.stringify({ t: 'next' }));
    await sleep(800);
    t = await trip();
    log('two more Next', { step: t.step, note: t.note, ruling: t.ruling });
  }
  scr.ws.close();
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });
