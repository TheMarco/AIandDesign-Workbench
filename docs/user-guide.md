# Local AI Workbench user guide

## Start here

### Get your first local reply

Open **Local AI Workbench** from Applications. If you built from source, look in **~/Applications**. On the first screen, choose **Recommended for your Mac**. Review the folder, model download size, estimated time and space needed. Confirm the terms if you agree and click **Install**.

To try Workbench immediately, choose **Try macOS speech**, enter **Hello from my Mac**, leave **Voice** blank and click **Synthesize**. This uses a system voice and needs no model download.

1. After setup, click **Open** on the chat result or select **Chat**. Leave the model on **Auto**.
2. Enter **Make a packing checklist for a ceramic cup, tissue paper and shipping label.** Click **Send**.
3. Ask **Add a step for checking the address** in the same conversation.
4. Open **Activity** to expand a result, collapse a long answer or remove a run. Open **Create** to see other tasks and which ones are ready.

**Models → Quick install** reopens setup. **Settings → General → Check for updates** contacts GitHub only when you ask. If an update is available, download and open the verified installer, quit the app and drag the new copy into Applications. Your model library stays in place.

A **model** is the set of learned weights on disk. A **runtime** is the program that executes those weights. A **loaded instance** occupies memory and can answer requests. Workbench chooses a compatible instance or starts a supported worker, puts your task in a queue, and saves the result. For a picture or audio clip, the saved file is called an **asset**. A run records how it was produced.

[Open Workbench](#screen-workbench)

### Which tasks need LM Studio?

Use this map when deciding what to open. **Models → Installed models** and **Connections → Recipes** show what the current installation can actually run. The Mac examples here come from the M3 Max installation on December 10, 2026.

| What you want to do | Where to start | What runs it |
| --- | --- | --- |
| Chat or summarize | Workbench → Chat | LM Studio, direct GGUF with llama.cpp, or a compatible MLX text worker. |
| Answer from documents or change code | Knowledge or Workbench → Code | Grounded answers need structured output. Code runs need tool calls or structured actions. Use a capable local LM Studio model or a compatible direct llama.cpp model. Plain text generation alone is insufficient. |
| Describe a photo or read visible text | Workbench → Vision | A local LM Studio vision model or the verified Qwen4 GGUF and matching projector in the direct llama.cpp runtime. |
| Generate or edit an image | Media → Create image or Edit image | Draw Things runs FLUX 3 Image Klein distilled. MFLUX is another local recipe. The ComfyUI binding supports a fixed SDXL generation graph. Image inference runs independently of LM Studio. Optional caption expansion uses a local chat model. |
| Transcribe, listen to a clip, speak, or compose music | Media | Faster-whisper or a configured whisper.cpp for transcription, Qwen2-Audio for waveform questions, a macOS voice for speech, and separate Stable Audio music and SFX pipelines. These run without the LM Studio server. |
| Search project files or apply a literal decision rule | Knowledge → Search or Decisions → rules | The local index or a text comparison. Neither operation needs model weights. Asking for a written answer adds a chat-model step. |
| Score or select a label | Decisions | Structured uses a compatible text backend, candidate uses a scoring-capable worker such as MLX, and native needs a compatible LM Studio System One model. |
| Run the Workbench-managed Codex client | Connections → Local Codex client | The Codex CLI and an already loaded local LM Studio text instance with at least 16,384 tokens of actual context. |
| Chain steps or compare models | Workflows or Evaluations | Each stage uses its own compatible runtime. For example, a recording can go from Whisper to local chat to macOS speech. |

**Offline use.** Inference uses the local model folders you configured. Installing a missing runtime or downloading a catalog model is a separate action that may require internet access. A remote model listed by LM Studio is ineligible for Workbench local inference.

[Open Models](#screen-models) · [Open Connections](#screen-connections)

## LM Studio and other runtimes

### Connect LM Studio for chat

Install LM Studio and launch it once. It includes **lms**, the local command-line tool Workbench uses for discovery. In LM Studio's **Discover**, search for an Instruct GGUF and choose one size that fits this Mac. A small example is **Qwen2.5 1.5B Instruct Q4_K_M**. Download it and select it in the chat model picker. If you already chat in LM Studio, reuse that model. [LM Studio downloads](https://lmstudio.ai/) · [Finding a model](https://lmstudio.ai/docs/app/basics/download-model)

1. Open **LM Studio → Developer** and turn on **Start server**. Use the local listener. The default Workbench address is **127.0.0.1** on port **1234**. If you use another port, enter the number in **Workbench sidebar → Settings → LM Studio port → Save settings**. A remote server or a proxy listening on that port cannot establish local model ownership.
2. In LM Studio, load the text model you want to try. If you prefer Terminal, **lms ls** lists downloaded models, **lms load** lets you pick one, and **lms ps** lists loaded instances. Workbench can also load an eligible installed variant for ordinary chat.
3. If LM Studio requires authentication, use **LM Studio → Developer → Server Settings → Manage Tokens** to create a local API token with the permissions for the operations you need. In the desktop Workbench, open **Connections → LM Studio token → Configure Keychain token** and enter it in the native prompt.
4. Click **Connections → Inspect runtimes**, then open **Models**. Find the row with runtime **LM Studio**, state **Available** and operation **chat**. Click its name to see the exact ID, path, context and instances. **Available (0 loaded)** means the weights were discovered on disk.
5. Open **Workbench → New chat → Chat**. Enter **Reply with one word for the color of a clear daytime sky.** Under **Model & routing → Pin model**, select that variant. Click **Preview route**, then **Send**. Check the model in **Runs** beside the completed answer.

**Troubleshooting.** If no LM Studio rows appear, check the Developer server, port, authentication and that the local lms CLI can list the downloaded model. Workbench compares the local listener and the CLI's on-device inventory. If you see multiple quantizations, match the model ID and the selected variant in LM Studio. If chat works but Vision is unavailable, inspect the row for the **vision** operation.

Official references cover the [local server](https://lmstudio.ai/docs/developer/core/server), [API tokens](https://lmstudio.ai/docs/developer/core/authentication) and [model loading](https://lmstudio.ai/docs/cli/local-models/load).

[Open Connections](#screen-connections) · [Open Settings](#screen-settings) · [Open Models](#screen-models)

### Choose a model and fit the context

Use this when Auto chooses a different model than you expected, a long conversation fails, or the Codex model picker is empty.

1. Open **Models → Installed models → Refresh inventory**. Find the model by **Runtime**, **Format** and **Operations**. Expand its name. **Context** is the model's advertised capacity. Under **Instances**, **ctx** is the context actually allocated for a loaded instance. A long prompt, attachments, tool descriptions and the reply all need room.
2. In **Workbench**, enter the task, open **Auto model** (or **Model & routing** in Power mode) and choose **Preview route**. This shows a prediction without loading a model. Availability, a preceding queued reply or a refined classification can change the choice at send time.
3. Use **Pin model** to require a specific model until you return to **Automatic selection**. Use **Evaluations → Routing evidence → Use for chat** for a preference based on comparisons. **Settings → Default model** accepts the exact ID from Models. Leave it empty to allow automatic routing without a configured default.
4. If a session exceeds the window, begin a new chat with a short summary and the next question, or load a model with a larger context in LM Studio. With its CLI, use **lms load MODEL_KEY --context-length 16384**, replacing **MODEL_KEY** with the key from **lms ls**. Refresh Workbench and check the loaded **ctx**. Larger contexts reserve more memory.

### Choose a routing profile

**Auto** estimates the category and difficulty of each request. A short greeting can use a small model. A harder follow-up can switch to a larger model or a specialist while retaining the conversation. An earlier image keeps the conversation on vision-capable models. Your default and the previous model get a preference when suitable.

**Fast** prioritizes speed among suitable models. **Balanced** weighs expected quality against loading cost and speed. **Best local** favors estimated quality within the memory budget. Pinning a model requires that exact model. If it cannot run the task, Workbench explains the issue.

For uncertain automatic chat requests, Workbench can ask a small local MLX model or an already loaded Workbench llama.cpp model to classify the first 1,200 characters of the current prompt. It receives no history, tools or attachments. Fast mode and manual pins skip this step.

Expand the routing line below a reply to see its model, category, difficulty, memory estimate and alternatives. **Regenerate** creates a new branch from just before the chosen turn. The original chat remains in place.

Use the thumbs to rate an answer for that category. Click again to clear a rating. **Settings → Routing** shows each model’s inferred specialties, context, measured speed when available and evidence by category. Choose **Strong**, **Neutral** or **Weak** to override an inferred specialty. In **Evaluations**, try a mathematics, programming, reasoning or translation example. For your own reference questions, select a routing category or let Workbench classify the test prompt. Only reference-answer matches and explicit ratings count toward quality. Existing unclassified comparisons stay in the overall recommendations.

**Set the reply length.** Open **Auto model** (or the pinned model name) under the prompt. In Power mode, open **Model & routing**. Under **Max output tokens**, choose **Custom** for any positive whole number or **Model maximum** for all remaining space. **Use as default** saves the choice for future chats and vision requests. You can also change or reset the 4,096-token default in **Settings → Engine & memory budget**.

Reasoning uses the same budget as the visible answer. If a model runs out before answering, use **Edit**, raise the limit and send the message again. The prompt, prior turns and images also use context. Workbench accounts for these when fitting a reply, using a conservative estimate when a token count is unavailable. Automatic loads can grow to the model’s reported window within the memory budget. A selected llama.cpp profile or an already loaded LM Studio instance keeps its own context size. A large window can increase memory use and loading time.

**Speed up generation.** In **Settings → Engine & memory budget**, **Use multi-token prediction (MTP) when supported** is on by default. When loading a model, Workbench checks for MTP weights and runtime support. It can request MTP for automatic llama.cpp loads and unambiguous local LM Studio models. It keeps your chosen model, context and reply limit. Already loaded models and custom llama.cpp profiles keep their settings. Direct MLX uses its standard decoder.

Check **Speculative Decoding** in the run’s effective options for an MTP request or a fallback. A request alone does not confirm how many predictions the runtime accepted. Speed depends on the model and prompt. To compare, use the same pinned model and prompt, change the setting, and reload the model between runs. Compare time to first token and generation speed separately. Workbench can reuse a larger warm llama.cpp window for shorter requests.

**Shared models.** A model you loaded in LM Studio is externally owned. Stopping a Workbench request can take time while the shared stream finishes. Use LM Studio's model controls when you want to unload your own instance. For Codex, verify the actual loaded context before you select **Run via Codex**.

[Open Models](#screen-models) · [Open Workbench](#screen-workbench)

### Use LM Studio on its own or share it with Workbench

**To talk to one model in LM Studio**, open its Chat screen, choose a downloaded model in the model picker and send **Give me three names for a blue ceramic glaze.** You can read and continue that conversation in LM Studio. Only turn on its local server when another application needs API access.

**To use the same model with this suite**, start LM Studio's local server and leave the instance loaded. In Workbench, follow [Connect LM Studio for chat](#connect-lm-studio-for-chat) and pin the matching variant. Start a fresh prompt or paste the context you want to carry across. The apps can share a loaded model, while each keeps its own chat history. Workbench adds source indexing, repository worktrees, approvals for project checks, workflow stages, job history and its media library.

**To keep working after stopping the LM Studio server**, first finish requests that depend on its instance. Start a fresh Workbench chat and pin an available **llama.cpp** or **MLX** text binding. For local image edits choose **Draw Things** and turn off caption expansion if you want only the image engine involved. Transcription, macOS speech, local file search and literal rules can also operate independently. The Workbench-launched Codex client specifically requires the running LM Studio server.

**To diagnose different answers from the two apps**, compare the exact variant, loaded context, conversation history, prompt and attachments. A system instruction, enabled Workbench memory fact or earlier turn can change the result even when both apps use the same weights.

[Open Workbench](#screen-workbench) · [Open Models](#screen-models)

### Search the internet with a local model

**Where this works:** standalone LM Studio Chat, using a tool-capable local model and a search integration. The model still generates its answer on your Mac. The search provider receives the query the model constructs, which may include words from your conversation.

1. For a setup without an API key, open the community **greggg/web-search** plugin page in your browser and choose **Run in LM Studio**. Open its publisher page to review what it does. Its default backend is DuckDuckGo. [Plugin and setup instructions](https://lmstudio.ai/greggg/web-search/files/README.md)
2. In **LM Studio**, start a fresh chat with a tool-capable local model. Open the **tools** control beside the chat input and enable **web-search** for this conversation. Use **DuckDuckGo** for the backend.
3. Ask **Use search_web to find the latest official LM Studio release notes. Return the title, date if shown, and source URL. Say if the search failed.** If a tool confirmation appears, review the proposed query before allowing it.
4. Look for a **search_web** call and its returned result list. Open the official source and verify the date yourself. The tool returns links and snippets. If it is rate-limited or returns no relevant result, the model lacks fresh evidence for that answer. Disable the tool in the chat when you finish.

**Inside Workbench**, Chat and Code have no internet-search tool, the local Codex profile disables web search, and Knowledge searches the folders you add. Enabling a tool in LM Studio Chat does not expose it to those Workbench operations. To use a web source in Workbench today, copy the relevant text, URL and retrieval date into **Chat**. For reuse, save them in a local Markdown file, add its folder in **Knowledge**, and ask with that source. The saved source is a snapshot you can revisit and update.

LM Studio also supports MCP search providers. Its tool confirmation lets you inspect the arguments to a tool call. [LM Studio's MCP and tool confirmation guide](https://lmstudio.ai/blog/lmstudio-v0.3.17)

[Open Workbench](#screen-workbench) · [Open Knowledge](#screen-knowledge)

### Run text models without LM Studio

1. Open **Models → Set up a task** and choose **Chat locally with a small Qwen model**. For local coding on a larger Mac choose **Write and review code with Qwen3-Coder-Next**.
2. Choose the drive or folder, review the RAM estimate and publisher terms, and click **Install task**. Workbench downloads the complete GGUF and the Apple Silicon llama.cpp runtime to that library.
3. Click **Open task**, enter **What is two plus three? Reply with the number only**, and submit. Open **Runs** to see the selected model and answer.

[Open Models](#screen-models)

### Install multiple models and tools

Open **Models → Quick install**. The **Download everything…** shortcut on the Workbench setup screen opens the same review with **Everything** selected. Downloads start only when you click **Install**.

1. **Recommended** checks RAM and available storage, prioritizes chat and adds compatible tools. Choose **Essentials** for local chat, speech, transcription and image generation. **Everything** includes all setup tasks that fit this Mac’s memory budget. **Custom** lets you select individual tasks. Expand a group to see its models and memory estimates.
2. Check the library location and available space. Use **Change folder…** to pick another folder or a removable drive. Workbench looks for existing files in that library and counts shared components once. Use **Find existing models…** for a custom folder or removable drive. Workbench can copy matching files from known libraries, Hugging Face snapshots and LM Studio. It checks each file before use and leaves the source in place. Download times assume the speed you select and exclude tools and verification.
3. For restricted models, follow the publisher links to request access and paste one authorized Hugging Face read token for this batch. Without a token, setup skips those tasks and continues with the others. Only include MiniMax H3 if its license covers your region and use.
4. Review the terms for the selected tasks and accept them if you agree. Keep **Test after installation** on to run local samples and see them in **Activity**. Click **Install**. Keep the app open while you work in other views.
5. With **Resume after restarting** enabled, Workbench resumes unfinished, unrestricted installs on the same drive when the app reopens. If setup changed or needs a new token, review it first. Return to **Quick install** to see progress or **Stop setup**. Use **Resume setup** to review unfinished tasks on the same drive. Re-enter a token if needed. **View results** shows which tasks passed a test or still need a sample. Open **Verify offline library** to supply a missing file or choose a Knowledge folder.

Use **Fix everything** to review missing files, failed checks and disconnected runtimes. With no known problems you can recheck the managed library. Repair preserves replaced model files beside their replacements, so allow extra space. Reconnect a missing drive before repairing it. If a task says **Needs more RAM**, choose a smaller model or another capability.

Quick install covers the models and tools in Workbench setup tasks. For other downloads, open **Catalog**. Configure external apps such as LM Studio and ComfyUI under **Runtimes & Setup**.

### Install or reconnect a media engine

1. Open **Models → Set up a task**. Pick the result you want. For example, choose **Split music into four stems** to separate vocals, bass, drums and other instruments. Workbench lists the required weights and runtime together.
2. Click **Choose drive or folder…**. The default is **~/Models/AIandDesign-Workbench**. You can choose an existing folder on another disk or choose the drive itself. Check the download size, disk allowance for the runtime and estimated working RAM. An over-budget task is disabled.
3. Open the publisher links to review the terms. For a restricted download, sign in on the publisher page and request access. Some publishers approve immediately and others review requests. After approval, follow the token link and create a read token for the same account with permission to read public gated repositories. Return to Workbench, paste the token, and check the terms box.
4. Click **Install task** and keep Workbench open. The activity shows the current file while downloading and names the runtime while it installs. Cancelling or closing the app preserves resumable downloads. Click **Retry setup** on the same drive. If the publisher refuses access, confirm the account and token permissions on the publisher page before retrying.
5. Once **Ready** appears, click **Open task**. For stems, import a short song, run the tool, then preview or export the individual WAV files. For **Transcribe an instrument to MIDI**, import a single-instrument recording and export the MIDI file to a music editor.

**Try another task.** Choose **Convert a PDF or page image to Markdown**, import a page, and open the extracted text. For **Search project files by meaning**, first add the project folder in **Knowledge**, then choose it in the tool. For **Create a textured mesh for Blender**, import an object photo, export the resulting GLB, and use **File → Import → glTF 2.0** in Blender.

FLUX.3, Krea and Wan setup includes the native Draw Things CLI and its companion weights. Workbench can render with that CLI directly. If you already use another engine, **Connections** also supports registering compatible existing installations. Reconnect the original drive if an installed task loses access to its model files.

[Open Models](#screen-models) · [Open Media](#screen-media) · [Open Knowledge](#screen-knowledge)

## Images, voice and music

### Make a song with your own lyrics

In **Models → Set up a task**, choose **Make a song with vocals using ACE-Step 1.5 Turbo**, choose your library drive and complete setup. Open **Media → Generate audio → Music** and select the ACE-Step recipe. In **Prompt**, describe the genre, tempo and voice, for example “upbeat acoustic folk, solo alto, fingerpicked guitar.” Put the words to sing in **Lyrics**, choose a duration and generate. Leave the lyrics empty for an instrumental. Play the WAV in the result or open it later in **Runs**.

### Generate a shot with synchronized sound

Set up **Generate video with sound using LTX-2.3 Distilled** on your model drive. It uses the local Draw Things engine and includes a text encoder and an audio/video decoder. Open it in **Media → Studio tools**. Try “A glass marble rolls across a wooden table, makes two sharp taps against a cup, then stops.” An image is optional. Start with 512 × 320, 49 frames and 8 steps for a short test. Play the resulting MP4 with sound enabled. Setup shows the download size, rendering workspace and memory estimate. Temporary model copies stay on the selected drive and are removed after each render.

### Animate a still with MiniMax H3

1. In **Models → Set up a task**, choose **Make a video with sound (MiniMax H3)**. Read the community license. It excludes the United States, United Kingdom, European Union and South Korea. Continue only if your use is authorized. [MiniMax H3 license](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE)
2. Select a model drive and install. Setup lists 66.4 GB of weights, separate rendering workspace and an estimated 86 GiB of unified memory. The download includes the Draw Things components for video, audio and text encoding.
3. Click **Open task**. Choose a PNG or JPEG for the opening frame, or leave the image blank. Try “A kettle starts whistling. Steam curls upward while the camera slowly moves closer.”
4. For a short preview, try 704 × 448, 39 frames and 24 steps. That produces 1.6 seconds at 24 fps. The default 1344 × 768, 124-frame shot lasts about five seconds and uses 50 steps. Workbench rounds frame counts to the engine's supported lengths. Click **Run Studio tool**. Play the MP4 with sound in the result, or reopen it from **Runs**. Powered by MiniMax H3. [Publisher model card](https://huggingface.co/MiniMaxAI/MiniMax-H3)

### Create or edit a poster with Ideogram 4.6 Dev

1. Under **Models → Set up a task**, choose **Create or edit an image (Ideogram 4.6 Dev)** and select a drive. Follow the publisher link, accept the model terms on your Hugging Face account, and enter a read token authorized for gated models in Setup. The BF16 weights take 35.0 GB and Workbench estimates 60 GiB of unified memory. [Ideogram model card and terms](https://huggingface.co/ideogram-ai/Ideogram-4.6-dev)
2. Click **Open task** and enter “A two-color exhibition poster with the title ‘NIGHT SWIM’ above a blue pool.” Leave the image empty to generate a 1024 × 1024 PNG, or choose an existing poster and describe a change such as “Replace the title with ‘DEEP WATER’ and keep the lettering style.”
3. Leave the size fields empty for an edit to follow the reference size on the model’s supported grid. Click **Run Studio tool** and open the resulting PNG in the job or in **Runs**. Workbench sends your prompt directly to Ideogram using the local Metal runtime. LM Studio is optional for the suite and plays no role in this recipe.

### Enlarge an image or clean up a recording

Set up **Upscale an image 4× with Real-ESRGAN** or **Clean up speech with DeepFilterNet3**. In Media history, choose **Upscale 4×** on a PNG or JPEG, or **Clean up speech** on an audio file. Workbench selects the file and tool. Click **Run Studio tool** and compare the result with your original. You can also upload a new file from **Media → Studio tools**. The upscaler writes a PNG at four times the width and height. Speech cleanup writes a 48 kHz WAV. These tools run locally without LM Studio.

### Make a second colorway

**You’ll need** the green cup in your Media history, or a PNG or JPEG of your own product. **You’ll get** a second image with a new finish, alongside the original.

![Original green cup](guide-images/flux3-original.png) ![Blue glaze after editing](guide-images/flux3-edit.png)

#### Try one edit

1. Click **Media** in the sidebar, then the **Edit image** tab. Under **Source image asset**, select **Green ceramic cup.png**. For your own photo, click **Upload image** and choose a PNG or JPEG.
2. In **Edit instruction**, type **Change the green glaze to blue. Keep the handle, framing, and lighting the same.** Leave **Recipe** on **Auto**. Turn off **Use a local language model to rewrite the edit instruction before FLUX renders** to send your exact words.
3. Click the **Edit image** button below the recipe. When it finishes, look in **History** for **FLUX 3 edit.png**. The original stays in the gallery. Click **Export** beneath the version you want to keep as a separate file.

If the sample is missing from History, click **Upload image** and choose **docs → guide-images → flux3-original.png** in your source checkout.

The images above are an actual before-and-after pair from this Mac. Your edit can vary. **Runs** shows whether a submission is waiting, rendering, or finished.

[Open Media](#screen-media)

### Use a generated image as a reference in Blender

1. In **Media → Create image**, describe the reference you want, such as **Front view of a glazed ceramic cup, neutral light, plain background**. Click **Generate**. You can also start with an earlier image in **Runs → Outputs**.
2. Under the image in the desktop app, click **Open in Blender**. Workbench starts a new Blender scene with the PNG or JPEG selected as a front-facing image reference. Press **Numpad 1** for the front view if you change the viewport.
3. Model against the silhouette, then choose **File → Save As** in Blender to keep the scene. The reference image is packed into the saved file.
4. To use it as a surface texture in an existing scene, choose **Export** in Workbench. In Blender’s **Shader Editor**, add an **Image Texture** node, open the exported file, and connect **Color** to the material’s **Base Color**.

The desktop handoff uses Blender installed in Applications. In a browser, export the image and use **Add → Image → Reference** in Blender.

[Open Media](#screen-media) · [Open Runs](#screen-runs)

### Generate a product photo

In **Media → Create image**, describe what someone would see in a photograph. For a first run, try the prompt and settings from the original cup.

> A green ceramic coffee cup seen straight on, on a white table against a soft grey studio backdrop.

1. Paste that sentence into **Prompt**. Leave **Recipe** on **Auto**. To explicitly choose the installed model, select **FLUX 3 Image Klein · Draw Things**.
2. Set **Width** and **Height** to **512**, **Seed** to **113**, and leave **Steps** empty. Turn off **Use a local language model to rewrite the prompt before FLUX renders** for this example.
3. Click **Generate** once. When the run finishes, look in the **History** panel on the right. Under the image, **Result metadata** shows the caption that actually ran, seed, dimensions, step count, and model. **Export** saves a copy.

#### What to change next

**Prompt.** Name the subject, viewpoint, background, and lighting. To change one detail of an image you like, use that image as a source in **Edit image**.

**Seed.** Leave it empty for a new variation. Keep the same seed, dimensions, model, and steps when comparing two prompts so fewer things change at once.

**Size and steps.** The Create image form starts at 1024 × 1024. Use 512 × 512 for the worked example. Workbench rounds each dimension to the nearest size the recipe supports, from 128 to 1536 pixels. Draw Things uses multiples of 64, so entering 1024 × 720 produces 1024 × 704. The form shows the adjusted size before generation. A blank step count uses this model’s 16-step recipe, with guidance 1 and shift 16.

**Caption expansion.** When enabled, Workbench can ask a local text model to rewrite your description before drawing. Turn it off for exact wording or to skip that extra task.

**The standalone canvas.** In Finder, open **Draw Things.app** from wherever you installed it. Select the same model folder and choose **FLUX.3 [klein] 5.6B**. To continue a Workbench image in another app, export the PNG first.

[Open Media](#screen-media)

### Write captions for a product photo

**You’ll need** a product image. **You’ll get** a factual description and three caption options you can copy into a listing.

1. In **Workbench**, click **New chat**. Set **Operation** to **Vision**. Under **Image asset**, select **FLUX 3 edit.png** from the cup exercise or click **Upload image**.
2. Enter the prompt below in **Task**, leave **Profile** on **Auto**, and click **Send**. The vision model receives the picture and the question together.

> Describe the cup’s visible color, finish, and background in one sentence. Then write three product captions of ten words or fewer. Use only details you can see.

3. Compare the answer with the picture. For the edited sample the glaze should be blue. Check each caption for invented claims about size, materials, or how the cup was made. Click **Copy** when the wording is ready.
4. To revise the tone, stay in the same session, switch **Operation** to **Chat**, and ask **Make the second caption warmer. Keep it under eight words.**

#### Have a conversation

1. Open **Workbench** in the sidebar. Leave **Operation** on **Chat** and **Profile** on **Auto**. Enter a request in **Task**, such as **Turn these notes into a checklist: pack the cup, print the label, and book a pickup.**
2. Press **Enter** or click **Send**. Use **Shift+Enter** for a new line. The conversation follows the reply as it arrives. Scroll up to read an earlier turn, then return to the bottom to follow the reply again. Ask a follow-up in the same session, or choose **New chat** for a fresh conversation.
3. Reopen a conversation under **Sessions**. On a completed turn, **Branch** starts another conversation from that point. **Read aloud** plays a finished chat or vision reply.

To see why a model will be used, enter the task, expand **Model & routing**, and click **Preview route**. **Pin model** lets you choose an installed model that supports the operation.

[Open Workbench](#screen-workbench)

### Turn a recording into a spoken recap

**You’ll need** a saved recording, such as a short WAV voice memo. **You’ll get** a transcript, a short recap, and a WAV of that recap read aloud.

1. Open **Media → Transcribe → Upload audio** and choose the memo. Uploading adds it to the local library. To review the words first, click **Transcribe**. The transcript appears below the button and in **Runs → Outputs**.
2. Open **Workflows**. In **Goal**, enter **Make a spoken recap of my voice memo**. Set the first step’s **Operation** to **audio.transcribe**. Select your recording under **Audio asset**.
3. Click **+ Text**. Keep its operation on **chat** and enter the instruction below. This step receives the transcript from the first step.

> Summarize this memo in two sentences for someone who missed it. Include any action and due date that the speaker actually mentioned. Use plain sentences suitable for reading aloud.

4. Click **+ Text** again and change this third step’s **Operation** to **audio.synthesize**. Click **Run workflow**. Open **Runs → Result metadata** on the workflow to inspect the transcription and recap. In **Media**, play or export the new WAV under **History**.

#### Dictate a quick thought

For a short thought you want to edit immediately, open **Media → Transcribe**, hold **Hold to talk**, speak, then release. Allow microphone access if macOS asks. Correct the words in **Transcript draft**, then copy them into a chat or document before leaving the tab. The raw microphone capture is temporary. Use a saved recording for the workflow above.

#### Ask a question about the sound

In **Media → Understand audio**, select the clip, enter **What words are spoken in this recording?**, and click **Analyze audio**. The installed Qwen2-Audio model listens to the waveform. Read its answer in **Runs → Outputs**.

[Open Media](#screen-media)

### Make a soundtrack for a short video

**You’ll need** a description of the scene and a line of narration. **You’ll get** separate audio files to arrange and mix in your video editor. Try a three-second piano intro, a door closing, and a spoken line.

#### 1. Make the music cue

Open **Media → Generate audio**. Select **Music**, leave **Recipe** on **Auto**, enter the prompt below, and set **Duration (seconds)** to **3**. Click **Generate audio**.

> Slow instrumental piano with a quiet bass line.

#### 2. Make a single sound effect

On the same screen select **Sound effect**. Set **Duration (seconds)** to **2**, enter the prompt below, and click **Generate audio**. The Mac queues the second request if it is still making the piano cue.

> A single wooden door gently closing in a quiet room.

#### 3. Make the voiceover

Open **Media → Speak**. In **Text to speak**, enter **Come in. The coffee is ready.** Leave **Voice** blank for the default or enter an installed macOS voice name. Click **Synthesize**.

#### 4. Listen and export

Open **Runs** to see when each job finishes. Return to **Media** and play each file in **History**. Use **Export** under each clip. If the music masks the voice or the door lands too early, adjust their levels or timing in your editor.

Play each result in Media and export the WAV if you want to compare the clips outside Workbench. The reference runs produced stereo audio at 44.1 kHz.

[Open Media](#screen-media)

## Coding and agents

### Choose a coding or agent mode

**For advice on a snippet**, paste it into **Workbench → Chat** and ask for a review. Include the language, expected behavior and smallest input that demonstrates the issue. The answer is text you can discuss and branch.

**For a question about an existing project**, add its folder in **Folders** (**Knowledge** in Power mode). In **Chat**, choose **Attach → Attach project folder** and select the folder. In Power mode, choose **Workbench → Folder**. This reads indexed passages and cites the matching files. You can also use **Ask with this source** on the folder card. Search by a function name, error string or configuration key, then open the cited file and line to check the answer. Folder search works locally even with the model server stopped.

**For a change across files**, choose **Chat → Attach → Start code task** or **Workbench → Code** in Power mode. Add and select the Git repository root. A subfolder alone only grants access for folder questions. The agent can list, search, read and write files in a separate checkout and run the checks you approved. Removing the folder revokes its check approvals, even if you add the same folder again. Start with [Implement a feature across files](#implement-a-feature-across-files).

**For a local assistant that calls tools**, use **Connections → Local Codex client**. It runs the Codex CLI in a temporary, read-only workspace. The gateway can delegate specific new Workbench jobs. The client profile disables multi-agent spawning. Use the Code operation when the task needs a project patch.

**For a repeatable sequence**, use **Workflows**. You specify the order and decision conditions. The editor offers chat, decision, transcription and speech. For a larger software project, move the evidence between Knowledge, Code and review yourself at the end of each milestone. A workflow has no repository-writing stage.

[Open Knowledge](#screen-knowledge) · [Open Workbench](#screen-workbench) · [Open Workflows](#screen-workflows)

### Ask about a project and review a fix

#### Find an answer with a file and line number

1. Open **Knowledge → Add folder…** and select the **docs** folder inside your source checkout. Wait for the folder card to show its file count.
2. In **Query**, type **Which image model was tested for changing the color of a cup?** To inspect matching passages yourself, choose the folder under **Source** and click **Search**.
3. For a written answer, click **Ask with this source** on that folder’s card. Open **Runs → Outputs**. Check the cited file and line before using the answer. The compatibility report records cup edits with both FLUX 3 and FLUX.2.

#### Get a reviewable patch for a failing test

1. Add a Git repository under **Knowledge**. If the project has a test command, you can approve its exact executable and arguments under **Project checks**. Approved commands run project code under your Mac user account.
2. In **Workbench**, choose **Code** under **Operation** and select the repository under **Workspace source**. Describe one failing behavior in **Task** and click **Send**. For a project with an addition test, try this request.

> The addition test for add(2, 3) expects 5. Read the test and the implementation, fix the calculation, and leave the test intact.

3. Open **Runs → Outputs** to review the patch. **Result metadata** includes the separate working copy’s path and the check results. Compare the actual result with the failing test before applying the patch to your branch.

[Open Knowledge](#screen-knowledge) · [Open Workbench](#screen-workbench)

### Implement a feature across files

**Goal:** add a preview mode to a command-line file renamer. Adapt the example to a Git project you own with a committed starting revision and a small automated check. You will get a separate worktree to inspect. The arithmetic fix in the preceding recipe was verified on this Mac. This feature is a walkthrough for your own repository.

1. Open **Knowledge → Add folder…** and choose the repository root. In **Query**, search for a distinctive existing command or option. Ask **Where does this command parse arguments and where does it rename a file? Cite the files and lines.** Use those names in the implementation request.
2. Under **Knowledge → Project checks**, select the source, enter a descriptive **Name**, the **Executable (absolute path)** and its **Arguments (one per line)**, then click **Approve check**. For a Node project with built-in tests, use the absolute path returned by **command -v node**, then enter **--test** and the actual test filename on separate lines. Use a test that runs from a fresh checkout. Approved programs execute project code under your Mac account.
3. Open **Workbench → New chat → Code**, then choose **Workspace source**. Use a local model that supports tool use or structured actions. For a bigger project, name the entry point and one observable acceptance test. Try this prompt.

> Add a --dry-run option to the existing rename command. Print each proposed old and new filename in the same order as a normal run. A dry run must leave the directory unchanged. Reuse the existing naming logic, update the help text, and add a test with two files. Run the approved project check and summarize which files changed.

4. Follow the job in **Runs**. Read the output and expand **Result metadata**. Inspect **worktree.path**, **status**, **diff**, **receipts** and **checks**. A passing **git diff --check** checks patch formatting. Look for the separate named project test and its exit result.
5. In the returned checkout, read the implementation and the test. Check that the test inspects the directory after preview and that ordinary renaming still works. Inspect any untracked files shown by **git status --short** individually. Plain **git diff** can omit new files.

**If the agent stops early**, retain the worktree path. Code runs have a 20-step limit. Repeated calls, a failed approved check or an interrupted write can end a run before it produces a final patch. Inspect the current files and recorded effects before resubmitting. Narrow the next milestone to one behavior.

[Open Knowledge](#screen-knowledge) · [Open Workbench](#screen-workbench) · [Review and carry a patch forward](#review-and-carry-a-patch-forward)

### Review and carry a patch forward

Use this when a first feature works and you want the next agent run to build on it. Each Code run starts at the selected source repository's **committed HEAD**. Uncommitted changes in your original checkout or in a previous agent worktree are outside that starting snapshot.

1. In **Runs → Result metadata**, copy **worktree.path**. Open that folder in your editor or Git client. Check **worktree.base** against the revision you intended. Review tracked changes and every new file listed in the status.
2. For a second opinion, start a fresh **Workbench → Chat**. Paste the acceptance criteria, the relevant diff and the actual test output. Ask the reviewer to identify a concrete counterexample and cite the changed line. Supply the contents of new files separately.

> Review this preview-mode patch. Find an input that might still rename a file or print the wrong destination. Identify the line involved, explain the effect, and give one test that would distinguish correct behavior. Say when the evidence is insufficient.

3. To keep the patch, create a branch in the returned worktree, stage only the reviewed files, and commit with your Git client. In your target checkout, bring that commit onto the intended branch by cherry-picking or merging it. Resolve any conflicts and rerun the project check there. If you decline the change, your original branch needs no patch.
4. Once the target branch contains the reviewed milestone, select its repository in a **new Code run**. For example, ask it to add JSON output for preview mode using the same test fixture. Include the accepted behavior and the next test in the new prompt.

This plan → implement → review cycle works with distinct model choices at each handoff. The checked-in change and the test output are the handoff between runs.

[Open Runs](#screen-runs) · [Open Workbench](#screen-workbench)

### Build a small app in milestones

Suppose you want a local reading-list app that can add a title, mark it as finished and reopen with the same list tomorrow. Treat each observable behavior as a milestone you can accept or revise.

1. **Prepare the project.** Create or choose a Git repository with at least one commit. For a new project, commit a short README with the intended behavior, chosen language and command for running it. Register the repository in **Knowledge**. The Code operation needs a committed starting point.
2. **Plan in Chat.** Paste the brief and ask for the smallest end-to-end slice, its test and what can wait. For this example, a reasonable first slice is **add a title, save it locally, close and reopen, see the same title**. Save the acceptance criteria in the project or paste them into the next request.
3. **Implement one slice in Code.** Select the repository under **Workspace source**. Ask for the smallest change that passes that acceptance test. Approve the repository's exact test command under **Knowledge → Project checks**. Review the resulting worktree and run the app from that checkout using the project's own instructions. Exercise the feature yourself.
4. **Review and integrate.** Compare the observed result with the acceptance criteria. Check the test output and changes, then bring the accepted commit into the target branch. Only now start a new Code job to add **mark a book as finished and keep its status after reopening**.
5. **Prepare a handoff.** Supply the actual accepted changes and test results to Chat. Ask for a release note and a checklist for another person to reproduce the two behaviors. You can run the same handoff repeatedly with a [decision workflow](#build-a-workflow-with-a-decision).

If a slice fails, keep the worktree and capture a concrete input and observed output. Use that information to narrow the fix. This recipe uses one project, successive agent runs and explicit review. Publishing or deploying the finished application is a separate action you perform using that project's release process.

[Open Knowledge](#screen-knowledge) · [Open Workbench](#screen-workbench)

### Run a local Codex tool session

You need the local Codex CLI and a loaded, on-device LM Studio text instance. In **Models**, expand the variant and check **Instances → ctx** for at least **16,384**. If it is smaller, reload the model with enough context in LM Studio and click **Connections → Inspect runtimes**. Direct GGUF and MLX workers can answer other tasks but do not qualify for this client launcher.

1. Open **Connections → Local Codex client**. Choose the loaded **Model**, leave **Direct** unchecked and enter this **Prompt**.

> Use one local shell command to print WORKBENCH_READY. Report the exact output.

2. Click **Run via Codex**. Open the resulting job in **Runs**. Inspect the reply and the **events** in **Result metadata** for the command-execution item as well as the agent message. An answer that merely repeats the marker does not establish tool use.
3. For a practical read-only task, paste a small diff, acceptance criteria and test output. Ask for the highest-risk missed case and a candidate regression test. The launcher starts in an empty temporary workspace with an isolated profile. It does not inherit the folder selected in Knowledge.
4. To try a delegated task in gateway mode, ask **Use the Workbench tool to synthesize “The review is ready.” Return the job ID.** Check for a real job in **Runs**, then play the audio in **Media**. A prompt alone cannot guarantee tool selection. On this Mac the client completed a shell tool round trip, while the tested model selected the optional Workbench bridge inconsistently.

**Gateway and Direct.** Gateway mode schedules model requests and exposes a scoped local MCP tool connection. A client can check capabilities, submit supported new jobs, follow or stop its own jobs and read bounded portions of their outputs. Direct mode reserves the selected LM Studio binding for the session and omits that bridge. Other inference can queue until the direct session releases its slot.

[Open Connections](#screen-connections) · [Open Runs](#screen-runs)

### Build a workflow with a decision

**Goal:** turn release notes into a checklist only if a required check failed. This is a three-stage example of conditional work. It produces a draft handoff for a person to use.

1. Open **Workflows**. In **Goal**, enter **Release evidence: required build passed, required restore test failed, optional screenshot review pending.** Leave step 1 on **chat**. Set **Instruction** to **Extract each required check and its result, using one line per check.**
2. Click **+ Decision**. In **Question**, enter **Should we hold this release? Choose hold if any required check failed, otherwise ready.** In **Choices**, enter **hold** on one line and **ready** on the next.
3. Click **+ Text**. In **Only when previous equals**, enter **hold** exactly. Set **Instruction** to **Write a short checklist for a release on hold: record the failing check, assign an owner, reproduce it, and rerun it before sign-off.** The text step after a decision receives the selected label. Put any fixed context it also needs in its instruction.
4. Click **Run workflow**. Open **Runs → Result metadata → outputs**. Check the extracted statuses, decision value and final checklist. Change the goal to say that both required checks passed and rerun. With a **ready** decision, the final stage should be marked **skipped**. Inspect each stage if the outcome differs.

The editor supports up to eight ordered steps. A conditional step must immediately follow a decision. Transcription belongs first with a selected recording and speech synthesis belongs last. **Retries** allows one retry for invalid model output. For an audio example, see [Turn a recording into a spoken recap](#turn-a-recording-into-a-spoken-recap).

[Open Workflows](#screen-workflows) · [Open Runs](#screen-runs)

## Decisions and evaluations

### Classify notes and compare models

#### Label support notes with a rule

Choose **Decisions** in the sidebar to open **Decision Lab**. This example sorts support notes using a tag that your team already puts in the text.

1. Choose **rules**. In the evidence text field enter **[billing] Please resend my invoice.** In **Question**, enter **Which queue gets this note?**
2. Under **Choices**, put **Billing** on the first line and **General** on the second. In **Contains**, enter **[billing]**, including the brackets. Click **Run decision**.
3. **Results** should show **Billing**. Remove the tag from the evidence and run it again. The result should change to **General**. The rule checks the exact, case-sensitive text.

Use **structured** when you want a text model to interpret the evidence and select a label. **Candidate** scores all supplied choices. A candidate score measures a model’s relative preference among those labels. **Native** requires a compatible System One decision model, which was absent from the verified installation.

#### Choose a model for invoice-number extraction

1. In **Evaluations**, paste this into **Task prompt**. Enter **AC-1042** in **Expected answer**.

> From “Invoice AC-1042 is due Friday; purchase order PO-77 is attached,” return only the invoice number.

2. Under **Models to compare**, select two available chat models and click **Run comparison**. Check which model returned just **AC-1042**, whether it added extra prose, and how long each took. A useful second case puts the purchase-order number first.
3. Once you have tried representative cases, **Routing evidence → Use for chat** makes a model your chat preference. **Restore previous preference** reverses that choice. You can also keep **Auto** and pin a model for a single task.

[Open Decisions](#screen-decisions) · [Open Evaluations](#screen-evaluations)

### Measure a model on your own examples

**Goal:** pick a model for a recurring task. Use a few cases where you already know the answer. For example, try an invoice with two identifiers, one with the purchase-order number first, and one containing only an invoice number. Write down the expected answer before running each case.

1. In **Models**, expand a local **chat** model and click **Probe compatibility** for a small functional check. The probe asks for the word **READY**. Use a real evaluation for the work you care about.
2. In **Evaluations**, enter one case in **Task prompt**, its literal answer in **Expected answer**, and select the same models for each case. Click **Run comparison**. Repeat with the next input. The exact-match metric trims surrounding whitespace. Extra explanation can turn an otherwise correct number into a mismatch.
3. Inspect each answer and elapsed time. **Blind review → Prefer this answer** lets you record a preference before model names are revealed. Under **Routing evidence**, compare the number of cases as well as accuracy and average time. A first load can affect timings. **Use for chat** applies a preference and **Restore previous preference** rolls it back.

**When probabilities matter.** For native or candidate decisions, save the model fingerprint, rubric fingerprint, labels and complete probabilities from real runs alongside the verified outcome for each example. In **Evaluations → Probability calibration**, **Fit and measure** takes a JSON dataset with those fingerprints, method, inputDomain, labels, and examples containing source, actual and probabilities. Include at least three independent source groups so the fitter can hold out entire groups. Reuse the same label set across examples. Inspect the held-out accuracy, Brier score and log loss before relying on the probabilities. Calibration is matched to its model, rubric and input domain.

[Open Evaluations](#screen-evaluations) · [Open Decisions](#screen-decisions)

## Running the studio

### Check an offline library before travel

1. Open **Models → Verify offline library**. Select the folder that holds the installed task files. A removable drive appears under its mounted name.
2. Select the tasks you will need. For transcription, supply a short recording. For document processing, choose a sample page. Semantic search uses an indexed folder from Knowledge. Group tasks by input type when several need a file.
3. Start verification. Workbench reads pinned components and checks the installed runtime and bindings. Large weights can take time to hash. After the files pass, a small inference job appears in **Runs**. The Qwen4 vision check uses a bundled two-color image.
4. A passing row identifies the tested model. A missing shard, mismatched checksum, disconnected drive or missing input appears beside the affected task. Reconnect the library or rerun the task installer as indicated, then verify again. The verification itself works offline.

### Describe a picture without LM Studio

In **Models → Set up a task**, choose **Chat with images using Qwen4-35B-A3B**. Check the storage and memory estimates and choose the destination. Setup verifies the Q4_K_M shards and the matching Q8 projector against the same publisher revision. If you already keep these exact GGUF files together, add their folder to the inventory and use **Verify local vision projector** on the model.

In **Workbench → Vision**, attach a PNG or JPEG and select the direct Qwen4 llama.cpp binding. Try “What colors appear on the left and right?” The automatic direct vision profile uses a 16,384-token context. The first run loads the weights. Open **Runs** to see the model, the effective context and the projector used.

### Explain a slow run and compare settings

1. Open the job in **Runs** and expand its activity and insights. An image job with caption expansion can show a prompt-writing stage followed by an image-rendering stage. Compare requested dimensions with the renderer settings and inspect the memory samples during a wait.
2. Under **Connections → llama.cpp runtime profiles**, choose a direct GGUF and create a named configuration. Pick an installed build, context, batch and micro-batch sizes, KV cache types and sampling parameters. Save the configuration, select it and activate it for the model. Compare **Currently running** with **Next launch**. Run a probe or a labeled evaluation with that configuration.
3. In **Evaluations → Performance notebook**, select two samples. Use the same prompt, expected answer and model for a settings comparison. A cold sample includes loading. A warm sample reused an instance. Time to first token and elapsed time start at admission. Prompt and decode speeds come from runtime counters when available. The memory peak is sampled system-wide and includes other applications.
4. Export the selected rows as JSON, CSV or Markdown. JSON preserves the full sample record. Export a runtime profile separately to reproduce its launch settings on another Mac. Select a local model after import and install the same build there. Older runs can still be opened, and newly recorded stages provide the detailed measurements.

### Find results and recover a run

**Where did my work go?** Open **Activity → Outputs** and search for a word from the prompt. For a larger library, click **Load older runs** to include earlier work. Expand a finished run to see its image, audio player, or text. Choose **View image**, then **Actual size** to inspect details. **Export** saves a copy. **Media → History** also includes imported assets. Conversations stay in **Workbench → Sessions**.

**How do I delete runs from Activity?** Click the trash icon on a finished run or choose **Select**, check the runs you want to remove, and click **Delete selected**. Review the list and confirm. This permanently removes those entries from Activity. Chats, generated files, and the underlying run records stay on this Mac. Running and queued jobs must finish or stop first.

**What is running?** Click **Queue** in the top bar from any screen. The window lists running and waiting jobs, including their place in the scheduler queue when assigned. Click **Timeline** for the stages already reached. Close the window to return to your draft. Use **Issues** for failed or interrupted runs. **Clone as new** submits the saved input, attachments, model selection and settings again.

**How far along is it?** Draw Things reports its sampling step count. Encoding, loading and saving have their own labels. For stages without measured totals, watch the current activity and elapsed time. The optional local prompt writer runs before the image model. Leave the rewrite box clear to send your words straight to FLUX.

**Why is there a memory wait when the Mac has free RAM?** The scheduler checks both system headroom and the Workbench budget in **Settings**. The waiting job shows which check blocked it and the memory figures. Workbench rechecks loaded models while waiting, including after you unload one in LM Studio.

**I want to stop one job.** Open **Runs** and click **Stop** on its row. **Stop all** in the top bar also pauses new work. Click **Resume** when you are ready for queued work to start. A shared engine can take time to acknowledge cancellation.

**My model or recipe is missing.** Check that the folder where you saved the model is available. Open **Connections → Inspect runtimes**, then **Models → Installed models → Refresh inventory**. Check that the recipe supports the operation you selected. For an LM Studio model, start its local server. Draw Things image generation can run independently. New model downloads are a separate action under **Models → Catalog**.

**My chat is too long.** Start a **New chat** with a short summary and the next question, or use **Model & routing** to choose an eligible model with a larger loaded context.

**I need a backup.** In **Settings → Backup**, click **Back up now…** and choose a parent folder. Workbench creates a dated backup with the database, media, and manifests. Model weights and repository working copies live separately. **Settings → Storage and privacy** shows the active data location. Its history-retention value of **0** keeps history indefinitely.

Press **Command+K** to jump to a screen. For recovery, see [Back up, restore and move your library](#back-up-restore-and-move-your-library).

[Open Runs](#screen-runs)

### Keep a conversation or reuse a preference

**For follow-ups on one task**, continue the same **Workbench** session. Earlier completed turns supply context. A follow-up to a photo question can still need the vision model because the earlier attachment is part of the conversation.

**To try two directions**, expand a finished turn in **Sessions** and choose **Branch**. Ask for a concise technical explanation in one branch and a beginner version in the other. Use **New chat** when the next task should start with a fresh history.

**For a preference across conversations**, open **Settings → Memory → Add fact**. Enter **Use metric units for product dimensions**, enter a source such as **My style guide**, select **Use in chat** and click **Save memory**. Start a new chat and ask for a product specification with units. Return here to edit, disable or remove the fact, then save. Enabled facts are included in chat and vision requests.

**To share a result**, use **Copy** for text and **Media → History → Export** for an image or recording. **Read aloud** on a finished chat or vision turn plays the reply. **Media → Speak → Synthesize** creates a separate audio asset you can export.

[Open Workbench](#screen-workbench) · [Open Settings](#screen-settings)

### Diagnose a missing model or stalled job

| What you see | What to inspect | How to recover |
| --- | --- | --- |
| Local coordinator is up, LM Studio disconnected | LM Studio's local Developer server and **Settings → LM Studio port** | Match the port and inspect runtimes. For a 401, configure the local Keychain token. Direct models, media workers and the guide are independent of that server. |
| A model is installed but a task has no route | **Models → Installed models**, the selected variant, the volume, and any pin | Clear the pin or select a model supporting that operation. For audio or image engines inspect the recipe's reason in Connections. Refresh inventory after reconnecting a drive. |
| Codex picker is empty, or launch rejects its context | Actual loaded instance under **Models → Instances** | Load a local LM Studio text model with **ctx ≥ 16384**. Refresh inventory, reopen Connections and select it again. |
| The model returns an empty reply on an image | Input format, model capability, and available reply budget | Use a PNG or JPEG below 8 MiB in Vision. Try another vision binding. General chat and image generation use different operations. |
| Queued, waiting for memory, or admission paused | Look at **Active**, **Queued**, **Pressure**, and **Resume** in the top bar | Let the active stage or direct Codex session finish. Free memory if pressure is high. If admission was paused, click **Resume**. **Settings → Headroom (GiB)** reserves space for macOS. |
| The microphone produces an empty draft | Check microphone access in macOS and the input device | Hold the control through a short audible phrase, then release. Silence can yield zero segments. Try a saved recording in Transcribe to distinguish capture from model setup. |
| A write or submission was interrupted | Look for the original job in **Runs**, and for a Code task inspect its worktree and receipts | If the composer offers **Retry with same key**, retry the unchanged submission there. Inspect existing edits before requesting new work. For a fresh media run, reselect its source asset and recipe in Media. |

Open **Settings → Storage and privacy → Show local diagnostics** for runtime and scheduler details. **Connections → Inspect runtimes** rechecks live bindings. **Models → Installed models → Refresh inventory** updates their listing.

[Open Settings](#screen-settings) · [Open Connections](#screen-connections) · [Open Runs](#screen-runs)

### Back up, restore and move your library

The active data directory is shown under **Settings → Storage and privacy**. The default is **~/Library/Application Support/Local AI Workbench**. It contains the database and imported or generated assets. The external model directories and Git repositories have their own locations.

1. **Make a backup.** In **Settings → Backup → Back up now…**, choose the parent folder on a trusted volume. Wait for **Backed up to** and record the dated directory. The snapshot includes the database, immutable media, checksums and repository mutation receipts. Back up the model weights, repositories, worktrees and worker environments separately. Keychain credentials are managed by macOS.
2. **Restore to a new location.** In Terminal, open the **aistudio** project directory. Run the first command below, substituting the actual paths. The destination must be a new directory. Restore verifies the snapshot and creates a separate library. To inspect it independently, quit the active app, then run the bundled executable with **WB_DATA_DIR** set to the restored path as shown below. Reopen the app normally to return to the usual library.

~~~sh
node dist/cli.cjs restore "/path/to/dated-backup" "/path/to/restored-library"
WB_DATA_DIR="/path/to/restored-library" "$HOME/Applications/Local AI Workbench.app/Contents/MacOS/local-ai-workbench"
~~~

3. **Move the active library.** Quit Workbench, leave **WB_DATA_DIR** unset and run **node dist/cli.cjs storage move "/path/to/new-library"** from the project directory. This makes a verified copy and changes the desktop's active location. The source remains available for recovery. Reconnect the destination volume before reopening the app.
4. **Manage retention.** In **Storage and privacy**, **0** keeps history indefinitely. A positive limit followed by **Apply history retention** clears expired inactive history. Saved media and turns referenced by branches have separate retention. **Clear temporary files** cleans temporary working directories.

[Open Settings](#screen-settings)

### Submit and watch a job from Terminal

Use this when you want a repeatable local script. The CLI and desktop share the coordinator, run history and queue. Open the app first. In Terminal, change to the **aistudio** directory and use the project's Node runtime.

1. Run **node dist/cli.cjs status** and **node dist/cli.cjs models list**. This reads the current local connection descriptor. The Workbench API uses its own changing loopback port and private session credential. Port **1234** belongs to the default LM Studio connection.
2. Submit this example. It uses a deterministic decision so it runs with LM Studio stopped.

~~~sh
request='{"operation":"decision","prompt":"[billing] Resend the invoice.","idempotencyKey":"guide-invoice-1","options":{"method":"rules","question":"Which queue?","choices":["Billing","General"],"contains":"[billing]"}}'
node dist/cli.cjs jobs submit "$request"
~~~

3. Copy **id** from the returned job. Run **node dist/cli.cjs jobs watch JOB_ID**, replacing **JOB_ID** with that value. Expect **Billing**. The same run is visible under **Runs**. Repeating the unchanged submission with the same key retrieves that job. Give a changed or intentionally new request a new key.
4. For model-backed tasks, **node dist/cli.cjs route @task.json** previews the model for a request saved as JSON. **jobs submit @task.json** submits it. **jobs cancel JOB_ID** requests a stop. **node dist/cli.cjs --help** lists workflows, evaluations, backup and client commands.

**For client integrations**, use the authenticated Workbench API or its scoped MCP bridge. A saved job has an ID independent of a client connection. An integration can recover its own job after reconnecting and read its own generated assets. For interactive delegation, follow [Run a local Codex tool session](#run-a-local-codex-tool-session).

[Open Runs](#screen-runs)
