# Local client contract

The desktop obtains a loopback endpoint and bearer token from its child coordinator. Development clients read the private connection descriptor in the active data directory. The endpoint changes after restart. Requests with an invalid bearer, host or browser origin are rejected. Inference endpoints are resolved from verified local inventory. Explicit publisher downloads use a separate acquisition path.

## Jobs and media

Submit `POST /api/v1/jobs` using the [Task schema](../packages/contracts/index.ts). Include an idempotency key and reuse it when retrying an uncertain submission. An identical request with the same scoped key returns its original job. Reusing a key with a different payload returns a conflict. Poll `GET /api/v1/jobs/:id` or resume the event stream at `/jobs/:id/events?after=N`. Read the timeline at `/jobs/:id/timeline`. Request a stop with `POST /jobs/:id/cancel`. A cancellation request can remain pending while a shared external process acknowledges completion.

For `chat` and `vision`, set `options.maxTokens` to a positive safe integer or `"max"` for the remaining context. Omit it to use the saved default (initially 4096) at submission. Set this default through `POST /settings/output-limit` with `{"maxOutputTokens":"max"}` or an integer. `GET /settings` returns the saved value. The model context, input, memory budget and runtime configuration determine the effective limit. Successful jobs report `result.requestedMaxTokens` and the numeric `result.maxTokens` alongside `finish` and `usage`. Reasoning and visible output share this budget.

Use `POST /route/preview` to inspect the chosen binding and alternatives. Use `GET /models`, `/instances`, `/recipes` and `/status` to inspect current state. `POST /runtimes/inspect` refreshes inventory. For images, `operation` is `image.generate` or `image.edit`. Supply reference artifact IDs in `assets`. `options` supports width, height, steps, seed and local caption expansion. The distilled Draw Things binding accepts up to ten reference images. Import local bytes at `POST /assets/import?name=...` and read verified outputs at `/artifacts/:id/content`.

### Chat routing

The boolean `autoMtp` in `GET /settings` defaults to true. Set it through `POST /settings` to control MTP requests on new, eligible model loads. Omitting it preserves the saved choice. Loaded models retain their current configuration.

Set `profile` to `auto`, `fast`, `balanced` or `best`. An explicit `model` pins that binding. Preview returns `decision` for ranked text operations. A successful chat or vision run stores its actual decision under `result.routing`. An ambiguous prompt may be reclassified locally when sent. The decision includes the category, difficulty, mode, evidence summary, estimated memory and a shortlist of alternatives.

- `GET /routing/profiles` returns per-binding capabilities and measurements. `POST /routing/profiles` takes `{"model":"ID","ratings":{"math":"strong"}}` and replaces that model’s ratings. Allowed values are `strong`, `neutral` and `weak`. Omit a category to use inference.
- `POST /jobs/:id/feedback` takes `{"vote":1}` for helpful, `-1` for unhelpful or `0` to clear. Only the latest rating counts.
- `POST /jobs/:id/regenerate` takes `model`, `sessionId` and `idempotencyKey`. It submits the same chat or vision request in a new branch excluding the original response.
- Evaluation options and individual cases accept an optional `category` from the [routing contract](../packages/contracts/routing.ts). Measurements follow the exact model fingerprint.

Structured, native and candidate decision methods use a question, choices and evidence. Rules use a literal contains condition. Optional scale and abstention labels are validated by the [decision contract](../packages/core/decisions.ts). Ordered workflow steps use the [workflow contract](../packages/core/workflow.ts). The [service routes](../apps/service/routes.ts) define installation, backup, source grants, calibrated evaluations and recommendations.

## First-run setup and acquisition

All routes use the authenticated `/api/v1` prefix. `GET /setup` reports host memory, available memory, the configured model budget, default model directory and detected chat and speech support. `GET /catalog` returns pinned publishers, download sizes, compatible recipes, worker readiness and a per-entry fit estimate. `fit.status` is `fits`, `too-large` or `unknown`. `currentlyLimited` describes temporary memory availability.

Submit `POST /catalog/download` with `repo`, a UUID `idempotencyKey`, and optionally an existing absolute `directory`. Omit the directory to use the user's model library. A known over-budget download returns HTTP 409 with `MODEL_TOO_LARGE` before transfer. Poll `GET /catalog/download/:id` or `GET /catalog/downloads`. To cancel, post to `/catalog/download/:id/cancel`. Retry with a new key and the same directory to resume. The complete entry's `file` holds the verified pipeline directory.

After completion, post `{downloadId, kind: "gguf"}` to `/catalog/use` for the standalone starter, or `{downloadId, kind: "recipe", recipeId}` for a matching recipe. The runtime must be installed. Existing local pipelines can also be registered through `/recipes/install`.

## CLI and scoped clients

Run `node dist/cli.cjs --help` for supported commands. The packaged CLI and Node interpreter also live under the app’s `Contents/Resources/workbench/`. For commands using storage directly in a packaged-only installation, set `WB_RESOURCES` to that directory.

The local Codex gateway builds an isolated client profile, advertises the selected loaded context and maps Responses requests to the scheduler. The exclusive direct mode reserves the local binding for the session and disables nested inference delegation. Workbench creates short-lived scoped grants. The maintained stdio MCP bridge exposes capabilities, inventory, route preview, task submission/status/cancel, decisions and bounded artifact reads. The coordinator owns a submitted job across client disconnects. Bridge reads are limited to granted jobs and their own outputs. The compatibility report records the actual client and model results.
