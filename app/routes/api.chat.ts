import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import { createDataStream, generateId } from 'ai';
import { MAX_RESPONSE_SEGMENTS, MAX_TOKENS, type FileMap } from '~/lib/.server/llm/constants';
import { CONTINUE_PROMPT } from '~/lib/common/prompts/prompts';
import { streamText, type Messages, type StreamingOptions } from '~/lib/.server/llm/stream-text';
import SwitchableStream from '~/lib/.server/llm/switchable-stream';
import type { IProviderSetting } from '~/types/model';
import { createScopedLogger } from '~/utils/logger';
import { getFilePaths, selectContext } from '~/lib/.server/llm/select-context';
import type { ContextAnnotation, ProgressAnnotation } from '~/types/context';
import { WORK_DIR } from '~/utils/constants';
import { createSummary } from '~/lib/.server/llm/create-summary';
import { getEnabledSdkTools } from '~/lib/.server/llm/sdk-tools';
import { SDK_TOOLS_COOKIE } from '~/lib/sdk-tool-registry';
import { extractPropertiesFromMessage } from '~/lib/.server/llm/utils';
import type { DesignScheme } from '~/types/design-scheme';
import { MCPService } from '~/lib/services/mcpService';
import { StreamRecoveryManager } from '~/lib/.server/llm/stream-recovery';

export async function action(args: ActionFunctionArgs) {
  return chatAction(args);
}

const logger = createScopedLogger('api.chat');

function parseCookies(cookieHeader: string): Record<string, string> {
  const cookies: Record<string, string> = {};

  const items = cookieHeader.split(';').map((cookie) => cookie.trim());

  items.forEach((item) => {
    const [name, ...rest] = item.split('=');

    if (name && rest) {
      const decodedName = decodeURIComponent(name.trim());
      const decodedValue = decodeURIComponent(rest.join('=').trim());
      cookies[decodedName] = decodedValue;
    }
  });

  return cookies;
}

async function chatAction({ context, request }: ActionFunctionArgs) {
  const streamRecovery = new StreamRecoveryManager({
    timeout: 45000,
    maxRetries: 2,
    onTimeout: () => {
      logger.warn('Stream timeout - attempting recovery');
    },
  });

  const {
    messages,
    files,
    promptId,
    contextOptimization,
    supabase,
    chatMode,
    designScheme,
    maxLLMSteps,
    customSystemPrompt,
  } = await request.json<{
    messages: Messages;
    files: any;
    promptId?: string;
    contextOptimization: boolean;
    chatMode: 'discuss' | 'build';
    designScheme?: DesignScheme;
    supabase?: {
      isConnected: boolean;
      hasSelectedProject: boolean;
      credentials?: {
        anonKey?: string;
        supabaseUrl?: string;
      };
    };
    maxLLMSteps: number;
    customSystemPrompt?: string;
  }>();

  const cookieHeader = request.headers.get('Cookie');
  const apiKeys = JSON.parse(parseCookies(cookieHeader || '').apiKeys || '{}');
  const providerSettings: Record<string, IProviderSetting> = JSON.parse(
    parseCookies(cookieHeader || '').providers || '{}',
  );

  /*
   * Read the user's enabled SDK tools from the `sdkTools` cookie (written by
   * the ToolsTab in the Control Panel). Only enabled tools are offered to the
   * model. Falls back to all default-enabled tools when the cookie is absent.
   */
  const sdkToolsCookie = parseCookies(cookieHeader || '')[SDK_TOOLS_COOKIE];
  let enabledSdkToolIds: string[] | null = null;

  try {
    enabledSdkToolIds = sdkToolsCookie ? (JSON.parse(sdkToolsCookie) as string[]) : null;
  } catch {
    enabledSdkToolIds = null;
  }

  /*
   * Extract all images uploaded by the user across the conversation. The AI
   * sees these visually (as vision attachments) but does NOT have access to
   * the raw base64 string to pass to the image_editing tool. By collecting
   * them here and passing them to getEnabledSdkTools, the image_editing tool's
   * execute function can auto-detect the most recently uploaded image when the
   * AI calls it without an explicit `image` parameter — which is how the AI
   * edits a user-uploaded image.
   */
  const contextImages: string[] = [];

  for (const message of messages) {
    if (message.role !== 'user') {
      continue;
    }

    const parts = (message as any).parts;

    if (!Array.isArray(parts)) {
      continue;
    }

    for (const part of parts) {
      if (
        part?.type === 'file' &&
        typeof part.mimeType === 'string' &&
        part.mimeType.startsWith('image/') &&
        typeof part.data === 'string'
      ) {
        contextImages.push(`data:${part.mimeType};base64,${part.data}`);
      }
    }
  }

  /*
   * AUTO TASK-TYPE DETECTION — override chatMode based on what the user asked.
   *
   * Problem: The user picks Build or Discuss mode in the UI, but often asks a
   * question that doesn't match the selected mode. E.g. they're in Build mode
   * but ask "tell me today's gold rate" or "convert text to speech" — these are
   * NON-CODING tasks that should use SDK tools and NOT open the workbench.
   * Conversely, if they're in Discuss mode but ask "build a todo app", that IS
   * a coding task that should open the workbench.
   *
   * Solution: Analyze the latest user message. If it clearly indicates a
   * non-coding task (search, TTS, image gen, questions), force 'discuss' mode
   * so SDK tools are available and the AI doesn't emit <boltArtifact>. If it
   * clearly indicates a coding task, force 'build' mode so the workbench opens.
   * This makes the mode auto-adapt to the user's actual intent.
   */
  const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user');
  const userText = (typeof lastUserMessage?.content === 'string'
    ? lastUserMessage.content
    : Array.isArray(lastUserMessage?.content)
      ? lastUserMessage.content.find((c: any) => c.type === 'text')?.text || ''
      : ''
  ).toLowerCase();

  // Patterns that indicate a NON-CODING task (should use tools, no workbench).
  const nonCodingPatterns = [
    // Search / lookup / factual questions
    /\b(tell me|what is|what's|whats|who is|who was|where is|when is|why is|how (do|does|did|to)|explain|define|meaning of)\b/,
    /\b(todays?|today's|current|latest|news|weather|price|rate|score|stock|gold|silver|dollar|bitcoin)\b/,
    /\b(search|google|look up|find out|lookup)\b/,
    // Text-to-speech / speech-to-text — covers "to speech", "into speech", "into audio", etc.
    /\b(text to speech|text-to-speech|tts|read (aloud|out loud)|say this|speak|convert .* (to|into) speech|convert .* (to|into) audio|text into speech|text into audio|turn .* (into|to) (speech|audio)|make .* (speak|talk)|transcribe|speech to text|asr)\b/,
    // Image generation / editing / search
    /\b(draw|generate (an? )?image|create (an? )?image|make (an? )?image|picture of|image of|design (a )?logo|paint)\b/,
    /\b(edit (the|this|an) image|modify (the|this) image|transform|restyle|recolour|recolor)\b/,
    /\b(find (an? )?image|search for images?|real images? of)\b/,
    // Video generation
    /\b(generate (a )?video|create (a )?video|make (a )?video)\b/,
    // OCR / vision
    /\b(ocr|extract text from|read text from|analyse image|analyze image|describe (the|this) image)\b/,
    // Read a web page
    /\b(read (this )?(url|link|page|website)|extract (the )?content of|summarize (this )?(url|link|page))\b/,
  ];

  // Patterns that indicate a CODING/BUILD task (should open workbench).
  const codingPatterns = [
    /\b(build|create|make|develop|code|program|scaffold|generate|write|implement|design)\b.*\b(app|application|website|web ?app|site|page|button|component|form|calculator|game|dashboard|todo|blog|clone|ui|landing|navbar|footer|card|modal|table|chart|widget|template|script|server|api|backend|frontend|full-?stack)\b/,
    /\b(app|application|website|web ?app|site|page|button|component|form|calculator|game|dashboard|todo|blog|clone|ui|landing|navbar|footer|card|modal|table|chart|widget|template)\b.*\b(in|using|with|for)\b.*\b(react|vue|svelte|angular|next|vite|html|css|javascript|js|typescript|ts|tailwind|bootstrap|material)\b/,
    /\b(html|css|javascript|react|vue|svelte|next\.?js|typescript)\b.*\b(code|file|snippet|example)\b/,
  ];

  let isNonCoding = nonCodingPatterns.some((re) => re.test(userText));
  const isCoding = codingPatterns.some((re) => re.test(userText));

  // If the message has uploaded images AND asks to edit/transform them, it's non-coding.
  if (contextImages.length > 0 && /\b(edit|modify|transform|restyle|recolour|recolor|change|update)\b/.test(userText)) {
    isNonCoding = true;
  }

  // Determine the EFFECTIVE mode: auto-detect overrides the user's selection.
  let effectiveChatMode = chatMode;

  if (isNonCoding && !isCoding) {
    effectiveChatMode = 'discuss' as const;
  } else if (isCoding && !isNonCoding) {
    effectiveChatMode = 'build' as const;
  }

  logger.info(
    `Task detection: userMode=${chatMode}, isNonCoding=${isNonCoding}, isCoding=${isCoding}, effectiveMode=${effectiveChatMode}, text="${userText.slice(0, 80)}..."`,
  );

  /*
   * CONDITIONAL SDK TOOLS BASED ON THE EFFECTIVE (auto-detected) MODE:
   *
   * - 'build' mode  → NO SDK tools. The AI can ONLY write code via
   *   <boltArtifact> (file/shell/start actions). This guarantees the
   *   workbench opens for coding tasks and the AI never gets distracted
   *   by calling web_search / page_reader instead of writing code.
   *
   * - 'discuss' mode → ALL user-enabled SDK tools (web_search, TTS, image
   *   generation, etc.). The AI answers questions, searches the web, or
   *   generates media WITHOUT opening the workbench (no <boltArtifact>).
   */
  const sdkTools = effectiveChatMode === 'build' ? {} : getEnabledSdkTools(enabledSdkToolIds, contextImages);

  /*
   * `customSystemPrompt` is read from the request body (sent by Chat.client.tsx
   * from localStorage, where the SystemPromptTab persists it). When present,
   * it is prepended to the model's system prompt in stream-text.ts so the
   * instructions the user configures are actually applied to the AI.
   */

  const stream = new SwitchableStream();

  const cumulativeUsage = {
    completionTokens: 0,
    promptTokens: 0,
    totalTokens: 0,
  };
  const encoder: TextEncoder = new TextEncoder();
  let progressCounter: number = 1;

  try {
    const mcpService = MCPService.getInstance();
    const totalMessageContent = messages.reduce((acc, message) => acc + message.content, '');
    logger.debug(`Total message length: ${totalMessageContent.split(' ').length}, words`);

    let lastChunk: string | undefined = undefined;

    const dataStream = createDataStream({
      async execute(dataStream) {
        streamRecovery.startMonitoring();

        const filePaths = getFilePaths(files || {});
        let filteredFiles: FileMap | undefined = undefined;
        let summary: string | undefined = undefined;
        let messageSliceId = 0;

        const processedMessages = await mcpService.processToolInvocations(messages, dataStream);

        if (processedMessages.length > 3) {
          messageSliceId = processedMessages.length - 3;
        }

        if (filePaths.length > 0 && contextOptimization) {
          logger.debug('Generating Chat Summary');
          dataStream.writeData({
            type: 'progress',
            label: 'summary',
            status: 'in-progress',
            order: progressCounter++,
            message: 'Analysing Request',
          } satisfies ProgressAnnotation);

          // Create a summary of the chat
          console.log(`Messages count: ${processedMessages.length}`);

          summary = await createSummary({
            messages: [...processedMessages],
            env: context.cloudflare?.env,
            apiKeys,
            providerSettings,
            promptId,
            contextOptimization,
            onFinish(resp) {
              if (resp.usage) {
                logger.debug('createSummary token usage', JSON.stringify(resp.usage));
                cumulativeUsage.completionTokens += resp.usage.completionTokens || 0;
                cumulativeUsage.promptTokens += resp.usage.promptTokens || 0;
                cumulativeUsage.totalTokens += resp.usage.totalTokens || 0;
              }
            },
          });
          dataStream.writeData({
            type: 'progress',
            label: 'summary',
            status: 'complete',
            order: progressCounter++,
            message: 'Analysis Complete',
          } satisfies ProgressAnnotation);

          dataStream.writeMessageAnnotation({
            type: 'chatSummary',
            summary,
            chatId: processedMessages.slice(-1)?.[0]?.id,
          } as ContextAnnotation);

          // Update context buffer
          logger.debug('Updating Context Buffer');
          dataStream.writeData({
            type: 'progress',
            label: 'context',
            status: 'in-progress',
            order: progressCounter++,
            message: 'Determining Files to Read',
          } satisfies ProgressAnnotation);

          // Select context files
          console.log(`Messages count: ${processedMessages.length}`);
          filteredFiles = await selectContext({
            messages: [...processedMessages],
            env: context.cloudflare?.env,
            apiKeys,
            files,
            providerSettings,
            promptId,
            contextOptimization,
            summary,
            onFinish(resp) {
              if (resp.usage) {
                logger.debug('selectContext token usage', JSON.stringify(resp.usage));
                cumulativeUsage.completionTokens += resp.usage.completionTokens || 0;
                cumulativeUsage.promptTokens += resp.usage.promptTokens || 0;
                cumulativeUsage.totalTokens += resp.usage.totalTokens || 0;
              }
            },
          });

          if (filteredFiles) {
            logger.debug(`files in context : ${JSON.stringify(Object.keys(filteredFiles))}`);
          }

          dataStream.writeMessageAnnotation({
            type: 'codeContext',
            files: Object.keys(filteredFiles).map((key) => {
              let path = key;

              if (path.startsWith(WORK_DIR)) {
                path = path.replace(WORK_DIR, '');
              }

              return path;
            }),
          } as ContextAnnotation);

          dataStream.writeData({
            type: 'progress',
            label: 'context',
            status: 'complete',
            order: progressCounter++,
            message: 'Code Files Selected',
          } satisfies ProgressAnnotation);

          // logger.debug('Code Files Selected');
        }

        const options: StreamingOptions = {
          supabaseConnection: supabase,
          toolChoice: 'auto',
          tools: { ...mcpService.toolsWithoutExecute, ...sdkTools },
          maxSteps: maxLLMSteps,
          onStepFinish: ({ toolCalls }) => {
            // add tool call annotations for frontend processing
            toolCalls.forEach((toolCall) => {
              mcpService.processToolCall(toolCall, dataStream);
            });
          },
          onFinish: async ({ text: content, finishReason, usage }) => {
            logger.debug('usage', JSON.stringify(usage));

            if (usage) {
              cumulativeUsage.completionTokens += usage.completionTokens || 0;
              cumulativeUsage.promptTokens += usage.promptTokens || 0;
              cumulativeUsage.totalTokens += usage.totalTokens || 0;
            }

            if (finishReason !== 'length') {
              dataStream.writeMessageAnnotation({
                type: 'usage',
                value: {
                  completionTokens: cumulativeUsage.completionTokens,
                  promptTokens: cumulativeUsage.promptTokens,
                  totalTokens: cumulativeUsage.totalTokens,
                },
              });
              dataStream.writeData({
                type: 'progress',
                label: 'response',
                status: 'complete',
                order: progressCounter++,
                message: 'Response Generated',
              } satisfies ProgressAnnotation);
              await new Promise((resolve) => setTimeout(resolve, 0));

              // stream.close();
              return;
            }

            if (stream.switches >= MAX_RESPONSE_SEGMENTS) {
              throw Error('Cannot continue message: Maximum segments reached');
            }

            const switchesLeft = MAX_RESPONSE_SEGMENTS - stream.switches;

            logger.info(`Reached max token limit (${MAX_TOKENS}): Continuing message (${switchesLeft} switches left)`);

            const lastUserMessage = processedMessages.filter((x) => x.role == 'user').slice(-1)[0];
            const { model, provider } = extractPropertiesFromMessage(lastUserMessage);
            processedMessages.push({ id: generateId(), role: 'assistant', content });
            processedMessages.push({
              id: generateId(),
              role: 'user',
              content: `[Model: ${model}]\n\n[Provider: ${provider}]\n\n${CONTINUE_PROMPT}`,
            });

            const result = await streamText({
              messages: [...processedMessages],
              env: context.cloudflare?.env,
              options,
              apiKeys,
              files,
              providerSettings,
              promptId,
              contextOptimization,
              contextFiles: filteredFiles,
              chatMode: effectiveChatMode,
              designScheme,
              summary,
              messageSliceId,
              customSystemPrompt,
            });

            result.mergeIntoDataStream(dataStream);

            (async () => {
              for await (const part of result.fullStream) {
                if (part.type === 'error') {
                  const error: any = part.error;
                  logger.error(`${error}`);

                  return;
                }
              }
            })();

            return;
          },
        };

        dataStream.writeData({
          type: 'progress',
          label: 'response',
          status: 'in-progress',
          order: progressCounter++,
          message: 'Generating Response',
        } satisfies ProgressAnnotation);

        const result = await streamText({
          messages: [...processedMessages],
          env: context.cloudflare?.env,
          options,
          apiKeys,
          files,
          providerSettings,
          promptId,
          contextOptimization,
          contextFiles: filteredFiles,
          chatMode: effectiveChatMode,
          designScheme,
          summary,
          messageSliceId,
          customSystemPrompt,
        });

        (async () => {
          for await (const part of result.fullStream) {
            streamRecovery.updateActivity();

            if (part.type === 'error') {
              const error: any = part.error;
              logger.error('Streaming error:', error);
              streamRecovery.stop();

              // Enhanced error handling for common streaming issues
              if (error.message?.includes('Invalid JSON response')) {
                logger.error('Invalid JSON response detected - likely malformed API response');
              } else if (error.message?.includes('token')) {
                logger.error('Token-related error detected - possible token limit exceeded');
              }

              return;
            }
          }
          streamRecovery.stop();
        })();
        result.mergeIntoDataStream(dataStream);
      },
      onError: (error: any) => {
        // Provide more specific error messages for common issues
        const errorMessage = error.message || 'Unknown error';

        if (errorMessage.includes('model') && errorMessage.includes('not found')) {
          return 'Custom error: Invalid model selected. Please check that the model name is correct and available.';
        }

        if (errorMessage.includes('Invalid JSON response')) {
          return 'Custom error: The AI service returned an invalid response. This may be due to an invalid model name, API rate limiting, or server issues. Try selecting a different model or check your API key.';
        }

        if (
          errorMessage.includes('API key') ||
          errorMessage.includes('unauthorized') ||
          errorMessage.includes('authentication')
        ) {
          return 'Custom error: Invalid or missing API key. Please check your API key configuration.';
        }

        if (errorMessage.includes('token') && errorMessage.includes('limit')) {
          return 'Custom error: Token limit exceeded. The conversation is too long for the selected model. Try using a model with larger context window or start a new conversation.';
        }

        if (errorMessage.includes('rate limit') || errorMessage.includes('429')) {
          return 'Custom error: API rate limit exceeded. Please wait a moment before trying again.';
        }

        if (errorMessage.includes('network') || errorMessage.includes('timeout')) {
          return 'Custom error: Network error. Please check your internet connection and try again.';
        }

        return `Custom error: ${errorMessage}`;
      },
    }).pipeThrough(
      new TransformStream({
        transform: (chunk, controller) => {
          if (!lastChunk) {
            lastChunk = ' ';
          }

          if (typeof chunk === 'string') {
            if (chunk.startsWith('g') && !lastChunk.startsWith('g')) {
              controller.enqueue(encoder.encode(`0: "<div class=\\"__boltThought__\\">"\n`));
            }

            if (lastChunk.startsWith('g') && !chunk.startsWith('g')) {
              controller.enqueue(encoder.encode(`0: "</div>\\n"\n`));
            }
          }

          lastChunk = chunk;

          let transformedChunk = chunk;

          if (typeof chunk === 'string' && chunk.startsWith('g')) {
            let content = chunk.split(':').slice(1).join(':');

            if (content.endsWith('\n')) {
              content = content.slice(0, content.length - 1);
            }

            transformedChunk = `0:${content}\n`;
          }

          // Convert the string stream to a byte stream
          const str = typeof transformedChunk === 'string' ? transformedChunk : JSON.stringify(transformedChunk);
          controller.enqueue(encoder.encode(str));
        },
      }),
    );

    return new Response(dataStream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        Connection: 'keep-alive',
        'Cache-Control': 'no-cache',
        'Text-Encoding': 'chunked',
      },
    });
  } catch (error: any) {
    logger.error(error);

    const errorResponse = {
      error: true,
      message: error.message || 'An unexpected error occurred',
      statusCode: error.statusCode || 500,
      isRetryable: error.isRetryable !== false, // Default to retryable unless explicitly false
      provider: error.provider || 'unknown',
    };

    if (error.message?.includes('API key')) {
      return new Response(
        JSON.stringify({
          ...errorResponse,
          message: 'Invalid or missing API key',
          statusCode: 401,
          isRetryable: false,
        }),
        {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
          statusText: 'Unauthorized',
        },
      );
    }

    return new Response(JSON.stringify(errorResponse), {
      status: errorResponse.statusCode,
      headers: { 'Content-Type': 'application/json' },
      statusText: 'Error',
    });
  }
}
