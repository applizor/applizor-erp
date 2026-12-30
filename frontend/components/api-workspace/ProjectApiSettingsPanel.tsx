'use client';

/**
 * Project-level API Workspace Settings & Pre-Creation Permissions Panel.
 *
 * Solves the #1 admin blocker:
 * - Configure project-wide defaults ONCE for 100+ members (who can create
 *   collections, environments, docs, view envs, default access levels).
 * - Grant pre-creation & capability permissions to individual Staff Users,
 *   EmployeeTeam groups, OR Client Portal Team Members BEFORE any collection,
 *   environment, or doc exists!
 * - Configure localhost / private network execution policy and history retention.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
    KeyRound,
    Plus,
    RefreshCw,
    Save,
    Search,
    ShieldCheck,
    Trash2,
    Users,
    Building2,
    UserRound,
    Laptop,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/ErrorState';
import {
    MobileCard,
    MobileCardActions,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
} from '@/components/ui/MobileCardList';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/context/ConfirmationContext';
import {
    apiErrorMessage,
    apiWorkspaceApi,
    WORKSPACE_CAPABILITY_META,
    type AccessCandidate,
    type ApiWorkspacePermissionInput,
    type ApiWorkspacePermissionRow,
    type ApiWorkspaceSettings,
    type WorkspaceCapabilityKey,
} from '@/lib/api/api-workspace';
import { portalApiWorkspace } from '@/lib/api/api-workspace-portal';

interface ProjectApiSettingsPanelProps {
    projectId: string;
    surface?: 'staff' | 'portal';
    canEdit: boolean;
    onSettingsUpdated?: (settings: ApiWorkspaceSettings) => void;
    onPermissionsChanged?: () => void;
}

const DEFAULT_COLLECTION_OPTIONS = [
    { value: 'none', label: 'No access (explicit grant required)' },
    { value: 'view', label: 'View only' },
    { value: 'execute', label: 'View & Run (Execute)' },
    { value: 'edit', label: 'Edit (create/update folders & requests)' },
    { value: 'manage', label: 'Manage (full control)' },
] as const;

const DEFAULT_DOC_OPTIONS = [
    { value: 'none', label: 'No access (explicit grant required)' },
    { value: 'view', label: 'View only' },
    { value: 'edit', label: 'Edit docs' },
    { value: 'manage', label: 'Manage docs' },
] as const;

const EMPTY_FLAGS: Record<WorkspaceCapabilityKey, boolean> = {
    canViewCollections: false,
    canCreateCollections: false,
    canManageCollections: false,
    canViewEnvironments: false,
    canCreateEnvironments: false,
    canManageEnvironments: false,
    canManageVariables: false,
    canCreateDocs: false,
    canManageDocs: false,
    canExecute: false,
    canViewAllHistory: false,
    canManageAccess: false,
};

function rowDisplayName(row: ApiWorkspacePermissionRow): { name: string; sub: string; kind: 'staff' | 'team' | 'client' } {
    if (row.team) {
        return { name: row.team.name || 'Team', sub: 'Employee Team (group grant)', kind: 'team' };
    }
    if (row.user) {
        const full = `${row.user.firstName ?? ''} ${row.user.lastName ?? ''}`.trim();
        return { name: full || row.user.email || 'User', sub: row.user.email || 'Staff member', kind: 'staff' };
    }
    return {
        name: row.clientTeamMember?.name || row.clientTeamMember?.email || 'Client Member',
        sub: row.clientTeamMember?.email || 'Client portal member',
        kind: 'client',
    };
}

function summarizeFlags(row: ApiWorkspacePermissionRow): string[] {
    const badges: string[] = [];
    if (row.canManageCollections) badges.push('Manage Collections');
    else {
        if (row.canCreateCollections) badges.push('Create Collections');
        if (row.canViewCollections) badges.push('View Collections');
    }
    if (row.canManageEnvironments) badges.push('Manage Envs');
    else {
        if (row.canCreateEnvironments) badges.push('Create Envs');
        if (row.canManageVariables) badges.push('Manage Vars');
        if (row.canViewEnvironments) badges.push('View Envs');
    }
    if (row.canManageDocs) badges.push('Manage Docs');
    else if (row.canCreateDocs) badges.push('Create Docs');
    if (row.canExecute) badges.push('Execute');
    if (row.canViewAllHistory) badges.push('All History');
    if (row.canManageAccess) badges.push('Access Admin');
    return badges;
}

export function ProjectApiSettingsPanel({
    projectId,
    surface = 'staff',
    canEdit,
    onSettingsUpdated,
    onPermissionsChanged,
}: ProjectApiSettingsPanelProps) {
    const toast = useToast();
    const { confirm } = useConfirm();
    const isPortal = surface === 'portal';
    // Strictly staff-controlled: portal surface is ALWAYS read-only even if a caller passes canEdit={true}.
    const effectiveCanEdit = canEdit && !isPortal;

    const [settings, setSettings] = useState<ApiWorkspaceSettings | null>(null);
    const [settingsDraft, setSettingsDraft] = useState<ApiWorkspaceSettings | null>(null);
    const [savingSettings, setSavingSettings] = useState(false);

    const [permissions, setPermissions] = useState<ApiWorkspacePermissionRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [permSearch, setPermSearch] = useState('');

    // Add / Edit capability dialog
    const [dialogOpen, setDialogOpen] = useState(false);
    const [editingRow, setEditingRow] = useState<ApiWorkspacePermissionRow | null>(null);
    const [candidateSearch, setCandidateSearch] = useState('');
    const [candidateType, setCandidateType] = useState<'all' | 'staff' | 'team' | 'client'>(isPortal ? 'client' : 'all');
    const [candidates, setCandidates] = useState<AccessCandidate[]>([]);
    const [loadingCandidates, setLoadingCandidates] = useState(false);
    const [selectedCandidate, setSelectedCandidate] = useState<AccessCandidate | null>(null);
    const [flagsDraft, setFlagsDraft] = useState<Record<WorkspaceCapabilityKey, boolean>>({ ...EMPTY_FLAGS });
    const [savingPerm, setSavingPerm] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const fetchedSettings = isPortal
                ? await portalApiWorkspace.getSettings(projectId)
                : await apiWorkspaceApi.getSettings(projectId);
            setSettings(fetchedSettings);
            setSettingsDraft(fetchedSettings);

            if (effectiveCanEdit) {
                const fetchedPerms = await apiWorkspaceApi.listPermissions(projectId);
                setPermissions(fetchedPerms);
            } else {
                setPermissions([]);
            }
        } catch (err) {
            setError(apiErrorMessage(err, 'Failed to load API workspace settings'));
        } finally {
            setLoading(false);
        }
    }, [projectId, isPortal, effectiveCanEdit]);

    useEffect(() => {
        load();
    }, [load]);

    const loadCandidates = useCallback(async (q: string, type: 'all' | 'staff' | 'team' | 'client') => {
        if (!effectiveCanEdit) return;
        setLoadingCandidates(true);
        try {
            const res = await apiWorkspaceApi.listCandidates(projectId, { q, type, page: 1, pageSize: 50 });
            setCandidates(res.items || []);
        } catch {
            setCandidates([]);
        } finally {
            setLoadingCandidates(false);
        }
    }, [projectId, effectiveCanEdit]);

    useEffect(() => {
        if (!dialogOpen || editingRow) return;
        const timer = setTimeout(() => {
            loadCandidates(candidateSearch, candidateType);
        }, 200);
        return () => clearTimeout(timer);
    }, [dialogOpen, editingRow, candidateSearch, candidateType, loadCandidates]);

    const handleSaveSettings = async () => {
        if (!settingsDraft || !effectiveCanEdit) return;
        setSavingSettings(true);
        try {
            const saved = await apiWorkspaceApi.updateSettings(projectId, settingsDraft);
            setSettings(saved);
            setSettingsDraft(saved);
            onSettingsUpdated?.(saved);
            onPermissionsChanged?.();
            toast.success('API workspace settings saved');
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to save settings'));
        } finally {
            setSavingSettings(false);
        }
    };

    const openAddDialog = () => {
        setEditingRow(null);
        setSelectedCandidate(null);
        setCandidateSearch('');
        setFlagsDraft({ ...EMPTY_FLAGS, canViewCollections: true, canExecute: true, canViewEnvironments: true });
        setDialogOpen(true);
    };

    const openEditDialog = (row: ApiWorkspacePermissionRow) => {
        setEditingRow(row);
        setSelectedCandidate(null);
        const next: Record<WorkspaceCapabilityKey, boolean> = { ...EMPTY_FLAGS };
        for (const meta of WORKSPACE_CAPABILITY_META) {
            next[meta.key] = Boolean(row[meta.key]);
        }
        setFlagsDraft(next);
        setDialogOpen(true);
    };

    const isClientTarget = Boolean(
        editingRow?.clientTeamMemberId || selectedCandidate?.kind === 'client'
    );

    const applyPreset = (preset: 'creator' | 'env_owner' | 'qa_lead' | 'admin') => {
        if (preset === 'creator') {
            setFlagsDraft({
                ...EMPTY_FLAGS,
                canViewCollections: true,
                canCreateCollections: true,
                canViewEnvironments: true,
                canCreateDocs: true,
                canExecute: true,
            });
        } else if (preset === 'env_owner') {
            setFlagsDraft({
                ...EMPTY_FLAGS,
                canViewEnvironments: true,
                canCreateEnvironments: true,
                canManageEnvironments: true,
                canManageVariables: true,
                canExecute: true,
            });
        } else if (preset === 'qa_lead') {
            setFlagsDraft({
                ...EMPTY_FLAGS,
                canViewCollections: true,
                canViewEnvironments: true,
                canExecute: true,
                canViewAllHistory: true,
            });
        } else {
            setFlagsDraft({
                canViewCollections: true,
                canCreateCollections: true,
                canManageCollections: true,
                canViewEnvironments: true,
                canCreateEnvironments: true,
                canManageEnvironments: true,
                canManageVariables: true,
                canCreateDocs: true,
                canManageDocs: true,
                canExecute: true,
                canViewAllHistory: true,
                canManageAccess: !isPortal && !isClientTarget,
            });
        }
    };

    const handleSavePermission = async () => {
        if (!effectiveCanEdit) return;
        const input: ApiWorkspacePermissionInput = {
            ...flagsDraft,
            ...(isClientTarget ? { canManageAccess: false } : {}),
        };
        if (editingRow) {
            if (editingRow.userId) input.userId = editingRow.userId;
            else if (editingRow.teamId) input.teamId = editingRow.teamId;
            else if (editingRow.clientTeamMemberId) input.clientTeamMemberId = editingRow.clientTeamMemberId;
        } else {
            if (!selectedCandidate) {
                toast.error('Select a member or team first');
                return;
            }
            if (selectedCandidate.kind === 'staff') input.userId = selectedCandidate.id;
            else if (selectedCandidate.kind === 'team') input.teamId = selectedCandidate.id;
            else input.clientTeamMemberId = selectedCandidate.id;
        }

        setSavingPerm(true);
        try {
            await apiWorkspaceApi.upsertPermission(projectId, input);
            toast.success(editingRow ? 'Permissions updated' : 'Permissions granted');
            setDialogOpen(false);
            await load();
            onPermissionsChanged?.();
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to save permissions'));
        } finally {
            setSavingPerm(false);
        }
    };

    const handleDeletePermission = async (row: ApiWorkspacePermissionRow) => {
        if (!effectiveCanEdit) return;
        const info = rowDisplayName(row);
        const ok = await confirm({
            title: 'Remove workspace permissions',
            message: `Remove pre-creation & capability permissions for ${info.name}? They will fall back to project defaults.`,
            confirmText: 'Remove',
            type: 'danger',
        });
        if (!ok) return;
        try {
            await apiWorkspaceApi.deletePermission(projectId, row.id);
            toast.success('Permissions removed');
            await load();
            onPermissionsChanged?.();
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to remove permissions'));
        }
    };

    const settingsDirty =
        settings &&
        settingsDraft &&
        JSON.stringify(settings) !== JSON.stringify(settingsDraft);

    const filteredPermissions = permissions.filter((row) => {
        if (!permSearch.trim()) return true;
        const info = rowDisplayName(row);
        const q = permSearch.toLowerCase();
        return info.name.toLowerCase().includes(q) || info.sub.toLowerCase().includes(q);
    });

    if (loading) {
        return (
            <div className="space-y-4">
                <div className="ent-card p-6 animate-pulse h-44" />
                <div className="ent-card p-6 animate-pulse h-56" />
            </div>
        );
    }

    if (error) {
        return <ErrorState title="Could not load API workspace settings" message={error} onRetry={load} />;
    }

    return (
        <div className="space-y-6">
            {/* Section 1: Project-Wide Defaults & Execution Policy */}
            {settingsDraft && (
                <section className="ent-card p-5 space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-50 text-primary-700 border border-primary-100">
                                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                            </div>
                            <div>
                                <h3 className="text-sm font-semibold text-slate-900">
                                    Project Defaults & Governance
                                </h3>
                                <p className="text-xs text-slate-500 mt-0.5">
                                    Configure baseline permissions once for the whole project (ideal for 100+ member teams) — applies even before any collection or environment exists.
                                </p>
                            </div>
                        </div>
                        {effectiveCanEdit && (
                            <div className="flex flex-wrap items-center gap-2">
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={load}
                                    disabled={savingSettings}
                                >
                                    <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                    Refresh
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    onClick={handleSaveSettings}
                                    disabled={!settingsDirty || savingSettings}
                                >
                                    <Save className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                    {savingSettings ? 'Saving...' : 'Save Defaults'}
                                </Button>
                            </div>
                        )}
                    </div>

                    {isPortal && (
                        <div className="rounded-xl border border-slate-900/[0.08] bg-white/75 px-3.5 py-2.5 text-xs text-[#475569]">
                            Client Portal API access is controlled strictly by your delivery team. Contact your project manager to request changes.
                        </div>
                    )}

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        {!isPortal && (
                            <div className="rounded-xl border border-slate-900/[0.08] bg-white/75 p-4 space-y-3">
                                <div className="flex items-center gap-2 text-xs font-semibold text-[#0f172a]">
                                    <Building2 className="h-4 w-4 text-[#111827]" aria-hidden="true" />
                                    Staff Project Members (Default)
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div className="space-y-1">
                                        <span className="text-xs font-medium text-slate-600 block">Collections default</span>
                                        <CustomSelect
                                            searchable={false}
                                            ariaLabel="Staff collections default"
                                            disabled={!effectiveCanEdit}
                                            value={settingsDraft.staffDefaultCollectionLevel}
                                            onChange={(val) =>
                                                setSettingsDraft({
                                                    ...settingsDraft,
                                                    staffDefaultCollectionLevel: val as any,
                                                })
                                            }
                                            options={DEFAULT_COLLECTION_OPTIONS.map((opt) => ({ label: opt.label, value: opt.value }))}
                                        />
                                    </div>
                                    <div className="space-y-1">
                                        <span className="text-xs font-medium text-slate-600 block">Docs default</span>
                                        <CustomSelect
                                            searchable={false}
                                            ariaLabel="Staff docs default"
                                            disabled={!effectiveCanEdit}
                                            value={settingsDraft.staffDefaultDocLevel}
                                            onChange={(val) =>
                                                setSettingsDraft({
                                                    ...settingsDraft,
                                                    staffDefaultDocLevel: val as any,
                                                })
                                            }
                                            options={DEFAULT_DOC_OPTIONS.map((opt) => ({ label: opt.label, value: opt.value }))}
                                        />
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                                    {([
                                        ['staffCanCreateCollections', 'Can create collections'],
                                        ['staffCanCreateEnvironments', 'Can create environments'],
                                        ['staffCanCreateDocs', 'Can create root docs'],
                                        ['staffCanViewEnvironments', 'Can view environments'],
                                    ] as const).map(([field, label]) => (
                                        <label key={field} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                                            <input
                                                type="checkbox"
                                                disabled={!effectiveCanEdit}
                                                checked={Boolean(settingsDraft[field])}
                                                onChange={(e) =>
                                                    setSettingsDraft({ ...settingsDraft, [field]: e.target.checked })
                                                }
                                                className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                                            />
                                            <span>{label}</span>
                                        </label>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div className="rounded-xl border border-slate-200 p-4 space-y-4">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                                    <UserRound className="h-4 w-4 text-violet-600" aria-hidden="true" />
                                    Client Portal API Access
                                </div>
                                {!isPortal && (
                                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            disabled={!effectiveCanEdit}
                                            checked={Boolean(settingsDraft.clientApiEnabled)}
                                            onChange={(e) => {
                                                const enabled = e.target.checked;
                                                if (!settingsDraft) return;
                                                setSettingsDraft({
                                                    ...settingsDraft,
                                                    clientApiEnabled: enabled,
                                                    ...(enabled &&
                                                    (settingsDraft.clientDefaultCollectionLevel ?? 'none') === 'none' &&
                                                    (settingsDraft.clientDefaultDocLevel ?? 'none') === 'none'
                                                        ? {
                                                            clientDefaultCollectionLevel: 'execute',
                                                            clientDefaultDocLevel: 'view',
                                                        }
                                                        : {}),
                                                });
                                            }}
                                            className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                                        />
                                        <span>Enable Client Portal API</span>
                                    </label>
                                )}
                            </div>

                            {!isPortal && !settingsDraft.clientApiEnabled && (
                                <p className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800">
                                    Client Portal API is currently <strong>disabled</strong>. Neither the main client nor client team members can access API collections, environments, docs, or execution until you enable it.
                                </p>
                            )}

                            {!isPortal && (
                                <div className="space-y-2 pt-1 border-t border-slate-100">
                                    <div className="text-xs font-medium text-slate-700">
                                        Main Client (Default)
                                    </div>
                                    <p className="text-[11px] text-slate-500">
                                        Controls whether the Main Client sees the API Workspace tab and collections. Choose at least &ldquo;Execute&rdquo; or &ldquo;View&rdquo; below to grant access.
                                    </p>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div className="space-y-1">
                                            <span className="text-xs font-medium text-slate-600 block">Collections default</span>
                                            <CustomSelect
                                                searchable={false}
                                                ariaLabel="Main client collections default"
                                                disabled={!effectiveCanEdit || !settingsDraft.clientApiEnabled}
                                                value={settingsDraft.clientDefaultCollectionLevel ?? 'none'}
                                                onChange={(val) =>
                                                    setSettingsDraft({
                                                        ...settingsDraft,
                                                        clientDefaultCollectionLevel: val as any,
                                                    })
                                                }
                                                options={DEFAULT_COLLECTION_OPTIONS.map((opt) => ({ label: opt.label, value: opt.value }))}
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <span className="text-xs font-medium text-slate-600 block">Docs default</span>
                                            <CustomSelect
                                                searchable={false}
                                                ariaLabel="Main client docs default"
                                                disabled={!effectiveCanEdit || !settingsDraft.clientApiEnabled}
                                                value={settingsDraft.clientDefaultDocLevel ?? 'none'}
                                                onChange={(val) =>
                                                    setSettingsDraft({
                                                        ...settingsDraft,
                                                        clientDefaultDocLevel: val as any,
                                                    })
                                                }
                                                options={DEFAULT_DOC_OPTIONS.map((opt) => ({ label: opt.label, value: opt.value }))}
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}

                            <div className={`space-y-2 ${!isPortal ? 'pt-2 border-t border-slate-100' : ''}`}>
                                <div className="text-xs font-medium text-slate-700">
                                    Client Portal Members (Default)
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div className="space-y-1">
                                        <span className="text-xs font-medium text-slate-600 block">Collections default</span>
                                        <CustomSelect
                                            searchable={false}
                                            ariaLabel="Client portal collections default"
                                            disabled={!effectiveCanEdit || !settingsDraft.clientApiEnabled}
                                            value={settingsDraft.clientMemberDefaultCollectionLevel}
                                            onChange={(val) =>
                                                setSettingsDraft({
                                                    ...settingsDraft,
                                                    clientMemberDefaultCollectionLevel: val as any,
                                                })
                                            }
                                            options={DEFAULT_COLLECTION_OPTIONS.map((opt) => ({ label: opt.label, value: opt.value }))}
                                        />
                                    </div>
                                    <div className="space-y-1">
                                        <span className="text-xs font-medium text-slate-600 block">Docs default</span>
                                        <CustomSelect
                                            searchable={false}
                                            ariaLabel="Client portal docs default"
                                            disabled={!effectiveCanEdit || !settingsDraft.clientApiEnabled}
                                            value={settingsDraft.clientMemberDefaultDocLevel}
                                            onChange={(val) =>
                                                setSettingsDraft({
                                                    ...settingsDraft,
                                                    clientMemberDefaultDocLevel: val as any,
                                                })
                                            }
                                            options={DEFAULT_DOC_OPTIONS.map((opt) => ({ label: opt.label, value: opt.value }))}
                                        />
                                    </div>
                                </div>
                            </div>
                            <p className="text-xs text-slate-500">
                                Keep &ldquo;No access&rdquo; for strict least-privilege: client accounts only see collections, folders, or docs explicitly enabled by staff below or in the Access Matrix.
                            </p>
                        </div>

                        {!isPortal && (
                            <div className="rounded-xl border border-slate-200 p-4 space-y-3 lg:col-span-2">
                                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                                    <Laptop className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                                    Localhost Execution & History Policy
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
                                    <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer md:col-span-1">
                                        <input
                                            type="checkbox"
                                            disabled={!effectiveCanEdit}
                                            checked={settingsDraft.allowLocalExecution}
                                            onChange={(e) =>
                                                setSettingsDraft({ ...settingsDraft, allowLocalExecution: e.target.checked })
                                            }
                                            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                                        />
                                        <span>
                                            <span className="font-medium block text-slate-900">Allow local/private server proxy</span>
                                            <span className="text-slate-500 block mt-0.5">
                                                Also requires <code className="font-mono text-[11px]">API_EXEC_ALLOW_LOCALHOST=true</code> on the backend server. Developers can always use <strong>Browser Direct (Localhost)</strong> mode safely without enabling server proxy.
                                            </span>
                                        </span>
                                    </label>
                                    <label className="block space-y-1">
                                        <span className="text-xs font-medium text-slate-600">History retention (days)</span>
                                        <input
                                            type="number"
                                            min={1}
                                            max={365}
                                            disabled={!effectiveCanEdit}
                                            value={settingsDraft.historyRetentionDays}
                                            onChange={(e) =>
                                                setSettingsDraft({
                                                    ...settingsDraft,
                                                    historyRetentionDays: Math.min(365, Math.max(1, Number(e.target.value) || 30)),
                                                })
                                            }
                                            className="ent-input w-full text-xs"
                                        />
                                    </label>
                                    <label className="block space-y-1">
                                        <span className="text-xs font-medium text-slate-600">Rate limit (req / min / user)</span>
                                        <input
                                            type="number"
                                            min={10}
                                            max={600}
                                            disabled={!effectiveCanEdit}
                                            value={settingsDraft.executionRateLimitPerMin}
                                            onChange={(e) =>
                                                setSettingsDraft({
                                                    ...settingsDraft,
                                                    executionRateLimitPerMin: Math.min(600, Math.max(10, Number(e.target.value) || 60)),
                                                })
                                            }
                                            className="ent-input w-full text-xs"
                                        />
                                    </label>
                                </div>
                            </div>
                        )}
                    </div>
                </section>
            )}

            {/* Section 2: Individual & Team Pre-Creation Permissions */}
            {effectiveCanEdit && (
                <section className="ent-card overflow-hidden">
                    <div className="p-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-start gap-3">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700 border border-amber-100">
                                <KeyRound className="h-5 w-5" aria-hidden="true" />
                            </div>
                            <div>
                                <h3 className="text-sm font-semibold text-slate-900">
                                    Pre-Creation & Capability Permissions
                                </h3>
                                <p className="text-xs text-slate-500 mt-0.5">
                                    Grant members or entire Employee Teams permission to create collections, environments, variables, and root docs — even before any items exist.
                                </p>
                            </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                            <div className="relative flex-1 sm:flex-none">
                                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                                <input
                                    type="search"
                                    value={permSearch}
                                    onChange={(e) => setPermSearch(e.target.value)}
                                    placeholder="Filter member or team..."
                                    className="ent-input pl-8 h-9 text-xs w-full sm:w-48"
                                />
                            </div>
                            <Button type="button" size="sm" onClick={openAddDialog}>
                                <Plus className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                Grant Permission
                            </Button>
                        </div>
                    </div>

                    {filteredPermissions.length === 0 ? (
                        <div className="p-8 text-center">
                            <Users className="h-8 w-8 text-slate-300 mx-auto mb-2" aria-hidden="true" />
                            <p className="text-sm font-medium text-slate-700">
                                {permissions.length === 0
                                    ? 'No explicit pre-creation overrides yet'
                                    : 'No matching members or teams found'}
                            </p>
                            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                                Click <strong>Grant Permission</strong> to give specific members or an entire team access to create collections, manage environments/variables, or administer API access.
                            </p>
                        </div>
                    ) : (
                        <>
                            <div className="ent-table-container hidden md:block">
                                <table className="ent-table w-full">
                                    <caption className="sr-only">Workspace pre-creation permissions</caption>
                                    <thead>
                                        <tr>
                                            <th>Member / Team</th>
                                            <th>Type</th>
                                            <th>Capabilities</th>
                                            <th className="text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredPermissions.map((row) => {
                                            const info = rowDisplayName(row);
                                            const badges = summarizeFlags(row);
                                            return (
                                                <tr key={row.id}>
                                                    <td>
                                                        <div className="font-medium text-slate-900 text-xs">{info.name}</div>
                                                        <div className="text-xs text-slate-500">{info.sub}</div>
                                                    </td>
                                                    <td>
                                                        <span className="ent-badge ent-badge-neutral capitalize">
                                                            {info.kind === 'team' ? 'Team' : info.kind === 'staff' ? 'Staff' : 'Client'}
                                                        </span>
                                                    </td>
                                                    <td>
                                                        <div className="flex flex-wrap gap-1">
                                                            {badges.length === 0 ? (
                                                                <span className="text-xs text-slate-400">No extra flags</span>
                                                            ) : (
                                                                badges.map((b) => (
                                                                    <span
                                                                        key={b}
                                                                        className="ent-badge ent-badge-info"
                                                                    >
                                                                        {b}
                                                                    </span>
                                                                ))
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="text-right whitespace-nowrap">
                                                        <div className="inline-flex items-center gap-1.5">
                                                            <Button
                                                                type="button"
                                                                variant="outline"
                                                                size="sm"
                                                                onClick={() => openEditDialog(row)}
                                                            >
                                                                Edit
                                                            </Button>
                                                            <Button
                                                                type="button"
                                                                variant="outline"
                                                                size="sm"
                                                                onClick={() => handleDeletePermission(row)}
                                                                aria-label={`Remove permissions for ${info.name}`}
                                                                className="text-rose-600 hover:bg-rose-50 hover:border-rose-200"
                                                            >
                                                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                                            </Button>
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>

                            <MobileCardList label="Workspace pre-creation permissions">
                                {filteredPermissions.map((row) => {
                                    const info = rowDisplayName(row);
                                    const badges = summarizeFlags(row);
                                    return (
                                        <MobileCard key={row.id}>
                                            <MobileCardHeader
                                                primary={info.name}
                                                secondary={info.sub}
                                                right={
                                                    <span className="ent-badge ent-badge-neutral capitalize">
                                                        {info.kind}
                                                    </span>
                                                }
                                            />
                                            <MobileCardFields>
                                                <MobileCardField
                                                    label="Capabilities"
                                                    className="col-span-2"
                                                    value={
                                                        <div className="flex flex-wrap gap-1 mt-0.5">
                                                            {badges.length === 0 ? 'None' : badges.map((b) => (
                                                                <span
                                                                    key={b}
                                                                    className="ent-badge ent-badge-info"
                                                                >
                                                                    {b}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    }
                                                />
                                            </MobileCardFields>
                                            <MobileCardActions>
                                                <button
                                                    type="button"
                                                    onClick={() => openEditDialog(row)}
                                                    className="rounded-lg border border-slate-900/[0.08] bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                                >
                                                    Edit
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeletePermission(row)}
                                                    aria-label={`Remove permissions for ${info.name}`}
                                                    className="rounded-md border border-rose-200 px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                                                >
                                                    Remove
                                                </button>
                                            </MobileCardActions>
                                        </MobileCard>
                                    );
                                })}
                            </MobileCardList>
                        </>
                    )}
                </section>
            )}

            {/* Add / Edit Capability Dialog */}
            <Dialog
                isOpen={dialogOpen}
                onClose={() => setDialogOpen(false)}
                title={editingRow ? `Edit Permissions — ${rowDisplayName(editingRow).name}` : 'Grant Pre-Creation & Workspace Permissions'}
                maxWidth="6xl"
            >
                <div className="space-y-4">
                    {!editingRow && (
                        <div className="space-y-2.5">
                            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                                {!isPortal && (
                                    <CustomSelect
                                        searchable={false}
                                        value={candidateType}
                                        onChange={(val) => {
                                            setCandidateType(val as any);
                                            setSelectedCandidate(null);
                                        }}
                                        className="sm:w-56 shrink-0"
                                        ariaLabel="Filter candidate type"
                                        options={[
                                            { label: 'All (Staff, Teams & Clients)', value: 'all' },
                                            { label: 'Employee Teams (bulk)', value: 'team' },
                                            { label: 'Staff Members', value: 'staff' },
                                            { label: 'Client Portal Members', value: 'client' },
                                        ]}
                                    />
                                )}
                                <div className="relative flex-1 min-w-0">
                                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                                    <input
                                        type="search"
                                        value={candidateSearch}
                                        onChange={(e) => setCandidateSearch(e.target.value)}
                                        placeholder="Search by name or email..."
                                        className="ent-input pl-8 h-9 text-xs w-full"
                                    />
                                </div>
                            </div>
                            <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 p-1.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                                {loadingCandidates ? (
                                    <p className="p-2 text-xs text-slate-500 col-span-full">Searching...</p>
                                ) : candidates.length === 0 ? (
                                    <p className="p-2 text-xs text-slate-500 col-span-full">No matching project members or teams found.</p>
                                ) : (
                                    candidates.map((cand) => {
                                        const active =
                                            selectedCandidate?.kind === cand.kind && selectedCandidate?.id === cand.id;
                                        return (
                                            <button
                                                key={`${cand.kind}:${cand.id}`}
                                                type="button"
                                                onClick={() => {
                                                    setSelectedCandidate(cand);
                                                    if (cand.kind === 'client') {
                                                        setFlagsDraft((prev) => ({ ...prev, canManageAccess: false }));
                                                    }
                                                }}
                                                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-left text-xs transition-colors ${
                                                    active
                                                        ? 'bg-[#111827] border-[#111827] text-white'
                                                        : 'border-slate-900/[0.08] bg-white/80 hover:bg-white text-slate-700'
                                                }`}
                                            >
                                                <div className="min-w-0">
                                                    <div className="font-medium truncate">{cand.label}</div>
                                                    {cand.email && <div className={`text-[11px] truncate ${active ? 'text-slate-300' : 'text-slate-500'}`}>{cand.email}</div>}
                                                </div>
                                                <span className={`shrink-0 rounded-[6px] border px-2 py-0.5 text-[11px] font-medium capitalize ${active ? 'border-white/25 bg-white/15 text-white' : 'border-slate-900/[0.08] bg-slate-50 text-slate-600'}`}>
                                                    {cand.kind === 'team' ? `Team · ${cand.memberCount ?? 0}` : cand.kind}
                                                </span>
                                            </button>
                                        );
                                    })
                                )}
                            </div>
                        </div>
                    )}

                    {/* Quick Role Presets */}
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-medium text-slate-600">Quick presets:</span>
                        <button type="button" onClick={() => applyPreset('creator')} className="rounded-lg border border-slate-900/[0.08] bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">
                            API Creator
                        </button>
                        <button type="button" onClick={() => applyPreset('env_owner')} className="rounded-lg border border-slate-900/[0.08] bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">
                            Env & Vars Owner
                        </button>
                        <button type="button" onClick={() => applyPreset('qa_lead')} className="rounded-lg border border-slate-900/[0.08] bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">
                            QA Lead
                        </button>
                        <button type="button" onClick={() => applyPreset('admin')} className="rounded-lg border border-slate-900/[0.08] bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">
                            Full API Admin
                        </button>
                    </div>

                    {/* Capability Toggles */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
                        {WORKSPACE_CAPABILITY_META.filter((m) => !((isPortal || isClientTarget) && m.key === 'canManageAccess')).map((meta) => (
                            <label
                                key={meta.key}
                                className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-2.5 cursor-pointer hover:bg-slate-50/70"
                            >
                                <input
                                    type="checkbox"
                                    checked={flagsDraft[meta.key]}
                                    onChange={(e) =>
                                        setFlagsDraft({ ...flagsDraft, [meta.key]: e.target.checked })
                                    }
                                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                                />
                                <span className="min-w-0">
                                    <span className="block text-xs font-semibold text-slate-900">{meta.label}</span>
                                    <span className="block text-[11px] text-slate-500">{meta.description}</span>
                                </span>
                            </label>
                        ))}
                    </div>

                    <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                        <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                            Cancel
                        </Button>
                        <Button type="button" onClick={handleSavePermission} disabled={savingPerm}>
                            {savingPerm ? 'Saving...' : editingRow ? 'Update Permissions' : 'Grant Permissions'}
                        </Button>
                    </div>
                </div>
            </Dialog>
        </div>
    );
}
