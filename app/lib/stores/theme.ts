import { atom } from 'nanostores';
import { logStore } from './logs';

/*
 * This build of AlphaCode is DARK-ONLY..
 *
 * The light theme has been completely removed: the app always uses the dark
 * theme, the theme toggle button has been removed from the sidebar, and any
 * previously-persisted `bolt_theme=light` value is migrated to `dark` on load.
 *
 * `Theme` still includes `'light'` for type compatibility with upstream code
 * that references it, but the value `'light'` is never produced at runtime.
 */
export type Theme = 'dark' | 'light';

export const kTheme = 'bolt_theme';

/** The one and only theme this build uses. */
export const DEFAULT_THEME = 'dark' as const;

export function themeIsDark() {
  return true;
}

export const themeStore = atom<Theme>(initStore());

function initStore(): Theme {
  if (!import.meta.env.SSR) {
    const persistedTheme = localStorage.getItem(kTheme) as Theme | undefined;

    // Migrate any previously-persisted light theme to dark (one-time).
    if (persistedTheme && persistedTheme !== 'dark') {
      localStorage.setItem(kTheme, 'dark');
    }

    // Always force the <html data-theme> attribute to dark.
    document.querySelector('html')?.setAttribute('data-theme', 'dark');

    // Also normalise the user profile if it references light.
    try {
      const userProfile = localStorage.getItem('bolt_user_profile');

      if (userProfile) {
        const profile = JSON.parse(userProfile);

        if (profile?.theme && profile.theme !== 'dark') {
          profile.theme = 'dark';
          localStorage.setItem('bolt_user_profile', JSON.stringify(profile));
        }
      }
    } catch (error) {
      console.error('Error normalising user profile theme:', error);
    }
  }

  return 'dark';
}

/**
 * Previously toggled between dark and light. With the light theme removed this
 * is now a no-op that keeps the app on the dark theme. Kept so the
 * Cmd+Alt+Shift+D keyboard shortcut and any existing callers don't break.
 */
export function toggleTheme() {
  themeStore.set('dark');

  if (!import.meta.env.SSR) {
    localStorage.setItem(kTheme, 'dark');
    document.querySelector('html')?.setAttribute('data-theme', 'dark');
  }

  logStore.logSystem('Theme is fixed to dark mode');
}
