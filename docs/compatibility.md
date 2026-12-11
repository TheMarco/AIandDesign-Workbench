# Compatibility and acceptance

Verified on December 10, 2026 on an Apple M3 Max MacBook Pro with 128 GiB unified memory, arm64 macOS 27.0.1 (26A434). The packaged local build is 123 MiB. Node 22.23.4, pnpm 11.2.2, Rust 1.94, Tauri 2.13 and better-sqlite3 12.6.2 are pinned in the repository. The final TypeScript check, 16 automated tests, arm64 bundle build and deep strict signature verification passed. The signature is ad hoc. Developer ID distribution and notarization require a distribution identity.

## Direct Qwen4 vision on Apple Silicon

On December 11, 2026, the M3 Max with 128 GiB ran the three Q4_K_M shards and Q8_0 projector from publisher revision `a13293c9b6e09d4a3d767b3f5cad8e0b8491eb11` using the managed arm64 llama.cpp build b13146. The coordinator and its subprocesses could access loopback only. With a 16,384-token context, a cold chat run answered 7 + 4 with “11” in 10.56 seconds. A warm vision run identified the two panels in the shipped verification image as “Red, Blue” in 1.94 seconds. These are individual end-to-end observations. The task verifier separately checked the weights and completed the image smoke job. [Pinned publisher files](https://huggingface.co/ggml-org/Qwen4-35B-A3B-GGUF/tree/a13293c9b6e09d4a3d767b3f5cad8e0b8491eb11)

## Image workflow

Draw Things desktop 26.1123.0 has its model folder in a user-selected local folder and FLUX.3 [klein] 5.6B selected. Workbench uses the official native CLI v26.1128.0. The distilled Q8P checkpoint, Qwen 3 VL encoder and FLUX VAE sum to 10,483,296,256 bytes. All three SHA-256 hashes, the CLI hash and native specification appear in [the manifest](../recipes/draw-things.json). The desktop and the workbench share those weights. Image tasks default to this binding. Other image engines can be selected explicitly.

| Run | Result |
|---|---|
| Native text-to-image, job `51be243c-a7ef-4a98-95b2-8d2d13877147` | A green ceramic cup, 512 × 512, seed 113, 16 steps, guidance 1, shift 16. [PNG](guide-images/flux3-original.png) |
| Single-reference edit, job `19440d56-71af-41e9-849f-87fa16393d1c` | Blue glaze with the same framing, handle and lighting. The edit records the original asset ID and SHA-256. [PNG](guide-images/flux3-edit.png) |
| Independent vision check, job `bb3c9ef2-675e-445f-a2aa-4dd7746c3bd0` | The local Bonsai 27B 2-bit vision model received the edited PNG and answered “Blue.” This model needed more than 512 output tokens to produce a final answer. |
| MFLUX 0.24.0 | FLUX.2 Klein 4B generated and edited a separate cup at 256 × 256 and four steps. |
| Ideogram 4.6 Dev (BF16, Metal) | Generated a 512 × 512 “NIGHT SWIM” poster in 12 steps. A second run used the first PNG as a reference, changed the title to “DEEP WATER,” and preserved the pool illustration and color palette. |
| Private ComfyUI `c194dd00cd42aa18d9dbf27d977bf6b85d9ea565` | AlbedoBase XL v2 produced a 512 × 512 PNG at six steps using a fixed SDXL graph, private database and local checkpoint. Job `36119b65-321b-4441-a4ff-0f8895939833`. |

On the validation installation, automatic routing selected the same native edit binding and job `abea5927-6bef-4978-8774-12daeb88eec2` completed with its default 16 steps. The original and edited assets are pictured in the linked guide examples.

The Draw Things interface accepts multiple references. The hardware test used one. Local caption expansion records the actual caption used. When a text model produces no final caption, generation can use the submitted prompt. The example manifest records the original scene description.

During the first ComfyUI check its legacy migration renamed the existing `app/user/comfyui.db`. The original file was restored with the same inode and SHA-256 `fe75cb1e01753a3192c5c7e635e9915e9f5de447399afd7fe441a8ae79fd16ed`. The adapter now sets an explicit private database URL. The subsequent successful render left the original database in place. The adapter supervises its own process group and tracks the returned prompt ID. It accepts only the built-in SDXL template.

## Text, agents and audio

| Binding | Observed result |
|---|---|
| LM Studio 0.4.31+1 | Verified local listener, CLI device inventory, exact variants, shared loaded context and streamed text. Flint v1.1 had a 262,144-token loaded context. Existing external sessions keep their own lifecycle. |
| llama.cpp 2.86.1 and MLX LM 0.32.2 | Managed Qwen2.5 3B GGUF and Qwen3.5 0.8B MLX 8-bit both completed local generation. In a one-case evaluation each returned 5 for 2 + 3. This is a functional test with no general quality inference. |
| Candidate scoring | MLX enumerated all supplied labels on the paid-invoice decision. Yes received 0.59267 and no received 0.40733. Distributions include source and calibration provenance. |
| Code and retrieval | Job `3adffccf-954b-44b9-86f1-b2c48a47b2be` fixed a subtraction bug in an isolated worktree. The numeric addition test and patch checks passed. The source working tree was preserved. A grounded answer cited `arithmetic.test.js:2` from the indexed revision. |
| Speech and transcription | An installed macOS voice generated WAV audio. Faster-whisper 1.2.1 returned “Offline speech works.” Digital silence produced zero segments and an empty draft. The user confirmed that holding the microphone control in the packaged app produced an editable transcript. The temporary raw capture directory was empty afterward. |
| Waveform understanding | MLX Audio 0.6.10 with Qwen2-Audio-7B-Instruct-4bit identified the words “local speech is ready” from the actual waveform. Job `f6013b9a-6568-4079-8be6-12de939e446f`. |
| Stable Audio 3 Small | Separate MLX music and SFX pipelines produced 44.1 kHz stereo PCM, three and two seconds respectively. Duration, channels and file headers were inspected. |
| ACE-Step 1.5 Turbo | Generated a 45-second song through the desktop job queue. Local waveform transcription recovered the opening English verse. |
| Real-ESRGAN x4plus | Enlarged the 256 × 256 mug to a 1024 × 1024 PNG through Media. |
| LTX-2.3 Distilled 1.1 | Rendered 49 frames at 512 × 320 and 25 fps on the M3 Max. The MP4 contained H.264 video and non-silent 48 kHz stereo AAC. Setup still reported Ready after rendering. |
| MiniMax H3 (Draw Things) | From text, rendered a 39-frame drum clip at 704 × 448 and 24 fps. With the edited Ideogram poster as its opening frame, rendered a 22-frame clip at 512 × 512. Both MP4s contained H.264 video and non-silent 32 kHz stereo AAC. |
| DeepFilterNet3 | Cleaned a spoken phrase mixed with pink noise and returned a 48 kHz WAV with the original duration. |
| Local clients | Codex CLI 0.163.0 completed a Responses tool/result round trip and printed WORKBENCH_READY. Exclusive direct mode returned DIRECT_READY. A conflicting speech job queued and ran after release. A maintained MCP client listed eight tools, submitted the speech job, disconnected, reconnected and read 4,096 of 59,072 audio bytes. Flint did not consistently choose the optional MCP tool from a natural-language instruction. |

## Acceptance matrix

“Observed” identifies a real run on this Mac. “Policy” identifies an exercised deterministic contract. A partial row names the remaining coverage.

| Gate | Result and evidence |
|---|---|
| A01–02 · Collection and variants | Observed. Joined the local REST catalog to the CLI’s physical variant inventory. Canonical load key, exact variant ID, loaded instance ID and evaluation fingerprint are distinct. |
| A03 · Locality | Policy and observed. Service rejects invalid workspace tokens, remote URI inputs and hosted tools. Loopback identity and loaded-device evidence are checked before shared runtime inference. |
| A04 · Offline | Observed with outbound internet denied to the coordinator process tree and loopback allowed. Managed GGUF chat, MLX candidate scoring, image generation, speech synthesis and transcription passed. The Mac’s system-wide network settings were untouched. |
| A05 · Missing components | Registration validates pinned component hashes, local tokenizers, encoders and decoders. The runtime performs local preflight. Draw Things disables missing-component acquisition. |
| A06–07 · Admission | Observed two concurrent submissions reuse one owned GGUF instance. Direct Codex and audio queue evidence plus memory-policy tests cover reserved future growth and headroom. Physical critical-pressure stress was not induced. |
| A08 · Nested work | Observed STT → chat → TTS and decision-guarded workflows with one active inference slot. |
| A09–10 · Ownership and cancellation | Observed shared-model stream cancellation, owned-worker termination and queue release. External runtimes keep their processes. Unacknowledged external execution keeps a reservation. |
| A11 · Native decisions | Partial. Boolean, ordered and choice translation, answer IDs and complete-distribution rejection passed policy tests. The installed LM Studio catalog had no System One decision model for a hardware result. |
| A12–14 · Decision methods | Policy and observed. Structured output carries no invented probabilities. MLX scored complete candidate sequences. Calibration tests cover disjoint source groups, exactly-once application and fingerprint mismatches. |
| A15 · Context | Policy. Conservative input, template, image, schema and output budgets reject oversized requests. Local clients receive the actual loaded context. |
| A16–19 · Repositories and history | Observed isolated worktree fix and grounded answer. Policy tests cover path access, ignores, stale sources, receipt reconciliation, idempotency and conflicting keys. |
| A20–21 · Images | Observed native and MFLUX generation and reference editing. Cancelling MFLUX during denoising terminated the owned process and left the final artifact count unchanged. |
| A22–24 · Voice | Observed speech round trip, silence and physical microphone draft. Automated checks reject tool and reasoning markup for synthesis. Capture observes device disconnect and sleep. Physical device removal and a real sleep cycle were not exercised. |
| A25–26 · Audio | Observed direct waveform answer and two real creative-audio outputs. The results are described above. |
| A27–29 · Clients | Observed MCP disconnect/reconnect, bounded output, real Codex tool round trip and exclusive queuing. |
| A30 · Recovery | Policy tests reopened interrupted durable state, checked exclusive locking and reconciled uncertain effects. Runtime shutdown and restart were exercised. |
| A31 · Disk and sleep | Partial. The low-space guard passed. A temporary model root disappeared and reappeared correctly. The packaged sidecar accepted simulated sleep and wake notifications, queued a real speech job while suspended, and completed it after wake. Mounting the disposable 48 MB test volume was denied by macOS. Physical disk removal, filling a real volume and hardware sleep/wake remain unverified. |
| A32 · Mac package | Observed arm64 build, native SQLite loading, authenticated sidecar, microphone capture and clean shutdown of the validation instance. Finder reopened the production library and displayed both cup images. |
| A33–34 · Boundaries and backup | Policy and observed. Source-root and symlink escapes, remote inputs, unapproved hosted tools and unauthenticated requests were rejected. Restore verifies database, artifacts and mutation receipts. |
| A35 · Accessible controls | Inspected the running native accessibility tree, task navigation, media tabs and editable microphone result. Keyboard shortcuts and reduced-motion styles are implemented. A full VoiceOver walkthrough was not performed. |

Optional whisper.cpp requires an installed compatible whisper-cli and a GGML speech model. Hardware inference with the optional whisper.cpp binding remains unverified on this installation. The working speech, music and SFX routes are listed above. Hybrid embeddings and learned reranking remain deferred until there is a measured retrieval improvement over FTS5/BM25.
