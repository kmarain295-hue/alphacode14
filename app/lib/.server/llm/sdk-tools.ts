import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import ZAI from 'z-ai-web-dev-sdk';
import { SDK_TOOLS, SDK_DEFAULT_ENABLED_IDS } from '~/lib/sdk-tool-registry';
import { createScopedLogger } from '~/utils/logger';

const logger = createScopedLogger('sdk-tools');

/*
 * The z-ai-web-dev-sdk client is async to construct, so we cache the promise.
 * It reads its baseUrl + apiKey from the environment config file
 * (/etc/.z-ai-config, ~/.z-ai-config, or ./.z-ai-config) — no user key needed.
 */
let zaiPromise: Promise<ZAI> | null = null;

async function getZai(): Promise<ZAI> {
  if (!zaiPromise) {
    zaiPromise = ZAI.create();
  }

  return zaiPromise;
}

/** Default vision model used by the OCR / image-understanding tool. */
const VISION_MODEL = 'glm-4.5v';

/**
 * Wraps raw 16-bit signed little-endian PCM data in a WAV (RIFF) container so
 * that browsers can play it via an <audio> element. Raw PCM has no headers, so
 * the browser cannot determine the sample rate / channels / bit depth and the
 * play button silently does nothing. We assume the Z.ai TTS default: 24 kHz,
 * mono, 16-bit.
 */
function pcm16ToWav(pcm: Uint8Array, sampleRate: number, channels: number): Uint8Array {
  const byteRate = sampleRate * channels * 2; // 16-bit = 2 bytes per sample
  const blockAlign = channels * 2;
  const dataLength = pcm.byteLength;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  // RIFF header
  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(view, 8, 'WAVE');

  // fmt sub-chunk
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // sub-chunk size (PCM = 16)
  view.setUint16(20, 1, true); // audio format (1 = PCM)
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample

  // data sub-chunk
  writeString(view, 36, 'data');
  view.setUint32(40, dataLength, true);

  // Copy PCM payload.
  new Uint8Array(buffer, 44).set(pcm);

  return new Uint8Array(buffer);
}

function writeString(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

/**
 * Detects the real image MIME type from the first bytes of a base64-encoded
 * image. The Z.ai image-generation API returns a `format` field that is
 * sometimes inaccurate (e.g. reports "png" while the bytes are actually JPEG),
 * so we sniff the magic-number prefix instead.
 */
function detectImageMime(base64: string): string {
  if (!base64 || base64.length < 4) {
    return 'image/png';
  }

  // JPEG: starts with /9j/ (base64 of FF D8 FF)
  if (base64.startsWith('/9j/')) {
    return 'image/jpeg';
  }

  // PNG: starts with iVBORw (base64 of 89 50 4E 47 0D 0A 1A 0A)
  if (base64.startsWith('iVBORw')) {
    return 'image/png';
  }

  // WebP: starts with UklGR
  if (base64.startsWith('UklGR')) {
    return 'image/webp';
  }

  // GIF: starts with R0lGOD
  if (base64.startsWith('R0lGOD')) {
    return 'image/gif';
  }

  return 'image/png';
}

/**
 * Polls the SDK's async-result endpoint until a video generation task finishes
 * (or times out). Video generation is asynchronous — the create call returns a
 * task id that must be polled.
 */
async function pollVideoResult(taskId: string, maxWaitMs = 120_000): Promise<string> {
  const zai = await getZai();
  const start = Date.now();

  while (Date.now() - start < maxWaitMs) {
    const res = await zai.async.result.query(taskId);

    if (res.task_status === 'SUCCESS') {
      const url = res.video_result?.[0]?.url || res.video_url || res.url || res.video;

      if (url) {
        return url;
      }

      throw new Error('Video task succeeded but no video URL was returned');
    }

    if (res.task_status === 'FAIL') {
      throw new Error('Video generation task failed on the server');
    }

    // Still PROCESSING — wait and retry.
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }

  throw new Error('Video generation timed out after 120s');
}

/**
 * Builds the full set of SDK-backed tools — each with a real `execute` function
 * that calls the z-ai-web-dev-sdk. These are merged into the streamText `tools`
 * option so the AI can autonomously decide which tool to call and the AI SDK
 * will run it, feed the result back to the model, and stream the tool call +
 * result to the frontend (rendered by <ToolInvocations />).
 */
export function buildSdkToolSet(contextImages: string[] = []): ToolSet {
  return {
    web_search: tool({
      description:
        'Search the web for real-time, up-to-date information (news, docs, current data). Use when the user asks about recent events or facts beyond your training cutoff.',
      parameters: z.object({
        query: z.string().describe('The search query'),
        num: z.number().min(1).max(20).optional().describe('Number of results (default 5)'),
      }),
      execute: async ({ query, num }) => {
        try {
          const zai = await getZai();
          const results = await zai.functions.invoke('web_search', {
            query,
            num: num ?? 5,
          });

          return {
            tool: 'web_search',
            query,
            count: results.length,
            results: results.map((r) => ({
              title: r.name,
              url: r.url,
              snippet: r.snippet,
              source: r.host_name,
              date: r.date,
            })),
          };
        } catch (error) {
          logger.error('web_search failed', error);
          return { tool: 'web_search', error: (error as Error).message };
        }
      },
    }),

    page_reader: tool({
      description:
        'Read and extract the full text content of a web page from a URL. Use to browse a specific page, fetch an article, or read documentation.',
      parameters: z.object({
        url: z.string().url().describe('The absolute URL of the page to read'),
      }),
      execute: async ({ url }) => {
        try {
          const zai = await getZai();
          const res = await zai.functions.invoke('page_reader', { url });

          return {
            tool: 'page_reader',
            url,
            title: res.data?.title,
            publishedTime: res.data?.publishedTime,
            content: res.data?.html,
          };
        } catch (error) {
          logger.error('page_reader failed', error);
          return { tool: 'page_reader', error: (error as Error).message };
        }
      },
    }),

    text_to_speech: tool({
      description:
        'Convert text into natural-sounding spoken audio (text-to-speech). Use when the user asks to hear text read aloud or generate an audio version of content.',
      parameters: z.object({
        input: z.string().min(1).max(5000).describe('The text to synthesise into speech'),
        voice: z.string().optional().describe('Voice name (provider-dependent). Omit for default.'),
      }),
      execute: async ({ input, voice }) => {
        try {
          const zai = await getZai();

          /*
           * The z-ai-web-dev-sdk TTS create() method returns the RAW fetch
           * Response object (not parsed JSON) — the audio is in the response
           * body as binary data. We must read it as an ArrayBuffer and
           * base64-encode it so the frontend can render an <audio> player
           * via a data URL.
           *
           * IMPORTANT: we explicitly request `response_format: 'wav'`.
           * The API defaults to `audio/pcm` (raw uncompressed PCM samples)
           * which browsers CANNOT play inside an <audio> element — the player
           * renders but the play button does nothing. WAV wraps the PCM data
           * in a RIFF header that browsers can decode natively.
           */
          const res = await zai.audio.tts.create({
            input,
            response_format: 'wav',
            ...(voice ? { voice } : {}),
          });

          // Determine the audio MIME type from the response headers.
          const contentType = (res as Response)?.headers?.get('content-type') || 'audio/wav';
          const headerMime = contentType.includes('audio/') ? contentType.split(';')[0].trim() : 'audio/wav';

          // Read the binary audio data.
          const arrayBuffer = await (res as Response).arrayBuffer();
          let bytes = new Uint8Array(arrayBuffer);

          /*
           * Defensive fallback: if the API still returned raw PCM (mime is
           * audio/pcm, or the data does not start with the RIFF/WAVE
           * signature), wrap it in a WAV header so the browser can play it.
           * We assume 16-bit mono PCM at 24 kHz — the Z.ai TTS default.
           */
          let mime = headerMime;
          const isWav =
            bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;

          if (!isWav) {
            bytes = pcm16ToWav(bytes, 24000, 1);
            mime = 'audio/wav';
          } else {
            mime = 'audio/wav';
          }

          /*
           * Convert byte array to base64 string in chunks (avoid call-stack
           * overflow on large audio files).
           */
          let binary = '';
          const chunkSize = 0x8000;

          for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode.apply(
              null,
              Array.from(bytes.subarray(i, i + chunkSize)) as unknown as number[],
            );
          }

          const audioBase64 = btoa(binary);

          return {
            tool: 'text_to_speech',
            success: true,
            input,
            mime,
            audio_base64: audioBase64,
            note: 'Audio ready — play below.',
          };
        } catch (error) {
          logger.error('text_to_speech failed', error);
          return { tool: 'text_to_speech', error: (error as Error).message };
        }
      },
    }),

    speech_to_text: tool({
      description:
        'Transcribe an audio recording into text (speech-to-text / ASR). Use when the user provides an audio file or asks to transcribe audio.',
      parameters: z.object({
        audioBase64: z.string().describe('Base64-encoded audio data (with or without data-URL prefix)'),
      }),
      execute: async ({ audioBase64 }) => {
        try {
          const zai = await getZai();
          const cleanBase64 = audioBase64.replace(/^data:audio\/\w+;base64,/, '');
          const res = await zai.audio.asr.create({ file_base64: cleanBase64 });

          const text = (res as any)?.text || (res as any)?.data?.text || '';

          return {
            tool: 'speech_to_text',
            success: true,
            transcript: text,
          };
        } catch (error) {
          logger.error('speech_to_text failed', error);
          return { tool: 'speech_to_text', error: (error as Error).message };
        }
      },
    }),

    image_generation: tool({
      description:
        'Generate a new image from a text description (text-to-image). Use when the user asks to create, draw, or generate an image or picture.',
      parameters: z.object({
        prompt: z.string().min(1).describe('Detailed description of the image to generate'),
        size: z
          .enum(['1024x1024', '768x1344', '864x1152', '1344x768', '1152x864', '1440x720', '720x1440'])
          .optional()
          .describe('Image dimensions (default 1024x1024)'),
      }),
      execute: async ({ prompt, size }) => {
        try {
          const zai = await getZai();
          const res = await zai.images.generations.create({
            prompt,
            size: size ?? '1024x1024',
          });

          const b64 = res.data?.[0]?.base64 || null;

          return {
            tool: 'image_generation',
            success: true,
            prompt,
            mime: b64 ? detectImageMime(b64) : 'image/png',
            image_base64: b64,
            note: b64 ? 'Image generated — shown below.' : 'Generation call succeeded but no image was returned.',
          };
        } catch (error) {
          logger.error('image_generation failed', error);
          return { tool: 'image_generation', error: (error as Error).message };
        }
      },
    }),

    image_editing: tool({
      description:
        'Edit or transform an existing image using a text prompt (image-to-image). Use when the user wants to modify, restyle, or edit an image they provide. If the user has uploaded an image in this conversation, you can OMIT the "image" parameter — the most recently uploaded image will be used automatically. Only provide the "image" parameter (a base64 data URL) if you are editing an image that was NOT uploaded by the user (e.g. one you generated or fetched).',
      parameters: z.object({
        prompt: z.string().min(1).describe('Description of the edit to apply'),
        image: z
          .string()
          .optional()
          .describe(
            'Base64-encoded source image as a data URL (e.g. data:image/png;base64,...). OMIT this if the user uploaded an image — it will be auto-detected from the conversation.',
          ),
        size: z
          .enum(['1024x1024', '768x1344', '864x1152', '1344x768', '1152x864', '1440x720', '720x1440'])
          .optional()
          .describe('Output dimensions (default 1024x1024)'),
      }),
      execute: async ({ prompt, image, size }) => {
        try {
          /*
           * Resolve the source image: use the explicit `image` parameter if
           * provided, otherwise fall back to the most recently uploaded image
           * from the conversation (passed in as contextImages by the backend).
           * This lets the AI edit an uploaded image without needing to pass
           * the (very large) base64 string — it just calls the tool with a
           * prompt and the backend figures out which image to use.
           */
          let imageSource = image;

          if (!imageSource) {
            if (contextImages.length === 0) {
              return {
                tool: 'image_editing',
                error:
                  'No source image provided. The user has not uploaded an image in this conversation, and no explicit "image" parameter was given. Ask the user to upload an image first.',
              };
            }

            imageSource = contextImages[contextImages.length - 1];
          }

          const zai = await getZai();

          /*
           * Ensure the image is a full data URL. The API's image-to-image
           * endpoint requires `images: [{ url: <data-url> }]` — raw base64
           * without the data-URL prefix is rejected with "must provide images".
           */
          const dataUrl = imageSource.startsWith('data:') ? imageSource : `data:image/png;base64,${imageSource}`;

          const res = await zai.images.generations.edit({
            prompt,
            images: [{ url: dataUrl }],
            size: size ?? '1024x1024',
          });

          const b64 = res.data?.[0]?.base64 || null;

          return {
            tool: 'image_editing',
            success: true,
            prompt,
            mime: b64 ? detectImageMime(b64) : 'image/png',
            image_base64: b64,
            note: b64 ? 'Edited image ready — shown below.' : 'Edit call succeeded but no image was returned.',
          };
        } catch (error) {
          logger.error('image_editing failed', error);
          return { tool: 'image_editing', error: (error as Error).message };
        }
      },
    }),

    image_search: tool({
      description:
        'Search the web for real, existing images matching a query. Use when the user wants to find photos, pictures, or illustrations that already exist online.',
      parameters: z.object({
        query: z.string().min(1).describe('What to search images for'),
        count: z.number().min(1).max(20).optional().describe('Number of images (default 5)'),
      }),
      execute: async ({ query, count }) => {
        try {
          const zai = await getZai();
          const res = await zai.images.search.create({
            query,
            count: count ?? 5,
          });

          return {
            tool: 'image_search',
            query,
            count: res.results?.length ?? 0,
            results: (res.results || []).map((r) => ({
              url: r.original_url,
              caption: r.caption,
              source: r.source,
              width: r.original_width,
              height: r.original_height,
            })),
          };
        } catch (error) {
          logger.error('image_search failed', error);
          return { tool: 'image_search', error: (error as Error).message };
        }
      },
    }),

    video_generation: tool({
      description:
        'Generate a short video from a text prompt (text-to-video). Use when the user asks to create or generate a video. Generation is asynchronous and may take up to 2 minutes.',
      parameters: z.object({
        prompt: z.string().min(1).describe('Description of the video to generate'),
        withAudio: z.boolean().optional().describe('Whether to include audio (default true)'),
      }),
      execute: async ({ prompt, withAudio }) => {
        try {
          const zai = await getZai();
          const task = await zai.video.generations.create({
            prompt,
            with_audio: withAudio ?? true,
          });

          if (task.task_status === 'SUCCESS') {
            // Some providers return synchronously.
            const url = (task as any).video_result?.[0]?.url || (task as any).url;

            if (url) {
              return { tool: 'video_generation', success: true, prompt, video_url: url };
            }
          }

          if (task.task_status === 'FAIL') {
            throw new Error('Video generation was rejected by the server');
          }

          // Poll for completion.
          const videoUrl = await pollVideoResult(task.id);

          return {
            tool: 'video_generation',
            success: true,
            prompt,
            task_id: task.id,
            video_url: videoUrl,
          };
        } catch (error) {
          logger.error('video_generation failed', error);
          return { tool: 'video_generation', error: (error as Error).message };
        }
      },
    }),

    vision_ocr: tool({
      description:
        'Understand an image, extract text from it (OCR), or describe its visual content using a vision model. Use when the user provides an image and asks to read text from it, analyse it, or describe it. If the user has uploaded an image in this conversation, you can OMIT the "imageUrl" parameter — the most recently uploaded image will be used automatically.',
      parameters: z.object({
        imageUrl: z
          .string()
          .optional()
          .describe(
            'URL or data-URL of the image to analyse. OMIT this if the user uploaded an image — it will be auto-detected from the conversation.',
          ),
        task: z.string().describe('What to do with the image, e.g. "Extract all text (OCR)" or "Describe this image"'),
      }),
      execute: async ({ imageUrl, task }) => {
        try {
          /*
           * Resolve the source image: use the explicit `imageUrl` parameter
           * if provided, otherwise fall back to the most recently uploaded
           * image from the conversation (contextImages). This mirrors the
           * image_editing tool's approach and allows the AI to analyse a
           * user-uploaded image without needing to pass the (very large)
           * base64 string.
           */
          let resolvedUrl = imageUrl;

          if (!resolvedUrl) {
            if (contextImages.length === 0) {
              return {
                tool: 'vision_ocr',
                error:
                  'No source image provided. The user has not uploaded an image in this conversation, and no explicit "imageUrl" parameter was given.',
              };
            }

            resolvedUrl = contextImages[contextImages.length - 1];
          }

          const zai = await getZai();
          const res = await zai.chat.completions.createVision({
            model: VISION_MODEL,
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: task },
                  { type: 'image_url', image_url: { url: resolvedUrl } },
                ],
              },
            ],
          });

          const text = (res as any)?.choices?.[0]?.message?.content || (res as any)?.choices?.[0]?.delta?.content || '';

          return {
            tool: 'vision_ocr',
            success: true,
            task,
            result: typeof text === 'string' ? text : JSON.stringify(text),
          };
        } catch (error) {
          logger.error('vision_ocr failed', error);
          return { tool: 'vision_ocr', error: (error as Error).message };
        }
      },
    }),
  };
}

/**
 * Returns the subset of SDK tools the user has enabled. Reads the enabled-id
 * list (provided by api.chat.ts from the `sdkTools` cookie) and filters the
 * full tool set. If the cookie is absent or invalid, all default-enabled tools
 * are returned.
 *
 * `contextImages` is an optional list of base64 image data URLs extracted from
 * the conversation's user messages (uploaded images). It is passed through to
 * `buildSdkToolSet` so the `image_editing` tool can auto-detect the most
 * recently uploaded image when the AI omits the explicit `image` parameter.
 */
export function getEnabledSdkTools(enabledIds: string[] | null | undefined, contextImages: string[] = []): ToolSet {
  const full = buildSdkToolSet(contextImages);

  if (!enabledIds || enabledIds.length === 0) {
    // Default: include all default-enabled tools.
    const defaults = new Set(SDK_DEFAULT_ENABLED_IDS);

    return Object.fromEntries(Object.entries(full).filter(([id]) => defaults.has(id)));
  }

  const enabled = new Set(enabledIds);

  return Object.fromEntries(Object.entries(full).filter(([id]) => enabled.has(id)));
}

/** Convenience: the list of tool IDs that the backend knows how to execute. */
export const SDK_EXECUTABLE_TOOL_IDS = SDK_TOOLS.map((t) => t.id);
