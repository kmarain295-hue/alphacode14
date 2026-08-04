# Task ID: REAPPLY-BACKEND

**Agent:** main (Z.ai Code)
**Task:** Reimplement all prior backend/LLM/tools customizations on the freshly cloned bolt.diy at /home/z/bolt.diy. Scope: backend/LLM/tools only (no UI components, no styles, no settings stores).

## Work Log

### Reference
- Read /home/z/my-project/worklog.md sections SDK-PROVIDER (~line 723), SDK-VLM-IMAGE-TO-TEXT (~1058), TOOLS-SDK-INTEGRATION (~1304), REAPPLY-ALL (~1494), REAPPLY-ALL-2 (~1965), WEB-SEARCH-READER-502-FIX (~2087), FIX-502-TTS-WEBREADER-UNLIMITED-TOKENS (~1728), TOOLS-OCR-AGENTBROWSER + FIX-ALL-TOOLS (~1654). These contain the complete changelog of every backend file change ever made.
- Confirmed /etc/.z-ai-config still exists with baseUrl=https://internal-api.z.ai/v1, apiKey=Z.ai, chatId/userId/token (JWT).
- Confirmed dev server running on port 3000 (PID 5252, HTTP 200). HMR picks up changes; no restart needed.
- Confirmed TypeScript must pass: `npx tsc --noEmit -p tsconfig.json | grep -vE "functions/\[\[path\]\].ts|node_modules|examples/|skills/"` → ZERO errors in edited files.

### Reverted z-ai.ts to original git state
- `cd /home/z/bolt.diy && git checkout app/lib/modules/llm/providers/z-ai.ts` — restored the upstream Z.ai provider (uses JWT-generated token against the public coding-plan endpoint, requires real Z.ai API key in id.secret format). Now that we have a separate SDK provider (sdk.ts) for the pre-provisioned internal API, z-ai.ts stays as the upstream original for users who have real Z.ai API keys.

### NEW FILE: app/lib/modules/llm/providers/sdk.ts
- SdkProvider class extending BaseProvider.
- name = 'SDK', config = {} as any (no apiTokenKey, no baseUrlKey — no user API key required).
- labelForGetApiKey = 'Pre-configured (no key needed)', icon = 'i-ph:plugs-connected'.
- loadSdkConfig() reads ./.z-ai-config, ~/.z-ai-config, /etc/.z-ai-config (cached, same search order as z-ai-web-dev-sdk).
- fetchWithRetry(): retries 502/503/504 + network errors up to 3 attempts with exponential backoff (1s/2s/4s). Wired into createOpenAI({ fetch: fetchWithRetry }) so ALL LLM calls auto-retry on transient ALB errors.
- getModelInstance() builds SDK headers (X-Z-AI-From: Z, X-Chat-Id, X-User-Id, X-Token), creates OpenAI-compatible client pointing at the internal API, uses .chat(model) to force /chat/completions endpoint.
- 21 staticModels:
  * GLM-4 Plus family (6): glm-4-plus, glm-4-air, glm-4-airx, glm-4-flash, glm-4-flashx, glm-4-long
  * GLM-4V original vision (3): glm-4v, glm-4v-plus, glm-4v-flash
  * GLM-4.5 family (4): glm-4.5, glm-4.5-air, glm-4.5-airx, glm-4.5-flash
  * GLM-4.6 (1): glm-4.6 (200K)
  * GLM-5 family (4): glm-5, glm-5-turbo, glm-5.1, glm-5.2
  * Advanced vision (3): glm-4.5v, glm-4.6v (Most Advanced), glm-5v (Latest)
- All models: maxCompletionTokens=16384.
- Uses DEFAULT imports (import fs from 'node:fs') NOT named imports to avoid Vite browser externalization errors.

### NEW FILE: app/lib/.server/llm/sdk-vlm.ts
- Exports: SDK_VISION_MODEL='glm-4.6v', loadSdkConfig(), describeImageWithVLM(imageDataUrl), convertMessageImagesToText(messages).
- describeImageWithVLM() POSTs to ${baseUrl}/chat/completions/vision with model=glm-4.6v, thinking={type:'disabled'}. Returns the VLM's text description. In-memory cache (Map keyed by data-URL fingerprint: length + first 64 chars + last 32 chars) prevents re-processing same image across chat turns.
- convertMessageImagesToText() iterates user messages, finds image FileUIParts (type:'file', mimeType starts with 'image/'), reconstructs data URL, calls describeImageWithVLM, replaces each image part with a text part containing "[Uploaded image — analyzed by VLM (glm-4.6v): <description>]". Also handles experimental_attachments. Non-image parts and non-user messages pass through unchanged.

### NEW FILE: app/lib/.server/llm/sdk-tools.ts
- getSdkTools(enabledToolKeys: string[] | undefined | null): ToolSet — returns only the tools whose key is in the enabled list. If SDK config can't be loaded, returns empty set (chat flow unaffected).
- 12 SDK tools with execute functions, each POSTing to the ZAI backend using .z-ai-config credentials + 'X-Z-AI-From: Z' header:
  1. sdk_llm → POST /chat/completions (model: glm-4.6) → returns {text}
  2. sdk_vlm → POST /chat/completions/vision (model: glm-4.6v) → returns {description}
  3. sdk_tts → POST /audio/tts (model: doubao-tts, response_format: wav) → saves WAV to /tmp/bolt-media, returns {audioUrl}
  4. sdk_asr → POST /audio/asr (file_base64 field, strips data-URL prefix) → returns {transcript}
  5. sdk_image_generation → POST /images/generations (model: doubao-image-2, normalizeImageSize enforces 512-2880px multiples of 32, max 2^22 pixels) → downloads hosted URL, saves locally, returns {imageUrl}
  6. sdk_image_edit → POST /images/generations/edit → same download + serve pattern
  7. sdk_image_search → POST /images/search (uses `count` param NOT `num`, parses results[].original_url + results[].caption) → if 0 results, falls back to AI image generation (3 parallel calls to /images/generations)
  8. sdk_video_generation → POST /video/generation, polls GET /async-result?id={taskId} up to 90s checking task_status === 'SUCCESS' → returns {videoUrl}
  9. sdk_web_search → POST /functions/invoke (function_name='web_search', arguments NOT parameters) → parses { result: [...] } wrapper, normalizes to {title, url, snippet}, trims snippets to 300 chars
  10. sdk_web_reader → POST /functions/invoke (function_name='page_reader') → parses { result: { data: {...} } } wrapper, strips HTML (removes script/style/nav/header/footer, converts block tags to newlines, decodes entities), truncates to 5000 chars
  11. sdk_ocr → POST /chat/completions/vision with OCR-specific prompt + thinking:{type:'disabled'} → returns {text}
  12. sdk_agent_browser → runs `agent-browser open {url}` → `read` → `close` via execFile → returns {content}
- fetchWithRetry() on all HTTP calls (3 attempts, 1s/2s/4s backoff for 502/503/504 + network errors).
- saveMediaFile() writes to /tmp/bolt-media/<uuid>.<ext>, returns /api/media?id=...&ext=... URL (avoids sending large base64 to the LLM, which causes 502 on the second LLM call).
- normalizeImageSize() enforces ZAI's constraints: 512-2880px, multiples of 32, max 2^22 pixels (fixes the "size的长宽均需满足512px-2880px之间" 400 error when AI requests 256x256).

### NEW FILE: app/routes/api.media.ts
- Remix loader serving binary media files from /tmp/bolt-media/.
- Reads ?id= and ?ext= query params. Validates id is UUID format, ext is alphanumeric. Blocks path traversal (resolved path must stay within MEDIA_DIR).
- Returns file with correct Content-Type (audio/wav, image/png, video/mp4, etc.) + Cache-Control: public, max-age=86400, immutable.

### EDIT: app/lib/modules/llm/registry.ts
- Added `import SdkProvider from './providers/sdk';`
- Added `SdkProvider` to the export block.

### EDIT: app/routes/api.chat.ts
- Added `import { getSdkTools } from '~/lib/.server/llm/sdk-tools';`
- Added `interface CustomSystemPromptConfig { enabled: boolean; content: string; }`
- Added `enabledSdkTools?: string[]` and `customSystemPrompt?: CustomSystemPromptConfig` to request body type.
- Added `const sdkTools = getSdkTools(enabledSdkTools);` after body is parsed.
- Changed `tools: mcpService.toolsWithoutExecute,` → `tools: { ...mcpService.toolsWithoutExecute, ...sdkTools },` (MERGES SDK tools with MCP tools; MCP tools unchanged).
- Added `customSystemPrompt,` to both streamText calls (initial + continuation).
- Added HTML 502/503/504 error page detection in onError: if errorMessage contains `<html`, `<!doctype html`, `502 Bad Gateway`, `503 Service`, or `504 Gateway`, returns a user-friendly message instead of the raw HTML.

### EDIT: app/lib/.server/llm/stream-text.ts
- Added `customSystemPrompt?: { enabled: boolean; content: string };` to props.
- Added VLM conversion block after provider lookup: `if (provider.name === 'SDK')` → dynamic import + convertMessageImagesToText(processedMessages). Wrapped in try/catch so VLM failure doesn't break the chat (logs warning + continues with original messages).
- Added customSystemPrompt replacement logic: after building the default systemPrompt, if `customSystemPrompt?.enabled && content?.trim()`, REPLACES systemPrompt entirely with the user's custom prompt.
- Added <boltArtifact> protocol safeguard: if chatMode === 'build' and the custom prompt doesn't include `<boltArtifact>`, appends a minimal boltArtifact protocol instruction block so build mode continues to work.

### EDIT: app/utils/constants.ts
- DEFAULT_MODEL = 'glm-4.6' (unchanged from current).
- DEFAULT_PROVIDER changed from `llmManager.getProvider('Z.ai')` → `llmManager.getProvider('SDK')` (SDK is now the default provider — no API key required).
- Added `export const MAX_RESPONSE_SEGMENTS = 100;` and `export const MAX_TOKENS = 16384;` to app/utils/constants.ts (allows unlimited-length responses + up to 16K output tokens per segment).

### EDIT: app/lib/modules/llm/manager.ts
- getModelListFromProvider: changed `modelList.sort((a, b) => a.name.localeCompare(b.name));` → `modelList.reverse();` (sorts newest-first, putting latest models at the top of the dropdown).

### EDIT: app/lib/runtime/message-parser.ts
- Lines ~153 and ~185: changed `currentAction.filePath.endsWith('.md')` → `currentAction.filePath?.endsWith('.md')` (optional chaining prevents runtime crash when filePath is undefined for non-file actions).

### EDIT: app/lib/hooks/useMessageParser.ts
- extractTextContent: changed `.find()` (returns only first text part) → `.filter((item) => item.type === 'text').map((item) => item.text).join('\n')` (joins ALL text parts, so when AI emits text → tool_call → text (artifact in second text part), the parser sees the full accumulated text including the artifact).

### EDIT: app/lib/stores/mcp.ts
- defaultSettings.maxLLMSteps: 5 → 1000 (effectively unlimited).
- Added merge step in initialize(): if saved settings have maxLLMSteps < 1000, force-upgrade to 1000 (so returning users with old persisted settings get the new unlimited default).

### EDIT: app/lib/.server/llm/constants.ts
- MAX_TOKENS: 128000 → 16384.
- MAX_RESPONSE_SEGMENTS: 2 → 100.
- PROVIDER_COMPLETION_LIMITS: OpenAI 4096 → 16384, Github 4096 → 16384.

### Ran: python3 /home/z/my-project/update_models_v2.py
- Updated all 19 provider files with the latest model lists (321 models total): openai (24), anthropic (15), z-ai (15), google (11), deepseek (7), mistral (18), cohere (6), xai (15), groq (18), perplexity (5), together (22), cerebras (12), fireworks (20), huggingface (19), hyperbolic (15), amazon-bedrock (22), moonshot (9), github (23), open-router (45). Failures: 0.

### TypeScript verification
- `cd /home/z/bolt.diy && npx tsc --noEmit -p tsconfig.json 2>&1 | grep -vE "functions/\[\[path\]\].ts|node_modules|examples/|skills/"` → ZERO errors in any edited file. Only the pre-existing functions/[[path]].ts error remains (missing build artifact — unrelated to this task, present in the freshly cloned repo).

### End-to-end verification (curl + dev log)
- Dev log: "Registering Provider: SDK" ✓ (no warnings, registers cleanly).
- Basic chat (SDK + glm-4.6): `POST /api/chat` → streamed "OK" successfully. Token usage: prompt 2791, completion 3. ✓
- Web search tool: AI called sdk_web_search, got 5 live results, answered "The latest Node.js LTS version is 24.18.0." Token usage: prompt 8166, completion 44. ✓
- TTS tool: AI called sdk_tts, tool saved 72336-byte WAV to /tmp/bolt-media/, returned /api/media URL. Audio served via /api/media?id=...&ext=wav (HTTP 200, 72336 bytes). ✓
- Image generation tool: AI called sdk_image_generation with size="256x256" → normalizeImageSize auto-corrected to 512x512 → tool downloaded hosted image, saved 58474-byte PNG locally, returned /api/media URL. Image served via /api/media (HTTP 200, 58474 bytes). ✓

## Stage Summary
- All backend/LLM/tools customizations successfully reimplemented on the freshly cloned bolt.diy.
- 4 NEW files created: app/lib/modules/llm/providers/sdk.ts, app/lib/.server/llm/sdk-vlm.ts, app/lib/.server/llm/sdk-tools.ts, app/routes/api.media.ts.
- 8 files edited: registry.ts, api.chat.ts, stream-text.ts, constants.ts (utils), manager.ts, message-parser.ts, useMessageParser.ts, mcp.ts, constants.ts (.server/llm).
- 1 file reverted: z-ai.ts restored to original git state (now that sdk.ts handles the internal pre-provisioned API).
- 19 provider files updated via update_models_v2.py (321 models total).
- TypeScript: ZERO new errors. Only pre-existing functions/[[path]].ts error remains.
- Dev server: HMR picked up all changes; HTTP 200; SDK provider registers cleanly; chat + web_search + TTS + image_generation tools all verified working end-to-end via curl.
- No UI components (app/components/**), no styles (app/styles/**), no settings stores (app/components/@settings/**) touched — those are handled by other agents.
