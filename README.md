# Local AI Workbench

A macOS arm64 workspace for local chat, decisions, repository tasks, images and audio. A Tauri desktop window talks to one authenticated coordinator. The coordinator shares the same job queue, history, memory budget and artifact store across the desktop, CLI and local clients.

Open **User guide** in the desktop sidebar or press **⌘K** and search for **manual**. The bundled guide covers LM Studio and standalone engines, coding and agent workflows, images, audio, decisions, and library recovery. Search by task or model, or use **Help for this screen** to consult a recipe while keeping the current form open.

## Open on this Mac

Open [Local AI Workbench](<build/Local AI Workbench.app>) on MARCO-4TB. Choose **Media → Create image** or **Edit image**. Auto selects FLUX 3 Image Klein distilled in Draw Things when the installed binding is available. Select an explicit recipe to use another engine. The captured image and edit are in [examples](build/examples). For the original Draw Things canvas, open [Draw Things](<build/runtimes/draw-things/Draw Things.app>). Its external model folder is already configured.

The registration for this Mac points to physical files on the external drive. Keep that drive connected. macOS can ask for removable-volume access at first launch and microphone access on the first recording. To transcribe, hold **Media → Transcribe → Hold to talk**, speak and release. Review the draft before using it. Use **Connections** to inspect runtimes or register replacement paths.

A session preserves completed turns and attachments. Open a turn to branch or read its committed text aloud. In **Knowledge**, add a specific project folder and optionally grant an exact check command. A coding task uses an isolated Git worktree, returns a patch and records effects. Review and apply the patch yourself to your working branch. Approved checks run project code under the current user account.

## Rebuild

Use macOS on Apple silicon, Xcode Command Line Tools, Node 22.23.4, pnpm 11.2.2 and the pinned Rust toolchain. From this directory run the following.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm desktop
```

The packaged lifecycle check runs in a temporary profile with `python3 tests/packaged_lifecycle.py "build/Local AI Workbench.app"`. It exercises drive rediscovery and sleep/wake admission.

The bundle appears in `apps/desktop/src-tauri/target/release/bundle/macos/`. The copy under `build/` has a local ad-hoc signature. For local development, `pnpm dev` opens the service on a random loopback port and serves the Vite build. The browser’s session token comes from the development profile's private `connection.json`. The native app handles authentication automatically. Set `WB_DATA_DIR` to a separate directory for development.

## Install local runtimes and models

The packaged app includes Node, the coordinator, the SQLite native module, workers and recipe manifests. LM Studio is optional. Direct GGUF requires a supported local llama-server. Add a specific GGUF or MLX model directory in **Settings**. Installed macOS voices provide speech synthesis. Local faster-whisper models require a complete CTranslate2 snapshot and the transcription environment.

Optional Python workers use separate Python 3.11 environments. Install only the families needed.

```sh
sh scripts/worker-env.sh mlx_text
sh scripts/worker-env.sh transcribe
sh scripts/worker-env.sh image
sh scripts/worker-env.sh audio
```

For the optional ACE-Step adapter, use `sh scripts/worker-env.sh acestep` and supply the complete local pipeline. Environment locks are in [environments](environments). **Connections → Install recipe** registers a complete local directory. The explicit catalog installer checks publisher revisions and component hashes. Downloading and inference are separate actions.

For Draw Things, install the [official desktop release](https://drawthings.ai/downloads/) and the native CLI identified by [the pinned manifest](recipes/draw-things.json). The model, encoder and VAE total 10,483,296,256 bytes. In Draw Things, set the external model folder in the model manager, then select **FLUX.3 [klein] 5.6B**. In Workbench, **Connections → Draw Things** accepts the CLI file and the same model folder. Registration streams and verifies the three checksums. Runtime invocations specify offline mode, disable missing-component downloads and use local reference files.

Use 16 steps, guidance 1 and shift 16 for the installed distilled checkpoint. Workbench writes the submitted caption, actual caption, seed, dimensions, steps, runtime fingerprint and reference hashes into each output manifest. The [publisher model card and license](https://huggingface.co/black-forest-labs/flux-3-image-klein) cover the weights.

To re-register the pipelines in the included external library against an open app, run `node scripts/register-installed.mjs`. Optional arguments are additional local model directories. The script verifies existing files and never downloads them.

## Storage and recovery

The default data directory is `~/Library/Application Support/Local AI Workbench`. SQLite uses WAL and an exclusive coordinator lock. Images and audio use immutable SHA-256 files. Unexpected shutdown interrupts unfinished runs. The scheduler retains uncertain external reservations until it can reconcile them. A mutating tool receipt records preconditions and outcome. Inspect the receipt and worktree before retrying an interrupted edit.

Use **Settings → Backup** and choose a parent folder. The backup contains the database, immutable artifacts, checksums and repository mutation receipts. Worker environments, model weights, repository worktrees and Keychain credentials live separately. Keep backups on a trusted volume because they contain conversation and artifact content. The restored profile references the same external source paths.

```sh
node dist/cli.cjs backup "/path/to/new-backup"
node dist/cli.cjs restore "/path/to/backup" "/path/to/new-restored-library"
```

To move the active library, quit the app, unset `WB_DATA_DIR`, then run `node dist/cli.cjs storage move "/path/to/new-library"`. The command takes the coordinator lock, creates and verifies a snapshot, then switches the desktop pointer. The original library remains available for recovery. If the destination goes offline, reconnect it before opening the app. An explicit `WB_DATA_DIR` can open an independent restored library.

**Settings → Storage and privacy** manages expired history, temporary worker directories and local diagnostics. History retention defaults to unlimited. Raw microphone captures are temporary. User-saved media and branch references have independent lifetimes.

See the [local client contract](docs/client-contract.md) and [compatibility and acceptance report](docs/compatibility.md).
