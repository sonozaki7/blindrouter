// kleros-juror.mjs: the test juror for a show that runs by itself on a server (locally, `node kleros-play.mjs` plays this part).
// It waits for an appeal, then lets kleros-jury.sh play the jury on the LOCAL copy of the Kleros test network: our own test account stakes,
// the real court program draws it, it votes, the clock is moved past the 12 hours, and the court carries out its ruling.
// The vote is not a free opinion: it compares the bills on the chain's public case list with the receipts, as a juror would.
//   PORT=41160 node kleros-juror.mjs
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url)), PORT = Number(process.env.PORT || 41160), WAIT = Number(process.env.JUROR_WAIT_MS || 6000);
const sleep = ms => new Promise(r => setTimeout(r, ms)), done = new Map();
for (;;) {
  await sleep(1000);
  try {
    const t = (await (await fetch('http://127.0.0.1:' + PORT + '/api/state')).json()).trip, k = t && t.kleros;
    const id = k && t.show + ':' + k.case;
    if (!k || k.ruling !== null || (done.get(id) || 0) >= 2) continue;
    done.set(id, (done.get(id) || 0) + 1);
    await sleep(WAIT);                                         // time to read on the big screen that the case is with Kleros
    const p = t.providers.find(x => x.id === t.cheater), answer = p && p.asked > p.tokens ? 1 : 2;     // asked = tokens billed, tokens = what the receipts show
    const j = spawnSync('bash', [path.join(HERE, 'kleros-jury.sh'), String(k.case), String(answer)], { encoding: 'utf8', timeout: 180000, env: Object.assign({}, process.env, { KLEROS_RPC: 'http://127.0.0.1:' + (PORT + 1) }) });
    console.log('Kleros case ' + k.case + ', answer ' + answer + ': ' + (j.status === 0 ? 'ruled' : 'FAILED ' + String(j.stderr || '').slice(-300)));
  } catch (e) { /* the show is starting or between two rounds: look again in a second */ }
}
