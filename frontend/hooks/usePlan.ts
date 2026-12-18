'use client';

// D5 — plan-aware UI (single source of truth).
//
// Data comes from the same tenant endpoint the billing page already uses:
//   GET /platform/tenants/:companyId  →  { _count, tenantSubscription: { status, plan } }
// (`getTenant` allows a tenant to read its own company; see platform.routes.ts.)
//
// Nothing here is a module list of its own: `enabledModules` is whatever the
// TenantPlan stores, normalized with the SAME alias groups the backend uses
// (backend/src/utils/module-flags.ts). A null/empty map means "no gating info"
// and mirrors the server: requireModule() lets everything through in that case.
// The server stays authoritative for every action; this hook only shapes the UI.

import { useCallback, useEffect, useState } from 'react';
import api from '@/lib/api';
import { useAuth } from '@/lib/auth';

export interface PlanSeatInfo {
    /** Login accounts (User rows) of this company. */
    used: number;
    /** Plan maxUsers; 0 = unlimited (project-wide convention). */
    max: number;
    unlimited: boolean;
    reached: boolean;
}

export interface PlanInfo {
    companyId: string;
    subscriptionStatus: string | null;
    planName: string | null;
    planCode: string | null;
    /** Normalized module flags; null = no gating information available. */
    enabledModules: Record<string, boolean> | null;
    seat: PlanSeatInfo;
    /** Exact reason POST /auth/invite would refuse right now, or null when allowed. */
    inviteBlockReason: string | null;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
}

interface PlanState {
    data: PlanInfo | null;
    loading: boolean;
    error: string | null;
}

// ---------------------------------------------------------------------------
// Module aliases (mirror of backend/src/utils/module-flags.ts MODULE_ALIAS_GROUPS)
// ---------------------------------------------------------------------------

const MODULE_ALIAS_GROUPS: readonly (readonly string[])[] = [
    ['crm', 'clients', 'leads'],
    ['hrms', 'employees', 'attendance', 'leaves'],
    ['projects', 'tasks'],
    ['invoices', 'billing'],
    ['payroll'],
    ['accounting'],
    ['recruitment'],
    ['lms'],
];

export function normalizePlanModules(modules: unknown): Record<string, boolean> | null {
    const mapped: Record<string, boolean> = {};

    if (Array.isArray(modules)) {
        for (const item of modules) {
            if (typeof item === 'string' && item.trim()) mapped[item.trim().toLowerCase()] = true;
        }
    } else if (modules && typeof modules === 'object') {
        for (const [key, value] of Object.entries(modules as Record<string, unknown>)) {
            if (!key || !key.trim()) continue;
            mapped[key.trim().toLowerCase()] = !!value;
        }
    } else {
        return null;
    }

    if (Object.keys(mapped).length === 0) return null;

    // Alias groups propagate both directions (true wins within a group).
    for (const group of MODULE_ALIAS_GROUPS) {
        if (group.some((key) => mapped[key])) {
            for (const key of group) mapped[key] = true;
        }
    }

    return mapped;
}

// ---------------------------------------------------------------------------
// Mapping (kept pure so the shape is easy to audit against seat-limit.service.ts)
// ---------------------------------------------------------------------------

function mapTenantToPlanInfo(tenant: any): PlanInfo {
    const subscription = tenant?.tenantSubscription ?? null;
    const plan = subscription?.plan ?? null;
    const maxUsers = Number(plan?.maxUsers ?? 0) || 0;
    const used = Number(tenant?._count?.users ?? 0) || 0;
    const unlimited = maxUsers <= 0;
    const reached = !unlimited && used >= maxUsers;

    return {
        companyId: tenant?.id ?? '',
        subscriptionStatus: subscription?.status ?? null,
        planName: plan?.name ?? null,
        planCode: plan?.code ?? null,
        enabledModules: normalizePlanModules(plan?.enabledModules ?? null),
        seat: { used, max: maxUsers, unlimited, reached },
        inviteBlockReason: getInviteBlockReason(subscription, plan, used),
        trialEndsAt: subscription?.trialEndsAt ?? null,
        currentPeriodEnd: subscription?.currentPeriodEnd ?? null,
    };
}

/**
 * Mirrors backend/src/services/seat-limit.service.ts (checkInviteSeat) so the
 * user sees the reason before submitting. The server re-checks on every invite.
 */
function getInviteBlockReason(subscription: any, plan: any, seatsUsed: number): string | null {
    if (!subscription || !plan) {
        return 'No active subscription. Contact admin.';
    }

    if (subscription.status !== 'active' && subscription.status !== 'trial') {
        return `Subscription is ${subscription.status}. Contact admin.`;
    }

    const now = Date.now();
    if (subscription.status === 'trial' && subscription.trialEndsAt && new Date(subscription.trialEndsAt).getTime() < now) {
        return 'Trial expired';
    }
    if (subscription.status === 'active' && subscription.currentPeriodEnd && new Date(subscription.currentPeriodEnd).getTime() < now) {
        return 'Subscription expired';
    }

    const maxUsers = Number(plan.maxUsers ?? 0) || 0;
    if (maxUsers > 0 && seatsUsed >= maxUsers) {
        return `User limit reached (${maxUsers}/${maxUsers}). Upgrade your plan.`;
    }

    return null;
}

// ---------------------------------------------------------------------------
// Session cache + single-flight (one tenant fetch per session, shared by the
// sidebar and any page using this hook)
// ---------------------------------------------------------------------------

const CACHE_TTL_MS = 60_000;

interface CacheEntry {
    companyId: string;
    data: PlanInfo;
    fetchedAt: number;
}

let cache: CacheEntry | null = null;
let inFlight: { companyId: string; promise: Promise<PlanInfo> } | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
    listeners.forEach((listener) => {
        try {
            listener();
        } catch {
            // A broken consumer must not break the others.
        }
    });
}

function fetchPlan(companyId: string, force = false): Promise<PlanInfo> {
    if (!force && cache && cache.companyId === companyId && Date.now() - cache.fetchedAt < CACHE_TTL_MS) {
        return Promise.resolve(cache.data);
    }
    if (inFlight && inFlight.companyId === companyId) {
        return inFlight.promise;
    }

    const promise = api
        .get(`/platform/tenants/${companyId}`)
        .then((res) => {
            const data = mapTenantToPlanInfo(res.data);
            cache = { companyId, data, fetchedAt: Date.now() };
            notifyListeners();
            return data;
        })
        .finally(() => {
            if (inFlight?.promise === promise) inFlight = null;
        });

    inFlight = { companyId, promise };
    return promise;
}

function readFreshCache(companyId: string): PlanInfo | null {
    if (cache && cache.companyId === companyId && Date.now() - cache.fetchedAt < CACHE_TTL_MS) {
        return cache.data;
    }
    return null;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function usePlan() {
    const { user } = useAuth();
    const companyId = user?.companyId ?? null;

    const [state, setState] = useState<PlanState>(() => {
        const cached = companyId ? readFreshCache(companyId) : null;
        return { data: cached, loading: !!companyId && !cached, error: null };
    });

    useEffect(() => {
        if (!companyId) {
            setState({ data: null, loading: false, error: null });
            return;
        }

        let active = true;

        // Another consumer (e.g. the sidebar) may refresh the shared cache.
        const applyCache = () => {
            if (!active || !cache || cache.companyId !== companyId) return;
            setState({ data: cache.data, loading: false, error: null });
        };
        listeners.add(applyCache);

        const cached = readFreshCache(companyId);
        if (cached) {
            setState({ data: cached, loading: false, error: null });
        } else {
            setState((prev) => ({ data: prev.data, loading: true, error: null }));
            fetchPlan(companyId).then(
                (data) => {
                    if (active) setState({ data, loading: false, error: null });
                },
                (error: any) => {
                    if (!active) return;
                    setState((prev) => ({
                        ...prev,
                        loading: false,
                        error: error?.response?.data?.error || 'Unable to load your plan details',
                    }));
                }
            );
        }

        return () => {
            active = false;
            listeners.delete(applyCache);
        };
    }, [companyId]);

    /** Force a fresh tenant fetch (e.g. after an invite changed seat usage). */
    const refresh = useCallback(async (): Promise<PlanInfo | null> => {
        if (!companyId) return null;
        try {
            const data = await fetchPlan(companyId, true);
            setState({ data, loading: false, error: null });
            return data;
        } catch (error: any) {
            setState((prev) => ({
                ...prev,
                loading: false,
                error: error?.response?.data?.error || 'Unable to load your plan details',
            }));
            return null;
        }
    }, [companyId]);

    /**
     * True only when the plan explicitly excludes the module. Unknown/loading
     * plan data never locks anything (same as the backend `requireModule`).
     */
    const isModuleLocked = useCallback(
        (moduleKey?: string | null): boolean => {
            if (!moduleKey || !state.data?.enabledModules) return false;
            return state.data.enabledModules[moduleKey.toLowerCase()] !== true;
        },
        [state.data]
    );

    return {
        data: state.data,
        loading: state.loading,
        error: state.error,
        refresh,
        isModuleLocked,
        inviteBlockReason: state.data?.inviteBlockReason ?? null,
    };
}
