'use client';

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useState,
    ReactNode,
} from 'react';

export type AppTheme = 'default' | 'liquid-glass' | 'liquid-glass-dark';

const STORAGE_KEY = 'app_theme';

const VALID_THEMES: AppTheme[] = ['default', 'liquid-glass', 'liquid-glass-dark'];

function isAppTheme(value: unknown): value is AppTheme {
    return typeof value === 'string' && (VALID_THEMES as string[]).includes(value);
}

interface ThemeContextValue {
    theme: AppTheme;
    setTheme: (theme: AppTheme) => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

export function ThemeProvider({ children }: { children: ReactNode }) {
    // Server render (and first client render) is always the legacy default theme
    // so the markup is hydration-safe. Stored preference is read in an effect.
    const [theme, setThemeState] = useState<AppTheme>('default');

    useEffect(() => {
        try {
            const stored = localStorage.getItem(STORAGE_KEY);
            if (isAppTheme(stored)) {
                setThemeState(stored);
            }
        } catch {
            // localStorage can throw in private mode / blocked storage — keep default.
        }
    }, []);

    useEffect(() => {
        const root = document.documentElement;
        if (theme === 'default') {
            // Remove the attribute entirely: no [data-theme] CSS may match.
            root.removeAttribute('data-theme');
        } else {
            root.dataset.theme = theme;
        }
    }, [theme]);

    const setTheme = useCallback((next: AppTheme) => {
        setThemeState(isAppTheme(next) ? next : 'default');
        try {
            localStorage.setItem(STORAGE_KEY, next);
        } catch {
            // Persisting is best-effort; the in-memory theme still applies.
        }
    }, []);

    return (
        <ThemeContext.Provider value={{ theme, setTheme }}>
            {children}
        </ThemeContext.Provider>
    );
}

export function useTheme() {
    const context = useContext(ThemeContext);
    if (!context) {
        throw new Error('useTheme must be used within ThemeProvider');
    }
    return context;
}
