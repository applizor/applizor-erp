'use client';

import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
} from 'react';
import api from '@/lib/api';

export interface User {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    companyId?: string;
    company?: any;
    roles?: string[];
    permissions?: Record<string, any>;
}

export interface AuthResponse {
    user: User;
    token: string;
    message: string;
}

/**
 * Imperative auth helper — unchanged behaviour, now living next to the provider
 * so that `contexts/AuthContext` and `lib/auth` never import each other.
 * `lib/auth` re-exports it, so every existing `import { auth } from '@/lib/auth'`
 * keeps working.
 */
export const auth = {
    register: async (data: {
        email: string;
        password: string;
        firstName: string;
        lastName: string;
        phone?: string;
        companyName?: string;
    }): Promise<AuthResponse> => {
        const response = await api.post('/auth/register', data);
        if (response.data.token) {
            localStorage.removeItem('portalType');
            localStorage.setItem('token', response.data.token);
            localStorage.setItem('user', JSON.stringify(response.data.user));
        }
        return response.data;
    },

    login: async (email: string, password: string): Promise<AuthResponse> => {
        const response = await api.post('/auth/login', { email, password });
        if (response.data.token) {
            localStorage.removeItem('portalType');
            localStorage.setItem('token', response.data.token);
            localStorage.setItem('user', JSON.stringify(response.data.user));
        }
        return response.data;
    },

    logout: () => {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('portalType');
    },

    getToken: (): string | null => {
        if (typeof window === 'undefined') return null;
        return localStorage.getItem('token');
    },

    getUser: (): User | null => {
        if (typeof window === 'undefined') return null;
        const userStr = localStorage.getItem('user');
        return userStr ? JSON.parse(userStr) : null;
    },

    isAuthenticated: (): boolean => {
        return !!auth.getToken();
    },
};

// ---------------------------------------------------------------------------
// Profile single-flight cache
// ---------------------------------------------------------------------------
// Exactly one `GET /auth/profile` per session/token, no matter how many
// useAuth() consumers mount (Sidebar, TopHeader, SocketContext, every
// PermissionGuard, …). Concurrent callers share the in-flight promise, so
// React StrictMode's double effect still results in a single request.

let profileCache: { token: string; user: User } | null = null;
// Token ke saath keyed: session badal jaye to purana in-flight promise share nahi hota.
let profileInFlight: { token: string; promise: Promise<User | null> } | null = null;

function fetchProfile(force = false): Promise<User | null> {
    if (typeof window === 'undefined') return Promise.resolve(null);

    const token = auth.getToken();
    if (!token) return Promise.resolve(null);

    if (!force && profileCache && profileCache.token === token) {
        return Promise.resolve(profileCache.user);
    }
    if (profileInFlight && profileInFlight.token === token) return profileInFlight.promise;

    const request: Promise<User | null> = api
        .get('/auth/profile')
        .then((res) => {
            const user: User | null = res.data?.user ?? null;
            // Ignore a late response if the session changed (logout / re-login).
            if (user && auth.getToken() === token) {
                profileCache = { token, user };
                try {
                    localStorage.setItem('user', JSON.stringify(user));
                } catch {
                    // Storage can be unavailable (private mode) — state still updates.
                }
                return user;
            }
            return null;
        })
        .catch((error) => {
            // Poora axios error object log mat karo — usme Authorization header ho sakta hai.
            console.error('Auth refresh failed:', error?.message ?? 'unknown error');
            return null;
        });

    profileInFlight = { token, promise: request };
    const clearIfCurrent = () => {
        if (profileInFlight?.promise === request) profileInFlight = null;
    };
    request.then(clearIfCurrent, clearIfCurrent);

    return request;
}

function clearProfileCache() {
    profileCache = null;
    profileInFlight = null;
}

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

interface AuthContextValue {
    user: User | null;
    loading: boolean;
    isAuthenticated: boolean;
    /** Force a fresh profile fetch (e.g. after a profile update). */
    refresh: () => Promise<User | null>;
    /** Send a profile update, then refresh shared session state. */
    updateProfile: (data: Record<string, any>) => Promise<User | null>;
    /** Update the session user locally + persist (e.g. right after login). */
    setUser: (user: User | null) => void;
    /** Clear token + user and reset in-memory auth state. */
    logout: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const [user, setUserState] = useState<User | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let active = true;

        // Client portal manages its own session — don't hydrate or call staff profile endpoints.
        const isClientPortal =
            typeof window !== 'undefined' && localStorage.getItem('portalType') === 'client';

        if (isClientPortal) {
            setUserState(null);
            setLoading(false);
            return () => {
                active = false;
            };
        }

        // 1. Instant render from the localStorage copy.
        const localUser = auth.getUser();
        if (localUser) setUserState(localUser);

        const token = auth.getToken();

        // 2. Refresh the profile once per session.
        if (!token) {
            setLoading(false);
            return () => {
                active = false;
            };
        }

        fetchProfile().then(
            (freshUser) => {
                if (!active) return;
                if (freshUser) {
                    // Preserve the previous object when the payload is identical so
                    // the socket provider / sidebar don't re-run needlessly.
                    setUserState((prev) =>
                        prev && JSON.stringify(prev) === JSON.stringify(freshUser) ? prev : freshUser
                    );
                }
                setLoading(false);
            },
            () => {
                if (active) setLoading(false);
            }
        );

        return () => {
            active = false;
        };
    }, []);

    const refresh = useCallback(async (): Promise<User | null> => {
        const freshUser = await fetchProfile(true);
        if (freshUser && auth.getToken()) {
            setUserState(freshUser);
        }
        return freshUser;
    }, []);

    const updateProfile = useCallback(
        async (data: Record<string, any>): Promise<User | null> => {
            await api.put('/auth/profile', data);
            return refresh();
        },
        [refresh]
    );

    const setUser = useCallback((nextUser: User | null) => {
        setUserState(nextUser);
        if (typeof window === 'undefined') return;
        try {
            if (nextUser) {
                localStorage.setItem('user', JSON.stringify(nextUser));
                const token = auth.getToken();
                if (token) profileCache = { token, user: nextUser };
            } else {
                localStorage.removeItem('user');
                profileCache = null;
            }
        } catch {
            // Best effort — in-memory state is already updated.
        }
    }, []);

    const logout = useCallback(() => {
        auth.logout();
        clearProfileCache();
        setUserState(null);
        setLoading(false);
    }, []);

    const value = useMemo<AuthContextValue>(
        () => ({
            user,
            loading,
            isAuthenticated: !!user,
            refresh,
            updateProfile,
            setUser,
            logout,
        }),
        [user, loading, refresh, updateProfile, setUser, logout]
    );

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within AuthProvider');
    }
    return context;
}
