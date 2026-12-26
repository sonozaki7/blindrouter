'use strict';
// Can a phone press host buttons or learn the host code?
// fetch() cannot set Host, so visitor checks use raw HTTP.
const http = require('http');
const { web, host, trip, phone, say, waitReady, resetShow, log, PORT } = require('./lib');

function raw(method, path, body, headers) {
  return new Promise((resolve, reject) => {
    const data = body !== undefined ? JSON.stringify(body) : null;
    const req = http.request({
      host: '127.0.0.1', port: PORT, path, method,
      headers: Object.assign({ 'content-type': 'application/json' }, headers || {}, data ? { 'content-length': Buffer.byteLength(data) } : {}),
    }, res => {
      let t = '';
      res.on('data', c => { t += c; });
      res.on('end', () => {
        let json = null; try { json = JSON.parse(t); } catch (e) { json = { raw: t }; }
        resolve({ status: res.statusCode, json, text: t });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

(async () => {
  await waitReady();
  await resetShow();
  const before = await trip();
  const ann = phone('Ann');
  await say(ann, { t: 'hello' });

  await say(ann, { t: 'next' });
  await say(ann, { t: 'reset' });
  await say(ann, { t: 'bots' });
  const afterPhone = await trip();

  const visitor = { Host: '192.168.9.9:' + PORT };
  const visitorApiHost = await raw('POST', '/api/host', { t: 'reset' }, visitor);
  const visitorApiNext = await raw('POST', '/api/host', { t: 'next' }, visitor);
  const visitorApiBots = await raw('POST', '/api/host', { t: 'bots' }, visitor);
  const visitorScreen = await raw('POST', '/api/msg', { role: 'screen', msg: { t: 'reset' } }, visitor);
  const visitorPhoneNext = await raw('POST', '/api/msg', { key: ann.key, name: 'Ann', msg: { t: 'next' } }, visitor);
  const visitorGuess = await raw('POST', '/api/host', { t: 'reset' }, Object.assign({}, visitor, { 'x-host-code': '000000' }));
  const afterVisitor = await trip();

  const info = await web('GET', '/api/info');
  const screen = await web('GET', '/');
  const phonePage = await web('GET', '/p');
  const leak = {
    infoHasHost: JSON.stringify(info.json).toLowerCase().includes('host'),
    infoKeys: Object.keys(info.json),
    screenMentionsHostQuery: /host=/.test(screen.text),
    phoneMentionsHostQuery: /host=/.test(phonePage.text),
  };

  log('phone messages claiming host actions', {
    stepBefore: before.step, showBefore: before.show,
    stepAfter: afterPhone.step, showAfter: afterPhone.show, asked: afterPhone.asked,
  });
  log('visitor (LAN Host name, no host code)', {
    apiHostReset: visitorApiHost, apiNext: visitorApiNext, apiBots: visitorApiBots,
    screenReset: { status: visitorScreen.status, step: visitorScreen.json && visitorScreen.json.state && visitorScreen.json.state.app && visitorScreen.json.state.app.trip.step },
    phoneNextStatus: visitorPhoneNext.status,
    guessedCode: visitorGuess,
    afterStep: afterVisitor.step, afterShow: afterVisitor.show, beforeShow: before.show,
  });
  log('host code leaks in public answers', leak);

  const localHost = await host({ t: 'bots', n: 1, provider: 1 });
  log('local /api/host bots (this laptop is host)', { status: localHost.status, json: localHost.json });
  await resetShow();
})().catch(e => { console.error('PROBE FAIL', e); process.exit(1); });
