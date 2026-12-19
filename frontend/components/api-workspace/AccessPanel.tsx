'use client';

/**
 * Access grants for one collection or folder (Phase A6 contract):
 *   GET    /api-workspace/{collections|folders}/:id/access
 *   PUT    /api-workspace/{collections|folders}/:id/access   { userId? | clientTeamMemberId?, level }
 *   DELETE /api-workspace/{collections|folders}/:id/access/:grantId
 *
 * manage-level only (the page hides the tab otherwise; this panel also
 * degrades with a locked message). Add form combines company users and the
 * project client's team members; the grant table shows a Staff/Client type
 * badge and a level select per grant.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock, Plus, RefreshCw, Trash2, UserRound, Users } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Select } from '@/components/ui/Select';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';
import {
    API_ACCESS_LEVEL_LABELS,
    API_ACCESS_SCOPE_LABEL,
    apiErrorMessage,
    apiWorkspaceApi,
    hasApiAccess,
    httpStatusOf,
    type ApiAccessGrant,
    type ApiAccessGrantInput,
    type ApiAccessLevel,
    type ApiAccessScope,
} from '@/lib/api/api-workspace';
import { getProjectClientMembers } from '@/lib/api/portal-team';
import api from '@/lib/api';

const LEVEL_OPTIONS: Array<{ value: ApiAccessLevel; label: string }> = (
    ['view', 'execute', 'edit', 'manage'] as ApiAccessLevel[]
).map((value) => ({ value, label: API_ACCESS_LEVEL_LABELS[value] }));

const grantMemberName = (grant: ApiAccessGrant): string => {
    if (grant.user) {
        const full = [grant.user.firstName, grant.user.lastName].filter(Boolean).join(' ').trim();
        return full || grant.user.email || 'Staff user';
    }
    if (grant.clientTeamMember) {
        return grant.clientTeamMember.name || grant.clientTeamMember.email || 'Client member';
    }
    return 'Unknown member';
};

const grantMemberEmail = (grant: ApiAccessGrant): string =>
    grant.user?.email ?? grant.clientTeamMember?.email ?? '';

const grantIdentity = (grant: ApiAccessGrant) =>
    grant.user?.id
        ? { userId: grant.user.id }
        : grant.clientTeamMember?.id
        ? { clientTeamMemberId: grant.clientTeamMember.id }
        : null;

/** One grantable identity in the add form. `value` is `user:<id>` or `client:<id>`. */
export interface AccessCandidate {
    value: string;
    label: string;
    description?: string;
    /** Display name without the type suffix (access matrix headers). */
    name?: string;
    /** Identity kind, so consumers can style or group candidates. */
    kind?: 'user' | 'client';
}

export interface AccessCandidateResult {
    candidates: AccessCandidate[];
    /** Partial failure message (e.g. one of the staff candidate lists failed). */
    error?: string | null;
}

/**
 * Data adapter so the same panel serves the staff workspace and the client
 * portal (main client managing their own team). Implementations decide which
 * HTTP paths and candidate sources apply; the panel owns the UI.
 */
export interface AccessPanelApi {
    listAccess: (scope: ApiAccessScope, targetId: string) => Promise<ApiAccessGrant[]>;
    upsertAccess: (scope: ApiAccessScope, targetId: string, input: ApiAccessGrantInput) => Promise<ApiAccessGrant>;
    deleteAccess: (scope: ApiAccessScope, targetId: string, grantId: string) => Promise<void>;
    listCandidates: (projectId: string) => Promise<AccessCandidateResult>;
}

/** Staff default: workspace grant routes + project-assigned staff and project client members. */
export const staffAccessApi: AccessPanelApi = {
    listAccess: (scope, targetId) => apiWorkspaceApi.listAccess(scope, targetId),
    upsertAccess: (scope, targetId, input) => apiWorkspaceApi.upsertAccess(scope, targetId, input),
    deleteAccess: (scope, targetId, grantId) => apiWorkspaceApi.deleteAccess(scope, targetId, grantId),
    listCandidates: async (projectId) => {
        // Only people with access to this project can receive explicit grants:
        // project team members (staff) and the project client's team members.
        const [projectResult, membersResult] = await Promise.allSettled([
            api.get(`/projects/${projectId}`),
            getProjectClientMembers(projectId),
        ]);
        const projectMembers =
            projectResult.status === 'fulfilled'
                ? ((projectResult.value.data?.members ?? []) as Array<{
                      employee?: {
                          userId?: string | null;
                          firstName?: string | null;
                          lastName?: string | null;
                          position?: { title?: string | null } | null;
                      } | null;
                  }>)
                : [];
        const clientMembers = membersResult.status === 'fulfilled' ? membersResult.value : [];
        const failures: string[] = [];
        if (projectResult.status === 'rejected') {
            failures.push(apiErrorMessage(projectResult.reason, 'Failed to load project members'));
        }
        if (membersResult.status === 'rejected') {
            failures.push(apiErrorMessage(membersResult.reason, 'Failed to load client team members'));
        }
        const seenUserIds = new Set<string>();
        const staffCandidates = projectMembers
            .map((member) => member.employee)
            .filter((employee): employee is NonNullable<typeof employee> => Boolean(employee?.userId))
            .filter((employee) => {
                if (seenUserIds.has(employee.userId!)) return false;
                seenUserIds.add(employee.userId!);
                return true;
            })
            .map((employee) => {
                const name =
                    [employee.firstName, employee.lastName].filter(Boolean).join(' ').trim() || 'Staff user';
                return {
                    value: `user:${employee.userId}`,
                    label: `${name} · Staff`,
                    name,
                    kind: 'user' as const,
                    description: employee.position?.title ?? undefined,
                };
            });
        return {
            candidates: [
                ...clientMembers
                    .filter((member) => member.clientTeamMember)
                    .map((member) => ({
                        value: `client:${member.clientTeamMemberId}`,
                        label: `${member.clientTeamMember?.name ?? 'Client member'} · Client`,
                        name: member.clientTeamMember?.name ?? 'Client member',
                        kind: 'client' as const,
                        description: [member.clientTeamMember?.email, member.role].filter(Boolean).join(' · '),
                    })),
                ...staffCandidates,
            ],
            error: failures.length ? failures.join(' · ') : null,
        };
    },
};

export interface AccessPanelProps {
    projectId: string;
    scope: ApiAccessScope;
    targetId: string;
    targetName: string;
    /** Resolved level of the selected node (manage required to grant). */
    myAccess: ApiAccessLevel;
    /** Data adapter override (portal). Defaults to the staff workspace API. */
    api?: AccessPanelApi;
}

export function AccessPanel({ projectId, scope, targetId, targetName, myAccess, api }: AccessPanelProps) {
    const toast = useToast();
    const { confirm } = useConfirm();
    const canManage = hasApiAccess(myAccess, 'manage');
    const accessApi = api ?? staffAccessApi;

    const [grants, setGrants] = useState<ApiAccessGrant[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [grantsVersion, setGrantsVersion] = useState(0);

    const [candidates, setCandidates] = useState<AccessCandidate[]>([]);
    const [candidatesLoading, setCandidatesLoading] = useState(true);
    const [candidatesError, setCandidatesError] = useState<string | null>(null);
    const [candidatesVersion, setCandidatesVersion] = useState(0);

    const [selectedCandidate, setSelectedCandidate] = useState('');
    const [selectedLevel, setSelectedLevel] = useState<ApiAccessLevel>('view');
    const [adding, setAdding] = useState(false);
    const [addError, setAddError] = useState<string | null>(null);
    const [rowBusyId, setRowBusyId] = useState<string | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);

    // ------------------------------------------------------------------
    // Data
    // ------------------------------------------------------------------
    const loadGrants = useCallback(async () => {
        if (!canManage) {
            setLoading(false);
            return;
        }
        setLoading(true);
        setError(null);
        try {
            const data = await accessApi.listAccess(scope, targetId);
            setGrants(Array.isArray(data) ? data : []);
        } catch (loadError) {
            const status = httpStatusOf(loadError);
            setGrants([]);
            setError(
                status === 404
                    ? 'The access grant endpoint is not available yet (Phase A6 in progress).'
                    : status === 403
                    ? 'You need manage access on this collection or folder to see grants.'
                    : apiErrorMessage(loadError, 'Failed to load access grants')
            );
        } finally {
            setLoading(false);
        }
    }, [accessApi, canManage, scope, targetId]);

    useEffect(() => {
        loadGrants();
    }, [loadGrants, grantsVersion]);

    const loadCandidates = useCallback(async () => {
        if (!canManage) {
            setCandidatesLoading(false);
            return;
        }
        setCandidatesLoading(true);
        setCandidatesError(null);
        try {
            const result = await accessApi.listCandidates(projectId);
            setCandidates(result.candidates);
            setCandidatesError(result.error ?? null);
        } catch (candidatesFailure) {
            setCandidates([]);
            setCandidatesError(apiErrorMessage(candidatesFailure, 'Failed to load members'));
        } finally {
            setCandidatesLoading(false);
        }
    }, [accessApi, canManage, projectId]);

    useEffect(() => {
        loadCandidates();
    }, [loadCandidates, candidatesVersion]);

    // Selection lives in the page across tree changes: reset drafts per target.
    useEffect(() => {
        setSelectedCandidate('');
        setSelectedLevel('view');
        setAddError(null);
        setActionError(null);
    }, [scope, targetId]);

    // ------------------------------------------------------------------
    // Add form
    // ------------------------------------------------------------------
    const grantedKeys = useMemo(() => {
        const keys = new Set<string>();
        grants.forEach((grant) => {
            if (grant.user?.id) keys.add(`user:${grant.user.id}`);
            if (grant.clientTeamMember?.id) keys.add(`client:${grant.clientTeamMember.id}`);
        });
        return keys;
    }, [grants]);

    const candidateOptions = useMemo(
        () => candidates.filter((candidate) => !grantedKeys.has(candidate.value)),
        [candidates, grantedKeys]
    );

    const handleAdd = async () => {
        if (!selectedCandidate) {
            setAddError('Select a member to grant access to.');
            return;
        }
        const [kind, id] = selectedCandidate.split(':');
        if (!id) return;
        setAdding(true);
        setAddError(null);
        try {
            await accessApi.upsertAccess(scope, targetId, {
                ...(kind === 'user' ? { userId: id } : { clientTeamMemberId: id }),
                level: selectedLevel,
            });
            toast.success('Access granted');
            setSelectedCandidate('');
            setSelectedLevel('view');
            setGrantsVersion((version) => version + 1);
        } catch (addFailure) {
            setAddError(apiErrorMessage(addFailure, 'Failed to grant access'));
        } finally {
            setAdding(false);
        }
    };

    const handleLevelChange = async (grant: ApiAccessGrant, level: ApiAccessLevel) => {
        const identity = grantIdentity(grant);
        if (!identity) return;
        setRowBusyId(grant.id);
        setActionError(null);
        try {
            await accessApi.upsertAccess(scope, targetId, { ...identity, level });
            setGrants((previous) =>
                previous.map((candidate) => (candidate.id === grant.id ? { ...candidate, level } : candidate))
            );
            toast.success('Access level updated');
        } catch (updateError) {
            setActionError(apiErrorMessage(updateError, 'Failed to update access level'));
        } finally {
            setRowBusyId(null);
        }
    };

    const handleDelete = async (grant: ApiAccessGrant) => {
        const name = grantMemberName(grant);
        const approved = await confirm({
            title: 'Remove access',
            message: `Remove ${name}'s explicit grant on "${targetName}"? Inherited project access is not affected.`,
            type: 'danger',
            confirmText: 'Remove',
        });
        if (!approved) return;
        setRowBusyId(grant.id);
        setActionError(null);
        try {
            await accessApi.deleteAccess(scope, targetId, grant.id);
            setGrants((previous) => previous.filter((candidate) => candidate.id !== grant.id));
            toast.success('Access removed');
        } catch (deleteError) {
            setActionError(apiErrorMessage(deleteError, 'Failed to remove access'));
        } finally {
            setRowBusyId(null);
        }
    };

    // ------------------------------------------------------------------
    // Render
    // ------------------------------------------------------------------
    if (!canManage) {
        return (
            <section className="ent-card p-5" aria-label="Access">
                <p className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <Lock size={11} aria-hidden="true" /> Manage access is required to view grants.
                </p>
            </section>
        );
    }

    return (
        <section className="ent-card p-4 md:p-5" aria-label={`Access grants for ${targetName}`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h3 className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-slate-500">
                        <Users size={12} aria-hidden="true" /> Access
                    </h3>
                    <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                        Explicit grants on this {API_ACCESS_SCOPE_LABEL[scope]}. Project access still applies on top of these.
                    </p>
                </div>
                <button
                    type="button"
                    onClick={() => setGrantsVersion((version) => version + 1)}
                    aria-label="Reload access grants"
                    title="Reload access grants"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                    <RefreshCw size={13} aria-hidden="true" />
                </button>
            </div>

            {/* Add grant */}
            <div className="mb-4 rounded-md border border-slate-200 bg-slate-50 p-3">
                <div className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_130px_auto]">
                    <div>
                        <label htmlFor="api-access-candidate" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                            Member
                        </label>
                        <CustomSelect
                            options={candidateOptions}
                            value={selectedCandidate}
                            onChange={setSelectedCandidate}
                            placeholder={
                                candidatesLoading
                                    ? 'Loading members…'
                                    : candidatesError && candidateOptions.length === 0
                                    ? 'Could not load members'
                                    : candidateOptions.length === 0
                                    ? 'Everyone already has a grant'
                                    : 'Search members'
                            }
                            disabled={candidatesLoading || (Boolean(candidatesError) && candidateOptions.length === 0)}
                            searchable
                        />
                    </div>
                    <div>
                        <label htmlFor="api-access-level" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                            Level
                        </label>
                        <Select
                            id="api-access-level"
                            value={selectedLevel}
                            onChange={(event) => setSelectedLevel(event.target.value as ApiAccessLevel)}
                            className="h-10 text-xs font-bold"
                        >
                            {LEVEL_OPTIONS.map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                        </Select>
                    </div>
                    <button
                        type="button"
                        onClick={handleAdd}
                        disabled={adding || candidateOptions.length === 0}
                        className="ent-button-primary inline-flex h-10 items-center justify-center gap-1.5 !px-3 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {adding ? <LoadingSpinner size="sm" /> : <Plus size={12} aria-hidden="true" />}
                        Grant
                    </button>
                </div>
                {candidatesError && (
                    <p className="mt-2 text-[11px] font-medium text-amber-700" role="alert">
                        {candidatesError}{' '}
                        <button
                            type="button"
                            onClick={() => setCandidatesVersion((version) => version + 1)}
                            className="font-black uppercase tracking-wider text-primary-600 underline-offset-2 hover:underline"
                        >
                            Retry
                        </button>
                    </p>
                )}
                {addError && (
                    <p className="mt-2 text-xs font-medium text-rose-600" role="alert">{addError}</p>
                )}
            </div>

            {actionError && (
                <p className="mb-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600" role="alert">
                    {actionError}
                </p>
            )}

            {/* Grants table */}
            {loading ? (
                <div className="space-y-1.5" role="status" aria-label="Loading access grants">
                    {[0, 1, 2].map((row) => (
                        <div key={row} className="h-9 w-full shimmer rounded" aria-hidden="true" />
                    ))}
                    <span className="sr-only">Loading access grants…</span>
                </div>
            ) : error ? (
                <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2" role="alert">
                    <p className="text-xs font-medium text-rose-600">{error}</p>
                    <button
                        type="button"
                        onClick={() => setGrantsVersion((version) => version + 1)}
                        className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-rose-700 hover:text-rose-800"
                    >
                        <RefreshCw size={11} aria-hidden="true" /> Retry
                    </button>
                </div>
            ) : grants.length === 0 ? (
                <div className="rounded-md border border-dashed border-slate-200 px-4 py-6 text-center">
                    <UserRound size={18} className="mx-auto mb-2 text-slate-300" aria-hidden="true" />
                    <p className="text-xs font-medium text-slate-500">
                        No explicit grants yet. Add a member above to share this {API_ACCESS_SCOPE_LABEL[scope]}.
                    </p>
                </div>
            ) : (
                <div className="ent-table-container max-h-[360px] overflow-auto">
                    <table className="ent-table w-full text-xs">
                        <caption className="sr-only">Access grants for {targetName}</caption>
                        <thead>
                            <tr>
                                <th scope="col" className="text-left">Member</th>
                                <th scope="col" className="w-24 text-left">Type</th>
                                <th scope="col" className="w-36 text-left">Level</th>
                                <th scope="col" className="w-12 text-right"><span className="sr-only">Actions</span></th>
                            </tr>
                        </thead>
                        <tbody>
                            {grants.map((grant) => {
                                const name = grantMemberName(grant);
                                const email = grantMemberEmail(grant);
                                const isClient = Boolean(grant.clientTeamMember);
                                const busy = rowBusyId === grant.id;
                                return (
                                    <tr key={grant.id}>
                                        <td className="min-w-0">
                                            <p className="truncate font-bold text-slate-700">{name}</p>
                                            {email && <p className="truncate text-[10px] font-medium text-slate-500">{email}</p>}
                                        </td>
                                        <td>
                                            <span
                                                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${
                                                    isClient
                                                        ? 'border-violet-200 bg-violet-50 text-violet-700'
                                                        : 'border-sky-200 bg-sky-50 text-sky-700'
                                                }`}
                                            >
                                                <span className={`h-1.5 w-1.5 rounded-full ${isClient ? 'bg-violet-500' : 'bg-sky-500'}`} aria-hidden="true" />
                                                {isClient ? 'Client' : 'Staff'}
                                            </span>
                                        </td>
                                        <td>
                                            <Select
                                                value={grant.level}
                                                disabled={busy}
                                                aria-label={`Access level for ${name}`}
                                                onChange={(event) => handleLevelChange(grant, event.target.value as ApiAccessLevel)}
                                                className="h-8 !py-1 text-[10px] font-bold uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-60"
                                            >
                                                {LEVEL_OPTIONS.map((option) => (
                                                    <option key={option.value} value={option.value}>{option.label}</option>
                                                ))}
                                            </Select>
                                        </td>
                                        <td className="text-right">
                                            <button
                                                type="button"
                                                onClick={() => handleDelete(grant)}
                                                disabled={busy}
                                                aria-label={`Remove access for ${name}`}
                                                title={`Remove access for ${name}`}
                                                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:cursor-not-allowed disabled:opacity-40"
                                            >
                                                {busy ? <LoadingSpinner size="sm" /> : <Trash2 size={13} aria-hidden="true" />}
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}
