'use client';

// Public auth entry point.
//
// The implementation now lives in `contexts/AuthContext` so the whole app shares
// one AuthProvider (single shared profile fetch, one user object).
// Every existing `import { auth | useAuth | User } from '@/lib/auth'` keeps
// working unchanged:
//   - `auth`  — imperative login/register/logout/token helpers (same behaviour)
//   - `useAuth` — behaviour-compatible context hook (user/loading/refresh/…)
export { auth, AuthProvider, useAuth } from '@/contexts/AuthContext';
export type { User, AuthResponse } from '@/contexts/AuthContext';
