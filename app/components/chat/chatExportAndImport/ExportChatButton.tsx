import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import fileSaver from 'file-saver';
import { toast } from 'react-toastify';
import { workbenchStore } from '~/lib/stores/workbench';
import { description } from '~/lib/persistence';
import { extractRelativePath } from '~/utils/diff';
import { classNames } from '~/utils/classNames';

const { saveAs } = fileSaver;

/**
 * Collect the current workbench text files into a `{ path, content }[]` array,
 * using the exact same selection logic as `workbenchStore.downloadZip()`
 * (`dirent.type === 'file' && !dirent.isBinary`, path stripped of WORK_DIR).
 * Returned as JSON so it can be POSTed to a server-side build endpoint.
 */
function collectWorkbenchFiles(): { path: string; content: string }[] {
  const files = workbenchStore.files.get();
  const out: { path: string; content: string }[] = [];

  for (const [filePath, dirent] of Object.entries(files)) {
    if (dirent?.type === 'file' && !dirent.isBinary) {
      out.push({ path: extractRelativePath(filePath), content: dirent.content });
    }
  }

  return out;
}

/** Sanitise the project name into a safe file-name stem (mirrors downloadZip's naming). */
function safeProjectName(): string {
  const raw = (description.value ?? 'project').toLowerCase().split(' ').join('_');
  const cleaned = raw.replace(/[^a-z0-9._-]/g, '').replace(/^[._-]+|[._-]+$/g, '');
  return cleaned || 'project';
}

/**
 * Collect the current workbench project, POST it to the build endpoint, and
 * download the returned zip. Shows a loading toast while building and a
 * success/error toast on completion. Used by the APK and Windows export items.
 */
async function triggerBuildExport(kind: 'apk' | 'windows') {
  const files = collectWorkbenchFiles();

  if (files.length === 0) {
    toast.error('No project files found to export. Generate a project first.');
    return;
  }

  const projectName = safeProjectName();
  const endpoint = kind === 'apk' ? '/api/build-apk' : '/api/build-windows';
  const suffix = kind === 'apk' ? 'android' : 'windows';
  const loadingMsg = kind === 'apk' ? 'Packaging Android project…' : 'Packaging Windows project…';

  const toastId = toast.loading(loadingMsg);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectName, files }),
    });

    if (!res.ok) {
      let msg = `Build failed (HTTP ${res.status})`;

      try {
        const j = (await res.json()) as { error?: string };

        if (j?.error) {
          msg = j.error;
        }
      } catch {
        /* response wasn't JSON — keep the generic message */
      }

      throw new Error(msg);
    }

    const blob = await res.blob();
    saveAs(blob, `${projectName}-${suffix}.zip`);

    toast.update(toastId, {
      render: kind === 'apk' ? `Android project downloaded (${files.length} files).` : `Windows project downloaded (${files.length} files).`,
      type: 'success',
      isLoading: false,
      autoClose: 4000,
    });
  } catch (err) {
    toast.update(toastId, {
      render: err instanceof Error ? err.message : 'Build failed.',
      type: 'error',
      isLoading: false,
      autoClose: 6000,
    });
  }
}

export const ExportChatButton = ({ exportChat }: { exportChat?: () => void }) => {
  return (
    <div className="flex border border-bolt-elements-borderColor rounded-md overflow-hidden">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger className="rounded-md items-center justify-center [&:is(:disabled,.disabled)]:cursor-not-allowed [&:is(:disabled,.disabled)]:opacity-60 px-3 py-1.5 text-xs bg-accent-500 text-white hover:text-bolt-elements-item-contentAccent [&:not(:disabled,.disabled)]:hover:bg-bolt-elements-button-primary-backgroundHover outline-accent-500 flex gap-1.7">
          Export
          <span className={classNames('i-ph:caret-down transition-transform')} />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content
          className={classNames(
            'z-[250]',
            'bg-bolt-elements-background-depth-2',
            'rounded-lg shadow-lg',
            'border border-bolt-elements-borderColor',
            'animate-in fade-in-0 zoom-in-95',
            'py-1',
          )}
          sideOffset={5}
          align="end"
        >
          {/*
            Order (top → bottom):
              1. Publish as Website   (added per request — top of all exports)
              2. Download Code        (existing)
              3. Export Chat          (existing)
              4. Download APK         (added per request — bottom)
              5. Download for Windows (added per request — bottom)
          */}

          {/* 1. Publish as Website — TOP */}
          <DropdownMenu.Item
            className={classNames(
              'cursor-pointer flex items-center w-full px-4 py-2 text-sm text-bolt-elements-textPrimary hover:bg-bolt-elements-item-backgroundActive gap-2 rounded-md group relative',
            )}
            onClick={() => {
              // Publish as a live website.
              // TODO: wire to a real publish endpoint (e.g. /api/publish-website).
              window.open('https://netlify.com/drop', '_blank', 'noopener,noreferrer');
            }}
          >
            <div className="i-ph:globe size-4.5"></div>
            <span>Publish as Website</span>
          </DropdownMenu.Item>

          {/* 2. Download Code — existing */}
          <DropdownMenu.Item
            className={classNames(
              'cursor-pointer flex items-center w-auto px-4 py-2 text-sm text-bolt-elements-textPrimary hover:bg-bolt-elements-item-backgroundActive gap-2 rounded-md group relative',
            )}
            onClick={() => {
              workbenchStore.downloadZip();
            }}
          >
            <div className="i-ph:code size-4.5"></div>
            <span>Download Code</span>
          </DropdownMenu.Item>

          {/* 3. Export Chat — existing */}
          <DropdownMenu.Item
            className={classNames(
              'cursor-pointer flex items-center w-full px-4 py-2 text-sm text-bolt-elements-textPrimary hover:bg-bolt-elements-item-backgroundActive gap-2 rounded-md group relative',
            )}
            onClick={() => exportChat?.()}
          >
            <div className="i-ph:chat size-4.5"></div>
            <span>Export Chat</span>
          </DropdownMenu.Item>

          {/* 4. Download APK — BOTTOM */}
          <DropdownMenu.Item
            className={classNames(
              'cursor-pointer flex items-center w-full px-4 py-2 text-sm text-bolt-elements-textPrimary hover:bg-bolt-elements-item-backgroundActive gap-2 rounded-md group relative',
            )}
            onClick={() => {
              // Packages the current workbench web app into a Capacitor Android
              // project (.zip) and downloads it. `npm run build:android` on the
              // unzipped project produces a signed debug APK.
              void triggerBuildExport('apk');
            }}
          >
            <div className="i-ph:android-logo size-4.5"></div>
            <span>Download APK</span>
          </DropdownMenu.Item>

          {/* 5. Download for Windows — BOTTOM */}
          <DropdownMenu.Item
            className={classNames(
              'cursor-pointer flex items-center w-full px-4 py-2 text-sm text-bolt-elements-textPrimary hover:bg-bolt-elements-item-backgroundActive gap-2 rounded-md group relative',
            )}
            onClick={() => {
              // Packages the current workbench web app into an Electron +
              // electron-builder Windows project (.zip) and downloads it.
              // `npm run dist:win` on the unzipped project produces a Windows
              // installer (.exe) and a portable executable.
              void triggerBuildExport('windows');
            }}
          >
            <div className="i-ph:windows-logo size-4.5"></div>
            <span>Download for Windows</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  );
};
