/**
 * Lightweight client-side coding-intent detector.
 *
 * Used by the chat send flow to decide whether a user's message is asking
 * AlphaCode to *build / create / write code* (a website, app, dashboard, button,
 * component, function, etc.). When such intent is detected we proactively
 * open the Workbench so the user immediately sees the coding environment
 * (file tree, editor, terminal) instead of waiting for the model to stream
 * the first `<boltArtifact>`.
 *
 * The detector is intentionally conservative: it looks for at least one
 * "build/create" verb AND at least one "code/buildable thing" noun (or a
 * strong standalone signal like a framework name). This keeps it from
 * firing on pure conversational messages ("what is code?") while still
 * catching the vast majority of real build requests.
 */

/**
 * Verbs that signal the user wants something to be *made*.
 * Matched as whole words, case-insensitive.
 */
const BUILD_VERBS = [
  // core verbs
  'build',
  'create',
  'make',
  'generate',
  'write',
  'develop',
  'code',
  'implement',
  'design',
  'scaffold',
  'setup',
  'set up',
  'set-up',
  'construct',
  'produce',
  'draft',
  'scaffold',
  'prototype',
  'bootstrap',
  'initialize',
  'init',
  'start',
  'add',
  'update',
  'modify',
  'change',
  'refactor',
  'fix',
  'redesign',
  'rebuild',
  'recreate',
];

/**
 * Nouns that signal the *target* of the build is something coded.
 * Matched as whole words, case-insensitive.
 */
const CODE_NOUNS = [
  // generic buildables
  'website',
  'webpage',
  'web page',
  'web-site',
  'webapp',
  'web app',
  'web-app',
  'application',
  'app',
  'dashboard',
  'landing page',
  'landing',
  'page',
  'site',
  'portal',
  'platform',
  'tool',
  'tool',
  'utility',
  'script',
  'program',
  'software',
  'system',
  'module',
  'package',
  'library',
  'service',
  'api',
  'endpoint',
  'server',
  'backend',
  'frontend',
  'front-end',
  'front end',
  'fullstack',
  'full-stack',
  'full stack',

  // ui components
  'button',
  'navbar',
  'nav bar',
  'navigation',
  'sidebar',
  'menu',
  'modal',
  'dialog',
  'card',
  'form',
  'input',
  'table',
  'grid',
  'list',
  'footer',
  'header',
  'hero',
  'section',
  'widget',
  'tab',
  'tabs',
  'accordion',
  'carousel',
  'slider',
  'tooltip',
  'toast',
  'notification',
  'badge',
  'chip',
  'avatar',
  'progress bar',
  'dropdown',
  'combobox',
  'checkbox',
  'radio',
  'toggle',
  'switch',
  'calendar',
  'datepicker',
  'chart',
  'graph',
  'plot',
  'canvas',
  'modal',
  'popup',
  'overlay',

  // games / interactive
  'game',
  'snake game',
  'tetris',
  'pong',
  'chess',
  'game of',
  'tic tac toe',
  'tictactoe',
  'space invaders',
  'platformer',
  'quiz',
  'calculator',
  'timer',
  'clock',
  'counter',
  'todo',
  'to-do',
  'todo list',
  'todo app',
  'kanban',
  'pomodoro',

  // content / data
  'blog',
  'portfolio',
  'resume',
  'cv',
  'resume builder',
  'landing page',
  'checkout',
  'cart',
  'ecommerce',
  'e-commerce',
  'store',
  'shop',
  'shopify',
  'crm',
  'admin panel',
  'admin',
  'analytics',
  'report',
  'viewer',
  'reader',
  'editor',
  'playground',
  'sandbox',

  // code artifacts
  'component',
  'function',
  'class',
  'method',
  'hook',
  'route',
  'page',
  'screen',
  'view',
  'layout',
  'template',
  'snippet',
  'feature',
  'algorithm',
  'schema',
  'model',
  'database',
  'table',
  'migration',
  'query',
  'command',
  'cli',
  'repl',

  // types of files
  'html',
  'css',
  'scss',
  'tailwind',
  'javascript',
  'js',
  'typescript',
  'ts',
  'jsx',
  'tsx',
  'react',
  'next.js',
  'nextjs',
  'next js',
  'vue',
  'nuxt',
  'angular',
  'svelte',
  'solid',
  'astro',
  'remix',
  'vite',
  'node',
  'express',
  'fastify',
  'nest',
  'prisma',
  'graphql',
  'webgl',
  'three.js',
  'threejs',
  'p5',
  'canvas',
  'svg',
  'animation',
  'webcomponent',
  'web component',
  'web-component',

  // mobile/desktop
  'mobile app',
  'mobile',
  'android',
  'ios',
  'pwa',
  'electron',
  'desktop app',
  'desktop',
  'extension',
  'browser extension',
  'chrome extension',

  // misc strong signals
  'code',
  'source code',
  'codebase',
  'snippet',
];

/**
 * Standalone strong signals — if any of these appear, treat as coding intent
 * even without a build verb (e.g. "a React counter", "tailwind navbar").
 */
const STRONG_SIGNALS = [
  'react',
  'reactjs',
  'react.js',
  'next.js',
  'nextjs',
  'next js',
  'vue',
  'vuejs',
  'vue.js',
  'nuxt',
  'angular',
  'svelte',
  'sveltekit',
  'solidjs',
  'solid.js',
  'astro',
  'remix',
  'gatsby',
  'vite',
  'tailwind',
  'tailwindcss',
  'tailwind css',
  'bootstrap',
  'material ui',
  'mui',
  'chakra',
  'shadcn',
  'framer motion',
  'three.js',
  'threejs',
  'p5.js',
  'p5js',
  'd3',
  'd3.js',
  'webgl',
  'canvas api',
  'html5',
  'css3',
  'javascript',
  'typescript',
  'webcomponent',
  'web assembly',
  'wasm',
  'webcontainer',
  'node.js',
  'nodejs',
  'node js',
  'express.js',
  'expressjs',
  'express js',
  'nestjs',
  'nest.js',
  'fastify',
  'koa',
  'prisma',
  'graphql',
  'apollo',
  'rest api',
  'restful',
  'json schema',
  'openapi',
  'swagger',
  'react native',
  'expo',
  'electron',
  'tauri',
  'capacitor',
  'pwa',
  'web app',
  'webapp',
  'web application',
  'html and css',
  'html css',
  'html/css',
  'css/js',
  'js only',
  'html only',
  'vanilla js',
  'vanilla javascript',
  'tsx',
  'jsx',
  '.js',
  '.ts',
  '.tsx',
  '.jsx',
  '.html',
  '.css',
  '.vue',
  '.svelte',
];

/** Whole-word, case-insensitive matcher. */
function hasWord(text: string, word: string): boolean {
  // escape regex special chars in the word
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /*
   * allow word boundaries; for words containing non-word chars (like ".js",
   * "web-app"), use a relaxed lookaround so they still match.
   */
  if (/[^\w\s]/.test(word)) {
    return new RegExp(escaped, 'i').test(text);
  }

  const re = new RegExp(`(?:^|[^\\w])${escaped}(?:[^\\w]|$)`, 'i');

  return re.test(text);
}

function hasAny(text: string, words: string[]): boolean {
  return words.some((w) => hasWord(text, w));
}

/**
 * Returns true if the given user prompt looks like a request to build / write
 * code (and therefore the Workbench should be opened proactively).
 *
 * Heuristic:
 *   - strong signal present → true
 *   - (build verb AND code noun) present → true
 *   - mentions a file extension like ".tsx", ".html" → true
 *   - otherwise → false (conversational / question / greeting)
 */
export function isCodingRequest(prompt: string): boolean {
  if (!prompt || !prompt.trim()) {
    return false;
  }

  const text = ` ${prompt.toLowerCase()} `;

  // 1) Strong standalone signals (framework / library / file-type mentions).
  if (hasAny(text, STRONG_SIGNALS)) {
    return true;
  }

  // 2) Build verb + code noun combination.
  const hasBuildVerb = hasAny(text, BUILD_VERBS);
  const hasCodeNoun = hasAny(text, CODE_NOUNS);

  if (hasBuildVerb && hasCodeNoun) {
    return true;
  }

  // 3) Explicit file-extension mention (".tsx", ".html", ".py", ...).
  if (
    /\.\w{1,5}\b/.test(text) &&
    /\.(ts|tsx|js|jsx|html?|css|scss|less|vue|svelte|py|rb|go|rs|java|kt|c|cc|cpp|h|hpp|php|swift|dart|json|ya?ml|md|sql|sh|bash|toml|ini|env)\b/i.test(
      text,
    )
  ) {
    return true;
  }

  return false;
}

/**
 * Convenience helper: returns true if the workbench should be auto-opened
 * for this prompt. Kept as a separate export so callers can add extra
 * conditions (e.g. "don't auto-open if workbench already open") without
 * touching the detector itself.
 */
export function shouldAutoOpenWorkbench(prompt: string): boolean {
  return isCodingRequest(prompt);
}
