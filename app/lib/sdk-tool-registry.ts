/**
 * Shared registry of SDK-powered AI tools.
 *
 * This file is isomorphic — it is imported by BOTH the client-side ToolsTab
 * (for the UI metadata) and the server-side `sdk-tools.ts` (for the tool IDs
 * that map to executable functions). Keeping the metadata in one place
 * guarantees the UI and the backend always agree on which tools exist.
 *
 * Each tool is backed by the `z-ai-web-dev-sdk` and requires no user API key —
 * the SDK is auto-connected via the environment config file.
 */

export interface SdkToolMeta {
  /** Stable identifier — must match the key used in the server ToolSet. */
  id: string;

  /** Human-readable name shown in the UI. */
  name: string;

  /** Short description shown under the name. */
  description: string;

  /** UnoCSS / Phosphor icon class. */
  icon: string;

  /** Whether the tool is enabled by default. */
  enabledByDefault: boolean;
}

export const SDK_TOOLS: SdkToolMeta[] = [
  {
    id: 'web_search',
    name: 'Online Search',
    description: 'Search the web for real-time information and news',
    icon: 'i-ph:magnifying-glass',
    enabledByDefault: true,
  },
  {
    id: 'page_reader',
    name: 'Web Reader',
    description: 'Read & extract content from any web page (agent browser)',
    icon: 'i-ph:globe-stand',
    enabledByDefault: true,
  },
  {
    id: 'text_to_speech',
    name: 'Text to Speech',
    description: 'Convert text into natural-sounding spoken audio',
    icon: 'i-ph:speaker-high',
    enabledByDefault: true,
  },
  {
    id: 'speech_to_text',
    name: 'Speech to Text',
    description: 'Transcribe audio recordings into accurate text',
    icon: 'i-ph:microphone',
    enabledByDefault: true,
  },
  {
    id: 'image_generation',
    name: 'Image Generation',
    description: 'Create images from text descriptions',
    icon: 'i-ph:image',
    enabledByDefault: true,
  },
  {
    id: 'image_editing',
    name: 'Image Editing',
    description: 'Modify and transform existing images with prompts',
    icon: 'i-ph:pencil-simple-line',
    enabledByDefault: true,
  },
  {
    id: 'image_search',
    name: 'Image Search',
    description: 'Find real images from across the web',
    icon: 'i-ph:images-square',
    enabledByDefault: true,
  },
  {
    id: 'video_generation',
    name: 'Video Generation',
    description: 'Generate video content from text prompts',
    icon: 'i-ph:video-camera',
    enabledByDefault: true,
  },
  {
    id: 'vision_ocr',
    name: 'Vision / OCR',
    description: 'Understand images, extract text (OCR), describe visuals',
    icon: 'i-ph:eye',
    enabledByDefault: true,
  },
];

/** All tool IDs in registry order. */
export const SDK_TOOL_IDS = SDK_TOOLS.map((t) => t.id);

/** The set of tool IDs that are enabled by default. */
export const SDK_DEFAULT_ENABLED_IDS = SDK_TOOLS.filter((t) => t.enabledByDefault).map((t) => t.id);

/**
 * Cookie key used to persist the user's enabled-tool selection.
 * Read by both the ToolsTab (client) and api.chat.ts (server).
 */
export const SDK_TOOLS_COOKIE = 'sdkTools';
