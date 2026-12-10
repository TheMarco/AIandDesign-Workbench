# Codex kickoff: Local AI Workbench

Use this prompt with the accompanying `local_ai_workbench_design.md` in the project. The design document is the complete product and engineering specification; this file directs implementation.

---

Build the Local AI Workbench described in `local_ai_workbench_design.md`. Read the entire document before making architectural changes. Treat this as an implementation request, not a request for another design proposal.

## What I want

A polished Mac application that makes my local AI collection useful as one coordinated system. It should discover installed models, decide which models or pipelines suit a task, run agents and decision workflows, manage memory and context, and explain its choices. It must also support image generation/editing, image understanding, transcription, speech synthesis, audio understanding, and compatible local music/sound-effect generation.

Target Apple silicon Macs and discover the installed RAM, architecture and runtimes during setup. The original reference system was an M3 Max MacBook Pro with 128 GB unified memory.

LM Studio is useful and should be supported. The product must also work without it through direct local runtimes where appropriate.

**All inference must be local to my laptop. Do not implement hosted model calls, cloud fallback, remote-linked inference, cloud API-key settings, or hosted media generation.** Explicit downloads of local model/runtime assets are a separate operation. Do not download missing assets during inference.

## Architecture to implement

Use the specification's selected architecture: React/TypeScript/Vite, Tauri 2, one local TypeScript coordinator, SQLite plus an artifact store, and adapter-driven local runtimes. Keep Python/native dependencies in optional pinned workers for MLX text, decisions, images, speech/audio, music, and SFX. Do not turn this into a collection of permanently running infrastructure services.

The exact dependency versions should come from compatibility checks and lockfiles. Complete the arm64 packaging/native-dependency spike early. Use the installed environment's official documentation and actual CLI help for version-sensitive integration details.

## Start by doing the work

1. Inspect the repository, project instructions, installed development tools, and any existing implementation. Preserve existing work.
2. Read the specification completely, including the sources, runtime caveats, scheduler rules, milestones, and acceptance matrix.
3. Create a concise implementation plan mapped to M0–M7 and A01–A35. Record it in the repository and keep it updated.
4. Implement M0 and the first real vertical slice: packaged service/UI communication, persisted state, discovery of an actual local model, streamed chat, cancellation, and session history.
5. Continue through the milestones in dependency order. Keep the app usable at each stage and run focused checks as features become real.

Do not stop after scaffolding, a mock dashboard, or an architectural summary. Continue implementing what the environment and authorization allow. When hardware, credentials, an access-gated download, or a real product decision blocks a particular check, record the precise blocker and continue unrelated work. Never mark an unperformed Mac test passed.

## Rules that must survive implementation

- Every workbench-managed inference workload is admitted by one scheduler, including decisions, embeddings, image/audio work, evaluations, and gateway traffic.
- Separate logical job lifetime, resident-model accounting, and active-inference slots. A parent must release/transfer its execution slot before waiting for a child that needs it.
- Include running jobs' reserved future growth, not just model weights and pending loads. Transfer bytes between observed and reserved accounting without double counting.
- Handle external runtime activity honestly. An instance the workbench created in a shared LM Studio server may be used by another client. Do not assume globally idle or exclusive use.
- Do not unload or kill external jobs. Keep unknown cancellation outcomes accounted for until reconciled.
- Keep families, exact artifacts, runtime bindings, and loaded instances distinct. Resolve canonical provider IDs from live inventory.
- Model ranking must use observed task performance and explicit preferences. Do not hardcode earlier conversational rankings or invent benchmark data.
- Native decisions, candidate scoring, constrained generation, and rules are different execution methods. Generated confidence is not a calibrated probability.
- Never zero-fill option labels missing from top-k logits and call that a complete distribution. Validate decision outputs and preserve calibration provenance.
- Keep canonical conversations and versioned artifact lineage. Do not silently truncate inputs or exaggerate practical context size.
- Media pipelines include their encoders, tokenizers, VAE/vocoder, voices, and other components. Verify offline readiness for the complete pipeline.
- TTS speaks only committed user-facing content after tool/reasoning parsing. Never speak tool arguments or internal tokens. Unsaved microphone audio remains ephemeral.
- All job submission is idempotent. Uncertain mutating tool outcomes are reconciled, not blindly replayed after a crash.
- Local Codex through the gateway requires real Responses/tool-loop compatibility and accurate client model metadata. The direct LM Studio fallback uses exclusive resources and disables inference delegation to avoid deadlock.
- A cloud-backed client receiving local results is not an end-to-end local workflow. Do not enable that integration under the strict-local requirement.

## Product quality

Build task-oriented interfaces for chat, decisions, media, workflows, model management, runs, and evaluations. Advanced details belong in drawers. Show useful states such as loading, waiting for memory, transcribing, denoising, and cancelling.

Implement working controls and truthful empty/error states. Sample data is permitted only in clearly marked fixtures or tests. Do not display fake performance, fake running jobs, or unsupported capabilities as real.

The application should explain why it chose a model, identify alternatives, and let me override preferences without bypassing capability/resource constraints. The default setup should reuse my existing models and should not require downloading the entire catalog.

## Validation and handoff

Use deterministic tests for policies, scheduling, idempotency, and recovery; real runtime tests for model and client compatibility; and actual packaged-Mac checks for lifecycle, audio capture, and native dependencies. Follow the acceptance matrix. Keep a compatibility report identifying exact models, runtime versions, settings, tests, and unresolved limitations.

At each meaningful milestone, report what changed, what works, how it was tested, and what remains. Ask only when a genuinely missing decision/access or an action outside existing authorization prevents progress; do not repeatedly ask permission for normal reversible implementation work.

At completion, provide the runnable application, source, pinned environments/recipes, launch and packaging instructions, backup/migration behavior, and acceptance results. Finish the integration so I do not have to connect the modules manually.
