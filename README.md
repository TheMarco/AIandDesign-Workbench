# Local AI Workbench

A macOS arm64 workspace for local chat, decisions, repository tasks, images and audio. A Tauri desktop window talks to one authenticated coordinator. The coordinator shares the same job queue, history, memory budget and artifact store across the desktop, CLI and local clients.

Open **User guide** in the desktop sidebar or press **⌘K** and search for **manual**. The bundled guide covers LM Studio and standalone engines, coding and agent workflows, images, audio, decisions, and library recovery. Search by task or model, or use **Help for this screen** to consult a recipe while keeping the current form open.

## Install from source on an Apple silicon Mac

You can try Workbench with the Mac's built-in voice before downloading a model. The source installer builds a private copy of the app in your home Applications folder. You can keep the checkout and all your models on the internal disk.

1. Open **Apple menu → About This Mac**. Look for an Apple M-series chip. For the Homebrew setup below, use macOS 15 or newer. The app bundle targets macOS 13 or newer.
2. Open **Terminal** and run `xcode-select --install`. Finish the macOS installation dialog before continuing. If Terminal says the tools are already installed, continue.
3. Install [Homebrew](https://brew.sh/) if you don’t have it. Follow its “Next steps” in Terminal. The installer uses it for missing build tools. Allow several GB of free disk space for the checkout, dependencies and local build. Model storage is additional.
4. In Terminal, run the following commands. The first build downloads pinned dependencies and compiles the desktop app. Keep Terminal open until it prints the installed path.

```sh
git clone https://github.com/TheMarco/AIandDesign-Workbench.git
cd AIandDesign-Workbench
bash scripts/setup-mac.sh
open "$HOME/Applications/Local AI Workbench.app"
```

If you used **Code → Download ZIP**, unzip it, type `cd ` in Terminal, drag the extracted folder into the window, and press Return. Then run the last two commands above. To inspect missing prerequisites, run `bash scripts/setup-mac.sh --check`. For a build that stays inside your checkout, run `bash scripts/setup-mac.sh --build-only`. The installer pins Node, pnpm and Rust and checks that the SQLite native module loads.

**First result.** Open **Media → Speak**, enter a sentence, leave **Voice** blank and click **Synthesize**. Play the WAV in Media. **Workbench → Set up Workbench** shows your installed memory, currently available memory, model budget and download folder. You can reopen it after dismissal. Open **User guide** for the longer walkthroughs.

## Choose how to run chat

| If you want to… | What to do |
| --- | --- |
| Use LM Studio, including models you already downloaded | Open [LM Studio](https://lmstudio.ai/). In **Discover**, choose an Instruct GGUF sized for your Mac and download one quantization. Qwen2.5 1.5B Instruct Q4_K_M is a small starting point. Load it, open **Developer**, and start the local server on port **1234**. In Workbench click **Connections → Inspect runtimes**. Its **Models** entry should list **LM Studio** and **chat**. If the server uses authentication, configure the token under **Connections → LM Studio token**. [Model downloads](https://lmstudio.ai/docs/app/basics/download-model) · [Server setup](https://lmstudio.ai/docs/developer/core/server) |
| Run chat directly on the Mac | In Terminal run `brew install llama.cpp`. In Workbench open **Models → Catalog → Qwen2.5 1.5B Instruct · starter chat → Download…**. Review the size and destination, then click **Start download**. Under **Downloads**, click **Use as GGUF** when complete. This uses the standalone llama.cpp server. [llama.cpp Homebrew package](https://formulae.brew.sh/formula/llama.cpp) |
| Bring an existing GGUF or MLX text model | For GGUF install llama.cpp. For MLX install the **mlx_text** worker described below. In **Settings → Model roots**, add the specific folder containing the complete model, save, and use **Models → Refresh inventory**. Leave LM Studio-managed files where LM Studio put them. |

**Check your first reply.** In **Workbench → New chat**, choose **Chat**, enter **What is two plus three? Reply with the number only.** Under **Model & routing**, pin your model, click **Preview route**, then **Submit**. The result in **Runs** identifies the model. A small chat model is a convenient first test. Coding, vision and tool use need a model with the corresponding capabilities.

## Choose models for images and audio

Install only the families you plan to use. For Python recipes, run `brew install uv` once. From your checkout run `sh scripts/worker-env.sh FAMILY`, replacing `FAMILY` with the worker below. This creates a separate locked Python 3.11 environment. Then open **Models → Catalog**, review the fit and license, download the matching model, and click **Use recipe** under **Downloads**. If you installed the worker after opening Models, click **Refresh catalog**. For a compatible pipeline already on disk use **Connections → Install recipe → Register folder**.

| Task | Model or engine | Approximate download | Worker |
| --- | --- | ---: | --- |
| Speak a sentence | macOS system voice | Included with macOS | Built in |
| Chat without LM Studio | Qwen2.5 1.5B Instruct Q4_K_M | 1.12 GB | llama.cpp |
| Create and edit images | FLUX.2 Klein 4B | 15.98 GB | `image` |
| Transcribe speech | MLX Whisper large-v3-turbo | 1.62 GB | `audio` |
| Answer a question about a recording | Qwen2-Audio 7B 4-bit | 6.57 GB | `audio` |
| Generate music or sound effects | Stable Audio 3 Small MLX, separate music and SFX downloads | 3.49 GB each | `audio` |

Other catalog entries list their supported operations. Listings marked **Manual runtime setup** supply files and require a separately compatible binding. For faster-whisper (CTranslate2) use the **transcribe** worker, and for ACE-Step use **acestep** with a complete local pipeline. See the [worker locks](environments) and [built-in guide source](docs/user-guide.md).

**Draw Things.** Install the official app and the native CLI release specified in the manifest. In Draw Things' model manager, choose a model folder on your Mac and download **FLUX.3 [klein] 5.6B** with its encoder and VAE (10.48 GB combined). Open **Connections → Draw Things** in Workbench, choose the native CLI executable and that model directory, then save. Workbench verifies the pinned components. Select the binding under **Media → Create image** or **Edit image**. Caption expansion optionally uses a local text model. [Draw Things downloads](https://drawthings.ai/downloads/) · [Exact CLI and component manifest](recipes/draw-things.json)

## Memory, downloads and disk locations

**Models → Catalog** shows the size on disk, estimated working memory and the budget on this particular Mac. New profiles allocate up to 75% of installed memory to Workbench, reserving roughly one eighth for the system (1–8 GiB). A catalog download over budget is blocked before transfer. Closing another app can help a temporarily busy Mac. It cannot change the installed-memory limit. An adapter that needs separate base weights is marked **Fit unknown**. Context length, resolution and other running models affect actual usage. Downloads performed in LM Studio or Draw Things use those apps’ own controls.

The default model folder is `~/Models/AIandDesign-Workbench`. **Download… → Choose folder…** lets you pick another existing directory, including a removable disk if you want one. **Downloads** shows progress, errors, cancellation and retry. Retry into the same folder to reuse partial data. A complete download is checked against the pinned publisher revision and file hashes. Inference and registration use the files on your Mac.

To update a clean Git checkout, quit Workbench, run `git pull --ff-only` in the checkout, then rerun `bash scripts/setup-mac.sh`. Models and the data library live outside the checkout. For development use `pnpm check`, `pnpm test` and `pnpm dev`. Set `WB_DATA_DIR` to an independent folder for development. The packaged lifecycle check accepts the path to your locally built app.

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
