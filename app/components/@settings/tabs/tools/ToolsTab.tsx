import { memo, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import Cookies from 'js-cookie';
import { Switch } from '~/components/ui/Switch';
import { classNames } from '~/utils/classNames';
import { GlowingEffect } from '~/components/ui/GlowingEffect';
import { SDK_TOOLS, SDK_DEFAULT_ENABLED_IDS, SDK_TOOLS_COOKIE } from '~/lib/sdk-tool-registry';

export const ToolsTab = memo(() => {
  const [enabledIds, setEnabledIds] = useState<string[]>(SDK_DEFAULT_ENABLED_IDS);

  /*
   * Load the user's enabled-tool selection from the `sdkTools` cookie on mount.
   * The same cookie is read by api.chat.ts so the UI and backend stay in sync.
   */
  useEffect(() => {
    try {
      const raw = Cookies.get(SDK_TOOLS_COOKIE);

      if (raw) {
        const parsed = JSON.parse(raw) as string[];

        if (Array.isArray(parsed)) {
          setEnabledIds(parsed);
        }
      }
    } catch {
      // Ignore malformed cookie — keep defaults.
    }
  }, []);

  const toggleTool = (id: string, enabled: boolean) => {
    setEnabledIds((prev) => {
      const next = enabled ? [...new Set([...prev, id])] : prev.filter((t) => t !== id);

      Cookies.set(SDK_TOOLS_COOKIE, JSON.stringify(next), { expires: 365 });

      return next;
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-bolt-elements-textPrimary">SDK Tools</h2>
        <p className="text-sm text-bolt-elements-textSecondary mt-1">
          AI-powered tools from the built-in SDK. The assistant can use any enabled tool automatically — no API key
          required.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4">
        {SDK_TOOLS.map((tool, index) => {
          const enabled = enabledIds.includes(tool.id);

          return (
            <motion.div
              key={tool.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.04 }}
              className="min-h-[72px]"
            >
              <div className="relative h-full rounded-xl border border-[#E5E5E5] dark:border-[#333333] p-0.5">
                <GlowingEffect
                  blur={0}
                  borderWidth={1}
                  spread={20}
                  glow={true}
                  disabled={false}
                  proximity={40}
                  inactiveZone={0.3}
                  movementDuration={0.4}
                />
                <div
                  className={classNames(
                    'relative flex flex-col h-full p-2 rounded-lg',
                    'bg-white dark:bg-[#141414]',
                    'group transition-colors duration-100 ease-out',
                    enabled ? '' : 'opacity-60',
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div
                      className={classNames(
                        'w-7 h-7 shrink-0 flex items-center justify-center rounded-md',
                        'bg-gray-100 dark:bg-gray-800 ring-1 ring-gray-200 dark:ring-gray-700',
                        'group-hover:bg-purple-100 dark:group-hover:bg-gray-700/80',
                        'group-hover:ring-purple-200 dark:group-hover:ring-purple-800/30',
                        'transition-all duration-100 ease-out',
                      )}
                    >
                      <div
                        className={classNames(
                          tool.icon,
                          'w-3.5 h-3.5 text-gray-600 dark:text-gray-300 group-hover:text-purple-500 dark:group-hover:text-purple-400/80 transition-colors',
                        )}
                      />
                    </div>
                    <Switch checked={enabled} onCheckedChange={(v) => toggleTool(tool.id, v)} />
                  </div>

                  <h4
                    className={classNames(
                      'mt-1 font-medium leading-snug text-sm',
                      'text-gray-700 dark:text-gray-200',
                      'group-hover:text-purple-600 dark:group-hover:text-purple-300/90 transition-colors',
                    )}
                  >
                    {tool.name}
                  </h4>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 leading-relaxed">{tool.description}</p>
                </div>
              </div>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
});

export default ToolsTab;
