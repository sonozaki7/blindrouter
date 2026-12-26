// kleros-court.mjs: Kleros (the sponsor's online jury; a blockchain program carries out its result) as Trip's second look.
//
//   COURT=./kleros-court.mjs node server.js       the one command that plays a whole show with it:  node kleros-play.mjs
//
// What changes when it is on:
//   - The test chain inside the laptop is a COPY of the Kleros test network (Arbitrum Sepolia), made by `anvil`.
//     It needs the internet once, to copy. Nothing is ever sent to a real network.
//   - Trip's court is no longer the server's account but the small program chain/src/TripCourt.sol.
//     The room still votes first. Its answer is only written down. The losing side appeals, the case goes to the
//     real Kleros court program, and when Kleros rules, the Kleros program itself calls TripCourt, which makes the main
//     contract (chain/src/Meter.sol) pay or not. The server carries no ruling: it could not, the contract would refuse it.
//
// Built on our small Kleros kit, kleros-kit.mts. Local only: it refuses every chain that is not an `anvil`
// copy on 127.0.0.1. No keys: anvil's test accounts sign.
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ARBITRUM_SEPOLIA as NET, SEL, encode, makeCourt } from './kleros-kit.mts';

const { ethers } = createRequire(import.meta.url)('ethers');
const ART = JSON.parse(readFileSync(new URL('./chain/TripCourt.json', import.meta.url), 'utf8'));
const C = new ethers.Interface(ART.abi);
const CASE = JSON.parse(readFileSync(new URL('./dispute-template.json', import.meta.url), 'utf8'));   // what the Kleros website shows a juror: question, answers, rules

export const name = 'kleros-court.mjs';
export const FORK_URL = process.env.FORK_URL || 'https://sepolia-rollup.arbitrum.io/rpc';   // the public test network, no key, read only
export const COURT_ID = Number(process.env.KLEROS_COURT || 6);                              // court 6
export const APPEAL_SECONDS = Math.max(1, Number(process.env.APPEAL_SECONDS || 600));       // how long the room's answer can be appealed
// KLEROS_COPY=<file>: play WITHOUT internet. The first run (file not there yet) copies from the test network as always and saves what it
// read into that file when the local chain stops. Every later run loads the file and needs no network at all. The saved copy holds only
// what that first run looked at, so make it with a whole play (KLEROS_COPY=kleros-copy.json node kleros-play.mjs), and make it again if the play changes.
const COPY = process.env.KLEROS_COPY || '';
export const OFFLINE = !!COPY && existsSync(COPY);
export const anvilArgs = OFFLINE ? ['--load-state', COPY, '--chain-id', '421614'] : ['--fork-url', FORK_URL].concat(COPY ? ['--dump-state', COPY] : []);
export { NET };

// The Kleros court website blanks text that holds {{ or }}.
const plain = t => String(t).replace(/\{\{|\}\}/g, '');

// rpc(method, params) talks to the chain; onChain(from, to, data, value) sends one transaction and returns its receipt (both from server.js).
export function make({ rpc, rpcUrl, onChain }) {
  const extraData = '0x' + encode([{ t: 'uint', v: COURT_ID }, { t: 'uint', v: 1 }, { t: 'uint', v: 1 }]);   // which court, 1 juror, classic voting
  let addr = null, kit = null;
  const read = async (fn, args) => C.decodeFunctionResult(fn, await rpc('eth_call', [{ to: addr, data: C.encodeFunctionData(fn, args) }, 'latest']));

  return {
    name, court: COURT_ID, appealSeconds: APPEAL_SECONDS, core: NET.core,
    get address() { return addr; },

    // Refuse anything that is not a local copy of the Kleros test network.
    async check() {
      if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(rpcUrl)) throw new Error('kleros-court: only a local chain on 127.0.0.1 is allowed, not ' + rpcUrl);
      const client = String(await rpc('web3_clientVersion'));
      if (!/^anvil/i.test(client)) throw new Error('kleros-court: ' + rpcUrl + ' is not a local anvil chain (it says "' + client + '")');
      const chain = Number(BigInt(await rpc('eth_chainId')));
      if (chain !== NET.chainId) throw new Error('kleros-court: the chain on ' + rpcUrl + ' is not a copy of the Kleros test network (chain ' + chain + ', expected ' + NET.chainId + '). Stop it and start again.');
      if (OFFLINE) {   // a saved copy remembers the moved clock of the run that made it; a chain started from it begins at the laptop's time again. Move it past the copy's last block, or the court's own time sums fail.
        const last = Number(BigInt((await rpc('eth_getBlockByNumber', ['latest', false])).timestamp)), ahead = last - Math.floor(Date.now() / 1000);
        if (ahead >= 0) { await rpc('evm_increaseTime', [ahead + 60]); await rpc('evm_mine', []); }
      }
      if ((await rpc('eth_getCode', [NET.core, 'latest'])).length < 10) throw new Error('kleros-court: the Kleros court program is missing on this copy');
    },

    // A fresh court program for a fresh Trip. `room` is the only account that may write down the room's answer.
    async deploy(from, room) {
      const rc = await onChain(from, null, ART.bytecode + C.encodeDeploy([NET.core, NET.templateRegistry, room, APPEAL_SECONDS]).slice(2));
      addr = rc.contractAddress;
      kit = makeCourt({ rpc, from, courtId: COURT_ID, jurors: 1 });
      return addr;
    },
    bind: (from, trip) => onChain(from, addr, C.encodeFunctionData('bind', [trip])),

    // First look: the room's answer, written down. No money moves.
    roomRules: (room, company, ruling) => onChain(room, addr, C.encodeFunctionData('roomRules', [company, ruling])),

    // Second look: `from` pays the jury fee and the case is opened on the Kleros court program. Returns the Kleros case number.
    async appeal(from, company, question, options, evidence) {
      question = plain(question); evidence = plain(evidence); options = options.map(plain);
      // Same fields, in the same order, as kleros-kit.mts and Kleros' own helper write.
      const template = JSON.stringify({
        title: question.length > 90 ? question.slice(0, 87) + '...' : question, description: evidence, question,
        answers: options.map((title, i) => ({ id: '0x' + (i + 1), title, description: (CASE.answers.find(a => a.title === title) || { description: 'Choose this if you find: ' + title }).description })),
        policyURI: CASE.policyURI, frontendUrl: CASE.frontendUrl, category: 'Other', lang: 'en_US', specification: 'KIP001', version: '1.0', arbitratorAddress: NET.core, arbitratorChainID: String(NET.chainId),
      });
      const fee = BigInt(await rpc('eth_call', [{ to: NET.core, data: SEL.arbitrationCost + encode([{ t: 'bytes', v: extraData }]) }, 'latest']));
      const rc = await onChain(from, addr, C.encodeFunctionData('appeal', [company, extraData, template]), fee);
      let id = null, group = null;
      for (const l of rc.logs) {
        if (l.address.toLowerCase() !== addr.toLowerCase()) continue;
        const e = C.parseLog(l);
        if (e && e.name === 'DisputeRequest') { id = e.args[1].toString(); group = e.args[2]; }
      }
      if (id === null) throw new Error('the appeal went through but no Kleros case was created');
      await onChain(from, NET.evidenceModule, SEL.submitEvidence + encode([{ t: 'uint', v: group }, { t: 'string', v: JSON.stringify({ name: 'Evidence', description: evidence }) }]));
      return { id, fee: fee.toString(), url: NET.caseUrl + id };
    },

    // What the court program holds about one company's case.
    async look(company) {
      const c = await read('cases', [company]);
      return { roomRuling: Number(c.roomRuling), appealed: c.appealed, done: c.done, finalRuling: Number(c.finalRuling), klerosRuling: Number(c.klerosRuling), klerosId: c.klerosId.toString(), appellant: c.appellant };
    },
    // Where the case stands on the Kleros court program itself: evidence, vote, appeal, execution.
    async stage(id) { return (await kit.status(id)).period; },
  };
}
