'use client';

/**
 * API Access matrix (project settings, staff + portal).
 *
 * Rows = members (company users + project client team members on the staff
 * side; the client's own team members in the portal), columns = API workspace
 * items (collections, nested folders, standalone docs). Every cell maps to one
 * explicit ACL grant (`ApiCollectionAccess` / `ApiFolderAccess` /
 * `ApiDocAccess`) or "Inherited" (no explicit grant; project/parent access
 * applies).
 *
 * Data comes exclusively from the existing grant endpoints via the
 * `AccessPanelApi` adapter (same one AccessPanel uses), so both surfaces share
 * one contract. Per-column edits require manage-level access on that column;
 * the server enforces the same rule. Saving is per member row: optimistic
 * update first, full revert + error toast when any call in the row fails.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    FileText, Folder, FolderOpen, Layers, Lock, RefreshCw, RotateCcw, Save, UserRound, Users,
} from 'lucide-react';
import { Select } from '@/components/ui/Select';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useToast } from '@/hooks/useToast';
import {
    API_ACCESS_LEVEL_LABELS,
    apiErrorMessage,
    hasApiAccess,
    httpStatusOf,
    type ApiAccessGrant,
    type ApiAccessLevel,
    type ApiAccessScope,
    type ApiCollectionNode,
    type ApiDocRecord,
    type ApiTreeFolder,
} from '@/lib/api/api-workspace';
import {
    AccessBadge,
} from './ApiTreePanel';
import {
    staffAccessApi,
    type AccessCandidate,
    type AccessPanelApi,
} from './AccessPanel';

// ---------------------------------------------------------------------------
// Targets / members
// ---------------------------------------------------------------------------

export interface AccessMatrixTarget {
    /** `${scope}:${id}` */
    key: string;
    scope: ApiAccessScope;
    id: string;
    name: string;
    kind: 'collection' | 'folder' | 'doc';
    /** Ancestor names, for the inheritance hint. */
    path: string;
    /** Resolved level of the viewer on this target (null = not visible). */
    myAccess: ApiAccessLevel | null;
}

const targetKey = (scope: ApiAccessScope, id: string) => `${scope}:${id}`;

export const buildAccessTargets = (
    collections: ApiCollectionNode[],
    docs: ApiDocRecord[]
): AccessMatrixTarget[] => {
    const targets: AccessMatrixTarget[] = [];
    const walkFolder = (node: ApiTreeFolder, kind: 'collection' | 'folder', parents: string[]) => {
        targets.push({
            key: targetKey(kind === 'collection' ? 'collections' : 'folders', node.id),
            scope: kind === 'collection' ? 'collections' : 'folders',
            id: node.id,
            name: node.name,
            kind,
            path: parents.length ? parents.join(' / ') : kind === 'collection' ? 'Collection' : 'Folder',
            myAccess: node.myAccess ?? null,
        });
        node.folders.forEach((child) => walkFolder(child, 'folder', [...parents, node.name]));
    };
    collections.forEach((collection) => walkFolder(collection, 'collection', []));

    const walkDocs = (list: ApiDocRecord[], parents: string[]) => {
        [...list]
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.title.localeCompare(b.title))
            .forEach((doc) => {
                targets.push({
                    key: targetKey('docs', doc.id),
                    scope: 'docs',
                    id: doc.id,
                    name: doc.title,
                    kind: 'doc',
                    path: parents.length ? [...parents, 'Docs'].join(' / ') : 'Docs',
                    myAccess: doc.myAccessLevel ?? null,
                });
                if (doc.children?.length) walkDocs(doc.children, [...parents, doc.title]);
            });
    };
    walkDocs(docs, []);
    return targets;
};

interface MatrixMember {
    /** `user:<id>` or `client:<id>` */
    key: string;
    kind: 'user' | 'client';
    id: string;
    name: string;
    description?: string;
}

const memberFromCandidate = (candidate: AccessCandidate): MatrixMember | null => {
    const [kind, id] = candidate.value.split(':');
    if (!id || (kind !== 'user' && kind !== 'client')) return null;
    return {
        key: candidate.value,
        kind,
        id,
        name: candidate.name || candidate.label.replace(/ · (Staff|Client)$/, ''),
        description: candidate.description,
    };
};

const grantMemberKey = (grant: ApiAccessGrant): string | null => {
    if (grant.user?.id) return `user:${grant.user.id}`;
    if (grant.clientTeamMember?.id) return `client:${grant.clientTeamMember.id}`;
    return null;
};

const memberFromGrant = (grant: ApiAccessGrant): MatrixMember | null => {
    const key = grantMemberKey(grant);
    if (!key) return null;
    const [kind, id] = key.split(':') as ['user' | 'client', string];
    if (grant.user) {
        const full = [grant.user.firstName, grant.user.lastName].filter(Boolean).join(' ').trim();
        return { key, kind, id, name: full || grant.user.email || 'Staff user', description: grant.user.email };
    }
    const member = grant.clientTeamMember;
    return {
        key,
        kind,
        id,
        name: member?.name || member?.email || 'Client member',
        description: member?.email,
    };
};

const identityPayload = (memberKey: string): { userId?: string; clientTeamMemberId?: string } => {
    const [kind, id] = memberKey.split(':');
    if (!id) return {};
    return kind === 'user' ? { userId: id } : { clientTeamMemberId: id };
};

// ---------------------------------------------------------------------------
// Viewer access cell
// ---------------------------------------------------------------------------

const ViewerAccess = ({ level }: { level: ApiAccessLevel | null }) =>
    level ? (
        <AccessBadge level={level} compact />
    ) : (
        <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider text-slate-400">
            <Lock size={8} aria-hidden="true" /> None
        </span>
    );

const KindIcon = ({ kind }: { kind: AccessMatrixTarget['kind'] }) => {
    if (kind === 'collection') return <Layers size={11} className="shrink-0 text-primary-500" aria-hidden="true" />;
    if (kind === 'doc') return <FileText size={11} className="shrink-0 text-slate-400" aria-hidden="true" />;
    return <Folder size={11} className="shrink-0 text-amber-500" aria-hidden="true" />;
};

// ---------------------------------------------------------------------------
// Matrix
// ---------------------------------------------------------------------------

export interface MatrixSelfMember {
    value: string;
    name: string;
    description?: string;
}

export interface ApiAccessMatrixProps {
    projectId: string;
    collections: ApiCollectionNode[];
    docs: ApiDocRecord[];
    /** Data adapter; defaults to the staff workspace grant routes. */
    api?: AccessPanelApi;
    /** Force read-only (portal member / below-manage setting). */
    canEdit?: boolean;
    /** Portal member: render only their own effective levels, read-only. */
    selfMember?: MatrixSelfMember;
}

export function ApiAccessMatrix({
    projectId,
    collections,
    docs,
    api,
    canEdit = true,
    selfMember,
}: ApiAccessMatrixProps) {
    const toast = useToast();
    const accessApi = api ?? staffAccessApi;
    const targets = useMemo(() => buildAccessTargets(collections, docs), [collections, docs]);
    const targetByKey = useMemo(() => new Map(targets.map((target) => [target.key, target])), [targets]);

    const manageableTargets = useMemo(
        () => targets.filter((target) => hasApiAccess(target.myAccess, 'manage')),
        [targets]
    );

    // Members (candidate sources + identities found in loaded grants).
    const [candidates, setCandidates] = useState<AccessCandidate[]>([]);
    const [candidatesLoading, setCandidatesLoading] = useState(true);
    const [candidatesError, setCandidatesError] = useState<string | null>(null);
    const [candidatesVersion, setCandidatesVersion] = useState(0);

    // Explicit grants per target (targetKey -> grants).
    const [savedGrants, setSavedGrants] = useState<Record<string, ApiAccessGrant[]>>({});
    const [grantsLoading, setGrantsLoading] = useState(true);
    const [grantsLoaded, setGrantsLoaded] = useState(0);
    const [grantsError, setGrantsError] = useState<string | null>(null);
    const [grantsVersion, setGrantsVersion] = useState(0);

    // Draft cell edits per member row (memberKey -> targetKey -> level | '').
    const [drafts, setDrafts] = useState<Record<string, Record<string, ApiAccessLevel | ''>>>({});
    const [savingRowKey, setSavingRowKey] = useState<string | null>(null);
    const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
    const [bulkMember, setBulkMember] = useState('');
    const [bulkLevel, setBulkLevel] = useState<ApiAccessLevel>('view');

    // ------------------------------------------------------------------
    // Load members
    // ------------------------------------------------------------------
    useEffect(() => {
        if (selfMember) {
            setCandidatesLoading(false);
            return;
        }
        let cancelled = false;
        setCandidatesLoading(true);
        setCandidatesError(null);
        accessApi
            .listCandidates(projectId)
            .then((result) => {
                if (cancelled) return;
                setCandidates(result.candidates);
                setCandidatesError(result.error ?? null);
            })
            .catch((error) => {
                if (cancelled) return;
                setCandidates([]);
                setCandidatesError(apiErrorMessage(error, 'Failed to load members'));
            })
            .finally(() => {
                if (!cancelled) setCandidatesLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [accessApi, projectId, candidatesVersion, selfMember]);

    // ------------------------------------------------------------------
    // Load grants for every manageable target (batched, progressive)
    // ------------------------------------------------------------------
    useEffect(() => {
        if (selfMember) {
            setGrantsLoading(false);
            return;
        }
        let cancelled = false;
        const run = async () => {
            setGrantsLoading(true);
            setGrantsError(null);
            setGrantsLoaded(0);
            setDrafts({});
            setRowErrors({});
            const results: Record<string, ApiAccessGrant[]> = {};
            const failures: unknown[] = [];
            const CHUNK = 5;
            for (let index = 0; index < manageableTargets.length; index += CHUNK) {
                const chunk = manageableTargets.slice(index, index + CHUNK);
                const settled = await Promise.allSettled(
                    chunk.map(async (target) => ({
                        key: target.key,
                        grants: await accessApi.listAccess(target.scope, target.id),
                    }))
                );
                if (cancelled) return;
                settled.forEach((result, chunkIndex) => {
                    const target = chunk[chunkIndex];
                    if (result.status === 'fulfilled') {
                        results[target.key] = Array.isArray(result.value.grants)
                            ? result.value.grants
                            : [];
                    } else {
                        results[target.key] = [];
                        failures.push(result.reason);
                    }
                });
                setSavedGrants({ ...results });
                setGrantsLoaded(Math.min(index + CHUNK, manageableTargets.length));
            }
            if (cancelled) return;
            setSavedGrants(results);
            setGrantsLoading(false);
            if (failures.length) {
                setGrantsError(
                    `${failures.length} of ${manageableTargets.length} items could not load sharing: ${apiErrorMessage(
                        failures[0],
                        'Unknown error'
                    )}`
                );
            }
        };
        void run();
        return () => {
            cancelled = true;
        };
    }, [accessApi, manageableTargets, grantsVersion, selfMember]);

    // ------------------------------------------------------------------
    // Derived rows / cells
    // ------------------------------------------------------------------
    const members = useMemo(() => {
        const map = new Map<string, MatrixMember>();
        candidates.forEach((candidate) => {
            const member = memberFromCandidate(candidate);
            if (member) map.set(member.key, member);
        });
        Object.values(savedGrants)
            .flat()
            .forEach((grant) => {
                const member = memberFromGrant(grant);
                if (member && !map.has(member.key)) map.set(member.key, member);
            });
        return Array.from(map.values()).sort((a, b) =>
            a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'client' ? -1 : 1
        );
    }, [candidates, savedGrants]);

    const grantIndex = useMemo(() => {
        const index: Record<string, ApiAccessGrant> = {};
        Object.entries(savedGrants).forEach(([key, grants]) => {
            grants.forEach((grant) => {
                const memberKey = grantMemberKey(grant);
                if (memberKey) index[`${key}|${memberKey}`] = grant;
            });
        });
        return index;
    }, [savedGrants]);

    const cellValue = (target: AccessMatrixTarget, memberKey: string): ApiAccessLevel | '' => {
        const rowDraft = drafts[memberKey];
        if (rowDraft && target.key in rowDraft) return rowDraft[target.key];
        return grantIndex[`${target.key}|${memberKey}`]?.level ?? '';
    };

    const rowChanges = useCallback(
        (memberKey: string): Array<[string, ApiAccessLevel | '']> =>
            Object.entries(drafts[memberKey] ?? {}).filter(
                ([key, level]) => (grantIndex[`${key}|${memberKey}`]?.level ?? '') !== level
            ),
        [drafts, grantIndex]
    );

    // ------------------------------------------------------------------
    // Handlers
    // ------------------------------------------------------------------
    const setCell = (target: AccessMatrixTarget, memberKey: string, level: ApiAccessLevel | '') => {
        setDrafts((previous) => ({
            ...previous,
            [memberKey]: { ...(previous[memberKey] ?? {}), [target.key]: level },
        }));
        setRowErrors((previous) => {
            if (!previous[memberKey]) return previous;
            const next = { ...previous };
            delete next[memberKey];
            return next;
        });
    };

    const resetRow = (memberKey: string) => {
        setDrafts((previous) => {
            const next = { ...previous };
            delete next[memberKey];
            return next;
        });
    };

    const saveRow = async (member: MatrixMember) => {
        const changes = rowChanges(member.key);
        if (!changes.length || savingRowKey) return;

        const snapshot = savedGrants;
        // Optimistic apply: the row flips to the drafted levels immediately.
        const optimistic: Record<string, ApiAccessGrant[]> = { ...snapshot };
        changes.forEach(([key, level]) => {
            const list = [...(optimistic[key] ?? [])];
            const existingIndex = list.findIndex((grant) => grantMemberKey(grant) === member.key);
            if (level === '') {
                if (existingIndex >= 0) list.splice(existingIndex, 1);
            } else if (existingIndex >= 0) {
                list[existingIndex] = { ...list[existingIndex], level };
            } else {
                list.push({ id: `optimistic:${key}:${member.key}`, level, ...identityForGrant(member) });
            }
            optimistic[key] = list;
        });
        setSavedGrants(optimistic);
        resetRow(member.key);
        setSavingRowKey(member.key);

        const working: Record<string, ApiAccessGrant[]> = { ...snapshot };
        const failures: string[] = [];
        for (const [key, level] of changes) {
            const target = targetByKey.get(key);
            if (!target) continue;
            try {
                if (level === '') {
                    const existing = (snapshot[key] ?? []).find(
                        (grant) => grantMemberKey(grant) === member.key
                    );
                    if (existing) await accessApi.deleteAccess(target.scope, target.id, existing.id);
                    working[key] = (working[key] ?? []).filter(
                        (grant) => grantMemberKey(grant) !== member.key
                    );
                } else {
                    const saved = await accessApi.upsertAccess(target.scope, target.id, {
                        ...identityPayload(member.key),
                        level,
                    });
                    working[key] = [
                        ...(working[key] ?? []).filter((grant) => grantMemberKey(grant) !== member.key),
                        saved,
                    ];
                }
            } catch (error) {
                failures.push(`${target.name}: ${apiErrorMessage(error, 'Failed to save')}`);
            }
        }

        setSavingRowKey(null);
        if (failures.length) {
            // Revert the whole row to its pre-save snapshot.
            setSavedGrants(snapshot);
            setRowErrors((previous) => ({ ...previous, [member.key]: failures.join(' · ') }));
            toast.error(`Sharing changes for ${member.name} were not saved`);
        } else {
            setSavedGrants(working);
            toast.success(`Sharing updated for ${member.name}`);
        }
    };

    const applyBulk = () => {
        if (!bulkMember || manageableTargets.length === 0) return;
        const staged: Record<string, ApiAccessLevel> = {};
        manageableTargets.forEach((target) => {
            staged[target.key] = bulkLevel;
        });
        setDrafts((previous) => ({
            ...previous,
            [bulkMember]: { ...(previous[bulkMember] ?? {}), ...staged },
        }));
        toast.info(`Staged "${API_ACCESS_LEVEL_LABELS[bulkLevel]}" on every item. Save the row to apply.`);
    };

    const memberOptions = members.map((member) => ({
        value: member.key,
        label: member.name,
        description: member.description,
    }));

    // ------------------------------------------------------------------
    // Render: portal member read-only own access
    // ------------------------------------------------------------------
    if (selfMember) {
        return (
            <section className="ent-card p-4 md:p-5" aria-label="Your API access">
                <h3 className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-slate-500">
                    <UserRound size={12} aria-hidden="true" /> Your access · {selfMember.name}
                </h3>
                <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                    Effective levels granted to you. Ask the main client or the project team to change your access.
                </p>
                {targets.length === 0 ? (
                    <p className="mt-3 rounded-md border border-dashed border-slate-200 px-4 py-6 text-center text-xs font-medium text-slate-400">
                        No API collections, folders or docs have been shared with you yet.
                    </p>
                ) : (
                    <div className="ent-table-container mt-3 max-h-[420px] overflow-auto">
                        <table className="ent-table w-full text-xs">
                            <caption className="sr-only">Your effective API access per item</caption>
                            <thead>
                                <tr>
                                    <th scope="col" className="text-left">Item</th>
                                    <th scope="col" className="w-24 text-left">Kind</th>
                                    <th scope="col" className="w-28 text-left">Your level</th>
                                </tr>
                            </thead>
                            <tbody>
                                {targets.map((target) => (
                                    <tr key={target.key}>
                                        <td className="min-w-0">
                                            <p className="flex items-center gap-1.5 truncate font-bold text-slate-700">
                                                <KindIcon kind={target.kind} /> {target.name}
                                            </p>
                                            <p className="truncate text-[10px] font-medium text-slate-400">{target.path}</p>
                                        </td>
                                        <td className="capitalize text-slate-500">{target.kind}</td>
                                        <td><ViewerAccess level={target.myAccess} /></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>
        );
    }

    // ------------------------------------------------------------------
    // Render: nothing manageable (below-manage)
    // ------------------------------------------------------------------
    if (manageableTargets.length === 0 && !grantsLoading) {
        return (
            <section className="ent-card p-4 md:p-5" aria-label="API access">
                <h3 className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-slate-500">
                    <Users size={12} aria-hidden="true" /> API Access
                </h3>
                <p className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <Lock size={11} aria-hidden="true" /> Manage access is required to view or change sharing.
                </p>
                {targets.length > 0 && (
                    <ul className="mt-3 space-y-1.5" aria-label="Your effective API access">
                        {targets.map((target) => (
                            <li key={target.key} className="flex flex-wrap items-center gap-2 text-xs">
                                <KindIcon kind={target.kind} />
                                <span className="font-bold text-slate-700">{target.name}</span>
                                <span className="text-[10px] font-medium text-slate-400">{target.path}</span>
                                <ViewerAccess level={target.myAccess} />
                            </li>
                        ))}
                    </ul>
                )}
            </section>
        );
    }

    // ------------------------------------------------------------------
    // Render: matrix
    // ------------------------------------------------------------------
    return (
        <section className="ent-card overflow-hidden p-0" aria-label="API access matrix">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
                <div>
                    <h3 className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-slate-500">
                        <Users size={12} aria-hidden="true" /> Members × API items
                    </h3>
                    <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                        Explicit grants per member. "Inherited" means no grant here: project and parent-item access still applies.
                    </p>
                </div>
                <button
                    type="button"
                    onClick={() => setGrantsVersion((version) => version + 1)}
                    aria-label="Reload sharing data"
                    title="Reload sharing data"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                >
                    <RefreshCw size={13} aria-hidden="true" />
                </button>
            </div>

            <div className="space-y-3 border-b border-slate-100 bg-slate-50/60 px-4 py-3">
                <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-[180px] flex-1">
                        <label htmlFor="api-matrix-bulk-member" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                            Bulk apply · member
                        </label>
                        <Select
                            id="api-matrix-bulk-member"
                            value={bulkMember}
                            onChange={(event) => setBulkMember(event.target.value)}
                            disabled={candidatesLoading || members.length === 0}
                            className="h-9 text-xs font-bold"
                        >
                            <option value="">Select a member…</option>
                            {memberOptions.map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                        </Select>
                    </div>
                    <div className="w-32">
                        <label htmlFor="api-matrix-bulk-level" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                            Level
                        </label>
                        <Select
                            id="api-matrix-bulk-level"
                            value={bulkLevel}
                            onChange={(event) => setBulkLevel(event.target.value as ApiAccessLevel)}
                            className="h-9 text-xs font-bold"
                        >
                            {(['view', 'execute', 'edit', 'manage'] as ApiAccessLevel[]).map((level) => (
                                <option key={level} value={level}>{API_ACCESS_LEVEL_LABELS[level]}</option>
                            ))}
                        </Select>
                    </div>
                    <button
                        type="button"
                        onClick={applyBulk}
                        disabled={!bulkMember || manageableTargets.length === 0 || !canEdit}
                        title={
                            !canEdit
                                ? 'Manage access is required to change sharing'
                                : manageableTargets.length === 0
                                ? 'No item is manageable with your access'
                                : 'Stage this level on every manageable item for the member'
                        }
                        className="ent-button-secondary inline-flex h-9 items-center gap-1.5 !px-3 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        <Layers size={12} aria-hidden="true" /> Apply to all
                    </button>
                </div>
                {candidatesError && (
                    <p className="text-[11px] font-medium text-amber-700" role="alert">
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
                {!canEdit && (
                    <p className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        <Lock size={11} aria-hidden="true" /> Read-only: manage access is required to edit sharing.
                    </p>
                )}
            </div>

            {grantsLoading ? (
                <div className="space-y-2 p-4" role="status" aria-label="Loading sharing data">
                    <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        <LoadingSpinner size="sm" /> Loading sharing data… {grantsLoaded}/{manageableTargets.length}
                    </div>
                    {[0, 1, 2, 3].map((row) => (
                        <div key={row} className="h-9 w-full shimmer rounded" aria-hidden="true" />
                    ))}
                </div>
            ) : (
                <>
                    {grantsError && (
                        <div className="mx-4 mt-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2" role="alert">
                            <p className="text-xs font-medium text-rose-600">{grantsError}</p>
                            <button
                                type="button"
                                onClick={() => setGrantsVersion((version) => version + 1)}
                                className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-rose-700 hover:text-rose-800"
                            >
                                <RefreshCw size={11} aria-hidden="true" /> Retry
                            </button>
                        </div>
                    )}

                    {members.length === 0 ? (
                        <div className="px-4 py-10 text-center">
                            <UserRound size={20} className="mx-auto mb-2 text-slate-300" aria-hidden="true" />
                            <p className="text-xs font-medium text-slate-500">
                                No members available to share with yet.
                            </p>
                        </div>
                    ) : (
                        <div className="ent-table-container max-h-[560px] overflow-auto">
                            <table className="ent-table w-full text-xs">
                                <caption className="sr-only">
                                    API access per member and item. Each cell is an explicit grant or "Inherited".
                                </caption>
                                <thead>
                                    <tr>
                                        <th
                                            scope="col"
                                            className="sticky left-0 !z-20 min-w-[170px] bg-slate-50 text-left"
                                        >
                                            Member
                                        </th>
                                        {targets.map((target) => {
                                            const manageable = hasApiAccess(target.myAccess, 'manage');
                                            return (
                                                <th key={target.key} scope="col" className="min-w-[150px] text-left align-top">
                                                    <span className="flex items-center gap-1 font-bold text-slate-700">
                                                        <KindIcon kind={target.kind} /> {target.name}
                                                    </span>
                                                    <span className="mt-0.5 block text-[9px] font-medium normal-case tracking-normal text-slate-400">
                                                        {target.path}
                                                    </span>
                                                    <span className="mt-1 flex items-center gap-1">
                                                        <ViewerAccess level={target.myAccess} />
                                                        {!manageable && (
                                                            <span
                                                                className="inline-flex items-center gap-0.5 text-[8px] font-black uppercase tracking-wider text-slate-400"
                                                                title={`You need manage access on ${target.name} to change its sharing`}
                                                            >
                                                                <Lock size={8} aria-hidden="true" /> Locked
                                                            </span>
                                                        )}
                                                    </span>
                                                </th>
                                            );
                                        })}
                                        <th scope="col" className="w-24 text-right">
                                            <span className="sr-only">Row actions</span>
                                        </th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {members.map((member) => {
                                        const changes = rowChanges(member.key);
                                        const saving = savingRowKey === member.key;
                                        const rowLocked = !canEdit || (savingRowKey !== null && !saving);
                                        return (
                                            <tr key={member.key}>
                                                <th scope="row" className="sticky left-0 z-10 bg-white text-left align-top">
                                                    <span className="flex items-center gap-1.5">
                                                        <span
                                                            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider ${
                                                                member.kind === 'client'
                                                                    ? 'border-violet-200 bg-violet-50 text-violet-700'
                                                                    : 'border-sky-200 bg-sky-50 text-sky-700'
                                                            }`}
                                                        >
                                                            <span
                                                                className={`h-1 w-1 rounded-full ${member.kind === 'client' ? 'bg-violet-500' : 'bg-sky-500'}`}
                                                                aria-hidden="true"
                                                            />
                                                            {member.kind === 'client' ? 'Client' : 'Staff'}
                                                        </span>
                                                    </span>
                                                    <span className="mt-0.5 block truncate font-bold text-slate-700">{member.name}</span>
                                                    {member.description && (
                                                        <span className="block truncate text-[10px] font-medium text-slate-400">
                                                            {member.description}
                                                        </span>
                                                    )}
                                                </th>
                                                {targets.map((target) => {
                                                    const manageable = hasApiAccess(target.myAccess, 'manage');
                                                    const value = cellValue(target, member.key);
                                                    if (!manageable) {
                                                        return (
                                                            <td key={target.key} className="align-middle">
                                                                <span
                                                                    className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-300"
                                                                    title={`Manage access on ${target.name} is required`}
                                                                >
                                                                    <Lock size={11} aria-hidden="true" />
                                                                    <span className="sr-only">Sharing locked</span>
                                                                </span>
                                                            </td>
                                                        );
                                                    }
                                                    return (
                                                        <td key={target.key} className="align-middle">
                                                            <Select
                                                                value={value}
                                                                aria-label={`${member.name} access on ${target.name}`}
                                                                disabled={rowLocked}
                                                                onChange={(event) =>
                                                                    setCell(
                                                                        target,
                                                                        member.key,
                                                                        event.target.value as ApiAccessLevel | ''
                                                                    )
                                                                }
                                                                className={`h-8 !py-1 text-[10px] font-bold uppercase tracking-wider ${
                                                                    value === '' ? 'text-slate-400' : ''
                                                                }`}
                                                            >
                                                                <option value="">Inherited</option>
                                                                {(['view', 'execute', 'edit', 'manage'] as ApiAccessLevel[]).map((level) => (
                                                                    <option key={level} value={level}>
                                                                        {API_ACCESS_LEVEL_LABELS[level]}
                                                                    </option>
                                                                ))}
                                                            </Select>
                                                        </td>
                                                    );
                                                })}
                                                <td className="text-right align-middle">
                                                    <span className="inline-flex items-center justify-end gap-1">
                                                        <button
                                                            type="button"
                                                            onClick={() => resetRow(member.key)}
                                                            disabled={changes.length === 0 || saving}
                                                            aria-label={`Reset unsaved changes for ${member.name}`}
                                                            title="Reset changes"
                                                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-30"
                                                        >
                                                            <RotateCcw size={12} aria-hidden="true" />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => void saveRow(member)}
                                                            disabled={changes.length === 0 || saving || savingRowKey !== null}
                                                            aria-label={`Save sharing for ${member.name}`}
                                                            title={
                                                                changes.length
                                                                    ? `Save ${changes.length} change${changes.length === 1 ? '' : 's'}`
                                                                    : 'No changes to save'
                                                            }
                                                            className="ent-button-primary inline-flex h-8 items-center gap-1 !px-2 text-[9px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-40"
                                                        >
                                                            {saving ? <LoadingSpinner size="sm" /> : <Save size={11} aria-hidden="true" />}
                                                            {changes.length > 0 && !saving ? changes.length : null}
                                                        </button>
                                                    </span>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}

                    {members.map((member) =>
                        rowErrors[member.key] ? (
                            <p
                                key={`error-${member.key}`}
                                role="alert"
                                className="mx-4 mb-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-600"
                            >
                                {member.name}: {rowErrors[member.key]}
                            </p>
                        ) : null
                    )}

                    <p className="px-4 py-2 text-[9px] font-bold uppercase tracking-wider text-slate-400">
                        Levels: View &lt; Run &lt; Edit &lt; Manage · edits save per member row · the server re-checks every grant.
                    </p>
                </>
            )}
        </section>
    );
}

const identityForGrant = (member: MatrixMember): { user?: ApiAccessGrant['user']; clientTeamMember?: ApiAccessGrant['clientTeamMember'] } =>
    member.kind === 'user'
        ? { user: { id: member.id, email: member.description } }
        : { clientTeamMember: { id: member.id, name: member.name, email: member.description } };

// ---------------------------------------------------------------------------
// Section: loads workspace data, then renders the matrix
// ---------------------------------------------------------------------------

export interface ApiAccessSectionProps {
    projectId: string;
    /** Loads collections + docs for the matrix (staff or portal wrappers). */
    loadWorkspace: () => Promise<{ collections: ApiCollectionNode[]; docs: ApiDocRecord[] }>;
    api?: AccessPanelApi;
    canEdit?: boolean;
    selfMember?: MatrixSelfMember;
    emptyLabel?: string;
}

export function ApiAccessSection({
    projectId,
    loadWorkspace,
    api,
    canEdit = true,
    selfMember,
    emptyLabel = 'No API collections, folders or docs exist for this project yet.',
}: ApiAccessSectionProps) {
    const [collections, setCollections] = useState<ApiCollectionNode[]>([]);
    const [docs, setDocs] = useState<ApiDocRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [version, setVersion] = useState(0);

    // The loader is kept in a ref so an inline arrow from the caller does not
    // retrigger the fetch on every render.
    const loaderRef = useRef(loadWorkspace);
    useEffect(() => {
        loaderRef.current = loadWorkspace;
    });

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError(null);
        loaderRef
            .current()
            .then((workspace) => {
                if (cancelled) return;
                setCollections(Array.isArray(workspace.collections) ? workspace.collections : []);
                setDocs(Array.isArray(workspace.docs) ? workspace.docs : []);
            })
            .catch((loadError) => {
                if (cancelled) return;
                setCollections([]);
                setDocs([]);
                const status = httpStatusOf(loadError);
                setError(
                    status === 401 || status === 403
                        ? 'You do not have access to this project’s API workspace.'
                        : apiErrorMessage(loadError, 'Failed to load the API workspace')
                );
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [projectId, version]);

    if (loading) {
        return (
            <section className="ent-card p-5" role="status" aria-label="Loading API access">
                <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    <LoadingSpinner size="sm" /> Loading API workspace…
                </div>
                <div className="mt-3 space-y-2">
                    {[0, 1, 2].map((row) => (
                        <div key={row} className="h-9 w-full shimmer rounded" aria-hidden="true" />
                    ))}
                </div>
            </section>
        );
    }

    if (error) {
        return (
            <section className="ent-card p-5" aria-label="API access">
                <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2">
                    <p className="text-xs font-medium text-rose-600">{error}</p>
                    <button
                        type="button"
                        onClick={() => setVersion((value) => value + 1)}
                        className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-rose-700 hover:text-rose-800"
                    >
                        <RefreshCw size={11} aria-hidden="true" /> Retry
                    </button>
                </div>
            </section>
        );
    }

    if (collections.length === 0 && docs.length === 0) {
        return (
            <section className="ent-card p-5" aria-label="API access">
                <div className="flex items-center gap-2 rounded-md border border-dashed border-slate-200 px-4 py-6 text-xs font-medium text-slate-400">
                    <FolderOpen size={14} aria-hidden="true" /> {emptyLabel}
                </div>
            </section>
        );
    }

    return (
        <ApiAccessMatrix
            projectId={projectId}
            collections={collections}
            docs={docs}
            api={api}
            canEdit={canEdit}
            selfMember={selfMember}
        />
    );
}
