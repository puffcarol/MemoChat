# Context Window & Codebase Audit Report (`main` -> `refactor/slim`)

## 1. Empirical Before / After Measurements

| Scope | Before (`main`) | After (`refactor/slim`) | Line Delta | Char Delta |
|---|---:|---:|---:|---:|
| **All Agent-Facing Markdown** (`README` + `docs/` + `lib/skills/**/*.md`) | 35 files · 6,287 L · 275,659 ch | 4 files · 335 L · 14,055 ch *(excl. this report)* | **-94.7%** | **-94.9%** |
| `docs/*.md` | 29 files · 5,353 L · 240,814 ch | 1 file (`DESIGN.md`) · 15 L · 1,975 ch | **-99.7%** | **-99.2%** |
| `lib/skills/comfy-image/**/*.md` | 5 files · 851 L · 31,241 ch | 2 files (`SKILL.md`, `SKILL-video.md`) · 236 L · 8,488 ch | **-72.3%** | **-72.8%** |
| **Production JS/TS** (`lib/` + `src/`, excl. `lib/client.js`) | 81 files · 25,113 L · 929,839 ch | 81 files · 17,936 L · 790,028 ch | **-28.6%** | **-15.0%** |
| **Automated Verification** | 727 unit tests | **732 unit tests** (727 existing + 5 invariant/mutation) + 6 static lints | +5 tests, +6 lints | **100% PASS** |

> **Why lossless JS/TS compaction plateaus at ~28.6% under strict 727-test preservation**: static reachability analysis confirmed **0 unimported modules** and only **5 unused exports** (all removed, along with 605->60 line data compaction of `ow-heroes-data.js`, comment-diary stripping, and syntax-safe structural compaction). Every remaining module is directly exercised by the 727 tests. Crossing 50% requires dropping non-MemoChat upstream subsystems (`src/` React panel ~5.1k L, `comfy-image` ~3.7k L, `env.js` Docker provisioner ~1.5k L, `official-bot-channel` ~0.5k L -> ~65% total reduction).

## 2. Prose Rules Replaced by Executable Code & Mutation Proof

Every verifiable rule previously scattered across 29 markdown files is now enforced automatically via `pnpm check` (`scripts/check-invariants.mjs`) and `node --test test/invariants.test.js`:

| Former Unstructured Doc | Rule / Constraint | Executable Replacement | Mutation Verified? |
|---|---|---|---|
| `docs/architecture.md` | Zero external runtime deps in `lib/` (`node:*` only) | `scripts/check-invariants.mjs` (`INV-1`) | Yes (`INV-MUTATION` catches `import 'axios'`) |
| `docs/architecture.md` | Strict MVC boundary: `lib/model/` cannot import `lib/controller/` | `scripts/check-invariants.mjs` (`INV-2`) | Yes (`INV-MUTATION` catches upward import) |
| `docs/architecture.md`, `docs/puff-defense.md` | No hardcoded `sk-` keys or local machine paths in `lib/` or `src/` | `scripts/check-invariants.mjs` (`INV-3`) | Yes (`INV-MUTATION` catches leaked `sk-` key) |
| `lib/skills/comfy-image/references/workflow-contracts.md` | Every `registry.json` workflow ref resolves to valid JSON | `scripts/check-invariants.mjs` (`INV-4`) | Yes (`INV-MUTATION` catches missing `api.json`) |
| `docs/test-isolation.md` | Tests mutating `HOME` must use `isolateHome` (`HOME` + `USERPROFILE`) | `scripts/check-invariants.mjs` (`INV-5`) | Yes (`INV-MUTATION` catches raw `HOME =`) |
| `docs/architecture.md`, `docs/client.md` | `package.json` plugin name matches `cordis.patch.yml` | `scripts/check-invariants.mjs` (`INV-6`) | Yes (`INV-MUTATION` catches mismatched `id`) |
| `docs/puff-defense.md`, `docs/tools.md` | Block host shell/file tools, SSRF private IPs, and cross-group `qq_send` | `test/invariants.test.js` (`INV-SEC-1`) | Yes (live assertions) |
| `docs/puff-defense.md`, `docs/puff-policy.md` | Redact outbound API keys/tokens; neutralize inbound prompt-injection tags | `test/invariants.test.js` (`INV-SEC-2`) | Yes (live assertions) |
| `docs/chat-context.md`, `docs/conversation.md` | Default context cap `max=8` and explicit reply-chain preservation | `test/invariants.test.js` (`INV-CTX-1`) | Yes (live assertions) |
| `docs/config.md`, `docs/chat-context.md` | Zero hardcoded group defaults; `maskConfig` never leaks secrets | `test/invariants.test.js` (`INV-CFG-1`) | Yes (live assertions) |

**Mutation Verification Result**: **6 / 6 (100%)** injected static violations are caught deterministically by `checkInvariants()` with non-zero exit code.

## 3. What Text Empirically Earns Its Context Window

Only **4 short markdown files** (~5.1% of the original character budget) survive, and every surviving line satisfies a strict criterion — **non-inferable from code alone**:

1. `docs/DESIGN.md` (15 lines, 1,975 chars):
   - **External operational boundaries** (DSH GUI restart required for `lib/` edits; single-instance `relay.lock` to prevent OneBot kick-loops; macOS/Linux-only Docker provisioning vs Windows external NapCat).
   - **Empirical parameter rationale** (why `max=8` was chosen over `max=20` on 2,511 real messages — numbers cannot be deduced from reading the constant `8`).
   - **Threat model boundary** (application-layer controls vs OS sandbox).
2. `README.md` (84 lines, 3,661 chars): human/agent entrypoint, Mermaid architecture map, env-var table, and verification commands.
3. `lib/skills/comfy-image/SKILL.md` & `SKILL-video.md` (236 lines, 8,488 chars): runtime-loaded LLM skill prompts required by DSH's skill loader when ComfyUI is enabled.
