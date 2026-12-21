# MemoChat Design Notes (High-Signal Context Only)

> Everything statically verifiable (layer boundaries, zero-dependency runtime, secret redaction, SSRF/tool guards, context window cap, workflow JSON contracts, test HOME isolation) is enforced by `scripts/check-invariants.mjs` and `test/invariants.test.js`.
> This file retains **only** non-inferable external constraints and operational tradeoffs that cannot be deduced from code alone.

## 1. Runtime & Deployment Constraints
- **Process model**: Single-process DeepSeek Harness (DSH) host plugin; online status equals DSH GUI process uptime. A file lock (`relay.lock`) enforces single-instance connection per bot account to avoid OneBot kick-loops.
- **Restart boundary**: Host code edits under `lib/` take effect only after restarting DSH. Persona/preset edits apply to new sessions; existing sessions require `/new` or scheduled rotation.
- **Platform scope**: Built-in NapCat Docker environment provisioning (`lib/controller/env.js`) targets macOS (Colima) / Linux only; Windows runs NapCat externally and connects via `wsUrl`.

## 2. Non-Inferable Tradeoffs & External Protocols
- **OneBot 11**: Uses forward WebSocket (`wsUrl` + `accessToken`). Outbound media requires local absolute paths (read and base64-encoded before send) or `http(s)` URLs; outbound media is never queued offline.
- **Context window `max = 8`**: Empirically chosen on 2,511 real reply-chain messages (`max=8` cuts historical text tokens by 22.6% vs `max=20` while losing only 5 referenced originals, 70.37% vs 70.57%).
- **Handoff & tool isolation**: Scheduled session rotation (`06:01 / 12:01 / 18:01 / 00:01` Asia/Shanghai, delayed when active) disables all tools during handoff generation so the summarizer never triggers external side effects or approval prompts.
- **Threat model boundary**: Tool restriction + guard + outbound redaction protect QQ-originated sessions inside DSH; they are application-layer controls, not an OS sandbox.
