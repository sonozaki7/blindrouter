// A program with no human buys AI answers through BlindRouter, checks every receipt, and gets its money back from the router that cheats.
//   node agent-demo.mjs                                     your own copy (first: node server.js)
//   node agent-demo.mjs https://blindrouter.qolso.com       the website
// Test money only. The buyer's rules are in public/agent.js; the page /agent runs the same file.
import './public/agent.js';

const site = (process.argv[2] || 'http://127.0.0.1:41160').replace(/\/+$/, '');
let account = null;                                       // a long random number that the website gives; only this run knows it
async function web(method, path, body) {
  const headers = { 'content-type': 'application/json' };
  if (account) headers['x-account'] = account;
  const r = await (await fetch(site + path, { method, headers, body: body && JSON.stringify(body) })).json();
  if (r.key && path !== '/api/routes') account = r.key;
  return r;
}
let court = false;
const t0 = Date.now(), mark = { over: '!', object: '!', refund: '+', paid: '+', done: '=' };
try {
  console.log('Buyer without a human, at ' + site + '  (test money)\n');
  await globalThis.blindBuyer(web, (kind, job, text, x) => {
    if (kind === 'jury') court = !!x.kleros;
    if (kind === 'ask' || kind === 'done') console.log('');
    console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(5) + ' s  ' + (mark[kind] || ' ') + ' ' + text + (x && x.tx ? '\n             transaction ' + x.tx : ''));
  });
  console.log(court ? '\nThe court is the real Kleros program on a local copy of its test network. The juror is our own test account, and the 12 hours of waiting are skipped.'
    : '\nThe jury here is a small stand-in program: the copy of the Kleros court was not available.');
} catch (e) {
  console.error('\nStopped: ' + (e.cause ? 'no answer from ' + site + '. Is the server running?' : e.message));
  process.exitCode = 1;
}
