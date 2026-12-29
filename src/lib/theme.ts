import { useEffect, useState } from 'react';

export type AppTheme = 'dark' | 'light' | 'system';
export type ResolvedTheme = 'dark' | 'light';

const STORAGE_KEY = 'fluentra_theme';
type Listener = (theme: AppTheme, resolved: ResolvedTheme) => void;
const listeners = new Set<Listener>();

function getSystemPreference(): ResolvedTheme {
  if (typeof window === 'undefined') return 'dark';
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

function getInitialTheme(): AppTheme {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = localStorage.getItem(STORAGE_KEY) as AppTheme | null;
    if (saved === 'dark' || saved === 'light' || saved === 'system') {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'dark'; // Fluentra default aesthetic is premium deep navy dark
}

let currentTheme: AppTheme = getInitialTheme();

function applyThemeToDocument(theme: AppTheme): ResolvedTheme {
  if (typeof document === 'undefined') return 'dark';
  const root = document.documentElement;
  const resolved = theme === 'system' ? getSystemPreference() : theme;

  if (resolved === 'dark') {
    root.classList.add('dark');
    root.classList.remove('light');
    root.style.colorScheme = 'dark';
  } else {
    root.classList.add('light');
    root.classList.remove('dark');
    root.style.colorScheme = 'light';
  }

  return resolved;
}

// Initial apply
if (typeof document !== 'undefined') {
  applyThemeToDocument(currentTheme);

  // Listen to OS theme changes if system theme is configured
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleThemeChange = () => {
      if (currentTheme === 'system') {
        const resolved = applyThemeToDocument('system');
        listeners.forEach((fn) => fn('system', resolved));
      }
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleThemeChange);
    } else if (typeof mq.addListener === 'function') {
      mq.addListener(handleThemeChange);
    }
  }
}

export const themeEngine = {
  getTheme(): AppTheme {
    return currentTheme;
  },

  getResolvedTheme(): ResolvedTheme {
    return currentTheme === 'system' ? getSystemPreference() : currentTheme;
  },

  setTheme(theme: AppTheme) {
    currentTheme = theme;
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // ignore
    }
    const resolved = applyThemeToDocument(theme);
    listeners.forEach((fn) => fn(theme, resolved));
  },

  toggle() {
    const resolved = this.getResolvedTheme();
    this.setTheme(resolved === 'dark' ? 'light' : 'dark');
  },

  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export function useTheme() {
  const [theme, setThemeState] = useState<AppTheme>(() => themeEngine.getTheme());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    themeEngine.getResolvedTheme()
  );

  useEffect(() => {
    return themeEngine.subscribe((newTheme, newResolved) => {
      setThemeState(newTheme);
      setResolvedTheme(newResolved);
    });
  }, []);

  return {
    theme,
    resolvedTheme,
    isDark: resolvedTheme === 'dark',
    setTheme: (t: AppTheme) => themeEngine.setTheme(t),
    toggleTheme: () => themeEngine.toggle(),
  };
}
