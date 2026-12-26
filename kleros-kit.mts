// kleros.ts: the real Kleros jury behind the shared "Court" shape.
//
//   open(question, options, evidence) -> id      (opens a real Kleros case, returns its case number)
//   ruling(id) -> option or null                 (null while the jury has not finished)
//
// No dependencies and no keys. It talks to a chain through one small function, `rpc`:
//   - local copy of the test network:  httpRpc("http://127.0.0.1:41050")
//   - a browser wallet tomorrow:       (method, params) => window.ethereum.request({ method, params })
// The wallet (or the local test node) signs. This file never sees a secret.
//
// Runs as is with Node 22.18+ (`node file.ts`), Bun, or any TypeScript build.

export type Rpc = (method: string, params?: unknown[]) => Promise<any>;

/** Kleros V2 on the Arbitrum Sepolia test network (addresses from skills.kleros.io, checked on chain 25 Dec 2026). */
export const ARBITRUM_SEPOLIA = {
  chainId: 421614,
  core: "0xE8442307d36e9bf6aB27F1A009F95CE8E11C3479", // KlerosCore: the court itself
  resolver: "0xed31bEE8b1F7cE89E93033C0d3B2ccF4cEb27652", // DisputeResolver: opens a plain case with a question
  evidenceModule: "0xA88A9a25cE7f1d8b3941dA3b322Ba91D009E1397", // where evidence text is posted
  templateRegistry: "0xe763d31Cb096B4bc7294012B78FC7F148324ebcb", // where question texts are stored
  caseUrl: "https://v2-testnet.kleros.builders/#/cases/",
};
export type Network = typeof ARBITRUM_SEPOLIA;

/** What ruling() returns when the jury picked "refuse to decide" (ruling number 0). */
export const REFUSED = "refused";

/** The stages a Kleros case walks through. */
export const PERIODS = ["evidence", "commit", "vote", "appeal", "execution"] as const;

// The 4-byte codes of the contract functions we call, and the fingerprints of the events we read.
// (Worked out once with `cast sig` / `cast keccak`, so this file needs no hashing library.)
export const SEL = {
  arbitrationCost: "0xf7434ea9", // arbitrationCost(bytes)
  createDisputeForTemplate: "0xdc653511", // createDisputeForTemplate(bytes,string,string,uint256)
  potOpen: "0x9332a241", // open(bytes,string,address[])        (our Pot contract)
  potResult: "0x3c594059", // result(uint256)                    (our Pot contract)
  rule: "0x311a6c56", // rule(uint256,uint256)
  localId: "0xe09997d9", // arbitratorDisputeIDToLocalID(uint256)
  disputes: "0x564a565d", // disputes(uint256)
  submitEvidence: "0xa6a7f0eb", // submitEvidence(uint256,string)
  currentRuling: "0x1c3db16d", // currentRuling(uint256)
  executeRuling: "0x8bb04875", // executeRuling(uint256)
  passPeriod: "0x115d5376", // passPeriod(uint256)
};
export const TOPIC = {
  disputeCreation: "0x141dfc18aa6a56fc816f44f0e9e2f1ebc92b15ab167770e17db5b084c10ed995",
  disputeRequest: "0x8bd32f430ff060e6bd204709b3790c9807987263d3230c580dc80b5f89e27186",
};

// ---------- talking to a chain ----------

/** Plain JSON-RPC over HTTP (the standard way to talk to a blockchain node). */
export function httpRpc(url: string): Rpc {
  let n = 0;
  return async (method, params = []) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }),
    });
    const j = await res.json();
    if (j.error) throw new Error(`${method}: ${j.error.message ?? JSON.stringify(j.error)}`);
    return j.result;
  };
}

// ---------- packing values the way contracts expect ("ABI encoding") ----------

export type Arg =
  | { t: "uint"; v: bigint | number }
  | { t: "address"; v: string }
  | { t: "bytes"; v: string } // hex
  | { t: "string"; v: string }
  | { t: "address[]"; v: string[] };

const word = (n: bigint | number) => BigInt(n).toString(16).padStart(64, "0");
const addr = (a: string) => a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const utf8Hex = (s: string) => Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, "0")).join("");
function lengthThenBytes(hex: string): string {
  const h = hex.replace(/^0x/, "");
  return word(h.length / 2) + h.padEnd(Math.ceil(h.length / 64) * 64, "0");
}

/** Returns hex without "0x". Supports just the types this kit needs. */
export function encode(args: Arg[]): string {
  let head = "";
  let tail = "";
  const headBytes = args.length * 32;
  for (const a of args) {
    if (a.t === "uint") head += word(a.v);
    else if (a.t === "address") head += addr(a.v);
    else {
      head += word(headBytes + tail.length / 2); // where this value starts
      if (a.t === "bytes") tail += lengthThenBytes(a.v);
      else if (a.t === "string") tail += lengthThenBytes(utf8Hex(a.v));
      else tail += word(a.v.length) + a.v.map(addr).join("");
    }
  }
  return head + tail;
}

const wordsOf = (hex: string) => (hex.replace(/^0x/, "").match(/.{64}/g) ?? []).map((w) => BigInt("0x" + w));
const toAddress = (w: bigint) => "0x" + w.toString(16).padStart(40, "0");
const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const ZERO = BigInt(0); // written this way so the file also builds with older TypeScript targets
const ONE = BigInt(1);

// ---------- the Court ----------

export interface Money {
  /** Address of a deployed Pot contract (contracts/Pot.sol). */
  pot: string;
  /** payees[i] is paid when the jury picks options[i]. Same length as options. */
  payees: string[];
  /** How much to lock, in wei (the smallest unit of ETH). */
  amountWei: bigint;
}

export interface Court {
  /** Opens a case. With `money`, the jury's ruling also pays out the locked amount. */
  open(question: string, options: string[], evidence: string, money?: Money): Promise<string>;
  /** The winning option, or null while there is no final ruling. REFUSED if the jury refused. */
  ruling(id: string): Promise<string | null>;
}

export interface KlerosCourt extends Court {
  /** The raw ruling number: null = not final yet, 0 = refused, 1 = first option, ... */
  rulingNumber(id: string): Promise<number | null>;
  /** Where the case is right now, for a live screen. */
  status(id: string): Promise<{ id: string; court: number; arbitrable: string; period: string; ruled: boolean; lastChange: number; url: string }>;
  /** The jury fee for one case, in wei. */
  fee(): Promise<bigint>;
  /** Anyone may press these two. passPeriod moves a case to its next stage once the time is up. */
  passPeriod(id: string): Promise<string>;
  /** executeRuling makes the final ruling take effect (and, with a Pot, pays the winner). */
  executeRuling(id: string): Promise<string>;
  /** Tell the Court the option names of a case opened elsewhere (for example after a restart). */
  remember(id: string, options: string[]): void;
}

export interface KlerosOptions {
  rpc: Rpc;
  /** The address that pays the jury fee and sends the transactions. */
  from: string;
  network?: Network;
  /** Which Kleros court. 1 = General Court. See TOMORROW.md for the fast test courts. */
  courtId?: number;
  /** How many jurors. Must be odd. The fee is per juror. */
  jurors?: number;
  /** "/ipfs/<CID>": the written rules the jurors follow. Needed on the real court website. */
  policyURI?: string;
  /** How long to wait for a transaction to be included, in milliseconds. */
  waitMs?: number;
}

export function makeCourt(o: KlerosOptions): KlerosCourt {
  const net = o.network ?? ARBITRUM_SEPOLIA;
  const courtId = o.courtId ?? 1;
  const jurors = o.jurors ?? 1;
  if (jurors % 2 !== 1) throw new Error("jurors must be an odd number");
  const names = new Map<string, string[]>();
  // "extra data" tells Kleros which court, how many jurors, and which voting rules (1 = classic).
  const extraData = "0x" + encode([{ t: "uint", v: courtId }, { t: "uint", v: jurors }, { t: "uint", v: 1 }]);

  const call = async (to: string, data: string) => wordsOf(await o.rpc("eth_call", [{ to, data }, "latest"]));

  async function send(to: string, data: string, value: bigint = ZERO): Promise<any> {
    const hash: string = await o.rpc("eth_sendTransaction", [{ from: o.from, to, data, value: "0x" + value.toString(16) }]);
    const until = Date.now() + (o.waitMs ?? 120_000);
    for (;;) {
      const receipt = await o.rpc("eth_getTransactionReceipt", [hash]);
      if (receipt) {
        if (receipt.status !== "0x1") throw new Error(`transaction ${hash} failed on chain`);
        return receipt;
      }
      if (Date.now() > until) throw new Error(`transaction ${hash} not included in time`);
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  const fee = async () => (await call(net.core, SEL.arbitrationCost + encode([{ t: "bytes", v: extraData }])))[0];

  function template(question: string, options: string[], evidence: string): string {
    for (const text of [question, evidence, ...options]) {
      if (/\{\{|\}\}/.test(text)) throw new Error("text for jurors must not contain {{ or }} (the court website would blank it)");
    }
    // Same fields, in the same order, as Kleros' own helper writes (skills.kleros.io, kleros-create-dispute).
    const json = JSON.stringify({
      title: question.length > 90 ? question.slice(0, 87) + "..." : question,
      description: evidence || question,
      question,
      answers: options.map((title, i) => ({
        id: "0x" + (i + 1).toString(16).padStart(2, "0"),
        title,
        description: `Choose this if you find: ${title}`,
      })),
      policyURI: o.policyURI ?? "", // Kleros' helper insists on a real "/ipfs/..." rules file here. See TOMORROW.md.
      category: "Other",
      lang: "en_US",
      version: "1.0",
      arbitratorAddress: net.core,
      arbitratorChainID: String(net.chainId),
    });
    if (new TextEncoder().encode(json).length > 20_000) throw new Error("the case text is too long for one transaction: shorten it");
    return json;
  }

  async function rulingNumber(id: string): Promise<number | null> {
    const idArg = encode([{ t: "uint", v: BigInt(id) }]);
    // Ask the court which contract this case belongs to, then ask that contract for the final ruling.
    const arbitrable = toAddress((await call(net.core, SEL.disputes + idArg))[1]);
    if (sameAddress(arbitrable, net.resolver)) {
      const local = (await call(net.resolver, SEL.localId + idArg))[0];
      const d = await call(net.resolver, SEL.disputes + encode([{ t: "uint", v: local }]));
      return d[1] === ONE ? Number(d[2]) : null; // [where the extra data starts, isRuled, ruling, number of options]
    }
    const r = await call(arbitrable, SEL.potResult + idArg); // [known, ruled, ruling, amountLocked, funder, answers]
    return r[1] === ONE ? Number(r[2]) : null;
  }

  return {
    fee,
    rulingNumber,
    remember: (id, options) => void names.set(id, options),

    async open(question, options, evidence, money) {
      if (options.length < 2) throw new Error("a case needs 2 or more options");
      if (money && money.payees.length !== options.length) throw new Error("one payee per option, please");
      const chain = Number(BigInt(await o.rpc("eth_chainId")));
      if (chain !== net.chainId) throw new Error(`wrong network: the wallet is on chain ${chain}, expected ${net.chainId}`);
      const cost = await fee();
      const text = template(question, options, evidence);
      const receipt = money
        ? await send(money.pot, SEL.potOpen + encode([{ t: "bytes", v: extraData }, { t: "string", v: text }, { t: "address[]", v: money.payees }]), cost + money.amountWei)
        : await send(net.resolver, SEL.createDisputeForTemplate + encode([{ t: "bytes", v: extraData }, { t: "string", v: text }, { t: "string", v: "" }, { t: "uint", v: options.length }]), cost);

      // The court announces the new case number in an event called DisputeCreation.
      const created = receipt.logs.find((l: any) => sameAddress(l.address, net.core) && l.topics[0] === TOPIC.disputeCreation);
      if (!created) throw new Error("the transaction went through but no Kleros case was created");
      const id = BigInt(created.topics[1]).toString();
      names.set(id, options);

      // Evidence is filed under a separate number, the "evidence group". Never guess it: read it from the event.
      if (evidence) {
        const request = receipt.logs.find((l: any) => l.topics[0] === TOPIC.disputeRequest && BigInt(l.topics[2]).toString() === id);
        if (!request) throw new Error("case created, but its evidence group was not found, so no evidence was posted");
        const group = wordsOf(request.data)[0];
        const body = JSON.stringify({ name: "Evidence", description: evidence });
        await send(net.evidenceModule, SEL.submitEvidence + encode([{ t: "uint", v: group }, { t: "string", v: body }]));
      }
      return id;
    },

    async ruling(id) {
      const n = await rulingNumber(id);
      if (n === null) return null;
      if (n === 0) return REFUSED;
      return names.get(id)?.[n - 1] ?? `option ${n}`;
    },

    async status(id) {
      const d = await call(net.core, SEL.disputes + encode([{ t: "uint", v: BigInt(id) }])); // [court, arbitrable, period, ruled, lastPeriodChange]
      return {
        id,
        court: Number(d[0]),
        arbitrable: toAddress(d[1]),
        period: PERIODS[Number(d[2])] ?? String(d[2]),
        ruled: d[3] === ONE,
        lastChange: Number(d[4]),
        url: net.caseUrl + id,
      };
    },

    async passPeriod(id) {
      return (await send(net.core, SEL.passPeriod + encode([{ t: "uint", v: BigInt(id) }]))).transactionHash;
    },
    async executeRuling(id) {
      return (await send(net.core, SEL.executeRuling + encode([{ t: "uint", v: BigInt(id) }]))).transactionHash;
    },
  };
}
