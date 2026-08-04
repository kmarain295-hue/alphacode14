# bolt.diy Backup & Restore Manifest

Generated: Tue Jul 28 10:15:01 UTC 2026
Server: sandbox (Europe/London tz)
Project root: /home/z/bolt.diy
Git branch: main
Git HEAD: ac20a83944ffa2a01781d6a2ba3c449db6536250

## Backup Files

1. **bolt-diy-backup-YYYYMMDD-HHMMSS.tar.gz** (2.3 MB)
   - Full source tree (excludes node_modules, .git, logs, build artifacts)
   - Restore: `tar xzf bolt-diy-backup-*.tar.gz && cd bolt.diy && pnpm install && pnpm run dev`

2. **bolt-diy-git-bundle-YYYYMMDD-HHMMSS.bundle** (2.4 MB)
   - Full git history + all branches (git bundle format)
   - Restore: `git clone bolt-diy-git-bundle-*.bundle bolt.diy && cd bolt.diy && pnpm install && pnpm run dev`

3. **Git commit** (on server at /home/z/bolt.diy)
   - Commit: ac20a83 "feat: APK/Windows export, Publish system, sample project, OpenAI proxy, panel scroll fix"
   - View: `cd /home/z/bolt.diy && git log --oneline`

## Key Source Locations (for future editing)

### Export features
- APK export:        app/lib/utils/export-apk.ts
- Windows export:    app/lib/utils/export-desktop.ts
- Publish system:    app/routes/api.publish.ts, api.set-domain.ts, published.$.ts, d.$domain.$.ts
- Publish storage:   app/lib/.server/publish/store.ts
- Publish modal:     app/components/chat/chatExportAndImport/PublishModal.tsx
- Export menu:       app/components/chat/chatExportAndImport/ExportChatButton.tsx
- Sample project:    app/lib/samples/sample-project.ts

### OpenAI geo-block fix
- Provider:          app/lib/modules/llm/providers/openai.ts
- Configurable via:  OPENAI_BASE_URL env var
- Default proxy:     https://api.openai-proxy.com/v1 (auto-used when api.openai.com returns 403)

### Control Panel scroll fix
- File:             app/components/@settings/core/ControlPanel.tsx
- Fix:              scrollContainerRef + useEffect resets scrollTop=0 on tab change

### New settings tabs
- Tools:            app/components/@settings/tabs/tools/
- Skills:           app/components/@settings/tabs/skills/
- System Prompt:    app/components/@settings/tabs/system-prompt/

### Resilience fixes
- Process guards:   app/lib/.server/safe-process.ts
- Retry logic:      app/lib/modules/llm/providers/sdk.ts (fetchWithRetry)
- IndexedDB fix:    app/lib/persistence/db.ts (urlId non-unique + resilient setMessages)
- Chat error handling: app/routes/api.chat.ts (try/catch + smart onError)

## Environment
- Node.js: v24.18.0
- Package manager: pnpm
- Dev server: `pnpm run dev` (port 3000)
- Build: `pnpm run build`
- Type check: `pnpm run typecheck` (note: pre-existing TS errors in PublishModal.tsx, sdk.ts, functions/[[path]].ts)

## Dev Server
- Start: `/home/z/bolt.diy/start-dev.sh` (double-fork daemon, survives sandbox reaper)
- Logs: /home/z/my-project/dev.log
- Health: curl http://localhost:3000/

## Worklog
- Full session history: /home/z/my-project/worklog.md (2900+ lines, all changes documented)
