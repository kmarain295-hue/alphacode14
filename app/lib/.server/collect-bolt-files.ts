import fs from 'node:fs';
import path from 'node:path';

/**
 * Represents a single file collected from the bolt.diy project,
 * ready to be pushed to GitHub via the Git Database API.
 */
export interface CollectedFile {
  /** Path relative to the project root (POSIX-style with forward slashes). */
  path: string;

  /** File content — base64 for binary, utf-8 string for text. */
  content: string;

  /** Encoding used for `content`. */
  encoding: 'utf-8' | 'base64';
}

/**
 * Directories that should never be exported (build output, deps, secrets, sandbox artifacts).
 */
const EXCLUDE_DIRS = new Set([
  'node_modules',
  '.git',
  '.wrangler',
  '.next',
  'dist',
  'build',
  'out',
  '.agent-browser',
  '.cache',
  '.turbo',
  '.output',
  'coverage',
  '.husky',
  '.vscode',
  '.idea',
  'tmp',
  'temp',
]);

/**
 * Exact filenames that must never be exported (secrets, logs, sandbox scripts).
 */
const EXCLUDE_FILES = new Set([
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  '.env.example',
  'dev-server.log',
  'dev.log',
  'monitor.sh',
  'run-dev.sh',
  'start-persistent.sh',
  'bindings.sh',
]);

/**
 * Filename patterns to exclude (e.g. any .log file).
 */
const EXCLUDE_PATTERNS: RegExp[] = [/\.log$/];

/**
 * File extensions that are binary and must be base64-encoded.
 */
const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.ico',
  '.webp',
  '.bmp',
  '.tiff',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.otf',
  '.pdf',
  '.zip',
  '.tar',
  '.gz',
  '.rar',
  '.7z',
  '.mp4',
  '.mp3',
  '.wav',
  '.ogg',
  '.webm',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bin',
]);

/**
 * Maximum file size (10 MB) — files larger than this are skipped to avoid
 * hitting GitHub's blob limits or timing out the request.
 */
const MAX_FILE_SIZE = 10 * 1024 * 1024;

function shouldExcludeFile(fileName: string): boolean {
  if (EXCLUDE_FILES.has(fileName)) {
    return true;
  }

  return EXCLUDE_PATTERNS.some((pattern) => pattern.test(fileName));
}

function isBinaryFile(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return BINARY_EXTENSIONS.has(ext);
}

/**
 * Recursively walks the project directory and collects every source file
 * that should be exported to GitHub.
 *
 * @param projectRoot The absolute path to the bolt.diy project root. Defaults to `process.cwd()`.
 * @returns An array of {@link CollectedFile} entries.
 */
export function collectBoltFiles(projectRoot: string = process.cwd()): CollectedFile[] {
  const files: CollectedFile[] = [];

  function walk(dir: string): void {
    let entries: fs.Dirent[];

    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      // Directory may not be readable — skip silently.
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relativePath = path.relative(projectRoot, fullPath).split(path.sep).join('/');

      if (entry.isDirectory()) {
        if (EXCLUDE_DIRS.has(entry.name)) {
          continue;
        }

        walk(fullPath);
      } else if (entry.isFile()) {
        if (shouldExcludeFile(entry.name)) {
          continue;
        }

        // Skip files that are too large.
        let stat: fs.Stats;

        try {
          stat = fs.statSync(fullPath);
        } catch {
          continue;
        }

        if (stat.size > MAX_FILE_SIZE) {
          continue;
        }

        let buffer: Buffer;

        try {
          buffer = fs.readFileSync(fullPath);
        } catch {
          continue;
        }

        if (isBinaryFile(fullPath)) {
          files.push({
            path: relativePath,
            content: buffer.toString('base64'),
            encoding: 'base64',
          });
        } else {
          files.push({
            path: relativePath,
            content: buffer.toString('utf-8'),
            encoding: 'utf-8',
          });
        }
      }
    }
  }

  walk(projectRoot);

  // Sort by path for deterministic output.
  files.sort((a, b) => a.path.localeCompare(b.path));

  return files;
}
