'use client';

/**
 * Shared Enterprise Environment & Variables Panel (Staff & Portal).
 * Fixes all audit issues:
 * - `type="password"` secret inputs with eye reveal toggle (never plaintext on edit!)
 * - Blank placeholder instead of prefilling literal `************` asterisks
 * - Explicit `clearSecret` button to clear an existing secret safely
 * - Toggling `Secret` off warns and preserves safety instead of silently wiping
 * - Project vs Personal scopes (developers can create personal "Local Dev" envs!)
 * - Duplicate, Postman Environment Import & Export built right in!
 * - Responsive mobile layout (fixes 320px cramped 4-column grid)
 * - Syncs `selectedEnvId` cleanly with the parent workspace
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    CheckCircle2,
    Copy,
    Download,
    Eye,
    EyeOff,
    Lock,
    Pencil,
    Plus,
    Trash2,
    Upload,
    User,
    Globe,
    X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/context/ConfirmationContext';
import {
    API_IMPORT_MAX_BYTES,
    apiErrorMessage,
    apiWorkspaceApi,
    environmentVariables,
    isMaskedSecret,
    type ApiEnvironmentRecord,
    type ApiEnvironmentVariable,
} from '@/lib/api/api-workspace';
import { portalApiWorkspace } from '@/lib/api/api-workspace-portal';

const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface EnvDraftRow {
    id: string;
    key: string;
    value: string;
    secret: boolean;
    enabled: boolean;
    description: string;
    /** True when the server already stores a value for this secret key. */
    hasStoredSecret: boolean;
    clearSecret: boolean;
    revealed: boolean;
}

let draftSeq = 0;
const makeRow = (v?: Partial<ApiEnvironmentVariable>): EnvDraftRow => {
    draftSeq += 1;
    const isSecret = Boolean(v?.secret);
    const hasStored = isSecret && (Boolean(v?.hasValue) || isMaskedSecret(v?.value));
    return {
        id: `env-row-${draftSeq}`,
        key: v?.key ?? '',
        value: hasStored ? '' : v?.value ?? '',
        secret: isSecret,
        enabled: v?.enabled !== false,
        description: v?.description ?? '',
        hasStoredSecret: hasStored,
        clearSecret: false,
        revealed: false,
    };
};

interface EnvironmentPanelProps {
    projectId: string;
    surface?: 'staff' | 'portal';
    environments: ApiEnvironmentRecord[];
    selectedEnvId: string;
    onSelectEnv: (envId: string) => void;
    onChanged: () => void | Promise<void>;
    canCreateProjectEnv: boolean;
    canManageProjectEnv: boolean;
    canManageVariables: boolean;
    /** Personal envs can always be created by staff/client_member with project access. */
    canCreatePersonalEnv?: boolean;
    currentUserId?: string;
    currentClientMemberId?: string;
}

export function EnvironmentPanel({
    projectId,
    surface = 'staff',
    environments,
    selectedEnvId,
    onSelectEnv,
    onChanged,
    canCreateProjectEnv,
    canManageProjectEnv,
    canManageVariables,
    canCreatePersonalEnv = true,
    currentUserId,
    currentClientMemberId,
}: EnvironmentPanelProps) {
    const toast = useToast();
    const { confirm } = useConfirm();
    const isPortal = surface === 'portal';
    const importRef = useRef<HTMLInputElement>(null);

    const [dialogOpen, setDialogOpen] = useState(false);
    const [editing, setEditing] = useState<ApiEnvironmentRecord | null>(null);
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [scope, setScope] = useState<'project' | 'personal'>('project');
    const [rows, setRows] = useState<EnvDraftRow[]>([]);
    const [saving, setSaving] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [importing, setImporting] = useState(false);

    // Ensure selectedEnvId doesn't point to a deleted env
    useEffect(() => {
        if (selectedEnvId && !environments.some((e) => e.id === selectedEnvId)) {
            const active = environments.find((e) => e.isActive);
            onSelectEnv(active?.id ?? environments[0]?.id ?? '');
        }
    }, [environments, selectedEnvId, onSelectEnv]);

    const canModifyEnv = useCallback(
        (env: ApiEnvironmentRecord) => {
            if (env.scope === 'personal') {
                return (
                    (currentUserId && env.ownerUserId === currentUserId) ||
                    (currentClientMemberId && env.ownerClientMemberId === currentClientMemberId) ||
                    (!env.ownerUserId && !env.ownerClientMemberId)
                );
            }
            return canManageProjectEnv || canManageVariables;
        },
        [canManageProjectEnv, canManageVariables, currentUserId, currentClientMemberId]
    );

    const canDeleteOrRenameEnv = useCallback(
        (env: ApiEnvironmentRecord) => {
            if (env.scope === 'personal') return canModifyEnv(env);
            return canManageProjectEnv;
        },
        [canManageProjectEnv, canModifyEnv]
    );

    const openCreate = (defaultScope: 'project' | 'personal') => {
        setEditing(null);
        setName('');
        setDescription('');
        setScope(defaultScope === 'project' && canCreateProjectEnv ? 'project' : 'personal');
        setRows([makeRow({ key: 'baseUrl', value: 'http://localhost:5000/api', secret: false })]);
        setDialogOpen(true);
    };

    const openEdit = (env: ApiEnvironmentRecord) => {
        setEditing(env);
        setName(env.name);
        setDescription(env.description ?? '');
        setScope(env.scope === 'personal' ? 'personal' : 'project');
        const vars = environmentVariables(env);
        setRows(vars.length ? vars.map((v) => makeRow(v)) : [makeRow()]);
        setDialogOpen(true);
    };

    const handleSave = async () => {
        const trimmedName = name.trim();
        if (!trimmedName) {
            toast.error('Environment name is required');
            return;
        }
        const cleanedVars: ApiEnvironmentVariable[] = [];
        const seen = new Set<string>();
        for (const r of rows) {
            const k = r.key.trim();
            if (!k) continue;
            if (!ENV_KEY_PATTERN.test(k)) {
                toast.error(`Invalid variable key "${k}". Use letters, digits, and underscores (cannot start with digit).`);
                return;
            }
            if (seen.has(k)) {
                toast.error(`Duplicate variable key "${k}"`);
                return;
            }
            seen.add(k);
            cleanedVars.push({
                key: k,
                value: r.clearSecret ? '' : r.value,
                secret: r.secret,
                enabled: r.enabled,
                description: r.description.trim() || undefined,
                ...(r.clearSecret ? { clearSecret: true } : {}),
            });
        }

        setSaving(true);
        try {
            if (editing) {
                const payload: {
                    name?: string;
                    description?: string;
                    variables: ApiEnvironmentVariable[];
                    expectedVersion?: number;
                } = {
                    variables: cleanedVars,
                    expectedVersion: editing.version,
                };
                if (canDeleteOrRenameEnv(editing)) {
                    payload.name = trimmedName;
                    payload.description = description.trim();
                }
                if (isPortal) await portalApiWorkspace.updateEnvironment(projectId, editing.id, payload);
                else await apiWorkspaceApi.updateEnvironment(editing.id, payload);
                toast.success('Environment updated');
            } else {
                const created = isPortal
                    ? await portalApiWorkspace.createEnvironment(projectId, {
                          name: trimmedName,
                          description: description.trim() || undefined,
                          scope,
                          variables: cleanedVars,
                      })
                    : await apiWorkspaceApi.createEnvironment(projectId, {
                          name: trimmedName,
                          description: description.trim() || undefined,
                          scope,
                          variables: cleanedVars,
                      });
                onSelectEnv(created.id);
                toast.success(`${scope === 'personal' ? 'Personal' : 'Project'} environment created`);
            }
            setDialogOpen(false);
            await onChanged();
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to save environment'));
        } finally {
            setSaving(false);
        }
    };

    const handleActivate = async (env: ApiEnvironmentRecord) => {
        setBusyId(env.id);
        try {
            if (isPortal) await portalApiWorkspace.activateEnvironment(projectId, env.id);
            else await apiWorkspaceApi.activateEnvironment(env.id);
            onSelectEnv(env.id);
            toast.success(`"${env.name}" set as active default`);
            await onChanged();
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to activate environment'));
        } finally {
            setBusyId(null);
        }
    };

    const handleDuplicate = async (env: ApiEnvironmentRecord) => {
        setBusyId(env.id);
        try {
            const targetScope = canCreateProjectEnv ? env.scope ?? 'project' : 'personal';
            const copy = isPortal
                ? await portalApiWorkspace.duplicateEnvironment(projectId, env.id, targetScope)
                : await apiWorkspaceApi.duplicateEnvironment(env.id, targetScope);
            toast.success(`Duplicated as "${copy.name}"`);
            await onChanged();
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to duplicate environment'));
        } finally {
            setBusyId(null);
        }
    };

    const handleDelete = async (env: ApiEnvironmentRecord) => {
        const ok = await confirm({
            title: 'Delete environment',
            message: `Delete "${env.name}" and all its variables (including secrets)? This cannot be undone.`,
            confirmText: 'Delete',
            type: 'danger',
        });
        if (!ok) return;
        setBusyId(env.id);
        try {
            if (isPortal) await portalApiWorkspace.deleteEnvironment(projectId, env.id);
            else await apiWorkspaceApi.deleteEnvironment(env.id);
            toast.success('Environment deleted');
            await onChanged();
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to delete environment'));
        } finally {
            setBusyId(null);
        }
    };

    const handleExportEnv = async (env: ApiEnvironmentRecord) => {
        try {
            const { blob, filename } = await apiWorkspaceApi.exportPostmanEnvironment(env.id, false);
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename || `${env.name}.postman_environment.json`;
            a.click();
            URL.revokeObjectURL(url);
            toast.success('Environment exported (secrets masked)');
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Export failed'));
        }
    };

    const handleImportEnv = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (file.size > API_IMPORT_MAX_BYTES) {
            toast.error('Import file must be at most 25MB');
            return;
        }
        setImporting(true);
        try {
            const targetScope = canCreateProjectEnv ? 'project' : 'personal';
            await apiWorkspaceApi.importPostmanEnvironment(projectId, file, targetScope);
            toast.success(`Environment imported (${targetScope} scope)`);
            await onChanged();
        } catch (err) {
            toast.error(apiErrorMessage(err, 'Failed to import environment'));
        } finally {
            setImporting(false);
        }
    };

    const projectEnvs = environments.filter((e) => (e.scope ?? 'project') === 'project');
    const personalEnvs = environments.filter((e) => e.scope === 'personal');
    const selectedEnv = environments.find((e) => e.id === selectedEnvId) ?? null;

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h3 className="text-sm font-semibold text-slate-900">Environments & Variables</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                        Use <code className="font-mono text-[11px]">{'{{baseUrl}}'}</code> or dynamic vars (<code className="font-mono text-[11px]">{'{{$guid}}'}</code>, <code className="font-mono text-[11px]">{'{{$timestamp}}'}</code>). Secrets are encrypted at rest.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {!isPortal && (canCreateProjectEnv || canCreatePersonalEnv) && (
                        <>
                            <input
                                ref={importRef}
                                type="file"
                                accept=".json,application/json"
                                className="hidden"
                                onChange={handleImportEnv}
                            />
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => importRef.current?.click()}
                                disabled={importing}
                            >
                                <Upload className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                {importing ? 'Importing...' : 'Import Env'}
                            </Button>
                        </>
                    )}
                    {canCreatePersonalEnv && (
                        <Button type="button" variant="outline" size="sm" onClick={() => openCreate('personal')}>
                            <User className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                            New Personal Env
                        </Button>
                    )}
                    {canCreateProjectEnv && (
                        <Button type="button" size="sm" onClick={() => openCreate('project')}>
                            <Plus className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                            New Project Env
                        </Button>
                    )}
                </div>
            </div>

            {environments.length === 0 ? (
                <div className="ent-card p-8 text-center">
                    <Globe className="h-8 w-8 text-slate-300 mx-auto mb-2" aria-hidden="true" />
                    <p className="text-sm font-medium text-slate-700">No environments yet</p>
                    <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                        Create a <strong>Personal</strong> environment for your own <code className="font-mono">http://localhost:5000</code> URL or a shared <strong>Project</strong> environment for staging/prod.
                    </p>
                </div>
            ) : (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    {/* Env List */}
                    <div className="ent-card divide-y divide-slate-100 overflow-hidden lg:col-span-1">
                        {projectEnvs.length > 0 && (
                            <div className="p-2">
                                <div className="px-2 py-1 text-xs font-semibold text-slate-500">
                                    Project environments
                                </div>
                                {projectEnvs.map((env) => (
                                    <button
                                        key={env.id}
                                        type="button"
                                        onClick={() => onSelectEnv(env.id)}
                                        className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                                            env.id === selectedEnvId
                                                ? 'bg-primary-50 text-primary-900 font-semibold'
                                                : 'hover:bg-slate-50 text-slate-700'
                                        }`}
                                    >
                                        <span className="truncate">{env.name}</span>
                                        {env.isActive && (
                                            <span className="shrink-0 rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                                                Active
                                            </span>
                                        )}
                                    </button>
                                ))}
                            </div>
                        )}
                        {personalEnvs.length > 0 && (
                            <div className="p-2">
                                <div className="px-2 py-1 text-xs font-semibold text-slate-500">
                                    Personal environments
                                </div>
                                {personalEnvs.map((env) => (
                                    <button
                                        key={env.id}
                                        type="button"
                                        onClick={() => onSelectEnv(env.id)}
                                        className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                                            env.id === selectedEnvId
                                                ? 'bg-primary-50 text-primary-900 font-semibold'
                                                : 'hover:bg-slate-50 text-slate-700'
                                        }`}
                                    >
                                        <span className="truncate flex items-center gap-1.5">
                                            <User className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                                            {env.name}
                                        </span>
                                        {env.isActive && (
                                            <span className="shrink-0 rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                                                Active
                                            </span>
                                        )}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Selected Env Details */}
                    <div className="ent-card p-4 lg:col-span-2 space-y-4">
                        {!selectedEnv ? (
                            <p className="text-xs text-slate-500 py-8 text-center">Select an environment to inspect variables.</p>
                        ) : (
                            <>
                                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
                                    <div className="min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <h4 className="text-sm font-semibold text-slate-900 truncate">{selectedEnv.name}</h4>
                                            <span className="ent-badge ent-badge-neutral capitalize">
                                                {selectedEnv.scope === 'personal' ? 'Personal (private)' : 'Project (shared)'}
                                            </span>
                                            {selectedEnv.isActive && (
                                                <span className="ent-badge ent-badge-success">
                                                    Active Default
                                                </span>
                                            )}
                                        </div>
                                        {selectedEnv.description && (
                                            <p className="text-xs text-slate-500 mt-1">{selectedEnv.description}</p>
                                        )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        {!selectedEnv.isActive && canDeleteOrRenameEnv(selectedEnv) && (
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() => handleActivate(selectedEnv)}
                                                disabled={busyId === selectedEnv.id}
                                            >
                                                <CheckCircle2 className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                                                Set Active
                                            </Button>
                                        )}
                                        {canModifyEnv(selectedEnv) && (
                                            <Button type="button" variant="outline" size="sm" onClick={() => openEdit(selectedEnv)}>
                                                <Pencil className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                                                Edit
                                            </Button>
                                        )}
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            onClick={() => handleDuplicate(selectedEnv)}
                                            disabled={busyId === selectedEnv.id}
                                            aria-label="Duplicate environment"
                                        >
                                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                        </Button>
                                        {!isPortal && (
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() => handleExportEnv(selectedEnv)}
                                                aria-label="Export environment"
                                            >
                                                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                            </Button>
                                        )}
                                        {canDeleteOrRenameEnv(selectedEnv) && (
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() => handleDelete(selectedEnv)}
                                                disabled={busyId === selectedEnv.id}
                                                aria-label="Delete environment"
                                                className="text-rose-600 hover:bg-rose-50 hover:border-rose-200"
                                            >
                                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                            </Button>
                                        )}
                                    </div>
                                </div>

                                {environmentVariables(selectedEnv).length === 0 ? (
                                    <p className="text-xs text-slate-500 py-6 text-center">
                                        No variables yet. Click Edit to add <code className="font-mono">baseUrl</code>, API keys, etc.
                                    </p>
                                ) : (
                                    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                                        {environmentVariables(selectedEnv).map((v) => (
                                            <div key={v.key} className="grid grid-cols-1 sm:grid-cols-[1fr_1.4fr] gap-2 p-2.5 text-xs items-center">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className={`font-mono font-semibold truncate ${v.enabled === false ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                                                        {v.key}
                                                    </span>
                                                    {v.secret && <Lock className="h-3 w-3 text-amber-600 shrink-0" aria-label="Secret" />}
                                                    {v.enabled === false && (
                                                        <span className="text-[11px] text-slate-400">(disabled)</span>
                                                    )}
                                                </div>
                                                <div className="font-mono text-slate-600 truncate">
                                                    {v.secret ? (v.hasValue ? '•••••••••• (encrypted)' : '(empty)') : v.value || '(empty)'}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                </div>
            )}

            {/* Create / Edit Environment Dialog */}
            <Dialog
                isOpen={dialogOpen}
                onClose={() => setDialogOpen(false)}
                title={editing ? `Edit Environment — ${editing.name}` : 'New Environment'}
                maxWidth="lg"
            >
                <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="block space-y-1">
                            <span className="text-xs font-medium text-slate-700">Name</span>
                            <input
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                disabled={Boolean(editing && !canDeleteOrRenameEnv(editing))}
                                placeholder="e.g. Local Dev, Staging, Prod"
                                className="ent-input w-full text-xs"
                            />
                        </label>
                        {!editing && (
                            <div className="space-y-1">
                                <span className="text-xs font-medium text-slate-700 block">Scope</span>
                                <CustomSelect
                                    searchable={false}
                                    value={scope}
                                    onChange={(val) => setScope(val as 'project' | 'personal')}
                                    ariaLabel="Environment scope"
                                    options={[
                                        ...(canCreateProjectEnv ? [{ label: 'Project (shared with team)', value: 'project' }] : []),
                                        ...(canCreatePersonalEnv ? [{ label: 'Personal (only visible to me)', value: 'personal' }] : []),
                                    ]}
                                />
                            </div>
                        )}
                        <label className="block space-y-1 sm:col-span-2">
                            <span className="text-xs font-medium text-slate-700">Description (optional)</span>
                            <input
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                disabled={Boolean(editing && !canDeleteOrRenameEnv(editing))}
                                placeholder="e.g. Points to local backend on port 5000"
                                className="ent-input w-full text-xs"
                            />
                        </label>
                    </div>

                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-slate-800">Variables</span>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setRows((prev) => [...prev, makeRow()])}
                            >
                                <Plus className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                                Add Variable
                            </Button>
                        </div>

                        <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                            {rows.map((row) => (
                                <div
                                    key={row.id}
                                    className="rounded-lg border border-slate-200 p-2.5 grid grid-cols-1 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.4fr)_auto] gap-2 items-center"
                                >
                                    <input
                                        type="checkbox"
                                        checked={row.enabled}
                                        onChange={(e) =>
                                            setRows((prev) =>
                                                prev.map((r) => (r.id === row.id ? { ...r, enabled: e.target.checked } : r))
                                            )
                                        }
                                        aria-label={`Enable ${row.key || 'variable'}`}
                                        className="h-4 w-4 rounded border-slate-300 text-primary-600"
                                    />
                                    <input
                                        value={row.key}
                                        onChange={(e) =>
                                            setRows((prev) =>
                                                prev.map((r) => (r.id === row.id ? { ...r, key: e.target.value } : r))
                                            )
                                        }
                                        placeholder="Variable key (e.g. baseUrl)"
                                        className="ent-input w-full text-xs font-mono"
                                    />
                                    <div className="relative flex items-center gap-1">
                                        <input
                                            type={row.secret && !row.revealed ? 'password' : 'text'}
                                            autoComplete="new-password"
                                            value={row.value}
                                            disabled={row.clearSecret}
                                            onChange={(e) =>
                                                setRows((prev) =>
                                                    prev.map((r) =>
                                                        r.id === row.id
                                                            ? { ...r, value: e.target.value, clearSecret: false }
                                                            : r
                                                    )
                                                )
                                            }
                                            placeholder={
                                                row.clearSecret
                                                    ? 'Will be cleared on save'
                                                    : row.hasStoredSecret
                                                    ? '•••••• (leave blank to keep)'
                                                    : 'Value'
                                            }
                                            className="ent-input w-full text-xs font-mono pr-8"
                                        />
                                        {row.secret && (
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setRows((prev) =>
                                                        prev.map((r) => (r.id === row.id ? { ...r, revealed: !r.revealed } : r))
                                                    )
                                                }
                                                aria-label={row.revealed ? 'Hide value' : 'Show value'}
                                                className="absolute right-2 text-slate-400 hover:text-slate-700"
                                            >
                                                {row.revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                            </button>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-1.5 justify-end">
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setRows((prev) =>
                                                    prev.map((r) => {
                                                        if (r.id !== row.id) return r;
                                                        if (r.secret && r.hasStoredSecret) {
                                                            toast.info('Secret cleared before switching to plain text for safety.');
                                                            return { ...r, secret: false, value: '', hasStoredSecret: false, clearSecret: true };
                                                        }
                                                        return { ...r, secret: !r.secret };
                                                    })
                                                )
                                            }
                                            title={row.secret ? 'Marked as secret (encrypted)' : 'Click to mark as secret'}
                                            aria-label={`Toggle secret for ${row.key || 'variable'}`}
                                            className={`rounded-md border px-2 py-1.5 text-[11px] font-medium flex items-center gap-1 ${
                                                row.secret
                                                    ? 'border-amber-200 bg-amber-50 text-amber-700'
                                                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                                            }`}
                                        >
                                            <Lock className="h-3 w-3" aria-hidden="true" />
                                            Secret
                                        </button>
                                        {row.hasStoredSecret && !row.clearSecret && (
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setRows((prev) =>
                                                        prev.map((r) => (r.id === row.id ? { ...r, clearSecret: true, value: '' } : r))
                                                    )
                                                }
                                                title="Clear stored secret"
                                                aria-label={`Clear secret for ${row.key}`}
                                                className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50"
                                            >
                                                <X className="h-3.5 w-3.5" aria-hidden="true" />
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                                            aria-label={`Remove ${row.key || 'variable'}`}
                                            className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50"
                                        >
                                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                        <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                            Cancel
                        </Button>
                        <Button type="button" onClick={handleSave} disabled={saving}>
                            {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Environment'}
                        </Button>
                    </div>
                </div>
            </Dialog>
        </div>
    );
}
