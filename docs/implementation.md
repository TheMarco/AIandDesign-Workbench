# Implementation and acceptance plan

| Milestone | Deliverable | Checks |
|---|---|---|
| M0 | arm64 Tauri shell, authenticated Node coordinator, SQLite and worker handshake | A32 |
| M1 | Local inventory, physical artifact identity, streamed chat, cancel, sessions and imports | A01–03, A09–10, A15 |
| M2 | Serialized admission, queue and leases, evidence-based routes and decision methods | A06–08, A11–14, A18 |
| M3 | Offline direct MLX and llama.cpp workers, explicit local recipes | A04–05, A30 |
| M4 | Scoped repository tasks, effect receipts, knowledge retrieval and typed workflows | A16–17, A19, A33 |
| M5 | Image and audio processing, artifact lineage, ephemeral voice turns | A20–25 |
| M6 | Music/SFX, evaluation, CLI, MCP and local Codex compatibility | A26–29 |
| M7 | Lifecycle, backup, restoration, storage and accessibility | A31–35 |

The first check packages and launches the native shell and verifies authenticated service access and SQLite persistence. Runtime and hardware outcomes belong in the compatibility report. Unperformed checks stay open.

M0–M7 now have runnable implementations. The packaged native app, installed pipelines, launch instructions, model settings, sample outputs, and individual acceptance results are recorded in [the README](../README.md) and [the compatibility report](compatibility.md). Partial hardware coverage is listed at its acceptance row.
