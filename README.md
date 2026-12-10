# AIandDesign Workbench

A free, open-source Mac app for working with local AI models. Ask questions about a folder of documents, have a coding agent prepare a patch, edit a product image, or turn a voice memo into a spoken recap. Each run keeps its inputs, model, and output together so you can see what happened and pick up where you left off.

**Apple silicon · Build from source · Optional LM Studio · MIT license**

[Install on your Mac](#install-from-source-on-an-apple-silicon-mac) · [Choose a chat model](#choose-how-to-run-chat) · [Browse the user guide](docs/user-guide.md) · [Read the license](LICENSE)

## What you can do

| Task | How it works |
| --- | --- |
| Chat with your files | Add a project folder in **Knowledge**, search it, or ask a model for an answer with citations. In **Workbench**, continue or branch a conversation. A vision model can also describe an image. |
| Fix code with an agent | Give **Code** a repository and a task. It edits an isolated Git worktree and can run project checks you approve. Inspect the diff before applying it. [Walk through a multi-file change](docs/user-guide.md#implement-a-feature-across-files) |
| Generate and edit images | Create an image from a prompt or edit an existing photo in **Media**. Export the result or open it in Blender as a modeling reference. [Use an image in Blender](docs/user-guide.md#use-a-generated-image-as-a-reference-in-blender) |
| Work with voice and sound | Dictate an editable transcript, ask about a recording, synthesize speech, or generate music and sound effects. [Turn a recording into a spoken recap](docs/user-guide.md#turn-a-recording-into-a-spoken-recap) |
| Automate a repeatable task | Chain steps in **Workflows** or use **Decisions** to classify an input and decide whether a later step should run. In **Evaluations**, compare models on examples from your own work. [Build a workflow with a decision](docs/user-guide.md#build-a-workflow-with-a-decision) |
| See progress and find outputs | Open **Runs** to see queued jobs, memory waits, stages, and results. Draw Things reports sampling steps. Open a finished run to preview its output or repeat it with the saved settings. [Find results and recover a run](docs/user-guide.md#find-results-and-recover-a-run) |

For a coding harness, **Connections → Local Codex client** connects the Codex CLI to a compatible model loaded in LM Studio. Scripts and other local clients can submit jobs through the Workbench CLI, authenticated API, or MCP bridge. [Local Codex recipe](docs/user-guide.md#run-a-local-codex-tool-session) · [Local client contract](docs/client-contract.md)

### One edit, from prompt to PNG

| Generated original | “Change the green glaze to blue. Keep the handle, framing, and lighting the same.” |
| :---: | :---: |
| <img src="docs/guide-images/flux3-original.png" alt="Original generated ceramic cup with green glaze" width="230"> | <img src="docs/guide-images/flux3-edit.png" alt="The same cup with blue glaze after the reference edit" width="230"> |

Both images came from local Draw Things runs using FLUX 3 Image Klein. The green cup is included in this checkout so you can try the edit yourself. Open **User guide** in the app for searchable recipes, or press **⌘K** and search for **manual**. [Make a second colorway](docs/user-guide.md#make-a-second-colorway)

## Install from source on an Apple silicon Mac

You can try Workbench with the Mac's built-in voice before downloading a model. The installer builds **Local AI Workbench.app** in your home Applications folder. You can keep the checkout and all your models on the internal disk.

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

### With LM Studio

1. Open LM Studio. In **Discover**, download one Instruct GGUF that fits your Mac, or select a model you already have. Qwen2.5 1.5B Instruct Q4_K_M is a small starting point.
2. Load the model. In **Developer**, start the local server on port **1234**. If the server uses authentication, configure its token in **Workbench → Connections → LM Studio token**.
3. In Workbench, click **Connections → Inspect runtimes**. Look under **Models** for an entry with runtime **LM Studio** and operation **chat**. [Get LM Studio](https://lmstudio.ai/) · [Find a model](https://lmstudio.ai/docs/app/basics/download-model) · [Start the server](https://lmstudio.ai/docs/developer/core/server)

### Without LM Studio

1. Run `brew install llama.cpp` in Terminal.
2. In Workbench, open **Models → Catalog** and find **Qwen2.5 1.5B Instruct · starter chat**. Choose **Download…**, review the size and folder, then click **Start download**.
3. When the download finishes, click **Use as GGUF** under **Downloads**. Workbench registers the model for standalone chat. [llama.cpp Homebrew package](https://formulae.brew.sh/formula/llama.cpp)

**Already have model files?** For GGUF install llama.cpp. For an MLX text model install uv with `brew install uv`, then run `sh scripts/worker-env.sh mlx_text` from this checkout. Add the folder containing the complete model to **Settings → Model roots**, save, and click **Models → Refresh inventory**. LM Studio can continue managing its own downloads.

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

## Common questions

**Can I work offline?** Once you have the runtimes and models for a task, inference runs locally. Setup and new downloads need internet access. For web research, the guide covers a search plugin in standalone LM Studio Chat. That provider receives the search query. Workbench Chat and Code use local material. [Search the internet with a local model](docs/user-guide.md#search-the-internet-with-a-local-model)

**Which features have been tried on hardware?** The reference system was an M3 Max with 128 GiB. It ran standalone and LM Studio chat, a repository fix, image generation and editing, transcription, speech, waveform questions, music, and sound effects. The compatibility report lists the models, observed results, and areas still awaiting hardware testing. [Compatibility report](docs/compatibility.md)

## Storage and recovery

The default data directory is `~/Library/Application Support/Local AI Workbench`. SQLite uses WAL and an exclusive coordinator lock. Images and audio use immutable SHA-256 files. Unexpected shutdown interrupts unfinished runs. The scheduler retains uncertain external reservations until it can reconcile them. A mutating tool receipt records preconditions and outcome. Inspect the receipt and worktree before retrying an interrupted edit.

Use **Settings → Backup** and choose a parent folder. The backup contains the database, immutable artifacts, checksums and repository mutation receipts. Worker environments, model weights, repository worktrees and Keychain credentials live separately. Keep backups on a trusted volume because they contain conversation and artifact content. The restored profile references the same external source paths.

```sh
node dist/cli.cjs backup "/path/to/new-backup"
node dist/cli.cjs restore "/path/to/backup" "/path/to/new-restored-library"
```

To move the active library, quit the app, unset `WB_DATA_DIR`, then run `node dist/cli.cjs storage move "/path/to/new-library"`. The command takes the coordinator lock, creates and verifies a snapshot, then switches the desktop pointer. The original library remains available for recovery. If the destination goes offline, reconnect it before opening the app. An explicit `WB_DATA_DIR` can open an independent restored library.

**Settings → Storage and privacy** manages expired history, temporary worker directories and local diagnostics. History retention defaults to unlimited. Raw microphone captures are temporary. User-saved media and branch references have independent lifetimes.

## License

AIandDesign Workbench is free and open source under the MIT License. You can use it commercially, modify it, and redistribute it with the copyright and permission notice. Downloadable models, third-party software, and dependencies carry their publishers’ licenses. [Full MIT License](LICENSE)
