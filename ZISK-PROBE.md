# ZisK proof-of-inference probe

Research only, 26 Dec 2026. A **zkVM** runs a program and makes a short **proof** that it ran correctly. **ZisK** is Polygon’s zkVM. A **guest** is the program it proves. **ziskemu** counts **steps** (machine instructions).

## (A) Verdict

**SMALL GO** — only a toy model, in about 8 working hours.

ZisK already ships an integer neural-net guest. One small forward pass is about 0.72 million steps. A rented RTX 5090 has proved larger ZisK jobs in seconds to minutes. GPT-2, a 1-million-parameter transformer, FlashProve, and an Ethereum wrap do not fit in 8 hours.

**Biggest risk:** the rented Linux box may lack **host RAM** (ordinary computer memory). Official docs say a CPU proof of the tiny hash example peaks near **43 GB**. The rental note lists no RAM or disk. Under about 64 GB RAM, proving can be killed even with a 32 GB card.

## (B) Answers

**1. ZisK today.** Current release: **v1.5.0-alpha**, 21 Dec 2026, still alpha and unaudited. Install with `ziskup` or from source. [1][2][3]

| Job | Linux x86_64, Ubuntu 22.04+ | Apple Silicon Mac, macOS 14+ |
|---|---|---|
| (a) Build a guest | Yes | Yes |
| (b) Run `ziskemu` | Yes | Yes |
| (c) Make a proof | Yes, CPU or NVIDIA GPU | Yes, CPU only; slower |
| (d) Check a STARK proof | Yes | Yes |

GPU proving, the fast assembly runner, and SNARK wrap are Linux only. [3][4] Linux needs NVIDIA driver ≥ 525.60.13, CUDA 12.9+ for the SDK GPU path, and unlimited locked memory. CPU STARK of the hash example: **~43 GB** RAM. CPU SNARK wrap: **>60 GB**. Worker: **~32 GB**. [7] Key from source: 45–60 min, **17 GB** on disk. Proving-key download: **6.68 GB**. SNARK key: **3.03 GB**. First-tree time: **not found**. [3][5][6]

**2. GPU proving.** Yes, Linux + CUDA. Official minimum card memory: **not found**. [3] Third-party: 24 GB called a floor or too small; one run filled 32 GB. One RTX 5090 **meets the stricter published floor**, not an official guarantee. [8][9][10] Hash example, 6,917 steps: **3.3 s GPU**, **430 s Linux CPU**, **667 s Mac CPU**. [11] One 5090: Ethereum-block median **9.00 s** (v1.4.0-alpha). Official GPU steps/s: **not found**. [12]

**3. Neural nets in ZisK.** Official MLP: **101,770** parameters, **719,157** steps; CPU prove **226 s** on 128 cores; check **2.7 ms**. GPU prove time: **not found**. [13] llama2 TinyStories and Qwen3-4B: emulator only; proving times **not found**. [14][15] Community GPT-2 small: one position **197–271 s** on one 5090, custom fork. [16] `dot_f8` / `dot_bf16` cannot be proved yet. [13][17]

**4. One forward pass. Estimates.** Official MLP: ~**7.1 steps per multiply-add**. [13]

- **(a) ~10k params:** `10,000 × 7.1 ≈ 71,000` steps. GPU: **estimate 5–30 s** after setup.
- **(b) ~1M params:** `1,000,000 × 7.1 ≈ 7.1 million` steps. GPU: **estimate 10–60 s**. A 1 M transformer is slower (**estimate** ~13 M steps if llama2’s 204 M steps/token scales).
- **(c) GPT-2 small:** community **~95–303 million steps**, **197–271 s**/position on one 5090. [16] Stock ZisK: **not found**.

**5. The proof.** Formats: STARK, Minimal STARK, pilfflonk SNARK. [18] v1.4.0 compressed STARK: **under 256 KB**. v1.5.0 STARK size: **not found**. On-chain blob: **7,360 bytes**. [19][20] `cargo-zisk verify`: **3–5 ms** in docs; MLP **2.7 ms**. STARK check works on a laptop CPU, including macOS. [11][13][21] SNARK wrap: extra 3.03 GB key, Linux, **>60 GB** CPU RAM or a GPU. Ethereum needs EIP-2537. Gas: **not found**. [4][18][20]

**6. FlashProve.** Primary sources: Anthropic, 2 Nov and 17 Dec 2026, public code and paper. [22][23][24] Provider commits to weights, then proves replies sit close to that model, hiding weights. Claims: **3,680 tokens/s per H100**, proof **~23 MB**, check **0.3–0.6 s**. Score, not always exact tokens. Repo: research, **not maintained**. Full size: **eight 80 GB H100s**, **2 TB RAM**. Toys on Linux; not on one RTX 5090.

**7. Other routes.** EZKL: Apple Silicon yes; tiny models seconds to ~90 s; public repo deprecated after 6 Dec 2026. [25][26][27] RISC Zero: Apple Silicon Metal; Groth16 wrap x86-only; tiny programs seconds. [28] SP1: Mac CPU yes; GPU is Linux CUDA ≥24 GB; Fibonacci GPU ~1–3 s. [29][30] zkTorch: RNNT 120 M in **19.39 s** on a Xeon; Mac **not found**. [31]

## (C) Smallest version worth showing

Skip GPT-2, FlashProve, and the Ethereum wrap.

1. **Mac, 20 min.** Read `examples/mlp`. Default net: 101,770 integer parameters.
2. **GPU machine, 15 min.** Check Ubuntu 22.04+, x86_64, driver, CUDA, disk (≥80 GB **estimate**), RAM (≥64 GB **estimate**). Stop if RAM is ~32 GB.
3. **GPU machine, 45–90 min.** Install ZisK GPU build and proving key (~6.7 GB plus unpack/trees).
4. **Mac or GPU, 20 min.** Build the MLP guest; run `ziskemu -X` for the step count.
5. **GPU machine, 15–40 min.** Prove the default MLP with `--gpu`. GPU time **not found**; CPU was 226 s (**estimate**: much faster on GPU).
6. **Mac, 5 min.** Copy the proof home; `cargo-zisk verify`; show class and scores.
7. **Optional, GPU, 30–60 min.** Prove the ~670 k-parameter MLP (4.7 M steps) if step 5 worked.

**Estimate: 3–5 hours** if the machine is healthy; keep 8 hours for install failures.

## (D) Could not find

Official GPU memory minimum; MLP GPU prove time; v1.5.0 STARK size and gas; first-tree time; rented RAM and disk; stock proofs of GPT-2/llama2/Qwen; zkTorch on Mac; non-deprecated EZKL.

## Sources

1. https://github.com/0xPolygonHermez/zisk/releases — 21 Dec 2026
2. https://0xpolygonhermez.github.io/zisk/getting_started/installation.html — fetched 26 Dec 2026
3. https://0xpolygonhermez.github.io/zisk-docs/developer/getting-started/install-linux — fetched 26 Dec 2026
4. https://0xpolygonhermez.github.io/zisk-docs/developer/getting-started/install-macos — fetched 26 Dec 2026
5. https://storage.googleapis.com/zisk-setup/zisk-provingkey-1.5.0-alpha.tar.gz — 18 Dec 2026; 6,677,994,185 bytes
6. https://storage.googleapis.com/zisk-setup/zisk-provingkey-pilfflonk-1.5.0-alpha.tar.gz — 18 Dec 2026; 3,028,586,193 bytes
7. https://0xpolygonhermez.github.io/zisk-docs/references/zisk-worker/ — fetched 26 Dec 2026
8. https://docs.surge.wtf/docs/guides/running-surge/provers — fetched 26 Dec 2026
9. https://docs.rome.builders/rome-zk-evm/prover-host — fetched 26 Dec 2026
10. https://zilkworm.erigon.tech/provers/zisk-prover — fetched 26 Dec 2026
11. https://0xpolygonhermez.github.io/zisk-docs/developer/getting-started/quickstart — fetched 26 Dec 2026
12. https://github.com/unbalancedparentheses/zkvm-bench — 7 Dec 2026
13. https://github.com/0xPolygonHermez/zisk/blob/main/examples/mlp/README.md — 26 Nov 2026
14. https://github.com/0xPolygonHermez/zisk/blob/main/examples/llama2/README.md — fetched 26 Dec 2026
15. https://github.com/0xPolygonHermez/zisk/blob/main/examples/qwen3-4b/README.md — fetched 26 Dec 2026
16. https://github.com/amiabix/gpt2-ZisK — fetched 26 Dec 2026
17. https://github.com/0xPolygonHermez/zisk/blob/main/precompiles/dot_bf16/README.md — fetched 26 Dec 2026
18. https://0xpolygonhermez.github.io/zisk-docs/developer/proving-programs/choosing-a-proof-format — fetched 26 Dec 2026
19. https://github.com/0xPolygonHermez/zisk/releases/tag/v1.4.0-alpha — 29 Oct 2026
20. https://0xpolygonhermez.github.io/zisk-docs/developer/proving-programs/on-chain-verification — fetched 26 Dec 2026
21. https://0xpolygonhermez.github.io/zisk-docs/developer/proving-programs/verifying-a-proof — fetched 26 Dec 2026
22. https://www.anthropic.com/research/provable-inference — 2 Nov 2026
23. https://www.anthropic.com/research/progress-on-flashprove — 17 Dec 2026
24. https://github.com/anthropics/FlashProve — fetched 26 Dec 2026
25. https://github.com/zkonduit/ezkl — fetched 26 Dec 2026
26. https://blog.ezkl.xyz/post/metalbindings/ — 20 Jan 2025
27. https://blog.ethereum.org/2026/12/06/bn254-security-warning — 6 Dec 2026
28. https://dev.risczero.com/api/generating-proofs/local-proving — fetched 26 Dec 2026
29. https://docs.succinct.xyz/docs/sp1/getting-started/install — fetched 26 Dec 2026
30. https://docs.succinct.xyz/docs/sp1/generating-proofs/hardware-acceleration — fetched 26 Dec 2026
31. https://arxiv.org/html/2507.07031 — 10 Jul 2025
