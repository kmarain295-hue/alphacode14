import { memo, useState } from 'react';
import { motion } from 'framer-motion';
import { Switch } from '~/components/ui/Switch';
import { classNames } from '~/utils/classNames';
import { GlowingEffect } from '~/components/ui/GlowingEffect';

interface SkillEntry {
  id: string;
  name: string;
  description: string;
  icon: string;
  enabled: boolean;
}

const DEFAULT_SKILLS: SkillEntry[] = [
  {
    id: 'code-review',
    name: 'Code Review',
    description: 'Automatically review code for best practices and potential issues',
    icon: 'i-ph:code',
    enabled: true,
  },
  {
    id: 'auto-complete',
    name: 'Smart Auto-complete',
    description: 'Context-aware code suggestions while typing',
    icon: 'i-ph:magic-wand',
    enabled: true,
  },
  {
    id: 'refactor',
    name: 'Refactor Assistant',
    description: 'Suggest and apply code refactoring improvements',
    icon: 'i-ph:arrows-clockwise',
    enabled: false,
  },
  {
    id: 'docs-gen',
    name: 'Documentation Generator',
    description: 'Generate documentation from code automatically',
    icon: 'i-ph:book-open',
    enabled: true,
  },
  {
    id: 'test-gen',
    name: 'Test Generator',
    description: 'Generate unit tests for your components and functions',
    icon: 'i-ph:flask',
    enabled: false,
  },
  {
    id: 'explain',
    name: 'Code Explainer',
    description: 'Break down and explain complex code in plain language',
    icon: 'i-ph:question',
    enabled: true,
  },
];

export const SkillsTab = memo(() => {
  const [skills, setSkills] = useState<SkillEntry[]>(DEFAULT_SKILLS);

  const toggleSkill = (id: string, enabled: boolean) => {
    setSkills((prev) => prev.map((s) => (s.id === id ? { ...s, enabled } : s)));
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-bolt-elements-textPrimary">AI Skills</h2>
        <p className="text-sm text-bolt-elements-textSecondary mt-1">
          Toggle the AI capabilities available during your chat sessions.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4">
        {skills.map((skill, index) => (
          <motion.div
            key={skill.id}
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
                  skill.enabled ? '' : 'opacity-60',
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
                        skill.icon,
                        'w-3.5 h-3.5 text-gray-600 dark:text-gray-300 group-hover:text-purple-500 dark:group-hover:text-purple-400/80 transition-colors',
                      )}
                    />
                  </div>
                  <Switch checked={skill.enabled} onCheckedChange={(v) => toggleSkill(skill.id, v)} />
                </div>

                <h4
                  className={classNames(
                    'mt-1 font-medium leading-snug text-sm',
                    'text-gray-700 dark:text-gray-200',
                    'group-hover:text-purple-600 dark:group-hover:text-purple-300/90 transition-colors',
                  )}
                >
                  {skill.name}
                </h4>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 leading-relaxed">{skill.description}</p>
              </div>
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  );
});

export default SkillsTab;
