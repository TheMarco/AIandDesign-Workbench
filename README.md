<img src="apps/desktop/src-tauri/icons/icon.png" alt="Workbench icon showing a glass brain held in a cobalt-blue vise" width="128" height="128">

# AIandDesign Workbench

A free, open-source Mac app for working with local AI models. Ask questions about a folder of documents, have a coding agent prepare a patch, edit a product image, or turn a voice memo into a spoken recap. Each run keeps its inputs, model, and output together so you can see what happened and pick up where you left off.

**Apple silicon · macOS desktop app · Optional LM Studio · MIT license**

[Download for Mac](https://github.com/TheMarco/AIandDesign-Workbench/releases/latest/download/Local-AI-Workbench-Apple-Silicon.dmg) · [Choose a chat model](#choose-how-to-run-chat) · [Browse the user guide](docs/user-guide.md) · [Read the license](LICENSE)

## Get started

1. [Download the Apple silicon installer](https://github.com/TheMarco/AIandDesign-Workbench/releases/latest/download/Local-AI-Workbench-Apple-Silicon.dmg), open it, and drag **Local AI Workbench** to **Applications**.
2. Open the app and choose **Recommended for your Mac**. Workbench checks installed memory, your model budget and free disk space. Choose a drive, review the terms and click **Install**. For an immediate demo, choose **Try macOS speech**.
3. Start in **Chat** or **Create**. Use **Models → Quick install** to add capabilities later. **Settings → General → Check for updates** checks GitHub for a new installer and verifies it before opening.

The app bundles its coordinator and installs task runtimes as needed. Most tasks require no developer tools. The optional Stable Fast 3D worker builds native extensions and requires Apple's Command Line Tools. Some publishers require account approval or limit use by region. [Build from source instead](#install-from-source-on-an-apple-silicon-mac)

## Why I built Workbench

I built Workbench because I want to keep running AI on my own computer, even if a future government restricts access to local or open-source AI. A year from now, I want to be able to plug in a drive, open a model I’ve already set up, and use it again offline.

Workbench puts the model weights and the runtime that can read them on the drive you choose. The recipes live inside the app, so when I’ve forgotten how to edit an image or transcribe a recording, the instructions are still there. I published the source so you can build and keep a setup of your own.

## What you can do

| Task | How it works |
| --- | --- |
| Chat with your files | Add a project folder in **Knowledge**, search it, or ask a model for an answer with citations. In **Workbench**, continue or branch a conversation. A vision model can also describe an image. |
| Fix code with an agent | Give **Code** a repository and a task. It edits an isolated Git worktree and can run project checks you approve. Inspect the diff before applying it. [Walk through a multi-file change](docs/user-guide.md#implement-a-feature-across-files) |
| Generate and edit images | Create an image from a prompt or edit an existing photo in **Media**. Export the result or open it in Blender as a modeling reference. [Use an image in Blender](docs/user-guide.md#use-a-generated-image-as-a-reference-in-blender) |
| Make video with sound | In **Media → Studio tools**, describe a shot or choose a still image for the opening frame. MiniMax H3 and LTX-2.3 produce an MP4 with synchronized sound. [Animate a still with MiniMax H3](docs/user-guide.md#animate-a-still-with-minimax-h3) |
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

**First result.** Open **Create → Read aloud**, enter a sentence, leave **Voice** blank and click **Synthesize**. Play the WAV in Create.

## Download models and tools together

1. Click **Download everything…** on the Workbench setup screen or open **Models → Quick install**.
2. Choose **Recommended** for a selection based on available storage and memory, **Everything** for all compatible setup tasks, **Essentials** for local chat, speech, transcription and image generation, or **Custom** to pick individual tasks.
3. Check the space estimate. **Change folder…** lets you use a removable drive. Review the publisher terms, accept them if you agree, then click **Install**. Workbench downloads the weights and runtimes, registers them and runs sample checks if enabled.

**Find existing models…** lets you point at a folder on another disk. Workbench verifies matching copies and leaves originals in place. **Fix everything** reviews repairs before making changes. With automatic resume enabled, approved downloads can continue after restarting on the same drive.

You can skip restricted models and add them later with a Hugging Face read token. MiniMax H3 requires a separate region check. Keep Workbench open during setup. If interrupted, reconnect the same drive and use **Resume setup** to reuse files in that folder. Standalone apps such as LM Studio and ComfyUI and catalog entries without setup tasks are separate. [Quick install walkthrough](docs/user-guide.md#install-multiple-models-and-tools)

## Choose how to run chat

### With LM Studio

1. Open LM Studio. In **Discover**, download one Instruct GGUF that fits your Mac, or select a model you already have. Qwen2.5 1.5B Instruct Q4_K_M is a small starting point.
2. Load the model. In **Developer**, start the local server on port **1234**. If the server uses authentication, configure its token in **Workbench → Connections → LM Studio token**.
3. In Workbench, click **Connections → Inspect runtimes**. Look under **Models** for an entry with runtime **LM Studio** and operation **chat**. [Get LM Studio](https://lmstudio.ai/) · [Find a model](https://lmstudio.ai/docs/app/basics/download-model) · [Start the server](https://lmstudio.ai/docs/developer/core/server)

### Without LM Studio

Open **Models → Set up a task**, choose **Chat locally with a small Qwen model**, and select the folder or drive where it should live. Review the size and terms, then click **Install task**. Workbench installs llama.cpp and the GGUF and connects them. Click **Open task** to chat. For coding, use **Write and review code with Qwen3-Coder-Next** on a Mac that meets its RAM estimate.

## Install models by task

1. Open **Models → Set up a task**.
2. Choose the result you want and click **Choose drive or folder…**. Each task lists its weights, runtime, disk allowance and estimated RAM alongside this Mac’s budget. Choosing the top level of a removable drive creates an **AIandDesign-Workbench** folder on it.
3. Review the publisher terms in Setup. For models gated on Hugging Face, such as Ideogram 4.6 Dev, follow the publisher link and request access. Once approved, paste a read token with access to public gated models into Workbench. Workbench uses it for this install only. MiniMax H3 downloads without a token. Check that its territorial license covers your use before installing.
4. Click **Install task**. Leave Workbench open to follow downloads, verification, runtime installation and registration. If interrupted, reconnect the same drive and choose **Retry setup**. When the task shows **Ready**, click **Open task**.

| What you can set up | Examples |
| --- | --- |
| Chat, code and decisions | Qwen2.5 chat in 1.5B, 7B and 14B sizes, Qwen3-Coder-Next, Decision-4B |
| Images and video | FLUX.2 and FLUX.3 Klein, Z-Image Turbo, Krea 2 Turbo, Ideogram 4.6 Dev image generation and editing, Real-ESRGAN 4× upscaling, Wan 2.2 video, and video with synchronized sound using LTX-2.3 Distilled or MiniMax H3 |
| Image analysis and 3D | SAM subject masks, Depth Anything depth maps, Stable Fast 3D textured GLB for Blender |
| Documents and search | Granite Docling PDF or image to Markdown, local Qwen embeddings and reranking over a granted project |
| Speech | Whisper and Parakeet transcription, speaker labels with pyannote, Qwen audio understanding, Kokoro and Qwen3-TTS speech |
| Music and sound | ACE-Step 1.5 Turbo songs with custom lyrics, Stable Audio instrumentals and effects, DeepFilterNet3 speech cleanup, Demucs stems and Basic Pitch audio to MIDI |

The task installer manages model setup entirely within the built desktop app. Model weights, downloaded runtimes, Python environments and package caches belong to the selected library. Keep a removable library connected while using its tasks. Existing LM Studio libraries and manually registered engines remain available through **Connections**. The advanced **Catalog** also lists individual files, including downloads that need a custom binding. The built-in guide includes a walkthrough. [Task setup guide](docs/user-guide.md#install-or-reconnect-a-media-engine)

## Memory, downloads and disk locations

**Models → Catalog** shows the size on disk, estimated working memory and the budget on this particular Mac. New profiles allocate up to 75% of installed memory to Workbench, reserving roughly one eighth for the system (1–8 GiB). A catalog download over budget is blocked before transfer. Closing another app can help a temporarily busy Mac. It cannot change the installed-memory limit. An adapter that needs separate base weights is marked **Fit unknown**. Context length, resolution and other running models affect actual usage. Downloads performed in LM Studio or Draw Things use those apps’ own controls.

The default model folder is `~/Models/AIandDesign-Workbench`. **Set up a task → Choose drive or folder…** lets you pick another existing directory, including a removable disk if you want one. **Downloads** shows progress, errors, cancellation and retry. Retry into the same folder to reuse partial data. A complete download is checked against the pinned publisher revision and file hashes. Inference and registration use the files on your Mac.

To update a clean Git checkout, quit Workbench, run `git pull --ff-only` in the checkout, then rerun `bash scripts/setup-mac.sh`. Models and the data library live outside the checkout. For development use `pnpm check`, `pnpm test` and `pnpm dev`. Set `WB_DATA_DIR` to an independent folder for development. The packaged lifecycle check accepts the path to your locally built app.

## Common questions

**Check your offline kit.** In **Models → Verify offline library**, choose the library folder and the tasks you plan to use. Workbench checks the pinned files, reports missing or changed components, and submits a small local run. Tasks such as transcription take a sample file. For direct image chat, choose **Chat with images using Qwen4-35B-A3B**. Setup installs the three Q4_K_M shards, matching vision projector and Apple Silicon llama.cpp runtime. The weights take about 33.5 GB. Review the memory estimate for your Mac before downloading.

**See what ran.** Open a job in **Runs** for its stage, actual model, settings and memory history. **Evaluations → Performance notebook** compares recorded stages and exports selected samples as CSV, JSON or Markdown. **Connections → llama.cpp runtime profiles** saves a context size, cache format, batch size and sampling settings for the next launch. [Walk through these tasks in the guide](docs/user-guide.md#check-an-offline-library-before-travel)

**Can I work offline?** Once you have the runtimes and models for a task, inference runs locally. Setup and new downloads need internet access. For web research, the guide covers a search plugin in standalone LM Studio Chat. That provider receives the search query. Workbench Chat and Code use local material. [Search the internet with a local model](docs/user-guide.md#search-the-internet-with-a-local-model)

**Which features have been tried on hardware?** On an M3 Max with 128 GiB, Ideogram 4.6 Dev generated a poster and edited its lettering. MiniMax H3 generated a video from text and animated the edited poster, both with stereo sound. The same Mac also ran standalone and LM Studio chat, a repository fix, transcription, speech, waveform questions, music, and sound effects. [Try the poster recipe](docs/user-guide.md#create-or-edit-a-poster-with-ideogram-46-dev) · [Compatibility report](docs/compatibility.md)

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
