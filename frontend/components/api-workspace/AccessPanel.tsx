'use client';

/**
 * Shared Enterprise Access Panel (Collection / Folder / Doc Share Dialog).
 * Fixes:
 * - Race-condition cancellation guard on rapid tree node switching
 * - Supports EmployeeTeam group grants alongside staff users & client members!
 * - Uses scalable paginated `/candidates` endpoint (1,000+ member ready!)
 * - Proper accessible labeling (`ariaLabel` on `CustomSelect`, no broken `htmlFor`)
 * - Search filter inside existing grants + MobileCardList responsive layout!
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Search, Trash2, Users, Building2, UserRound, Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import {
    MobileCard,
    MobileCardActions,
    MobileCardHeader,
    MobileCardList,
} from '@/components/ui/MobileCardList';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/context/ConfirmationContext';
import {
    API_ACCESS_SCOPE_LABEL,
    apiErrorMessage,
    apiWorkspaceApi,
    hasApiAccess,
    type AccessCandidate as ApiCandidate,
    type ApiAccessGrant,
    type ApiAccessGrantInput,
    type ApiAccessLevel,
    type ApiAccessScope,
} from '@/lib/api/api-workspace';

export interface AccessCandidate {
    id: string;
    kind: 'staff' | 'team' | 'client';
    name: string;
    email?: string;
    memberCount?: number;
}

export interface AccessCandidateResult {
    candidates: AccessCandidate[];
    warnings?: string[];
}

export interface AccessPanelApi {
    listGrants: (scope: ApiAccessScope, targetId: string) => Promise<ApiAccessGrant[]>;
    upsertGrant: (scope: ApiAccessScope, targetId: string, input: ApiAccessGrantInput) => Promise<unknown>;
    deleteGrant: (scope: ApiAccessScope, targetId: string, grantId: string) => Promise<void>;
    listCandidates: (projectId: string, query?: string) => Promise<AccessCandidateResult>;
}

export const staffAccessApi: AccessPanelApi = {
    listGrants: (scope, targetId) =>
        scope === 'docs' ? apiWorkspaceApi.listDocAccess(targetId) : apiWorkspaceApi.listAccess(scope, targetId),
    upsertGrant: (scope, targetId, input) =>
        scope === 'docs'
            ? apiWorkspaceApi.upsertDocAccess(targetId, input)
            : apiWorkspaceApi.upsertAccess(scope, targetId, input),
    deleteGrant: (scope, targetId, grantId) =>
        scope === 'docs'
            ? apiWorkspaceApi.deleteDocAccess(targetId, grantId)
            : apiWorkspaceApi.deleteAccess(scope, targetId, grantId),
    listCandidates: async (projectId, q) => {
        const res = await apiWorkspaceApi.listCandidates(projectId, { q, type: 'all', page: 1, pageSize: 50 });
        return {
            candidates: (res.items || []).map((it: ApiCandidate) => ({
                id: it.id,
                kind: it.kind,
                name: it.label,
                email: it.email,
                memberCount: it.memberCount,
            })),
        };
    },
};

export interface AccessPanelProps {
    projectId: string;
    scope: ApiAccessScope;
    targetId: string;
    targetName: string;
    myAccess: ApiAccessLevel;
    api?: AccessPanelApi;
}

function grantIdentity(g: ApiAccessGrant): { name: string; sub: string; kind: 'staff' | 'team' | 'client' } {
    if (g.team) return { name: g.team.name || 'Team', sub: 'Employee Team (group grant)', kind: 'team' };
    if (g.user) {
        const full = `${g.user.firstName ?? ''} ${g.user.lastName ?? ''}`.trim();
        return { name: full || g.user.email || 'User', sub: g.user.email || 'Staff member', kind: 'staff' };
    }
    return {
        name: g.clientTeamMember?.name || g.clientTeamMember?.email || 'Client Member',
        sub: g.clientTeamMember?.email || 'Client portal member',
        kind: 'client',
    };
}

export function AccessPanel({
    projectId,
    scope,
    targetId,
    targetName,
    myAccess,
    api = staffAccessApi,
}: AccessPanelProps) {
    const toast = useToast();
    const { confirm } = useConfirm();
    const canManage = hasApiAccess(myAccess, 'manage');

    const [grants, setGrants] = useState<ApiAccessGrant[]>([]);
    const [loadingGrants, setLoadingGrants] = useState(true);
    const [grantError, setGrantError] = useState<string | null>(null);
    const [grantFilter, setGrantFilter] = useState('');

    const [candidateSearch, setCandidateSearch] = useState('');
    const [candidates, setCandidates] = useState<AccessCandidate[]>([]);
    const [loadingCandidates, setLoadingCandidates] = useState(false);
    const [selectedCandKey, setSelectedCandKey] = useState('');
    const [level, setLevel] = useState<ApiAccessLevel>(scope === 'docs' ? 'view' : 'execute');
    const [saving, setSaving] = useState(false);

    const loadGrants = useCallback(async (isCancelled: () => boolean) => {
        setLoadingGrants(true);
        setGrantError(null);
        try {
            const rows = await api.listGrants(scope, targetId);
            if (!isCancelled()) setGrants(Array.isArray(rows) ? rows : []);
        } catch (err) {
            if (!isCancelled()) setGrantError(apiErrorMessage(err, 'Failed to load grants'));
        } finally {
            if (!isCancelled()) setLoadingGrants(false);
        }
    }, [api, scope, targetId]);

    useEffect(() => {
        let cancelled = false;
        loadGrants(() => cancelled);
        return () => {
            cancelled = true;
        };
    }, [loadGrants]);

    useEffect(() => {
        if (!canManage) return;
        let cancelled = false;
        const timer = setTimeout(async () => {
            setLoadingCandidates(true);
            try {
                const res = await api.listCandidates(projectId, candidateSearch);
                if (!cancelled) setCandidates(res.candidates || []);
            } catch {
                if (!cancelled) setCandidates([]);
            } finally {
                if (!cancelled) setLoadingCandidates(false);
            }
        }, 200);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [api, projectId, canManage, candidateSearch]);

    const handleGrant = async () => {
        const picked = candidates.find((c) => `${c.kind}:${c.id}` === selectedCandKey);
        if (!picked) {
            toast.error('Select a member or team first');
            return;
        }
        const input: ApiAccessGrantInput = { level };
        if (picked.kind === 'staff') input.userId = picked.id;
        else if (picked.kind === 'team') input.teamId = picked.id;
        else input.clientTeamMemberId = picked.id;

        setSaving(true);
        try {
            await api.upsertGrant(scope, targetId, input);
            toast.success(`Granted ${level} access to ${picked.name}`);
            setSelectedCandKey('');
            let cancelled = false;
            await loadGrants(() => cancelled);
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to save access grant'));
        } finally {
            setSaving(false);
        }
    };

    const handleUpdateLevel = async (grant: ApiAccessGrant, nextLevel: ApiAccessLevel) => {
        const input: ApiAccessGrantInput = { level: nextLevel };
        if (grant.user?.id) input.userId = grant.user.id;
        else if (grant.team?.id) input.teamId = grant.team.id;
        else if (grant.clientTeamMember?.id) input.clientTeamMemberId = grant.clientTeamMember.id;
        try {
            await api.upsertGrant(scope, targetId, input);
            toast.success('Access level updated');
            await loadGrants(() => false);
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to update access level'));
        }
    };

    const handleRevoke = async (grant: ApiAccessGrant) => {
        const info = grantIdentity(grant);
        const ok = await confirm({
            title: 'Revoke access',
            message: `Remove ${info.name}'s explicit grant on "${targetName}"? They will fall back to parent/default access.`,
            confirmText: 'Revoke',
            type: 'danger',
        });
        if (!ok) return;
        try {
            await api.deleteGrant(scope, targetId, grant.id);
            toast.success('Access revoked');
            await loadGrants(() => false);
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to revoke access'));
        }
    };

    const levels: ApiAccessLevel[] = scope === 'docs' ? ['view', 'edit', 'manage'] : ['view', 'execute', 'edit', 'manage'];
    const filteredGrants = grants.filter((g) => {
        if (!grantFilter.trim()) return true;
        const info = grantIdentity(g);
        const q = grantFilter.toLowerCase();
        return info.name.toLowerCase().includes(q) || info.sub.toLowerCase().includes(q);
    });

    const kindIcon = (kind: 'staff' | 'team' | 'client') => {
        if (kind === 'team') return <Users className="h-3.5 w-3.5 text-amber-600 shrink-0" aria-hidden="true" />;
        if (kind === 'staff') return <Building2 className="h-3.5 w-3.5 text-primary-600 shrink-0" aria-hidden="true" />;
        return <UserRound className="h-3.5 w-3.5 text-violet-600 shrink-0" aria-hidden="true" />;
    };

    if (!canManage) {
        return (
            <p className="text-xs text-slate-600 py-4">
                You have <strong className="capitalize">{myAccess}</strong> access on this {API_ACCESS_SCOPE_LABEL[scope]}. Only managers can change sharing.
            </p>
        );
    }

    return (
        <div className="space-y-4">
            {/* Add Grant */}
            <div className="rounded-xl border border-slate-200 p-3.5 space-y-3">
                <div className="text-xs font-semibold text-slate-800">
                    Grant access to a member or Employee Team
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2">
                    <div className="relative">
                        <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                        <input
                            type="search"
                            value={candidateSearch}
                            onChange={(e) => setCandidateSearch(e.target.value)}
                            placeholder="Search staff, teams, or client members..."
                            aria-label="Search candidates"
                            className="ent-input pl-8 h-9 text-xs w-full"
                        />
                    </div>
                    <CustomSelect
                        searchable={false}
                        value={level}
                        onChange={(val) => setLevel(val as ApiAccessLevel)}
                        ariaLabel="Access level to grant"
                        className="min-w-[140px]"
                        options={levels.map((l) => ({
                            label: l === 'execute' ? 'Run (Execute)' : l.charAt(0).toUpperCase() + l.slice(1),
                            value: l,
                        }))}
                    />
                </div>

                <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                    {loadingCandidates ? (
                        <p className="p-2.5 text-xs text-slate-500">Searching...</p>
                    ) : candidates.length === 0 ? (
                        <p className="p-2.5 text-xs text-slate-500">No matching project members or teams.</p>
                    ) : (
                        candidates.map((c) => {
                            const key = `${c.kind}:${c.id}`;
                            const active = selectedCandKey === key;
                            return (
                                <button
                                    key={key}
                                    type="button"
                                    onClick={() => setSelectedCandKey(key)}
                                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs ${
                                        active ? 'bg-primary-50 text-primary-900 font-semibold' : 'hover:bg-slate-50 text-slate-700'
                                    }`}
                                >
                                    <div className="flex items-center gap-2 min-w-0">
                                        {kindIcon(c.kind)}
                                        <div className="min-w-0">
                                            <div className="truncate">{c.name}</div>
                                            {c.email && <div className="text-[11px] text-slate-500 truncate">{c.email}</div>}
                                        </div>
                                    </div>
                                    <span className="shrink-0 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] capitalize text-slate-600">
                                        {c.kind === 'team' ? `Team · ${c.memberCount ?? 0}` : c.kind}
                                    </span>
                                </button>
                            );
                        })
                    )}
                </div>

                <div className="flex justify-end">
                    <Button type="button" size="sm" onClick={handleGrant} disabled={saving || !selectedCandKey}>
                        <Plus className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                        {saving ? 'Granting...' : 'Grant Access'}
                    </Button>
                </div>
            </div>

            {/* Existing Grants */}
            <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">Explicit Grants ({grants.length})</span>
                    {grants.length > 3 && (
                        <input
                            type="search"
                            value={grantFilter}
                            onChange={(e) => setGrantFilter(e.target.value)}
                            placeholder="Filter grants..."
                            aria-label="Filter existing grants"
                            className="ent-input h-8 text-xs w-44"
                        />
                    )}
                </div>

                {grantError && (
                    <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                        {grantError}
                    </p>
                )}

                {loadingGrants ? (
                    <p className="text-xs text-slate-500 py-4 text-center">Loading grants...</p>
                ) : filteredGrants.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center rounded-lg border border-dashed border-slate-200">
                        No explicit grants yet — everyone falls back to parent/default access.
                    </p>
                ) : (
                    <div className="rounded-xl border border-slate-200 overflow-hidden">
                        <div className="ent-table-container hidden md:block max-h-[280px] overflow-y-auto">
                            <table className="ent-table w-full text-xs">
                                <caption className="sr-only">Explicit access grants</caption>
                                <thead>
                                    <tr>
                                        <th>Member / Team</th>
                                        <th>Level</th>
                                        <th className="text-right">Action</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredGrants.map((g) => {
                                        const info = grantIdentity(g);
                                        return (
                                            <tr key={g.id}>
                                                <td>
                                                    <div className="flex items-center gap-2">
                                                        {kindIcon(info.kind)}
                                                        <div className="min-w-0">
                                                            <div className="font-medium text-slate-900 truncate">{info.name}</div>
                                                            <div className="text-[11px] text-slate-500 truncate">{info.sub}</div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td>
                                                    <CustomSelect
                                                        searchable={false}
                                                        portal
                                                        value={g.level}
                                                        onChange={(val) => handleUpdateLevel(g, val as ApiAccessLevel)}
                                                        ariaLabel={`Level for ${info.name}`}
                                                        className="min-w-[120px]"
                                                        options={levels.map((l) => ({
                                                            label: l === 'execute' ? 'Run' : l.charAt(0).toUpperCase() + l.slice(1),
                                                            value: l,
                                                        }))}
                                                    />
                                                </td>
                                                <td className="text-right">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleRevoke(g)}
                                                        aria-label={`Revoke ${info.name}`}
                                                        className="rounded-lg border border-slate-900/[0.08] bg-white p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 transition-colors"
                                                    >
                                                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        <MobileCardList label="Explicit access grants">
                            {filteredGrants.map((g) => {
                                const info = grantIdentity(g);
                                return (
                                    <MobileCard key={g.id}>
                                        <MobileCardHeader primary={info.name} secondary={info.sub} />
                                        <MobileCardActions>
                                            <CustomSelect
                                                searchable={false}
                                                portal
                                                value={g.level}
                                                onChange={(val) => handleUpdateLevel(g, val as ApiAccessLevel)}
                                                ariaLabel={`Level for ${info.name}`}
                                                className="min-w-[115px]"
                                                options={levels.map((l) => ({
                                                    label: l === 'execute' ? 'Run' : l.charAt(0).toUpperCase() + l.slice(1),
                                                    value: l,
                                                }))}
                                            />
                                            <button
                                                type="button"
                                                onClick={() => handleRevoke(g)}
                                                aria-label={`Revoke ${info.name}`}
                                                className="rounded-lg border border-rose-200 bg-rose-50/60 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
                                            >
                                                Revoke
                                            </button>
                                        </MobileCardActions>
                                    </MobileCard>
                                );
                            })}
                        </MobileCardList>
                    </div>
                )}
            </div>
        </div>
    );
}
