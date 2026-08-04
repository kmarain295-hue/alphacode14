import { type ActionFunctionArgs, json } from '@remix-run/cloudflare';
import { buildWindowsProjectZip, zipFilenameStem, type BuildInput } from '~/lib/.server/build-packages';
import { createScopedLogger } from '~/utils/logger';

const logger = createScopedLogger('api.build-windows');

/**
 * POST /api/build-windows
 *
 * Body:
 *   {
 *     "projectName": "my site",
 *     "files": [ { "path": "index.html", "content": "<!doctype html>..." }, ... ]
 *   }
 *
 * Collects the workbench web files (sent from the browser) and packages them
 * into a complete Electron + electron-builder Windows project as a downloadable .zip.
 *
 * Running `npm install && npm run dist:win` on the downloaded zip produces, in dist/:
 *   - <ProductName> Setup 1.0.0.exe  (NSIS installer)
 *   - <ProductName> 1.0.0.exe        (portable single-file executable)
 *
 * Returns the zip binary (application/zip) with an attachment Content-Disposition.
 */
export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== 'POST') {
    return json({ success: false, error: 'Method not allowed' }, { status: 405 });
  }

  let body: BuildInput;

  try {
    body = (await request.json()) as BuildInput;
  } catch {
    return json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  try {
    const { projectName, files } = body;

    if (!projectName || typeof projectName !== 'string') {
      return json({ success: false, error: 'A project name is required.' }, { status: 400 });
    }

    if (!Array.isArray(files) || files.length === 0) {
      return json(
        { success: false, error: 'No project files were received. Generate a project in the workbench first.' },
        { status: 400 },
      );
    }

    const zipBytes = await buildWindowsProjectZip({ projectName, files });
    const filename = zipFilenameStem(projectName, 'windows');

    logger.info(`Returning Windows project zip "${filename}" (${zipBytes.byteLength} bytes)`);

    return new Response(zipBytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to build Windows project.';
    logger.error(message, err);
    return json({ success: false, error: message }, { status: 500 });
  }
}
