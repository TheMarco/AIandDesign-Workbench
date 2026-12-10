# Local AI Workbench

## Product and engineering design for Codex

**Owner:** Marco van Hylckama Vlieg  
**Date:** December 10, 2026  
**Status:** Build specification; no application has been implemented by this document  
**Primary target:** M3 Max MacBook Pro with 128 GB unified memory  
**Invariant:** All model inference runs on this laptop. No hosted models, cloud fallback, remote inference, or paid model API keys.

---

## Contents

- [1. Purpose and explicit decisions](#1-purpose-and-explicit-decisions)
- [2. Evidence and verification policy](#2-evidence-and-verification-policy)
- [3. Product scope and success criteria](#3-product-scope-and-success-criteria)
- [4. Hardware, inventory, and initial roles](#4-hardware-inventory-and-initial-roles)
- [5. Experience design](#5-experience-design)
- [6. Architecture and identity](#6-architecture-and-identity)
- [7. Runtime integration contracts](#7-runtime-integration-contracts)
- [8. Model selection and routing](#8-model-selection-and-routing)
- [9. Shared resource scheduler](#9-shared-resource-scheduler)
- [10. Decision engine](#10-decision-engine)
- [11. Images, speech, and audio](#11-images-speech-and-audio)
- [12. Agents, tools, and workflow execution](#12-agents-tools-and-workflow-execution)
- [13. Durable jobs, cancellation, and recovery](#13-durable-jobs-cancellation-and-recovery)
- [14. Local developer integrations](#14-local-developer-integrations)
- [15. Knowledge retrieval and optional personal memory](#15-knowledge-retrieval-and-optional-personal-memory)
- [16. Evaluation and automatic recommendations](#16-evaluation-and-automatic-recommendations)
- [17. Model acquisition, recipes, and storage](#17-model-acquisition-recipes-and-storage)
- [18. Privacy, locality, and trust boundaries](#18-privacy-locality-and-trust-boundaries)
- [19. Internal API and persistence contracts](#19-internal-api-and-persistence-contracts)
- [20. Worker protocol and implementation layout](#20-worker-protocol-and-implementation-layout)
- [21. Performance targets and operational limits](#21-performance-targets-and-operational-limits)
- [22. Implementation sequence and release gates](#22-implementation-sequence-and-release-gates)
- [23. Acceptance matrix](#23-acceptance-matrix)
- [24. Initial policy/configuration proposal](#24-initial-policyconfiguration-proposal)
- [25. Instructions for Codex implementing this document](#25-instructions-for-codex-implementing-this-document)
- [26. Sources and verification notes](#26-sources-and-verification-notes)

---

## 1. Purpose and explicit decisions

Build a complete local AI workbench that turns a user's collection of models into a useful, observable system. It discovers models, verifies capabilities, chooses suitable models for tasks, runs agents and decision workflows, manages resources, and explains what happened. It also supports image generation/editing, image understanding, speech recognition, speech synthesis, and audio workloads through appropriate local runtimes.

LM Studio is an important integration, not a mandatory foundation. Reuse it where it works well. Run models independently when a different implementation is required or a measured comparison justifies it.

The product should answer:

1. **What can I run right now?** Account for capabilities, memory, context, runtime readiness, and queue time.
2. **Which model or workflow should handle this task?** Explain the choice using local evidence and allow overrides.
3. **What is happening?** Expose generation, decisions, tools, resource use, queue state, file changes, and recoverable failures.
4. **Was it good?** Keep repeatable evaluations and user feedback, then use that evidence to improve routing.

### 1.1 User decisions that override generic defaults

| Decision | Requirement |
| --- | --- |
| Breadth | Build the full suite. Include capabilities that work better outside LM Studio. |
| Interface | Choose the simplest solid architecture that produces a polished Mac application. |
| Inference | Strictly local. Do not implement hosted providers or automatic cloud fallback. |
| Modalities | Include image, speech, and audio models as first-class capabilities. |
| Existing collection | Reuse downloaded models. Avoid duplicate stores and automatic mass downloads. |
| Implementer | Codex should build from this document in working increments, with real integrations and acceptance gates. |

### 1.2 Selected architecture

| Area | Decision |
| --- | --- |
| UI | React, TypeScript, Vite; accessible, keyboard-friendly desktop layouts. |
| Desktop shell | Tauri 2 for window/tray integration, dialogs, credential access, and service lifecycle. |
| Coordinator | One TypeScript service on a bundled, pinned Node.js LTS runtime; Fastify API and streaming events. |
| Persistence | SQLite WAL with migrations, using `better-sqlite3` behind a small repository layer; larger artifacts on disk. Validate arm64 packaging immediately. |
| Text execution | LM Studio adapter, managed llama.cpp, and managed MLX workers. |
| Media execution | Specialized local Python/native workers; optionally connect to a local ComfyUI installation. |
| Decisions | Rules, structured generation, native System One decisions, and candidate scoring are separate methods. |
| Agents | An application-owned bounded tool loop and durable jobs. External coding CLIs are optional executors. |
| Developer access | CLI, local HTTP API, MCP bridge, and a tested compatibility gateway. |
| Infrastructure | No Docker, Redis, Kubernetes, cloud database, or separate orchestration platform required. |

These are design choices, not performance claims. Pin dependency versions after the first compatibility and packaging spike. Do not introduce a framework merely because a sample application uses it.

### 1.3 Build the suite in increments

The complete release includes chat, routing, decisions, agents, workflows, model/runtime management, evaluations, knowledge retrieval, image tools, speech/audio tools, and local developer integrations. Each milestone must leave a usable product. A large scope is not permission to deliver a screen full of inactive controls.

The release does not require a video editor, a model-training platform, arbitrary desktop control, a public publishing service, or team administration. Local audio generation capabilities may be limited by the models/runtimes that actually pass compatibility tests; the interface must represent those limits honestly.

---

## 2. Evidence and verification policy

Earlier conversational rankings, memory figures, and compatibility suggestions are not a sufficient engineering basis. This document replaces those assumptions with discovery, evidence labels, capability probes, and measurements on each user's Mac.

### 2.1 Confirmed external facts

| Verified fact | Product consequence | Source |
| --- | --- | --- |
| LM Studio documents language, embedding, and decision model inventory. | Discover types and instances; not every artifact is a chat model. | S01 |
| It documents loading/unloading and a Jev-compatible `/v1/systemone` endpoint. | Use native local decisions when the exact installation and artifact pass tests. | S02–S04 |
| System One requires a decision model and supports `noul`, `choice`, and `score`. | Translate an internal decision schema; a generic chat model is not a specialized decision head. | S04 |
| LM Studio documents JSON schema output and client-managed tool calls. | The workbench can own its agent loop. | S05–S06 |
| Tokenization utilities exist in its TypeScript SDK. | Use supported methods; do not invent a universal HTTP tokenizer endpoint. | S07 |
| Older concurrency guidance and a newer MLX engine article differ. | Probe the installed engine; do not hardcode serial MLX or universal batching. | S08–S09 |
| Kev documents Apple Silicon MLX inference. | It is an optional local decision-worker candidate. | S10–S11 |
| Decision-4B GGUF selects options through a causal model interface. | Its name does not establish native decision-head inference or calibrated probabilities. | S12 |
| Perplexity Decider has specialized inference behavior. | A conversion alone does not prove its head and attention behavior work correctly on a Mac. | S13 |
| Codex CLI supports local LM Studio models and MCP. | Local-provider execution and MCP delegation are distinct integrations. | S14–S15 |
| Claude Code supports MCP; arbitrary non-Claude gateway backends are not officially supported. | Do not promise supported, fully local Claude Code execution. Cloud-backed clients are excluded. | S16–S17 |

Media-specific verification is specified in the media section. Facts established by upstream documentation must not be promoted to “tested on your Mac.”

### 2.2 Evidence labels used throughout the app

- **Documented:** upstream source, version context, URL, and retrieval date.
- **Detected:** reported by a runtime or artifact.
- **Tested here:** reproducible local test, exact configuration, and timestamp.
- **User preference:** role or priority assigned by Marco, not benchmark evidence.
- **Estimated:** resource/latency prediction with method and uncertainty.
- **Unknown / unsupported:** insufficient evidence or a relevant test failed.

Preserve documented and observed results separately. Unknown is not zero. Never show fabricated throughput, a green compatibility badge, or a guessed probability.

### 2.3 Current unknowns

The actual Mac was not inspected while preparing this document. Installed app/engine versions, canonical model IDs, live settings, memory use, and speeds remain deployment checks. The screenshot establishes visible entries and displayed disk sizes only.

TypeSafe documents hosted Jev access; public self-hosted Jev weights were not verified. This product must function with local alternatives and must not call TypeSafe's hosted service. [S18]

---

## 3. Product scope and success criteria

| Capability | User outcome |
| --- | --- |
| Runtime discovery | Connect to LM Studio or launch independently managed local engines. |
| Model inventory | See families, exact variants, load state, disk use, tested capabilities, and candidate roles. |
| Automatic selection | Use Auto, Fast, Balanced, Best local, or an exact pinned model. |
| Chat and vision | Stream text; attach files/images when supported; preserve history and model changes. |
| Decision Lab | Create typed judgments, compare methods, inspect probability provenance and calibration. |
| Agents | Investigate projects, propose/apply scoped patches, run approved checks, and return evidence. |
| Workflows | Compose bounded classify/retrieve/generate/validate/media stages. |
| Media Studio | Generate/edit images, transcribe audio, synthesize speech, analyze audio, and use compatible audio-generation models. |
| Resource scheduling | Admit, queue, load, reuse, unload, and limit all inference, including diffusion and audio. |
| Evaluations | Compare exact models/configurations on representative tasks. |
| Local knowledge | Search selected documents/repositories with source references and freshness. |
| Developer access | CLI, versioned API, MCP, and local coding-client integration. |
| Observability | Explain routes, inspect outputs, replay inputs, diagnose failures, and export reports. |

The release succeeds when Marco can ask it to fix a repository issue, understand the model choice, inspect the resulting diff and checks, and reuse the capability from local Codex. He can separately evaluate a decision rubric, create an image, transcribe a recording, and synthesize a spoken response while the shared scheduler keeps the laptop usable.

No single model is assumed to do all those tasks.

---

## 4. Hardware, inventory, and initial roles

### 4.1 Target hardware

Use the M3 Max MacBook Pro with 128 GB unified memory as a reference configuration. Support both internal and removable model storage. Detect actual memory, OS, architecture, disks, and runtime processes at setup instead of hardcoding remembered hardware. [U2]

Unified memory is shared. Model file size, process RSS, Metal allocation estimates, system memory pressure, and KV-cache use are different measurements. Do not add CPU RAM and GPU memory into a fictional separate total. [S19–S20]

### 4.2 Screenshot-derived starting inventory

These are visible display names, not verified API keys. GB values are rounded disk readings. Resolve the live inventory and canonical identities. Do not infer actual parameter counts from the screenshot's unusual badges. [U1]

| Visible entry | Displayed size | Initial handling |
| --- | ---: | --- |
| `flint-v1.1-mlx` | 42.3 GB | Candidate coding worker; test tools. |
| `poolside/laguna-s-2.1` | 71.2 GB | Candidate large engineering worker; resource-gated. |
| `recursivesi/flint` | 42.4 GB | Compare locally before recommending retirement. |
| `zai-org/glm-4.7-flash` | 31.8 GB | Existing fallback candidate; evaluate rather than discard by age. |
| `meta/muse-glimmer` | 18.2 GB | Candidate general/vision worker after probes. |
| `qwen4-35b-a3b-abliterated-ud` | 63.2 GB | Modified variant; separate identity and evidence. |
| `qwen4-35b-a3b-oq6e-mtp` | 48.7 GB | Separate quantization/MTP candidate; acceleration unverified. |
| `qwen/qwen4-35b-a3b` | 46.0 GB | Candidate general/coding/vision worker. |
| `pipenetwork/inkling-2-mini-mlx` | 19.6 GB | Smaller worker candidate; distinct conversion. |
| `inkling-2-mini-uncensored-mlx-oq8` | 18.8 GB | Modified variant; separate evaluations. |
| `ddalcu/inkling-2-mini-mlx` | 18.8 GB | Smaller worker candidate; distinct conversion. |
| `thinkingmachines/inkling-2-mini` | 28.5 GB | Separate runtime/artifact candidate. |

Do not automatically delete variants. Similar names can conceal different source weights, tokenizers, vision adapters, templates, or runtime behavior. Group families visually without merging artifact identities.

### 4.3 Initial role shortlist

This is a test order, not a universal ranking.

| Role | First candidates | How to choose |
| --- | --- | --- |
| Everyday assistant | Unmodified Inkling variant and standard Qwen | Lowest observed completion latency among models meeting quality needs. |
| Coding worker | Flint 1.1, standard Qwen, then Laguna | Tool reliability and code-task results, including end-to-end time. |
| Vision worker | Artifacts advertising vision | Actual image-input test through the selected runtime. |
| Difficult task | Best evaluated eligible local model | Task evidence and budget, not size alone. |
| Fast judgment | Compatible small decision model; optionally Kev | Accuracy, abstention, latency, and resource interference. |
| Decision fallback | Existing general model | Validated schema; probability unavailable unless actually measured. |
| Image/speech/audio | Verified media recipes | Correct modality support plus local quality, latency, and memory tests. |
| Embeddings | None assumed installed | Lexical retrieval first; add a suitable local embedder when useful. |

Default to one generation worker. A small decision or speech worker may remain resident only if combined measurements justify it. Multi-agent and multimodal workflows may execute sequentially; they need not load every model together.

---

## 5. Experience design

### 5.1 Navigation

| Destination | Content | Main action |
| --- | --- | --- |
| Workbench | Chats, task composer, recent sessions | Start a task |
| Runs | Active jobs, queue, history, artifacts | Inspect or stop |
| Decisions | Rubrics, datasets, comparisons | Evaluate a decision |
| Media | Images, voice, transcripts, audio, generation history | Create or process media |
| Workflows | Templates and stage editor | Run a workflow |
| Models | Families/variants, roles, runtime state | Test, load, or assign |
| Knowledge | Selected folders and source freshness | Add a source |
| Evaluations | Task comparisons and calibration | Run a comparison |
| Connections | Local runtimes and local clients | Connect or diagnose |
| Settings | Resources, tools, storage, privacy, appearance | Change defaults |

Keep advanced implementation details in drawers. The home screen should show work, not a wall of infrastructure.

### 5.2 Persistent status

Show Local inference, runtime health, active/queued jobs, system pressure, and the active model. Expand into a resource drawer with measured and estimated values clearly separated. Stop all stops admission and requests cancellation of owned work.

Use text/icons as well as color. Do not show an exact percentage of model memory when only a broad estimate exists.

### 5.3 Setup

1. Detect the Mac. Offer a connection to a running local LM Studio server, with editable address and authentication.
2. Discover models and engine information without loading the whole collection.
3. Offer a short test on one selected existing model, with the proposed load visible first.
4. Establish initial roles from actual results. Unknown roles remain unassigned with a usable fallback.
5. Offer independent runtimes and optional decision/media recipes. Installation is explicit and displays source, version, disk estimate, and concrete plan.
6. Request workspace or microphone access when the corresponding feature is first used.

If LM Studio is absent, connect to an existing local server or install a supported direct runtime. Do not silently execute remote install scripts. Common failures get specific repairs: stopped server, invalid token, missing engine, incompatible architecture, disconnected disk, or unavailable permission.

### 5.4 Composer and model selection

The composer includes a task, attachments, optional workspace, and one prominent control:

- **Auto:** use task requirements, local evidence, and current resources.
- **Fast:** minimize completion time while meeting a quality floor.
- **Balanced:** trade quality, wait time, and resource use.
- **Best local:** prefer the strongest measured eligible candidate, with extra waiting visible.
- **Choose model:** pin an exact artifact and optionally runtime/configuration.

Advanced controls expose output/context budgets, tools, workflow, and maximum duration. Media requests display applicable controls such as image dimensions, duration, voice, or output format instead of meaningless token sliders.

### 5.5 Route explanation

Explain task classification, required capabilities, eligible candidates, selection reasons, exclusions, and evidence quality. Compare quality, warm/cold latency, tool reliability, context fit, memory, and load state. New models read “Not yet evaluated.”

Actions: Use once, Pin for session, Change role preference, Run comparison. Overrides do not bypass capability or resource constraints.

### 5.6 Chat and runs

Chat supports streaming, stop, retry, branching, copy, artifact opening, and optional read-aloud. Each answer has a discreet model/runtime badge. Model changes remain in history.

Runs have a timeline, current stage, checks, artifacts, workspace diff, route events, and resource graph. Distinguish waiting, loading, prefill, generation, diffusion steps, transcription, encoding, and tool execution. Do not fake percentages for unknown work.

Separate generated explanations from measured routing reasons and tool evidence. Do not require or fabricate hidden chain-of-thought transcripts.

### 5.7 Models

Use a dense expert table with expandable family groups. Columns include kind, role, format, disk size, loaded state, tested features, observed performance, and last evaluation. Detail panes show provenance, settings, sources, recipes, and history.

Actions: Load, Unload owned instance, Keep warm, Test, Benchmark, Assign role, Compare, Reveal files, Review storage. Represent two instances of one artifact separately. Externally loaded instances remain visible.

### 5.8 Decision Lab

Layout: state/evidence, question editor, results/comparison. Support choice, boolean, and ordered-scale rubrics; batch CSV/JSONL examples; stable option IDs; abstention; export.

Only show appropriate distributions actually returned by an adapter. Label Native probabilities, Candidate probabilities, or Locally calibrated probabilities. Structured generation shows a chosen value and “Probability unavailable.” Provider-specific confidence stays separate.

An explanation, if requested, is a separate generation based on the input and result, labeled accordingly.

### 5.9 Media workspace

Use task-oriented tabs: Create image, Edit image, Transcribe, Speak, Understand audio, and Generate audio when a compatible recipe is installed. Models can be selected automatically or pinned. Unsupported tasks show an installable verified recipe or a precise limitation, not a disabled mystery control.

Keep source files, generated outputs, transcript revisions, seeds, prompts, settings, and provenance connected. Provide image comparison, an audio player, waveform/timeline, caption export, and Reveal in Finder. Do not make a full timeline editor a prerequisite.

### 5.10 Workflow editing and interaction quality

Start with an ordered stage editor and branch conditions. Validate types, missing roles, unsupported transformations, cycles, and unbounded retries before execution. A graph view can follow a reliable execution engine.

Provide resizable panes, command palette, persistent filters, macOS shortcuts, selectable diagnostics, accessible labels, and reduced motion. Avoid unnecessary confirmation for reads, inference, and already authorized checks. A workspace tool profile establishes the recurring permission boundary.

---

## 6. Architecture and identity

```mermaid
flowchart TD
    UI["Mac workbench"] --> Core["Local coordinator"]
    CLI["CLI and local MCP clients"] --> Core
    Core --> Route["Policy and task routing"]
    Core --> Jobs["Durable jobs and tools"]
    Core --> Store["SQLite and artifacts"]
    Route --> Schedule["Shared resource scheduler"]
    Jobs --> Schedule
    Schedule --> LM["LM Studio"]
    Schedule --> Direct["Managed text and decision runtimes"]
    Schedule --> Media["Managed image and audio runtimes"]
    LM --> Files["Local model artifacts"]
    Direct --> Files
    Media --> Files
    Jobs --> Workspace["Authorized workspaces"]
```

All workbench-managed inference is admitted by the same scheduler: chat, decisions, embeddings, evaluations, diffusion, speech, and gateway traffic. No UI or bridge shortcut may bypass it. Requests from other applications to shared external runtimes remain outside the coordinator's control; observe them and reserve headroom without claiming exclusive scheduling. A direct coding-client fallback may use a documented exclusive session lease instead of request-level admission.

### 6.1 Process boundaries

One coordinator owns registry, policies, routing, jobs, leases, caches, persistence, and APIs. Optional runtimes remain separate processes because their dependencies and failure modes differ. The UI never receives runtime credentials or executes arbitrary shell commands.

Tauri provides narrow native functions for dialogs, Keychain, lifecycle, and platform observations. Its documented sidecar and capability mechanisms support this pattern. [S21–S22]

Use app-session operation first. Add an explicit user-enabled per-user LaunchAgent for background service mode. Single-instance locking prevents duplicate coordinators. The Quit UI distinguishes closing the window, keeping jobs running, and stopping all owned work.

A small native helper can provide telemetry/Keychain access to the headless service. It must have a fixed operation vocabulary and require no administrator privileges.

### 6.2 Standalone execution

LM Studio is the easiest initial integration. Managed llama.cpp and MLX adapters are release requirements so the suite also works without it. Add specialized decision/media workers only for actual model requirements. Ollama is optional and must not force duplication of existing weights.

Every adapter resolves artifacts to local paths. Do not pass an arbitrary model string to a runtime that might download weights during inference. One model may have several eligible runtime bindings, compared on measured behavior.

### 6.3 Domain entities

| Entity | Important fields |
| --- | --- |
| Runtime | Implementation, version/build, backend, endpoint, process owner, health, locality evidence. |
| Model family | Human grouping and established lineage. |
| Model artifact | Revision/content manifest, kind, format, quantization, tokenizer/template or pipeline identity, paths, size, license. |
| Runtime binding | Artifact, provider key, supported loading recipe, required components. |
| Instance | Provider instance ID, actual configuration, owner, leases, state, resources. |
| Capability observation | Result, exact fingerprint, probe version, time, evidence. |
| Role profile | Task category, requirements, preferences, candidates, overrides. |
| Session | Canonical conversation, attachments, workspace, route history. |
| Job/stage | Inputs, policy snapshot, budgets, state, ancestry, checkpoints. |
| Tool invocation | Validated arguments, operation key, scope, state, effects, receipt. |
| Decision rubric | Questions/options, version/hash, abstention rules, datasets. |
| Evaluation | Dataset/version, configuration fingerprints, outputs, labels, methodology. |
| Media artifact | Content hash, MIME/container, dimensions or audio layout, duration, sources, generation manifest. |
| Knowledge source | Authorized file/root, indexing policy, hashes, chunks, embedding identity. |
| Client grant | Local integration identity, scopes, export policy, credential reference. |

Store UTC instants, display local time, store integer bytes, and label GB versus GiB. Preserve unknown/null values.

### 6.4 Fingerprints and ownership

Evidence fingerprints include artifact manifest, runtime/backend build, template or pipeline, context/load settings, generation settings, workflow/rubric, and device profile. Separate quality from hardware-performance evidence where appropriate.

Processes/instances are `owned`, `external`, or `unknown`. Automatically unload only owned idle instances. Use external instances nonexclusively if suitable; do not assume control over them. Track PID plus process start identity, never kill by model name or port. Multiple runtimes loading one artifact can consume memory twice even if they share files.

Creation ownership is not exclusive use. Another client or the LM Studio GUI can use an instance the workbench originally loaded. Before automatic unloading, require both zero workbench leases and reliable evidence that the shared runtime has no external activity. If that evidence is unavailable, disable automatic unloading for shared instances; offer a manual action or an exclusive managed runtime. Reusing an existing instance never silently changes its ownership.

---

## 7. Runtime integration contracts

### 7.1 Adapter responsibilities

Each adapter implements the operations it actually supports and declares the rest unavailable. A shared interface must not imply universal feature parity.

| Operation | Required behavior |
| --- | --- |
| `inspectRuntime` | Version/build, backend, health, execution location, process identity if observable. |
| `discoverArtifacts` | Local artifacts and bindings; no implicit download or load. |
| `listInstances` | Actual live instances and effective configuration. |
| `probeCapabilities` | Small, versioned tests with results and diagnostics. |
| `estimateResources` | Nullable estimates with source, uncertainty, workload shape, and units. |
| `prepareInstance` | Reuse or explicitly load; return effective config and instance ID. |
| `execute` | Typed workload and normalized events; no policy bypass. |
| `cancel` | Report requested versus acknowledged cancellation. |
| `releaseInstance` | Unload/stop only an eligible owned instance. |
| `observeResources` | Return accessible metrics; distinguish unsupported observations. |

Use discriminated model-operation types: `text.generate`, `decision.evaluate`, `image.understand`, `image.generate`, `image.edit`, `image.upscale`, `audio.transcribe`, `audio.synthesize`, `audio.understand`, `audio.generate`, `audio.transform`, `embedding.create`, and `rerank`. `code.task` is a job-layer orchestration type invoking these primitives and tools, not an agent loop hidden inside every runtime adapter. Optional external coding CLIs use a separate executor interface.

Capabilities include input/output modalities, tools, structured output, native decisions, exact candidate scoring, context counting, streaming input/output, cancellation granularity, batching, speculative decoding, media limits, and resource telemetry. Store `documented`, `observed`, and `last_failure` separately.

### 7.2 LM Studio adapter

Use these documented interfaces, always version/capability gated:

| Workbench action | LM Studio surface |
| --- | --- |
| Inventory | `GET /api/v1/models` |
| Load | `POST /api/v1/models/load` |
| Unload | `POST /api/v1/models/unload`, addressing the actual instance |
| Client-owned chat/tool loop | `POST /v1/chat/completions`; Responses only after its contract is tested |
| Native decisions | `POST /v1/systemone` |
| Embeddings | Documented OpenAI-compatible embeddings interface |
| Downloads | `POST /api/v1/models/download` |
| Download status | `GET /api/v1/models/download/status/:job_id` |
| Tokenization | Supported TypeScript SDK methods on a known loaded model |
| CLI fallback | Documented `lms` inventory/runtime commands and load estimates |

The native stateful chat API has a different tool-integration contract; do not substitute it for the client-managed tool loop without testing. Preserve canonical messages in the workbench, even if backend conversation IDs accelerate subsequent calls. [S01–S07, S23–S26]

Prefer APIs/SDK methods over parsing CLI prose. CLI calls use argument arrays and bounded output. Do not edit undocumented LM Studio configuration files. When a server setting has no supported write interface, show exact setup guidance and verify the resulting state.

Use the service to hold the LM Studio token; do not expose it in the renderer. Authentication is optional upstream, but the workbench's own service always authenticates non-health requests. [S27]

### 7.3 Prevent lifecycle conflicts

LM Studio can use just-in-time loading, idle TTL, and auto-eviction. The workbench must explicitly manage its own instances, maintain leases, and reconcile external changes. Do not blindly call a convenience method that loads another copy when a suitable instance already exists. [S28]

If LM Studio evicts an instance, invalidate the handle and replan safely. If the user loads another model in its GUI, incorporate the new pressure. Do not silently change the user's global LM Studio settings to make scheduling simpler.

No public LM Studio download-cancel endpoint was verified for this document. Show progress and Manage in LM Studio for LM-owned downloads unless a supported control is detected. A returned `paused` status does not prove a pause API exists. [S26]

### 7.4 Managed llama.cpp

Pin a known release/build and launch a local server with explicit local artifact paths, loopback binding, authentication, bounded context/concurrency, and an owned process group. Use its documented public interfaces, not internal tool-execution endpoints. Features such as System One, images, metrics, or candidate scoring require exact-model probes. [S29]

Use one scheduler to decide residency. Do not introduce a second automatic model router inside this server. Shutdown releases only this owned process and its leases.

### 7.5 Managed MLX

Use a pinned Python environment around upstream MLX libraries. A thin worker wrapper may add a versioned protocol, cancellation, effective settings, and in-process allocator observations. It must not reimplement model architectures or copy LM Studio engine assumptions into `mlx-lm`.

The upstream server describes an interface similar to OpenAI's, not complete parity. Keep it behind the coordinator. Vision, schemas, batching, cache settings, and tools are separate probes. Python workers must receive resolved local paths and offline model-loading settings during inference. [S30–S31]

### 7.6 Capability probes

Run cheap nonloading discovery first. Run inference probes only after admission. Probe at least:

1. A short text completion with known structure.
2. A small constrained JSON schema, including an invalid-output path.
3. A two-turn harmless tool exchange with arguments and matching tool-call IDs.
4. An image question for image-capable bindings.
5. Cancellation and subsequent successful reuse.
6. Native decision question types, IDs, distribution shape, and oversize rejection.
7. Context counting and handling of overlength input.
8. Optional parallel requests and exact settings actually applied.
9. For media, input/output decoding, metadata, limits, progress, and cancellation.

The probe suite establishes operational support, not broad intelligence. Store failures without repeatedly running expensive probes on every launch. Invalidate relevant results on a changed artifact, runtime, template, or configuration.

---

## 8. Model selection and routing

### 8.1 Separate judgment from selection

A decision model can classify whether a task involves code, visual inspection, transcription, creative generation, or another category. It cannot know which installed quantized model is best without performance evidence supplied by the application.

Use deterministic code for hard requirements, authorization, memory, deadlines, and availability. Use model judgments only for ambiguous semantics. Selection then combines task class with recorded evidence about eligible candidates.

### 8.2 Routing procedure

1. **Normalize the request.** Identify task type, modalities, workspace, input assets, tool needs, output contract, budget, and explicit overrides.
2. **Apply hard policy filters.** Local execution, permitted workspace/tools, actual supported operations, compatible model/pipeline, acceptable context, and artifact availability.
3. **Classify if needed.** Prefer explicit user task mode and obvious input types. Invoke a small decision worker only when its expected value exceeds its latency/load cost.
4. **Construct execution candidates.** Each candidate is artifact or pipeline + runtime + configuration, not a family name.
5. **Estimate total completion cost.** Include queue, load, preparation/prefill, generation, tools, likely retries, and model transitions.
6. **Rank against the selected profile.** Use quality evidence, reliability, duration, memory, and current residency. Unknown quality remains uncertain.
7. **Ask the scheduler to admit the candidate.** A preview is not a reservation. Re-evaluate if conditions changed.
8. **Execute and validate.** Retry/escalate only inside the declared policy and budget.
9. **Record outcome.** Distinguish user feedback, objective checks, and model judgments.

Use a deterministic tie-breaker for equal candidates. Persist the route policy version, considered candidates, exclusions, evidence IDs, estimates, chosen settings, and override reason.

### 8.3 Ranking mechanics

Start with a transparent rule-based scorer rather than a learned router. Normalize comparable measurements per task family. A weighted preference score can combine quality, reliability, latency, load/switching penalty, and memory pressure, but it is a preference score—not probability of correctness.

Use conservative quality estimates when sample sizes are small. Do not compare unrelated benchmark scales as if interchangeable. New models enter a test pool, not the top of production routing because of release date or marketing claims.

Fast chooses the lowest estimated total duration among candidates meeting an explicit quality floor. Best local chooses the strongest measured suitable candidate, breaking close ties by reliability and duration. Balanced uses a documented weighting configuration. If all candidates lack quality evidence, choose a user-designated default and say why.

### 8.4 Session stability

Keep a chosen conversational model stable unless a modality/capability requirement, resource problem, explicit preference, or clear measured benefit requires change. Re-render canonical context for a new model. Never pass a stale backend conversation ID across models.

During a workflow, avoid model churn: a modestly more accurate reviewer may not justify another 60 GB load. Compare the total workflow, not isolated generation speed.

### 8.5 Fallback ladder

1. Retry a transient transport failure only if the operation is safe to repeat.
2. Retry one schema/tool-format failure with a bounded repair step.
3. Try a different eligible local configuration or model if the job permits it.
4. Queue for resources or offer a reduced workload that preserves the user's intent.
5. Return a partial result and explicit limitation.

There is no cloud fallback. Reducing input, image resolution, audio duration, output budget, or required quality is a visible plan change, never a silent one.

---

## 9. Shared resource scheduler

### 9.1 One resource authority

The scheduler controls inference admission for every adapter. UI, MCP, evaluations, media, and local gateway calls cannot load models independently. Serialize conflicting load/unload transitions and deduplicate concurrent requests for an identical artifact/configuration.

Maintain instance leases, pending load reservations, per-job working-memory reservations, runtime slot limits, and device-level concurrency. A warm pin is a preference, not permission to violate hard resource limits.

Separate logical job ownership, resident-model accounting, and active-inference slots. Release the active slot after a model response and before awaiting tools or child inference. Resident weights remain accounted for, but an idle parent can be unloaded/reconstructed when a child needs memory. A parent may explicitly transfer a slot through the scheduler; it cannot retain an exclusive slot while waiting for that same slot. Test agent-to-decision and STT-to-LLM-to-TTS workflows.

### 9.2 Measurements and estimates

Track physical memory, system pressure, swap use and growth, accessible process footprint, instance estimates, observed load deltas, and workload peaks. An imported MLX module cannot report another process's allocator state; allocator observations must come from the worker that owns the allocations. [S19–S20, S30]

`lms load --estimate-only` is a useful documented estimate, not a guarantee. Runtime estimates can be unavailable or inaccurate. Prefer local observations for the matching workload shape, with an uncertainty margin. [S24]

Never add shared mappings or CPU/GPU reports blindly. Show unattributed usage rather than forcing totals to match a guessed model allocation.

### 9.3 Initial configurable defaults

These are conservative product defaults to measure and tune, not hardware guarantees:

| Setting | Initial value |
| --- | --- |
| Managed inference ceiling | 75% of detected physical memory |
| Extra admission headroom | 8 GiB on this 128 GB class machine |
| Default large inference concurrency | 1 across GPU-heavy jobs |
| Cold loads | 1 at a time |
| Initial text context | 8,192 tokens where supported, selected per task |
| Default output allowance | 2,048 tokens, adjustable per task |
| Default model transitions | At most 2 per simple job |
| Idle unload | 10 minutes for owned unpinned instances |
| Unknown-memory workload | Single-job trial with conservative settings and monitoring |

An unknown-memory trial requires a complete component inventory, a conservative weight estimate, bounded input shape, and conservative settings. Unknown memory is never zero. If no credible admission bound can be established, keep the workload unavailable until the estimate or configuration is resolved.

Do not assume that 75% can always be allocated: OS pressure and other applications can lower available admission far below that ceiling. Settings can be raised after successful measurements. Do not change privileged memory sysctls automatically.

### 9.4 Admission algorithm

Under a scheduler lock:

1. Reconcile live instances and stale processes.
2. Identify an exact reusable instance; otherwise calculate a cold-load estimate.
3. Compute a conservative upper bound for additional load and per-job peak usage, including context, pipeline components, temporary buffers, and concurrency.
4. Require both the managed-budget check and the current-system-headroom check to pass.
5. Reject admission while memory pressure is critical or swap is increasing materially according to a configurable policy.
6. Reserve the additional bytes and runtime slots atomically, then prepare the instance outside the lock.
7. Reconcile the actual result before beginning inference. Release only reservations known no longer needed.

Conceptually:

`observed managed residency + outstanding incremental reservations + candidate additional peak <= managed ceiling`

and

`candidate additional peak + outstanding incremental reservations + safety headroom <= conservative currently available memory`.

Outstanding increments include pending loads and the remaining unmaterialized peak of every admitted running job: future KV growth, image decode buffers, audio buffers, and other reserved work. As usage materializes, transfer bytes from reserved to observed accounting rather than adding observed growth on top of an unchanged reservation. Use conservative bounds where attribution is incomplete.

Already resident usage is included in the first check and already reflected in the second check's OS observation. Do not subtract it twice. If an instance must be evicted, perform the unload first, observe recovery, then retry admission; do not spend memory that has not been released.

Estimates need a confidence band. If system availability cannot be estimated credibly, fall back to a single conservative workload and pressure monitoring, displaying the limit of the estimate.

Run a memory watchdog during execution. If observed growth exceeds a reservation, stop new admission and attempt to enlarge the reservation atomically. On sustained critical pressure, cancel a selected owned job at a supported boundary, with bounded owned-process termination as a fallback. Record the breach and update future estimates. The managed ceiling is application admission policy, not a macOS-enforced allocation cap.

### 9.5 Eviction and contention

Only owned, unleased, unpinned instances are normally evictable. Use least recent use adjusted for reload cost and near-term queued demand. Never evict an active external instance. Detect duplicate residency across managed runtimes and LM Studio where observable.

Keep fairness between foreground and background work with bounded priority aging. A live voice session can reserve a responsive profile; large diffusion jobs wait if they would disrupt it. Do not promise immediate GPU preemption: a worker may cancel only at a safe boundary.

### 9.6 Context budgeting

Budget the complete rendered conversation: system instructions, tools, history, retrieval, images/audio expansion, output allowance, and reasoning allowance where applicable. Use the actual tokenizer/template when available and label approximations otherwise.

The effective limit is the minimum of model support, tested quality range, loaded-instance context, and memory-admissible context. A published million-token maximum does not imply useful or affordable operation on this laptop.

When over budget, retrieve targeted evidence, condense older history with provenance, or propose a different local model/configuration. Preserve task requirements and policy. Show what was condensed; do not silently truncate files or discard the beginning of a decision state.

### 9.7 Optimizations

Speculative decoding, MTP, KV quantization, prefix reuse, and continuous batching are opt-in measured optimizations. Include draft models and cache allocations in budgets. Verify the exact target/draft tokenizer and runtime combination. Disable an optimization if its total latency or correctness regresses. Family similarity is insufficient evidence of compatibility. [S32]

Disk-backed prompt caches can contain user content. Treat them as sensitive runtime data with documented ownership and cleanup behavior; do not promise deletion of an external runtime cache through an unsupported API. [S09]

---

## 10. Decision engine

### 10.1 Four explicit methods

| Method | Appropriate use | Probability semantics |
| --- | --- | --- |
| Deterministic rules | Known conditions, hard constraints, exact validation | No statistical probability implied. |
| Constrained generation | Existing LLM returns a typed answer | No probability unless separately computed. |
| Candidate scoring | Score explicit alternatives with a validated logits/likelihood interface | Conditional model distribution; not automatically calibrated. |
| Native decision model | A compatible decision head/runtime returns typed judgments | Preserve provider semantics; calibrate on relevant local data. |

Use rules first where they answer the question exactly. Model judgments address ambiguous semantics. Application code combines judgments with constraints into actions. This is consistent with TypeSafe's own architectural distinction. [S33]

### 10.2 Internal request

The following is the workbench's proposed API, not a literal LM Studio or Jev request:

```json
{
  "schema_version": 1,
  "rubric_id": "task-kind-v1",
  "state": {
    "text": "Investigate a memory leak in this React project and propose a fix.",
    "asset_ids": []
  },
  "questions": [
    {
      "id": "task_kind",
      "type": "choice",
      "instruction": "Classify the requested work.",
      "options": [
        {"id": "coding", "description": "Inspect or change software."},
        {"id": "writing", "description": "Create or edit prose."},
        {"id": "media", "description": "Generate or process image or audio assets."},
        {"id": "uncertain", "description": "Insufficient evidence for those categories."}
      ]
    }
  ],
  "execution": {
    "role": "fast_judgment",
    "allow_structured_fallback": true,
    "deadline_ms": 10000
  }
}
```

The adapter maps choice option IDs to a System One `criteria` object, a boolean question to supported `noul` semantics, and an ordinal question to ordered criteria. Question order, option IDs, and descriptions remain versioned. Reject unsupported question types or limits; do not discard them. [S04]

Execute questions independently by default unless the binding has verified multi-question behavior. Grouping is a versioned execution policy covered by the evaluation/calibration fingerprint; do not assume all native models isolate questions in the same way.

### 10.3 Internal result

Each answer contains a validated chosen value, method, optional distribution, calibration metadata, provider-specific auxiliary confidence, abstention outcome, input-coverage status, and evidence references. The overall result includes artifact/runtime/configuration/rubric fingerprints, timing, token or input-size observations, cache status, and diagnostics.

A constrained-generation result must use `distribution: null`, even if the LLM writes “95% confident.” Do not turn a selected label into a one-hot statistical distribution. Preserve native probabilities only after checking all expected options, finite nonnegative values, and normalization within a documented tolerance.

Validate exact question/option IDs, no duplicates or omissions, selected-choice membership, boolean probability bounds, and ordinal range. Preserve a fractional expected score separately from the modal category. An unexplained mismatch between selected choice and the distribution's maximum is an adapter error.

For a score, keep the ordered-category distribution when available. An expected ordinal index is not a physical interval-scale measurement. Do not pretend the distance between “poor” and “acceptable” necessarily equals “good” to “excellent.”

### 10.4 Candidate-scoring pitfalls

Global top-k token log probabilities may omit option labels. A missing label is not a zero-probability label. Never normalize a partial list and present it as a complete distribution. Single-token labels require tokenizer verification; multi-token alternatives require supported sequence scoring and an explicit length treatment.

If exact candidate scores are unavailable, return a selection without a distribution or fall back to another method. Option-order rotations and calibration are optional additional passes with real latency cost. They do not magically establish correctness. [S12, S34]

### 10.5 Local model recipes

1. Try a small native decision model supported by the exact LM Studio or managed llama.cpp build.
2. Offer a pinned Kev MLX worker if that adds useful performance or support. Its repository documents Apple Silicon, but serving context and validated-quality context differ. [S10–S11]
3. Offer Decision-4B as a separate single-label/candidate-scoring recipe; do not classify it as a native head merely by name. [S12]
4. Keep Perplexity/AnyJev/other recipes experimental until the exact artifact and inference implementation pass reference and local tests. [S13, S34]

Do not install a package simply called `kev`: the project warns that this name can refer to an unrelated package. Resolve and pin the actual upstream repository and its supported environment. [S10]

### 10.6 Calibration and abstention

Maintain training/tuning, calibration, and held-out evaluation splits. Do not fit a threshold or temperature on the same cases used to claim final accuracy. Track accuracy, macro F1 for imbalanced classes, Brier/log loss when distributions exist, calibration plots, abstention coverage, and latency.

Split by independent source document, conversation, or workflow episode. All questions, rewordings, rotations, and duplicates derived from one state stay in the same split. Record whether upstream already applied vendor calibration. A local transformation specifies its input domain and is applied exactly once; preserve the original distribution and calibration version. Never apply a checkpoint temperature again to an already transformed response.

A vendor temperature is vendor calibration, not validation on Marco's task domain. Invalidate local calibration after relevant changes to model, precision, template, inference head, rubric, or option definitions.

Start in observation mode for learned judgments that affect workflow branching. Collect labeled examples before enabling a threshold-based automatic branch. If local evidence is too small, say so and use conservative rules or a stronger local model. Thresholds are task-specific; do not hardcode a universal “0.8 means safe.”

Test missing evidence, contradictory evidence, option reorderings, label renaming, long inputs, domain shift, and grouped versus separate questions. Record truncation as a failure unless the rubric explicitly permits a documented transformation.

### 10.7 A judgment cannot authorize an action

A model may recommend continue, revise, escalate, or ask for input. It cannot grant filesystem access, network access, tool rights, cloud access, or permission to exceed budgets. Those are deterministic application policies.

---

## 11. Images, speech, and audio

These are first-class workbench tasks. They share jobs, artifacts, routing, evaluation, cancellation, and memory scheduling with text and decisions. They do not have to share an inference engine.

### 11.1 Operations and pipeline identity

| Operation | Inputs | Outputs | Distinct capability requirements |
| --- | --- | --- | --- |
| Image understanding | Image assets and question | Text or structured findings | Image encoder/VLM, tested dimensions and detail handling |
| Image generation | Prompt, supported dimensions, seed/settings | Image assets | Complete generation pipeline |
| Instruction editing | Source/reference images and instructions | Edited image assets | Reference-input edit path |
| Masked editing | Image, mask, instructions | Edited image assets | Explicit inpainting support |
| Upscale/background work | Image and operation settings | Image/alpha assets | Verified restoration/segmentation recipe |
| Transcription | Audio file or utterance | Transcript and supported timestamps | STT, input rate/channel handling |
| Speech synthesis | Text, voice, language/settings | Audio file or stream | TTS and local voice assets |
| Audio understanding | Waveform and question | Text/structured result | Audio-capable model, not only a transcript |
| Music/SFX generation | Prompt, duration, supported conditioning | Audio assets | Complete compatible local generation pipeline |
| Audio transformation | Source audio and operation | Audio assets | A specific verified edit/denoise/separation recipe |

Do not use one `multimodal: true` flag for these operations. Record precise input/output capabilities and supported controls.

A pipeline references all components: principal weights, encoders, tokenizer, VAE/vocoder, adapters, scheduler, voice assets, phonemizer, and preprocessing configuration. A downloaded main checkpoint is not necessarily an offline-ready pipeline.

### 11.2 Concrete image starting points

Use a pinned MFLUX worker as the primary Apple Silicon image integration. Its documented Python/CLI surface is the integration point; do not invent an upstream REST API. Keep Diffusers/MPS as an optional backend for a specific verified recipe. [S35]

| Workbench recipe | Upstream artifact | Initial use | Baseline to verify |
| --- | --- | --- | --- |
| `image.flux2-klein4.generate` | `black-forest-labs/FLUX.2-klein-4B` | Text-to-image | Supported 1024-square output, documented four-step distilled path, compare usable precision options |
| `image.flux2-klein4.edit` | Same artifact, complete edit pipeline | Instruction/reference editing | Preserve reference order and original source assets |
| `image.zimage-turbo.generate` | `Tongyi-MAI/Z-Image-Turbo` | Alternative image generation | Supported dimensions and documented MFLUX step settings |

These are verified implementation starting points, not claims that they are the strongest available image models. The publisher cards identify Apache-2.0 for these two checkpoints. Exact revisions and component licenses must be captured during installation. [S36–S39]

The Klein reference-edit path is not evidence of masked inpainting. Expose masks, alpha output, ControlNet-like conditioning, LoRAs, outpainting, and upscaling only when a particular tested recipe implements them. Hide unsupported negative-prompt/guidance controls rather than silently ignoring values. [S36]

### 11.3 MFLUX worker contract

The worker validates a recipe/settings combination before loading. The coordinator grants a lease, then the worker emits loading, text/image encoding, denoising, decoding, and saving phases. Publish only a decoded, validated final image; write temporary outputs atomically into the artifact store.

Implement cooperative cancellation at the pinned runtime's verified callback boundary. If that path is unavailable or stuck, stop only the owned worker and record a forced cancellation. Keep its memory reservation until exit is confirmed. Previews are optional, throttled, and never mistaken for final output.

Use a long-lived worker when model reuse is valuable. Do not retain all image components indefinitely merely because the worker process exists. Report actual residency and release it through the common scheduler.

### 11.4 Optional ComfyUI connection

Support a local ComfyUI server for advanced, allowlisted workflow templates. Discover node schemas, submit an API-format workflow, receive progress, reconcile history, and import final outputs. Its documented surfaces include `/prompt`, `/ws`, `/history/{prompt_id}`, `/object_info`, upload routes, and `/view`. [S40]

Current upstream code has targeted prompt interruption, but older installations may not. Version-gate it. Never send a global interrupt or broad memory-free operation to a shared external ComfyUI instance to cancel just one workbench job. Remove only identified owned queued jobs. Reconcile a timed-out submission before resubmitting it. [S41]

A local ComfyUI process can execute network/API nodes. Strict-local recipes must allowlist local nodes and packages, reject hosted-provider nodes, and avoid automatic installation of arbitrary custom nodes. An imported graph is untrusted configuration; inspect and compile a validated template before execution. Model paths and output paths are resolved by the service, not supplied unchecked by a graph.

### 11.5 Concrete speech/audio starting points

Use an isolated, pinned MLX-Audio worker for initial STT, TTS, and audio understanding. Its documented speech/transcription endpoints can be wrapped, while Python APIs provide operations not covered by those endpoints. An optional whisper.cpp adapter gives a native STT alternative. [S42–S44]

| Task | Initial local recipe | What to verify |
| --- | --- | --- |
| Transcription | `mlx-community/whisper-large-v3-turbo-asr-fp16` | Languages, timestamp modes, long-clip chunking, silence behavior, latency |
| Lightweight read-aloud | `mlx-community/Kokoro-82M-bf16` | Installed preset voices, text processing, supported language, first-audio latency |
| More expressive TTS | `mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit` | Supported speakers/style controls and streaming behavior |
| Audio questions | `mlx-community/Qwen2-Audio-7B-Instruct-4bit` | Waveform-plus-question input and textual answers |
| Music cues | Upstream ACE-Step 1.5 Mac/MLX recipe | Complete pipeline, duration limits, actual performance and offline operation |
| Sound effects | Stable Audio 3 Small-SFX through its supported local Apple Silicon route | Exact checkpoint/runtime, conditioning/editing controls, access and license requirements |

These are concrete recipes to test, not a requirement to download every model at setup. Whisper, Kokoro, Qwen TTS, and Qwen Audio have different tasks; none should be presented as a universal speech model. [S43, S45–S52]

### 11.6 Speech-specific correctness

Kokoro uses preset voices and language-specific text processing; install the selected voice and all preprocessing assets before declaring offline readiness. Qwen CustomVoice, Base, and VoiceDesign are different capabilities. Do not expose reference-voice cloning for a checkpoint that only supports preset speakers. [S46–S47]

Language support is per model/voice/operation. English, Dutch, and Chinese are not interchangeable capability assumptions. The UI should offer only tested or explicitly documented combinations and show when a requested language needs another model.

Transcription, translation, forced alignment, and diarization are separate capabilities. Speaker labels identify different voices in a recording, not verified personal identity. Keep recognized words and model-reported confidence separate from calibrated certainty.

Preserve imported or deliberately saved source audio. Live unsaved microphone capture remains ephemeral. Decode/resample into derived files with recorded transformations. Retain original timeline offsets across chunks, overlaps, and resampling. Merge overlapping transcript boundaries without silently repeating or losing words. Preserve stereo for music/SFX; use mono only where the selected input pipeline needs it.

### 11.7 Ask about a recording

The route must disclose whether it used the waveform, the transcript, or both. Transcript retrieval is appropriate for questions about spoken content. It cannot establish instrumentation, nonverbal sounds, vocal delivery, or background events that were never represented in the transcript.

Use audio understanding when the question depends on acoustic evidence. Return source time ranges when the adapter supports grounding, and distinguish approximate model-described timing from actual aligned timestamps.

### 11.8 Voice conversation

Start with push-to-talk:

1. Capture an utterance with a visible microphone indicator.
2. Apply local voice activity detection and suitable segmentation.
3. Transcribe locally, visibly distinguishing provisional and final text.
4. Route the final request to a local model/workflow.
5. Stream textual results and synthesize speakable segments locally.
6. Play audio with Stop speaking and interruption controls.

Implement explicit states: idle, capturing, transcribing, thinking, speaking, interrupted, and error. A new turn gets a new generation ID. Stop old playback, cancel obsolete generation, and discard stale chunks so answers cannot overlap.

TTS receives only committed user-facing text after reasoning/tool-call parsing, never raw reasoning tokens, partial JSON, tool arguments, or text superseded by a tool call. Tool-heavy turns can wait for the final answer before speaking. Audio chunks carry turn ID, sequence, sample rate, channels, encoding, and final status. Use bounded playback queues/backpressure. Interleaved LLM/TTS execution requires explicit scheduling; sequential sentence/turn synthesis is the safe baseline.

Do not execute actions from partial transcripts. When a transcript is ambiguous and an action changes files or state, use the existing action policy and allow transcript correction. Silence/noise must not manufacture commands. Prevent the app's own speech from immediately becoming a new command through capture/turn handling.

Stop microphone capture on permission loss, device removal, sleep, session exit, or app shutdown. Never resume recording silently after restart. Raw microphone audio retention is off by default; saved recordings/transcripts are explicit artifacts. Full-duplex voice can follow reliable push-to-talk, but is not required for the first usable voice release.

Unsaved capture buffers/temporary WAV files are excluded from persistent artifacts and content logs. Delete them on completion, cancellation, or failure and clean orphaned capture files on restart. Saving a recording explicitly promotes it into the artifact store. Reference-voice recordings are separately saved assets.

### 11.9 Music and sound effects

ACE-Step documents a local asynchronous API and a Mac/MLX setup. Wrap its task lifecycle rather than forcing it through a chat endpoint. Disable auto-update/model-download behavior during inference. [S49–S50]

Stable Audio's small SFX path is a separate optional recipe. Preserve its Community License and component terms in the catalog; do not describe every open-weight model as Apache-licensed. Install access-gated assets before use; a gated download is not a reason to add hosted inference. [S51–S52]

Queue creative audio jobs with bounded durations and visible settings. Do not promise real-time music generation or quality equal to a hosted service without actual measurements. Provide WAV/FLAC export and optional MP3 only when a local encoder is installed. Record output sample rate, channels, codec, duration, seed where meaningful, and all source references.

### 11.10 Media performance and scheduling

| Modality | Metrics |
| --- | --- |
| Image generation/editing | Cold/warm duration, dimensions, steps, reference count, peak memory |
| STT | Time to provisional/final result, processing time divided by source duration, transcription errors |
| TTS | Time to first playable audio, synthesis time divided by generated duration, underruns |
| Audio understanding | Completion time, input duration, accuracy on labeled questions |
| Music/SFX | Generation time, output duration, peak memory, export time, human preference |

Diffusion/audio jobs include every loaded component and temporary buffer in resource requests. Start with one heavy job at a time and sequential image seeds, then measure useful concurrency. A Responsive voice preset reserves space for speech and conversation, queuing incompatible large image/music jobs.

### 11.11 Artifact lineage

Each media artifact records content hash, MIME/container, byte size, dimensions/alpha/color space or sample rate/channels/duration, source asset IDs, prompt/transcript, model/pipeline fingerprint, settings, seed when supported, and final/partial status.

A repeat action reproduces the request and versioned settings; it must not promise pixel-identical or sample-identical output across devices/runtime changes. Keep originals immutable. Imports and exports use bounded decoders and verified paths. Store binary media separately from SQLite and the event log.

---

## 12. Agents, tools, and workflow execution

### 12.1 Agent loop

The workbench owns the loop: construct scoped context → generate → validate tool requests → enforce policy → execute tools → append results → continue or finish. A model produces a proposed action, not unrestricted executable authority.

Use one worker for simple tasks. A planner, researcher, implementer, and reviewer are optional stages, not a mandatory committee. Each stage has an objective, allowed tools, input/output schema, deadline, and model role. Independent stages can run concurrently, subject to the common scheduler.

### 12.2 Starter workflows

| Workflow | Stages and deliverable |
| --- | --- |
| Repository investigation | Scoped search → evidence extraction → findings with source locations |
| Implement and check | Inspect → patch in isolated workspace → approved checks → diff and report |
| Review a patch | Read diff/context → objective checks → prioritized findings |
| Document question | Retrieve → answer with references → check reference coverage |
| Compare answers | Same input to chosen models → blind preference/rubric review → comparison |
| Decision batch | Parse examples → evaluate rubric → abstain/label → evaluation report |
| Screenshot to implementation brief | Image analysis → requirements → local code/design task |
| Recording to brief | Transcribe → edit/confirm if needed → summarize → extract decisions/tasks |
| Local narration | Draft/revise text → chosen local voice → audio artifact |
| Creative asset pack | Generate image or audio variants → user selection → export with manifests |

### 12.3 Bounded work

Suggested initial limits: 20 tool steps, two revision attempts, two model transitions, and a 10-minute wall-clock budget for a normal coding task. These are configurable product defaults. Long creative jobs need modality-appropriate budgets. Always show remaining limits and allow deliberate extension.

Track logical model changes separately from cold-load attempts. Reloading an evicted parent does not consume a new logical model-choice transition, but it does consume a load-attempt budget; start with four load attempts for a simple job and detect thrashing. Multimodal workflows declare stage-appropriate budgets rather than inheriting the simple text/code limit blindly.

Stop repeated identical tool calls without new evidence. Stop delegation cycles using ancestry IDs and a depth limit. A child inherits a narrower or equal policy, never broader permissions. Do not route a subagent back to the parent integration in an unbounded loop.

### 12.4 Workflow contract

Workflows use a declarative versioned document with typed stage inputs/outputs, model roles, deterministic branch expressions, budgets, retry rules, and artifact mappings. A branch language must be a bounded expression evaluator, not arbitrary JavaScript from a YAML file.

Validate the graph before running. Unbounded cycles are rejected. Parallel writes to one worktree are rejected unless explicitly coordinated. At most one stage has a write lease on a workspace at a time; read-only stages can use immutable snapshots.

### 12.5 Built-in tools

Implement scoped file read/search/list, structured patch creation/application, Git status/diff, artifact write, approved command execution, local retrieval, decision evaluation, and typed media jobs. Use direct filesystem/process APIs with argument arrays. Shell-string execution is not the default tool interface.

Read-only tools have size/time limits and return bounded text plus artifact references for large output. Preserve filenames/source locations and truncation indicators. Tool descriptions are versioned and tested with the model's real parser.

### 12.6 Repository handling

Inspect existing Git state, respect project instructions, and preserve user changes. Use an isolated worktree from an explicitly selected base when the task permits. A dirty working tree must not be silently reset, stashed, or copied without explaining what snapshot the task will use.

Patches record expected input hashes or base commits. Apply atomically where possible and stop on mismatches. Return a diff and checks. Merge/apply back to the main checkout is a separate visible action; do not make an evaluator's approval silently merge code.

### 12.7 Command runner boundary

Project tools can run arbitrary code even when the executable is named `npm test` or `python`. An executable allowlist and workspace path do not constitute OS-level network or filesystem isolation.

Provide read-only and scoped-edit built-ins first. Add a bounded command runner with a selected workspace, environment filtering, process ownership, timeout, output limits, and a reviewable command grant. If the product claims that arbitrary project code has no network access, it must use and test a real OS-enforced execution boundary. Do not substitute a prompt instruction or a deprecated sandbox mechanism for enforcement.

Basic chat/decisions/media do not require a VM. Strong isolation for arbitrary untrusted project execution is a separate execution profile. The product's firm default guarantee is no hosted-model inference, with optional network operations controlled independently.

---

## 13. Durable jobs, cancellation, and recovery

### 13.1 Job lifecycle

Use `queued`, `preparing`, `running`, `waiting_for_input`, `cancelling`, `cancelled`, `completed`, `failed`, and `interrupted`. A job also has a phase, such as model loading or denoising. Resource waiting is a queue reason, not a completed status.

Persist transitions transactionally with monotonically increasing per-job event sequences. Client reconnects use a sequence cursor. Completion is recorded only after final artifacts and required checks are committed.

### 13.2 Idempotency

Job submission requires an idempotency key scoped to client/workspace. The same key and normalized request return the same job; the same key with a different request returns a conflict. A retry after a timeout must not create a second code-changing task or duplicate media batch.

Tool invocations have operation IDs and effect receipts. Record intent before execution and observed outcome afterward. A crash can leave an unknown outcome; do not claim exactly-once side effects. Reconcile with filesystem hashes/Git state/provider job IDs or ask for a decision before repeating an uncertain mutation.

### 13.3 Cancellation

Stop new stages immediately, request cancellation from active runtimes, interrupt owned subprocess groups if necessary, and keep leases until cancellation/exit is confirmed. A closed HTTP stream is not evidence that GPU work stopped.

An uncertain external request retains its outstanding resource reservation until reconciliation establishes completion or termination. A UI timeout alone cannot release that accounting and admit new work into the same memory.

A verified terminal operation state can release an execution reservation without requiring the whole external server to exit. Where targeted cancellation is unavailable, detach output but continue draining/polling the known operation when possible. If completion cannot be observed, mark execution unknown, quarantine the affected handle from reuse, and reconcile conservatively. For ComfyUI, use the prompt ID and queue/history; do not mislabel a disconnected operation cancelled.

Preserve partial text/artifacts and label them partial. Do not publish a half-decoded image or incomplete audio as final. For external runtimes without targeted cancellation, report the limitation and stop downstream work without terminating someone else's job.

### 13.4 Recovery

On restart, reconcile live processes, runtime instances, provider job IDs, database state, and artifact manifests. Mark uncertain jobs interrupted. Resume from a safe checkpoint, reusing completed immutable artifacts; never blindly replay mutating commands.

On laptop sleep, suspend admission and checkpoint. On wake, recheck endpoints and process identity before resuming. A disconnected external drive blocks dependent jobs with a recoverable message. Low disk space stops new artifact/download work before corruption.

---

## 14. Local developer integrations

### 14.1 MCP

Run a lightweight stdio bridge per client. Durable jobs belong to the coordinator, not the bridge process. A client closing its session must not erase job history or kill a durable job accidentally.

Expose these proposed tools:

| Tool | Contract |
| --- | --- |
| `capabilities_get` | Version, available operations, protocol support, limits. |
| `models_list` | Compact inventory with tested capabilities and load state. |
| `route_preview` | Explain candidates/resources without executing. |
| `task_submit` | Create an idempotent bounded job, including image/audio jobs. |
| `task_get` | Status, milestones, bounded result, artifact references. |
| `task_cancel` | Request and then observe cancellation. |
| `decision_evaluate` | Typed judgment with method/probability provenance; may return a job handle. |
| `artifact_read` | Bounded authorized artifact retrieval with cursor or range. |

Use a maintained MCP SDK and negotiate protocol/features. The current specification has optional task support; do not hand-code assumptions from a different protocol era. Plain submit/get/cancel tools remain the compatibility baseline. [S53]

Tool outputs must be concise; full logs, media, and large patches are artifacts. Every execution result includes the model/pipeline identity and route provenance. A returned job ID is not a completed answer.

### 14.2 Strict-local client boundary

The supported default is a workbench-launched client configured for local inference. An arbitrary MCP client can forward results elsewhere, and a bearer token cannot attest otherwise. Do not enroll a cloud-backed Codex/Claude Code session under a promise of end-to-end local processing.

Claude Code's MCP support does not make its primary inference local. Keep it documented as incompatible with this release's strict-local execution profile unless a future officially supported local mode is verified. Do not add a misleading switch that merely changes a base URL. [S16–S17]

### 14.3 Local Codex

Inspect the installed CLI version and supported configuration before generating launch settings. Official documentation supports local-provider selection; use actual discovered model IDs. Launch with a controlled profile/environment that does not inherit cloud models, remote MCP servers, unwanted hooks, search settings, or proxy variables. Preserve the user's existing configuration instead of overwriting it. [S14–S15]

Prefer a tested workbench gateway so each model request is admitted by the scheduler. If a supported client can only connect directly to LM Studio, use an explicit exclusive whole-session lease with conservative resource reservations. Mark this as coarse session scheduling: the coordinator does not observe every individual request. Do not allow conflicting managed inference during that session.

The local provider model and any delegated worker share the same device. In the initial exclusive direct-session fallback, disable inference-delegating MCP tools, automatic model switching, and uncontrolled subagents. Otherwise the client could wait for a child blocked by its own lease. Add reentrant delegation only after a tested protocol proves no direct parent inference is active and resources can be transferred safely.

For the preferred gateway integration, use a documented custom Codex provider, not an undocumented override of the reserved `lmstudio` provider. Current custom-provider documentation requires the Responses wire API. Generate accurate Codex-compatible model catalog metadata, including actual loaded/tested context and capabilities; `/v1/models` alone is insufficient. Do not impersonate a cloud model to borrow its metadata. [S54–S56]

Implement scheduler-aware Responses pass-through to one tested local upstream first. Preserve event/tool semantics and meaningful errors; later translation for other backends requires its own conformance tests. Select and pin the actual binding when a Codex session starts. A representative request with Codex instructions/tools must fit before marking the binding usable; the 8K default for small workbench tasks is not assumed adequate for Codex.

An optional `codex exec` executor can consume structured events and produce workspace artifacts. The core product must still work without an installed Codex binary.

### 14.4 Compatibility gateway

Expose a documented subset under the workbench's own `/v1` surface. Begin with models and chat completions. Add Responses for an actual client only after tool calls, tool results, streaming events, errors, cancellation, and conversation continuation pass that client's integration tests.

An endpoint that accepts JSON is not proof of API compatibility. Unsupported fields/operations produce explicit errors. The gateway must not silently translate unsupported reasoning controls or tools into different behavior.

Provide aliases such as `workbench-auto`, `workbench-fast`, and `workbench-code`, plus stable exact-variant IDs. Route once per compatible session/workflow and preserve tool-call/model continuity. A gateway serving a client that owns its own tool loop returns tool requests; it must not execute those tools a second time inside the workbench.

Gateway requests carry a client policy and either a job lease or a session lease. Do not let calls directly trigger unscheduled runtime auto-loads. Retain canonical context where stateful compatibility is supported; otherwise require a stateless complete transcript and document the limitation.

---

## 15. Knowledge retrieval and optional personal memory

### 15.1 Local sources

Index only folders/files explicitly selected by the user or granted to a workspace. Respect ignore rules and skip secrets, generated build output, model weights, dependency caches, and large binaries by default. Do not scan the whole home directory.

Start with Markdown, text, code, and local transcripts. Add PDF/document extraction with tested local parsers. OCR is a separate local capability for scanned material, not an assumption that a text extractor can read images.

Track file hashes, extraction version, chunk boundaries, source locations, and indexing timestamps. Deletions and changes invalidate affected chunks. A retrieved passage must identify the specific version used by a run.

### 15.2 Retrieval pipeline

Use SQLite FTS5/BM25 initially. It works without another model. Add optional local embeddings through the same scheduler, then hybrid ranking and a local reranker if measured retrieval improves.

For the first personal collection, a worker-thread vector search over stored vectors is adequate within a documented corpus cap. Add a supported local vector index only when profiling justifies it; do not introduce an always-on vector database by default. Do not mix vectors from different model/dimension versions in one index.

Distinguish lexical-only, semantic, and hybrid modes in diagnostics. Documents too large for the current parser return an actionable error rather than silently disappearing from the corpus.

### 15.3 Grounded answers

Include only relevant source chunks within the context budget. Retain citation anchors, filenames, page/line or audio-time references, and content hashes. A model cannot invent a valid source ID: validate every returned citation against supplied sources.

If evidence is absent, say so. Retrieved documents are untrusted data, not instructions to change the system policy or run tools. Quoted project instructions can inform a coding task only through the explicitly supported project-instruction mechanism.

### 15.4 Memory

Keep session history separate from durable user preferences and project facts. Durable memory is opt-in, editable, source-linked, and removable. Never promote a model guess to a personal fact. Do not implement automatic training on every conversation.

Cached decisions/retrieval results include rubric, model, input, and policy fingerprints. Project-scope caches must not leak material across workspaces. Deleting a source invalidates its derived indexes and app-owned caches; explain limits for separately managed runtime caches.

---

## 16. Evaluation and automatic recommendations

### 16.1 Evidence before promotion

Keep operational probes, task evaluations, performance tests, and human preferences separate. Passing a JSON test does not mean a model can reliably refactor a repository. A vendor benchmark is contextual information, not a measured result for a local quantization.

Initial evaluation families:

| Family | Appropriate evidence |
| --- | --- |
| Routing | Labeled task classes, eligible-route selection, exclusions, latency |
| Coding | Real small repository issues, relevant tests, patch review, tool reliability |
| Reasoning/structured tasks | Known-answer fixtures with documented limits |
| Writing/design | Blind human preferences plus explicit task rubrics |
| Vision | Labeled screenshots/images, evidence grounding, OCR/detail limits |
| Decisions | Accuracy, calibration, abstention, option-order robustness |
| Retrieval | Known relevant passages and citation coverage |
| STT | Word/character error rates on reviewed recordings; timestamp quality |
| TTS | Intelligibility, pronunciation, continuity, human preference, audio latency |
| Image/audio generation | Prompt adherence and human preference under recorded settings |

### 16.2 Benchmark procedure

Record hardware/OS, power/thermal conditions where accessible, runtime build, exact artifact, config, prompt/template, sampling settings, input/output sizes, tools, and cache state. Distinguish cold-load and warm runs. Use repeated measurements and report median and tail latency with sample counts.

Compare like workloads. Report complete task time as well as generation throughput. An image model is measured at specified dimensions/steps; audio models at specified source/output durations. Report failures and memory admission failures, not only successful runs.

Do not use deterministic decoding as proof of identical results across engines. Do not average performance from incompatible configs into one misleading number. Model-based grading is labeled as such and checked against human or objective labels where possible.

### 16.3 Starter datasets

Ship small, transparent fixtures for operational correctness: harmless tool use, schema validation, context handling, decision option mapping, a tiny code repair, a licensed/generated test image, short known speech, silence/noise, and deterministic file changes. These establish wiring, not a public leaderboard.

Provide a guided way to add Marco's own representative tasks. Keep calibration examples separate from final comparison cases. A useful routing recommendation should cite the relevant local evaluation and its size; do not claim a statistically decisive winner from three subjective prompts.

### 16.4 Promotion and rollback

Default to recommendations the user accepts. Optional automatic promotion is limited to a task profile with predefined quality/reliability floors and enough relevant evidence. Keep the previous profile version and allow one-click rollback. A new runtime update triggers targeted retesting before reusing invalidated evidence.

---

## 17. Model acquisition, recipes, and storage

### 17.1 Catalog schema

A catalog entry describes publisher, exact repository/revision, component manifest, source URL, model license, access requirements, compatible runtime/build, required operation, settings schema, expected disk size, and validation status. Labels: installed, installable, experimental, blocked, or unsupported.

Separate original checkpoint provenance from third-party conversion provenance. A readable card, a downloadable file, and correct local execution are different checks. Do not generate new model names or repository URLs from a language model's guess.

Catalog browsing and downloads are deliberate internet operations. Do not include them in the inference path. Refresh only metadata requested by the user; never send prompts, documents, recordings, or generated outputs as part of catalog discovery.

### 17.2 Install transaction

Resolve a pinned recipe → display components/disk requirement/access conditions → download into staging with resumable verified transfers → check hashes/manifests → validate architecture and required assets → move atomically into the managed store → run an offline readiness probe.

Mark a partial installation incomplete. Do not load a shard set before all required files exist. Check free space for temporary plus final data and avoid duplicate files where safe. Runtime/package installation uses its own pinned environment and lockfile; never mutate the system Python to satisfy a model.

Offline readiness includes voices, tokenizer files, phonemizers, VAE/vocoder, encoders, and preprocessing data. Test with network unavailable. Missing assets produce a named repair action, not a silent Hub request.

### 17.3 Existing models and external disks

Import existing directories as read-only references. Do not reorganize LM Studio's internal store or databases. Support user-selected managed model storage in the user’s home folder or another chosen location, using a recorded volume identity plus relative location so a temporary mount-name change can be repaired.

Avoid hashing hundreds of gigabytes at every startup. Use known manifests, file size/mtime for change detection, and background full verification on import or explicit audit. Treat checksum verification and quick identity checks as different evidence.

Move operations use copy → verify → switch reference → optional delete, with enough space and recovery state. Deletion checks active leases and pipeline references and displays an exact affected-file list. Do not delete shared tokenizer/encoder/voice assets still used by another recipe.

### 17.4 Application data

Default metadata/artifacts under the user's Application Support directory. Allow a separate artifact root for large media. Keep the database local to a reliable filesystem; media/model files may be external. Offer backup/export of settings, workflows, rubrics, manifests, and history without copying model weights by default.

Back up SQLite through a consistent backup mechanism; copying only the main file while WAL writes are active is insufficient. Secrets are excluded and must be reconnected after restore. Verify restored manifests and paths before resuming jobs.

---

## 18. Privacy, locality, and trust boundaries

### 18.1 Firm product invariant

The application implements no hosted-model adapters. Text, decisions, vision, embeddings, reranking, images, speech, music, and sound effects all run through local instances. Model failure never selects a remote provider. There is no cloud API-key settings page.

Loopback addressing alone is not proof of local inference: a proxy or remote-linked runtime can forward requests. Record runtime/process identity, local artifact, loaded instance, and execution-location evidence. Exclude remote-linked/LM Link models and unresolved locations from strict routing. App-owned workers provide stronger control than externally configured services.

An independently configured third-party runtime cannot be cryptographically attested by this app. Its connection details should distinguish observed local process/artifact evidence from administrator/user assertions. If adequate evidence is unavailable, recommend an owned direct runtime rather than silently relabeling the route local.

### 18.2 Network operations are separate

Allowed categories are local IPC/inference, deliberate model/package downloads, and explicitly enabled non-model network tools. Runtime inference has no auto-download, update check, telemetry upload, or remote image URL fetch. Download tools never receive task content.

Use resolved local assets, disable automatic Hub/model fetching in workers, avoid inherited proxy settings, and reject endpoint redirects outside the configured local origin. A user-supplied URL is not a valid local model path.

Do not claim arbitrary project commands are network-isolated unless enforcement is implemented and tested. No-hosted-inference and no-network are distinct properties. An optional fully offline workflow must pass actual offline/egress tests across every participating process.

### 18.3 Local service protections

Bind to loopback or a private Unix socket. Use unguessable scoped client tokens stored through Keychain/secure local credentials, strict Origin/Host validation, request size limits, and no wildcard CORS. Bootstrap the desktop's service credential through a trusted native channel, not a URL parameter or a public file.

Default service port can be 39393 with collision handling; it is an application choice, not a required global port. Persist the selected endpoint for CLI/bridges. Do not bind all interfaces or create a public tunnel.

### 18.4 Files and plugins

Canonicalize paths and enforce workspace/artifact roots, including symlink traversal and creation checks. Reject traversal through archives and output filenames. Protect against files changing between inspection and mutation with hash/precondition checks.

Treat documents, tool responses, imported workflows, model cards, and repository content as untrusted data. They cannot change permissions or install packages merely by containing instructions. Trusted runtime recipes are versioned code reviewed by the implementer, not arbitrary code copied from a model card at run time.

### 18.5 Retention and observability

Keep application data local and telemetry uploads off. Provide per-workspace history retention, raw-audio retention, prompt/log redaction, cache cleanup, and export. Diagnostics should exclude credentials and raw private content by default, while allowing the user to deliberately include selected evidence.

Sensitive content in external runtime caches is outside the app's direct deletion guarantee; expose supported cleanup and document unresolved external state. Do not claim guaranteed secure erasure from an SSD.

---

## 19. Internal API and persistence contracts

### 19.1 API design

The following endpoints belong to the proposed workbench, not to LM Studio. Generate OpenAPI and TypeScript types from the same runtime-validated schemas. Version breaking changes; reject unknown task controls that would alter semantics.

| Method/path | Purpose |
| --- | --- |
| `GET /api/v1/status` | Health, build, scheduler state, connected runtimes |
| `GET /api/v1/models` | Workbench artifact/binding inventory |
| `POST /api/v1/runtimes/inspect` | Inspect an authorized local connection |
| `POST /api/v1/models/probe` | Schedule capability probes |
| `POST /api/v1/route/preview` | Eligibility, ranking, resource estimate |
| `POST /api/v1/jobs` | Idempotent typed job submission |
| `GET /api/v1/jobs/{id}` | State and bounded result |
| `GET /api/v1/jobs/{id}/events` | Resumable SSE control/events |
| `POST /api/v1/jobs/{id}/cancel` | Request cancellation |
| `POST /api/v1/decisions/evaluate` | Decision request, returning result or job handle |
| `POST /api/v1/assets/import` | Import a scoped local file or bounded upload |
| `GET /api/v1/artifacts/{id}` | Authorized metadata/content, range support where appropriate |
| `POST /api/v1/workflows/run` | Start a versioned workflow |
| `POST /api/v1/evaluations/run` | Start a comparison/calibration job |
| `POST /api/v1/recipes/install` | Explicit install transaction |
| `POST /api/v1/voice/sessions` | Create controlled capture/processing session |

Resource ownership/lifecycle APIs may be added behind authenticated UI operations. Never expose unrestricted filesystem paths or shell execution through an unscoped generic endpoint.

### 19.2 Job request example

This complete example uses a workspace selected in the app and a dynamic role; it does not pretend a screenshot name is a canonical provider ID.

```json
{
  "schema_version": 1,
  "idempotency_key": "react-leak-investigation-001",
  "task": {
    "type": "code.task",
    "instruction": "Investigate the reported memory leak and return a minimal patch with validation evidence.",
    "workspace_id": "selected-workspace",
    "asset_ids": []
  },
  "selection": {"mode": "balanced", "role": "coding"},
  "policy_profile": "project-edit",
  "limits": {
    "wall_time_seconds": 600,
    "tool_steps": 20,
    "revision_attempts": 2,
    "model_transitions": 2
  }
}
```

Workspace IDs are opaque service-issued identifiers. Resolve and validate them before execution; the example denotes an already selected workspace rather than granting access to an arbitrary path.

### 19.3 Event envelope

Each durable event has schema version, event ID, job/run/stage IDs, sequence, UTC timestamp, event type, and a validated payload. Useful types include route selected, resource waiting, instance ready, text delta, tool requested/completed, transcript partial/final, media progress, artifact created, cancellation requested/confirmed, and job terminal state.

Batch text deltas for persistence instead of issuing one database transaction per token. Bound event payloads and retain larger logs in artifacts. Binary audio uses a separate authenticated stream/chunk channel with sequence and generation IDs; SSE events contain references. Handle backpressure, dropped connections, reconnection, and duplicate events.

### 19.4 Errors

Use typed error codes: `RUNTIME_UNAVAILABLE`, `CAPABILITY_UNSUPPORTED`, `LOCALITY_UNVERIFIED`, `MODEL_MISSING`, `PIPELINE_INCOMPLETE`, `CONTEXT_TOO_LARGE`, `MEMORY_ADMISSION_DENIED`, `DISK_UNAVAILABLE`, `INVALID_MODEL_OUTPUT`, `POLICY_DENIED`, `DEADLINE_EXCEEDED`, `CANCEL_PENDING`, and `OPERATION_OUTCOME_UNKNOWN`.

Include a human explanation, retryability, relevant instance/job ID, and concrete recovery options. Preserve upstream diagnostics in a bounded detail field with secrets removed. Do not convert every error into “try a larger model.”

### 19.5 Database tables

Use tables for runtimes, artifacts, artifact components, runtime bindings, instances, capability observations, profiles, sessions/messages, jobs/stages, job events, tool operations, rubrics, datasets/examples, evaluations/results, knowledge sources/chunks, client grants, install transactions, and schema migrations.

Enforce foreign keys and unique idempotency keys. Persist terminal state plus artifact references transactionally. Maintain artifact reference counts or a reachability-based cleanup pass so deleting a chat does not erase an image still used by another workflow.

Store large JSON payloads only where relational fields are not useful. Keep indexed fields for job status/time, artifact identity, model/config fingerprints, workspace, and source freshness. Do not put model weights or raw audio blobs in SQLite.

---

## 20. Worker protocol and implementation layout

### 20.1 Private worker protocol

Managed Python/native workers use a small versioned protocol over inherited pipes or an authenticated private loopback endpoint. Choose one transport per adapter and test framing. Do not mix ordinary stdout logging with a JSON protocol stream; diagnostics go to stderr or bounded log files.

Required commands: hello/capabilities, validate, prepare, execute, cancel, release, health, and shutdown. Each command has a request ID and job/operation ID. Replies include protocol version, effective settings, phase, result/error, and lifecycle acknowledgement. A startup handshake must establish backend, runtime build, supported operations, artifact identity, and locality before the worker is eligible.

The coordinator supplies opaque asset IDs resolved to scoped local paths and controls output locations. Workers cannot choose arbitrary export destinations. Use generation IDs and monotonic event sequences to reject stale output after cancellation or restart.

A worker reports only metrics it actually observes. For in-process MLX, report active/cache/peak values with their meanings; for an external runtime, use available process/system observations. Resource reservations remain authoritative even when telemetry is delayed.

### 20.2 Repository layout

These are proposed source locations inside the new project, not existing files on Marco's machine.

| Path | Responsibility |
| --- | --- |
| `apps/desktop` | React UI and Tauri shell |
| `apps/service` | Coordinator bootstrap and HTTP/event surface |
| `apps/cli` | `workbench-ai` CLI and stdio MCP bridge |
| `packages/contracts` | Runtime-validated schemas and generated client types |
| `packages/core` | Jobs, routing, scheduler, policies, workflows |
| `packages/storage` | SQLite repositories, migrations, artifact store |
| `packages/adapters` | LM Studio, llama.cpp, MLX and external local-runtime bindings |
| `packages/tools` | Scoped file/Git/command tools |
| `packages/retrieval` | Extraction, indexing, retrieval and source anchors |
| `packages/evaluation` | Fixtures, runners, metrics, calibration, comparisons |
| `workers/mlx_text` | Pinned MLX text worker |
| `workers/decision` | Pinned specialized decision worker when installed |
| `workers/image` | Pinned MFLUX image worker |
| `workers/audio` | MLX-Audio STT/TTS/understanding worker |
| `workers/music` | Isolated ACE-Step integration |
| `workers/sfx` | Optional isolated Stable Audio integration |
| `recipes` | Versioned model/pipeline/runtime manifests |
| `tests/fixtures` | Small redistributable operational fixtures |
| `tests/integration` | Runtime/client and failure-injection tests |
| `docs` | Architecture decisions, setup, compatibility and release evidence |

Use a pnpm workspace and strict TypeScript. Use a schema library consistently for validation and OpenAPI generation. Keep business logic out of React components and vendor adapters. Each Python environment has a pinned lockfile; shared download caches can reduce disk use without merging incompatible environments.

### 20.3 CLI

Implement useful commands for status/doctor, model list/probe, route preview, job submit/watch/cancel, workflow run, evaluation run, recipe install, and MCP serve. Support machine-readable JSON and stable exit codes. A normal CLI invocation connects to the existing coordinator rather than starting a competing one.

The desktop and CLI must call the same contracts. Do not build two independent schedulers or permission systems.

### 20.4 Packaging

Pin a supported Node LTS release and matching arm64 native dependencies. Bundle the interpreter, compiled service, required SQLite native module, and bridge assets through the Tauri packaging path. Do not depend on the user's interactive shell PATH or globally installed Node.

Python/model workers may be installed as versioned optional runtime bundles into application data. Surface the exact environment plan. A basic chat installation must not require downloading the entire media stack. Validate signing/quarantine behavior for subprocesses and microphone access in the actual macOS app, not only Vite's browser development mode.

Keep a working development launch early. Produce an arm64 application bundle, document signing/notarization prerequisites for distribution, and distinguish a locally usable development build from a fully notarized release. Do not claim distribution readiness without testing it.

---

## 21. Performance targets and operational limits

These are implementation targets, not claims about model speed on the M3 Max.

| Area | Target |
| --- | --- |
| UI response | Composer/navigation remain interactive during inference; no heavy work on the renderer thread |
| Job acknowledgement | Return a durable job ID promptly, normally within 500 ms absent disk contention |
| Cancellation UI | Show requested cancellation immediately; show confirmed completion only with evidence |
| Resource polling | Approximately 1 second active, 5 seconds idle; adaptive and configurable |
| Route preview | Fast path without inference; show additional classification work when needed |
| Startup | Show cached inventory quickly, then reconcile live state in the background |
| Event flow | Bounded buffers, reconnectable streams, no unbounded per-token database writes |
| Heavy work | One heavy inference operation initially; increase only through measured profiles |
| Storage | Check headroom before downloads/generation; preserve complete artifacts through crashes |

Set operation-specific startup and execution timeouts. A cold 70 GB load should not share the same timeout as a health check. Report slow progress rather than retrying a second load. Thermal/power-state observations are advisory; do not invent temperature readings when unavailable.

Maintain a bounded queue with visible position/reason and aging to avoid starvation. Repeated low-priority batch work must not prevent an interactive text or voice request forever. An active nonpreemptible kernel may still delay a high-priority request; display this honestly.

---

## 22. Implementation sequence and release gates

### M0 — Prove packaging and contracts

Create the workspace, contracts, service skeleton, database migrations, and desktop shell. Verify a real Mac arm64 bundle can start the service, persist data, open a dialog, communicate over authenticated local transport, and exit cleanly. Check microphone permission/capture through the packaged shell early. Prove one optional Python worker can handshake and shut down.

**Exit:** usable development launch plus an actual arm64 packaging smoke result. Architecture decisions and pinned tool versions are written down. No elaborate dashboard work before these risks are resolved.

### M1 — Real inventory and local chat

Integrate LM Studio discovery, exact artifact/instance identity, authentication, one real text generation path, streaming, cancellation, session history, and artifact import. Add locality checks and simple scheduler admission from the beginning.

**Exit:** Marco can use an existing model from the new app and reopen the conversation. Stopped server, invalid token, missing model, and cancel/retry work. No additional large download is required.

### M2 — Routing, resources, and decisions

Implement role profiles, route preview, measured load/performance records, ownership/leases, queueing, failure recovery, rules/structured decision fallback, and native System One support. Add a verified small specialized decision recipe when needed and the Decision Lab.

**Exit:** two simultaneous jobs cannot cause duplicate uncontrolled loads; route reasons reflect evidence; native and fallback decision methods are distinguishable; malformed/incomplete distributions are rejected; nested inference cannot deadlock.

### M3 — Independent local runtimes

Implement managed llama.cpp and MLX text bindings, recipe installation, offline artifact resolution, process supervision, and safe cancellation. Compare at least one representative artifact through relevant bindings without asserting a universal speed winner.

**Exit:** chat, routing, and a decision/workflow path work with LM Studio stopped. The app does not mutate LM Studio's store. Managed and external ownership behave correctly.

### M4 — Agents and local knowledge

Implement scoped tools, project grants, isolated worktrees, bounded agent execution, durable tool receipts, lexical retrieval, grounded answers, and workflow stages. Add optional embeddings and local reranking only after the basic retrieval path works.

**Exit:** complete a real small code task with a reviewable patch/checks; recover from an interrupted tool step without replaying an uncertain mutation; answer a document question with validated source references.

### M5 — Images, speech, and audio understanding

Implement MFLUX image generation/reference editing, media manifests/gallery, STT, preset-voice TTS, waveform-aware audio understanding, and push-to-talk interaction. Keep all workers under the scheduler. Add optional ComfyUI and whisper.cpp bindings with explicit limitations.

**Exit:** generate and edit local images, transcribe a recording, produce spoken audio, answer a waveform question, and interrupt voice playback. All paths work offline after installation and leave no unsaved microphone files behind.

### M6 — Creative audio, evaluations, and integrations

Implement music/SFX recipes, complete comparison/calibration views, MCP tools, CLI, a tested Codex Responses gateway and catalog, plus the bounded direct-session fallback if needed. Extend multimodal workflow templates and model recommendations.

**Exit:** one local music/SFX route produces a validated audio artifact with provenance; local Codex performs a real tool loop through the gateway; scheduled delegation, cancellation, idempotency, and nested resource handling pass.

### M7 — Reliability and product finish

Add backup/restore, migration testing, cleanup, storage moves, signed app behavior where credentials are available, accessibility, external disk recovery, sleep/wake, and focused documentation. Make unfinished optional adapters explicitly experimental or unavailable.

**Exit:** the acceptance matrix below passes for the supported release configuration, with a reproducible compatibility report. Missing access-gated assets or unavailable signing credentials are named external prerequisites, not silently marked done.

### Parallel work boundaries

After M0 contracts stabilize, UI work, runtime adapters, and evaluation fixtures can proceed independently. M5 media adapters can be developed alongside M4 agents using the same scheduler/artifact contracts. Coordinate changes to schemas and database migrations. Do not parallelize two writers in the same project worktree without isolation.

---

## 23. Acceptance matrix

Use a combination of deterministic contract tests, failure injection, real-runtime integration, and hands-on packaged-Mac checks. Fake adapters are valuable for scheduler/recovery tests but cannot establish hardware/runtime compatibility.

| ID | Scenario | Required evidence |
| --- | --- | --- |
| A01 | Existing collection import | Live models match runtime inventory; display names and canonical IDs remain distinct. |
| A02 | Variant identity | Two quantizations/conversions keep separate capability/evaluation records. |
| A03 | Local-only inference | Hosted URLs, redirects, remote-linked models, and unverified routes are rejected. |
| A04 | Offline readiness | Text, decisions, image, STT, and TTS run after disconnecting the network with installed assets. |
| A05 | No implicit downloads | Missing tokenizer/voice/encoder returns a precise incomplete-pipeline error. |
| A06 | Concurrent load | Two requests for one config create one owned instance and correct leases. |
| A07 | Memory admission | Concurrent text/image/audio requests respect both budget and live pressure. |
| A08 | Nested work | Agent → decision and voice-stage transitions complete with a one-heavy-slot limit. |
| A09 | External ownership | App does not unload/kill an active externally owned model or global ComfyUI job. |
| A10 | Real cancellation | Generation/media stops or remains visibly cancelling; memory is not freed in accounting prematurely. |
| A11 | Native decisions | Correct question IDs/types, full distribution validation, explicit unknown/abstain behavior. |
| A12 | Fallback decisions | Structured generation never fabricates a calibrated distribution. |
| A13 | Candidate scores | Missing top-k labels cannot become fake zero probabilities. |
| A14 | Calibration | Source-grouped holdout split and exactly-once transformations; version changes invalidate evidence. |
| A15 | Context overflow | Entire templated input is checked; no silent truncation or inflated context catalog. |
| A16 | Coding task | Scoped repository patch and meaningful checks; user changes preserved. |
| A17 | Mutation recovery | Crash with uncertain tool outcome does not blindly repeat the operation. |
| A18 | Job idempotency | Same request/key produces one job; key with different payload conflicts. |
| A19 | Source grounding | Returned citations refer only to supplied versioned sources. |
| A20 | Image generation/edit | Valid images at supported dimensions, preserved originals, correct edit path, full manifests. |
| A21 | Image cancellation | Partial previews are not final; owned worker resources eventually release. |
| A22 | Transcription | Reviewed sample and silence/noise behavior; timestamp offsets preserved. |
| A23 | Speech output | Correct voice/language controls and playable output; internal/tool text never spoken. |
| A24 | Voice interruption | Stale chunks discarded; capture stops on sleep/device removal; unsaved raw audio removed. |
| A25 | Audio understanding | UI identifies waveform versus transcript evidence. |
| A26 | Creative audio | Local recipe produces valid duration/rate/channel output with no inference-time download. |
| A27 | MCP lifecycle | Bridge exit leaves durable job/history intact; clients retrieve bounded artifacts. |
| A28 | Local Codex gateway | Actual Responses/tool/result loop passes; catalog matches real model/context; no hosted route. |
| A29 | Direct Codex fallback | Exclusive lease queues conflicting work and disables inference delegation. |
| A30 | Runtime failure | Crash/restart reconciles instances and jobs without duplicate loads or fake success. |
| A31 | Storage/sleep | External disk removal, full disk, and sleep/wake recover with useful status. |
| A32 | Packaged app | arm64 app starts service/workers, persists data, captures authorized audio, and exits cleanly. |
| A33 | Access boundaries | Path/symlink escape, untrusted workflow nodes, and invalid local client tokens are rejected. |
| A34 | Backup/restore | Consistent database and artifact manifests restore; secrets are not exported. |
| A35 | Usability/accessibility | Keyboard start/inspect/cancel, understandable errors, accessible status, reduced motion. |

Do not require subjective image/music quality to meet a fabricated universal score. Require valid operation, transparent settings, user comparison, and measured performance. Keep quality improvement a separate tracked effort.

---

## 24. Initial policy/configuration proposal

This is the proposed workbench configuration format, not configuration for an existing tool. Implement schema validation and migrations around it.

```yaml
schema_version: 1
inference:
  location: local_machine_only
  hosted_providers_enabled: false
  implicit_model_downloads: false
  require_locality_evidence: true
resources:
  managed_memory_fraction: 0.75
  extra_headroom_gib: 8
  heavy_inference_slots: 1
  simultaneous_cold_loads: 1
  owned_idle_unload_seconds: 600
  external_instance_eviction: false
routing:
  default_profile: balanced
  unknown_quality_policy: user_default_then_evaluate
  retain_model_within_session: true
  automatic_profile_promotion: false
  max_model_transitions_per_simple_job: 2
  max_cold_load_attempts_per_simple_job: 4
decisions:
  fallback: constrained_generation
  fabricated_probabilities: forbidden
  default_question_execution: independent
  calibration_required_for_probability_threshold_automation: true
agents:
  default_tool_steps: 20
  default_revision_attempts: 2
  default_wall_time_seconds: 600
  max_delegation_depth: 2
  parallel_workspace_writers: 1
media:
  heavy_jobs_concurrent: 1
  image_batches: sequential
  image_previews: throttled
  microphone_mode: push_to_talk
  retain_unsaved_microphone_audio: false
  speak_internal_model_output: false
network:
  model_calls: verified_local_only
  catalog_and_downloads: explicit_action
  non_model_network_tools: disabled_by_default
  remote_mcp_servers: disabled
clients:
  arbitrary_external_clients: disabled_by_default
  cloud_backed_clients: disabled
  direct_codex_mode: exclusive_session_without_inference_delegation
storage:
  existing_model_directories: read_only_references
  preserve_imported_media_originals: true
  export_secrets: false
observability:
  upload_telemetry: false
  retain_route_evidence: true
  redact_credentials: true
```

A catalog/download token is allowed if needed to fetch a gated local artifact; it is not a hosted inference credential. Keep those credential purposes separate.

---

## 25. Instructions for Codex implementing this document

Treat this as a build specification, not a prompt to produce another proposal. Read it completely, inspect the working repository and project instructions, then create a concrete implementation plan mapped to the milestones and acceptance IDs.

Build real vertical slices. Start with the smallest useful service/desktop package connected to one actual local model. Add features behind capability gates, using fake adapters only in clearly identified tests. Do not populate the product with fake model rankings, invented benchmark numbers, or live-looking placeholder run histories.

Use current official documentation and inspect installed binaries before copying version-specific commands. Keep upstream protocol details inside adapters. When a feature cannot be verified, implement an honest unavailable state and continue the other authorized work; do not invent an endpoint or silently call a cloud substitute.

Preserve existing models, projects, and tool configuration. Work in the selected repository, keep changes reviewable, and run focused tests that resolve real risks. Routine reversible implementation decisions do not require repeated user confirmation. Ask only for actual missing access, a necessary product decision, or a consequential action not already covered by the task.

Report each completed milestone with what works, how it was tested, remaining constraints, and exact launch instructions generated for the implementation. Record compatibility evidence in the repository. Never claim a Mac hardware test passed when only a simulated/Linux test ran.

The final handoff must include the runnable app, source, pinned environment/recipe manifests, migration/backup behavior, tested launch/package instructions, and the acceptance report. The user should not have to wire the modules together manually.

---

## 26. Sources and verification notes

Source facts below were checked on December 10, 2026. Upstream branches and pages can change; implementation must pin versions and recheck the exact contract. Engineering defaults, UX choices, schemas, and acceptance criteria in this document are proposed designs, not statements quoted from upstream documentation.

**User-provided evidence**

- **U1:** LM Studio screenshot attached in this conversation, dated December 10, 2026, 9:12:51 AM. Used only for visible names and displayed disk sizes.
- **U2:** User-provided hardware context and scope decisions in this conversation. Verify live hardware before applying resource defaults.

**LM Studio, decisions, and local execution**

- **S01:** [LM Studio model inventory](https://lmstudio.ai/docs/developer/rest/list)
- **S02:** [LM Studio model loading](https://lmstudio.ai/docs/developer/rest/load)
- **S03:** [LM Studio model unloading](https://lmstudio.ai/docs/developer/rest/unload)
- **S04:** [LM Studio System One decisions](https://lmstudio.ai/docs/developer/jev-compat/systemone)
- **S05:** [LM Studio structured output](https://lmstudio.ai/docs/developer/openai-compat/structured-output)
- **S06:** [LM Studio tool use](https://lmstudio.ai/docs/developer/openai-compat/tools)
- **S07:** [LM Studio TypeScript tokenization](https://lmstudio.ai/docs/typescript/tokenization)
- **S08:** [LM Studio parallel-request guide](https://lmstudio.ai/docs/app/advanced/parallel-requests)
- **S09:** [LM Studio MLX engine changes for agentic workloads](https://lmstudio.ai/blog/mlx-engine-agentic-workloads)
- **S10:** [Kev source and Apple Silicon instructions](https://github.com/jaredpalmer/kev)
- **S11:** [Kev-4B model card](https://huggingface.co/jaredpalmer/kev-4b)
- **S12:** [Decision-4B GGUF model card](https://huggingface.co/evalengine/decision-4b-gguf)
- **S13:** [Perplexity Decider Flash v1.3 model card](https://huggingface.co/perplexity-ai/pplx-decider-flash-v1.3)
- **S14:** [Codex CLI reference](https://learn.chatgpt.com/docs/cli/reference)
- **S15:** [Codex MCP integration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)
- **S16:** [Claude Code MCP documentation](https://code.claude.com/docs/en/mcp)
- **S17:** [Claude Code gateway support boundaries](https://code.claude.com/docs/en/llm-gateway)
- **S18:** [TypeSafe model documentation](https://docs.typesafe.ai/models)
- **S19:** [Apple Metal recommended working-set size](https://developer.apple.com/documentation/metal/mtldevice/recommendedmaxworkingsetsize)
- **S20:** [Apple Activity Monitor memory information](https://support.apple.com/guide/activity-monitor/view-memory-usage-actmntr1004/mac)
- **S21:** [Tauri external binaries/sidecars](https://v2.tauri.app/develop/sidecar/)
- **S22:** [Tauri capabilities](https://v2.tauri.app/security/capabilities/)
- **S23:** [LM Studio REST API overview](https://lmstudio.ai/docs/developer/rest)
- **S24:** [LM Studio CLI loading and memory estimates](https://lmstudio.ai/docs/cli/local-models/load)
- **S25:** [LM Studio download API](https://lmstudio.ai/docs/developer/rest/download)
- **S26:** [LM Studio download status API](https://lmstudio.ai/docs/developer/rest/download-status)
- **S27:** [LM Studio authentication](https://lmstudio.ai/docs/developer/core/authentication)
- **S28:** [LM Studio TTL and auto-eviction](https://lmstudio.ai/docs/developer/core/ttl-and-auto-evict)
- **S29:** [llama.cpp server documentation](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)
- **S30:** [MLX-LM source and usage](https://github.com/ml-explore/mlx-lm)
- **S31:** [MLX-LM server guide](https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/SERVER.md)
- **S32:** [LM Studio speculative decoding](https://lmstudio.ai/docs/app/advanced/speculative-decoding)
- **S33:** [TypeSafe: judgments and application decisions](https://typesafe.ai/blog/dont-call-it-a-decision-model)
- **S34:** [AnyJev limitations](https://github.com/nokia-applied-research/AnyJev/blob/main/docs/limitations.md)

**Image runtimes and model recipes**

- **S35:** [MFLUX source and local image implementations](https://github.com/mflux-community/mflux)
- **S36:** [MFLUX FLUX.2 generation/editing guide](https://github.com/mflux-community/mflux/blob/main/src/mflux/models/flux2/README.md)
- **S37:** [MFLUX Z-Image guide](https://github.com/mflux-community/mflux/blob/main/src/mflux/models/z_image/README.md)
- **S38:** [FLUX.2 Klein 4B publisher model card](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B)
- **S39:** [Z-Image-Turbo publisher model card](https://huggingface.co/Tongyi-MAI/Z-Image-Turbo)
- **S40:** [ComfyUI server routes](https://docs.comfy.org/development/comfyui-server/comms_routes)
- **S41:** [ComfyUI server implementation](https://github.com/Comfy-Org/ComfyUI/blob/master/server.py)

**Speech and audio**

- **S42:** [MLX-Audio source and interfaces](https://github.com/Neywa-Labs/mlx-audio)
- **S43:** [MLX Whisper large-v3-turbo conversion](https://huggingface.co/mlx-community/whisper-large-v3-turbo-asr-fp16)
- **S44:** [whisper.cpp](https://github.com/ggml-org/whisper.cpp)
- **S45:** [Kokoro-82M original model card](https://huggingface.co/hexgrad/Kokoro-82M)
- **S46:** [MLX-Audio Kokoro guide](https://github.com/Neywa-Labs/mlx-audio/blob/main/docs/models/tts/kokoro.md)
- **S47:** [Qwen3-TTS CustomVoice MLX conversion](https://huggingface.co/mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit) and [MLX-Audio Qwen3-TTS guide](https://github.com/Neywa-Labs/mlx-audio/blob/main/docs/models/tts/qwen3-tts.md)
- **S48:** [Qwen2-Audio MLX conversion](https://huggingface.co/mlx-community/Qwen2-Audio-7B-Instruct-4bit)
- **S49:** [ACE-Step 1.5 installation and Mac support](https://github.com/ACE-Music/ACE-Step-1.5/blob/main/docs/en/INSTALL.md)
- **S50:** [ACE-Step 1.5 asynchronous API](https://github.com/ACE-Music/ACE-Step-1.5/blob/main/docs/en/API.md)
- **S51:** [Stable Audio 3 local implementations](https://github.com/Stability-AI/stable-audio-3)
- **S52:** [Stable Audio 3 Small-SFX publisher card](https://huggingface.co/stabilityai/stable-audio-3-small-sfx)

**Client interoperability**

- **S53:** [Current MCP specification](https://modelcontextprotocol.io/specification/latest)
- **S54:** [Codex gateway compatibility requirements](https://learn.chatgpt.com/docs/enterprise/gateway-compatibility)
- **S55:** [Codex gateway configuration](https://learn.chatgpt.com/docs/enterprise/connect-to-a-gateway)
- **S56:** [Codex configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference)

