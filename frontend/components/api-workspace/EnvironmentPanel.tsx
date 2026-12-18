'use client';

/**
 * Compact environment manager used by the client portal API page.
 *
 * The portal has no spaces/files UI of its own, so this panel keeps the
 * environment surface small: pick an environment, inspect its (server-masked)
 * variables, and create/edit/activate/delete through a dialog. The data adapter
 * decides which routes are called; `canEdit` / `canManage` are UI affordances
 * only (the server re-checks ACL on every mutation).
 */
import { useCallback, useEffect, useState } from 'react';
import { Lock, Pencil, Plus, Power, RefreshCw, Trash2, Variable } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Select } from '@/components/ui/Select';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';
import {
    apiErrorMessage,
    environmentVariables,
    isMaskedSecret,
    type ApiEnvironmentRecord,
    type ApiEnvironmentVariable,
} from '@/lib/api/api-workspace';

export interface EnvironmentPanelApi {
    list: () => Promise<ApiEnvironmentRecord[]>;
    create: (input: { name: string; variables: ApiEnvironmentVariable[] }) => Promise<ApiEnvironmentRecord>;
    update: (envId: string, input: { name?: string; variables?: ApiEnvironmentVariable[] }) => Promise<ApiEnvironmentRecord>;
    activate: (envId: string) => Promise<unknown>;
    remove: (envId: string) => Promise<void>;
}

export interface EnvironmentPanelProps {
    api: EnvironmentPanelApi;
    /** edit+: create/update/activate */
    canEdit: boolean;
    /** manage: delete */
    canManage: boolean;
}

interface EnvFormRow {
    id: string;
    key: string;
    value: string;
    secret: boolean;
}

/** Backend validateEnvVariables pattern (letters, digits, underscore; no leading digit). */
const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

let envRowSeq = 0;
const nextEnvRowId = () => {
    envRowSeq += 1;
    return `portal-env-${Date.now().toString(36)}-${envRowSeq}`;
};

export function EnvironmentPanel({ api, canEdit, canManage }: EnvironmentPanelProps) {
    const toast = useToast();
    const { confirm } = useConfirm();

    const [environments, setEnvironments] = useState<ApiEnvironmentRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [version, setVersion] = useState(0);
    const [selectedId, setSelectedId] = useState('');

    const [dialogOpen, setDialogOpen] = useState(false);
    const [dialogMode, setDialogMode] = useState<'create' | 'edit'>('create');
    const [formName, setFormName] = useState('');
    const [formRows, setFormRows] = useState<EnvFormRow[]>([]);
    const [formError, setFormError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [busyAction, setBusyAction] = useState<'activate' | 'delete' | null>(null);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError(null);
        api
            .list()
            .then((list) => {
                if (cancelled) return;
                const rows = Array.isArray(list) ? list : [];
                setEnvironments(rows);
                setSelectedId((previous) => {
                    if (previous && rows.some((row) => row.id === previous)) return previous;
                    return rows.find((row) => row.isActive)?.id ?? rows[0]?.id ?? '';
                });
            })
            .catch((loadError) => {
                if (cancelled) return;
                setEnvironments([]);
                setError(apiErrorMessage(loadError, 'Failed to load environments'));
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [api, version]);

    const selected = environments.find((environment) => environment.id === selectedId) ?? null;
    const variables = environmentVariables(selected);

    const openCreate = () => {
        setDialogMode('create');
        setFormName('');
        setFormRows([{ id: nextEnvRowId(), key: '', value: '', secret: false }]);
        setFormError(null);
        setDialogOpen(true);
    };

    const openEdit = () => {
        if (!selected) return;
        setDialogMode('edit');
        setFormName(selected.name);
        setFormRows(
            variables.map((variable) => ({
                id: nextEnvRowId(),
                key: variable.key,
                value: variable.value,
                secret: Boolean(variable.secret),
            }))
        );
        setFormError(null);
        setDialogOpen(true);
    };

    const updateRow = (id: string, patch: Partial<Omit<EnvFormRow, 'id'>>) => {
        setFormRows((rows) =>
            rows.map((row) => {
                if (row.id !== id) return row;
                const next = { ...row, ...patch };
                // Never persist the mask sentinel as a literal when secrecy is turned off.
                if (patch.secret === false && isMaskedSecret(next.value)) next.value = '';
                return next;
            })
        );
        setFormError(null);
    };

    const handleSave = async () => {
        const name = formName.trim();
        if (!name) {
            setFormError('Environment name is required');
            return;
        }
        const payload: ApiEnvironmentVariable[] = formRows.map((row) => ({
            key: row.key.trim(),
            value: row.value,
            secret: row.secret,
        }));
        if (payload.some((variable) => !variable.key)) {
            setFormError('Every variable needs a key');
            return;
        }
        if (payload.some((variable) => !ENV_KEY_PATTERN.test(variable.key))) {
            setFormError('Keys may only contain letters, digits and underscores, and cannot start with a digit');
            return;
        }
        const keys = payload.map((variable) => variable.key);
        if (new Set(keys).size !== keys.length) {
            setFormError('Variable keys must be unique');
            return;
        }

        setSaving(true);
        setFormError(null);
        try {
            const saved =
                dialogMode === 'create'
                    ? await api.create({ name, variables: payload })
                    : selected
                    ? await api.update(selected.id, { name, variables: payload })
                    : null;
            if (!saved) return;
            setSelectedId(saved.id);
            setEnvironments((previous) => [
                ...previous.filter((environment) => environment.id !== saved.id),
                saved,
            ]);
            setVersion((value) => value + 1);
            setDialogOpen(false);
            toast.success(dialogMode === 'create' ? 'Environment created' : 'Environment saved');
        } catch (saveError) {
            setFormError(apiErrorMessage(saveError, 'Failed to save environment'));
        } finally {
            setSaving(false);
        }
    };

    const handleActivate = async () => {
        if (!selected || busyAction) return;
        setBusyAction('activate');
        try {
            await api.activate(selected.id);
            setEnvironments((previous) =>
                previous.map((environment) => ({
                    ...environment,
                    isActive: environment.id === selected.id,
                }))
            );
            toast.success(`${selected.name} is now the active environment`);
        } catch (activateError) {
            toast.error(apiErrorMessage(activateError, 'Failed to activate environment'));
        } finally {
            setBusyAction(null);
        }
    };

    const handleDelete = async () => {
        if (!selected || busyAction) return;
        const approved = await confirm({
            title: 'Delete environment',
            message: `Delete "${selected.name}"? Its variables (including secrets) are removed permanently.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!approved) return;
        setBusyAction('delete');
        try {
            await api.remove(selected.id);
            setSelectedId('');
            setVersion((value) => value + 1);
            toast.success('Environment deleted');
        } catch (deleteError) {
            toast.error(apiErrorMessage(deleteError, 'Failed to delete environment'));
        } finally {
            setBusyAction(null);
        }
    };

    return (
        <section className="ent-card p-4 md:p-5" aria-label="API environments">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-slate-500">
                    <Variable size={12} aria-hidden="true" /> Environments
                </h3>
                <div className="flex items-center gap-1.5">
                    <button
                        type="button"
                        onClick={() => setVersion((value) => value + 1)}
                        aria-label="Reload environments"
                        title="Reload environments"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                    >
                        <RefreshCw size={13} aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        onClick={openCreate}
                        disabled={!canEdit}
                        title={canEdit ? 'New environment' : 'Edit access is required to create environments'}
                        className="ent-button-secondary inline-flex items-center gap-1 !px-2.5 !py-1.5 text-[9px] font-black uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {canEdit ? <Plus size={11} aria-hidden="true" /> : <Lock size={11} aria-hidden="true" />} New
                    </button>
                </div>
            </div>

            {loading ? (
                <div className="space-y-1.5" role="status" aria-label="Loading environments">
                    {[0, 1].map((row) => (
                        <div key={row} className="h-8 w-full shimmer rounded" aria-hidden="true" />
                    ))}
                </div>
            ) : error ? (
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
            ) : environments.length === 0 ? (
                <p className="rounded-md border border-dashed border-slate-200 px-3 py-4 text-xs font-medium text-slate-400">
                    No environments yet.{canEdit ? ' Create one to store variables like baseUrl.' : ''}
                </p>
            ) : (
                <div className="space-y-3">
                    <div>
                        <label htmlFor="portal-api-env" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                            Environment
                        </label>
                        <Select
                            id="portal-api-env"
                            value={selectedId}
                            onChange={(event) => setSelectedId(event.target.value)}
                            className="h-9 text-xs font-bold"
                        >
                            {environments.map((environment) => (
                                <option key={environment.id} value={environment.id}>
                                    {environment.name}
                                    {environment.isActive ? ' (active)' : ''}
                                </option>
                            ))}
                        </Select>
                    </div>

                    {selected && (
                        <>
                            {variables.length === 0 ? (
                                <p className="text-xs font-medium text-slate-400">This environment has no variables.</p>
                            ) : (
                                <div className="ent-table-container max-h-[220px] overflow-auto">
                                    <table className="ent-table w-full text-xs">
                                        <caption className="sr-only">Variables of {selected.name}</caption>
                                        <thead>
                                            <tr>
                                                <th scope="col" className="text-left">Key</th>
                                                <th scope="col" className="text-left">Value</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {variables.map((variable, index) => (
                                                <tr key={`${variable.key}-${index}`}>
                                                    <td className="font-mono font-bold text-slate-700">{variable.key}</td>
                                                    <td className="font-mono text-slate-600">
                                                        {variable.secret ? (
                                                            <span className="inline-flex items-center gap-1 text-slate-400">
                                                                <Lock size={11} aria-hidden="true" /> ••••••••
                                                            </span>
                                                        ) : (
                                                            variable.value
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                            <p className="inline-flex items-center gap-1.5 text-[9px] font-black uppercase tracking-wider text-slate-400">
                                <span
                                    className={`h-1.5 w-1.5 rounded-full ${selected.isActive ? 'bg-emerald-500' : 'bg-slate-300'}`}
                                    aria-hidden="true"
                                />
                                {selected.isActive ? 'Active environment' : 'Not active'} · secret values are masked by the server
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
                                <button
                                    type="button"
                                    onClick={openEdit}
                                    disabled={!canEdit}
                                    title={canEdit ? 'Edit environment' : 'Edit access is required'}
                                    className="ent-button-secondary inline-flex items-center gap-1 !px-2.5 !py-1.5 text-[9px] font-black uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    <Pencil size={11} aria-hidden="true" /> Edit
                                </button>
                                {!selected.isActive && (
                                    <button
                                        type="button"
                                        onClick={handleActivate}
                                        disabled={!canEdit || busyAction !== null}
                                        title={canEdit ? 'Make active' : 'Edit access is required'}
                                        className="ent-button-secondary inline-flex items-center gap-1 !px-2.5 !py-1.5 text-[9px] font-black uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                        {busyAction === 'activate' ? <LoadingSpinner size="sm" /> : <Power size={11} aria-hidden="true" />}
                                        Activate
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={handleDelete}
                                    disabled={!canManage || busyAction !== null}
                                    title={canManage ? 'Delete environment' : 'Manage access is required to delete'}
                                    className="ent-button-danger inline-flex items-center gap-1 !px-2.5 !py-1.5 text-[9px] font-black uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    {busyAction === 'delete' ? <LoadingSpinner size="sm" /> : <Trash2 size={11} aria-hidden="true" />}
                                    Delete
                                </button>
                            </div>
                        </>
                    )}
                </div>
            )}

            <Dialog
                isOpen={dialogOpen}
                onClose={() => setDialogOpen(false)}
                title={dialogMode === 'create' ? 'New environment' : `Edit ${selected?.name ?? 'environment'}`}
                maxWidth="lg"
            >
                <div className="space-y-3">
                    <div>
                        <label htmlFor="portal-env-name" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                            Environment name <span className="text-rose-500" aria-hidden="true">*</span>
                        </label>
                        <input
                            id="portal-env-name"
                            type="text"
                            value={formName}
                            autoFocus
                            onChange={(event) => {
                                setFormName(event.target.value);
                                setFormError(null);
                            }}
                            aria-invalid={formError?.toLowerCase().includes('name') ? true : undefined}
                            aria-describedby={formError ? 'portal-env-form-error' : undefined}
                            className="ent-input h-9 w-full text-sm"
                        />
                    </div>

                    <div>
                        <div className="mb-1 grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto_auto] items-center gap-2 px-1 text-[9px] font-black uppercase tracking-widest text-slate-400">
                            <span>Key</span>
                            <span>Value</span>
                            <span>Secret</span>
                            <span className="w-8" aria-hidden="true" />
                        </div>
                        <div className="space-y-1.5">
                            {formRows.map((row, index) => (
                                <div key={row.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto_auto] items-center gap-2">
                                    <input
                                        type="text"
                                        value={row.key}
                                        onChange={(event) => updateRow(row.id, { key: event.target.value })}
                                        aria-label={`Variable key, row ${index + 1}`}
                                        placeholder="baseUrl"
                                        className="ent-input h-9 min-w-0 font-mono text-xs"
                                    />
                                    <input
                                        type="text"
                                        value={row.value}
                                        autoComplete="off"
                                        onChange={(event) => updateRow(row.id, { value: event.target.value })}
                                        aria-label={`Variable value, row ${index + 1}`}
                                        placeholder={row.secret ? 'secret value (masked stays hidden)' : 'https://api.example.com'}
                                        className="ent-input h-9 min-w-0 font-mono text-xs"
                                    />
                                    <label className="inline-flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-slate-500">
                                        <input
                                            type="checkbox"
                                            checked={row.secret}
                                            onChange={(event) => updateRow(row.id, { secret: event.target.checked })}
                                            aria-label={`Mark variable ${index + 1} as secret`}
                                            className="h-3.5 w-3.5 rounded border-slate-300 text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                                        />
                                        Secret
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() => setFormRows((rows) => rows.filter((candidate) => candidate.id !== row.id))}
                                        aria-label={`Remove variable row ${index + 1}`}
                                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                                    >
                                        <Trash2 size={13} aria-hidden="true" />
                                    </button>
                                </div>
                            ))}
                        </div>
                        <button
                            type="button"
                            onClick={() => setFormRows((rows) => [...rows, { id: nextEnvRowId(), key: '', value: '', secret: false }])}
                            className="mt-2 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1.5 text-[10px] font-black uppercase tracking-wider text-primary-600 transition-colors hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                        >
                            <Plus size={12} aria-hidden="true" /> Add variable
                        </button>
                    </div>

                    {formError && (
                        <p id="portal-env-form-error" className="text-xs font-medium text-rose-600" role="alert">
                            {formError}
                        </p>
                    )}

                    <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                            type="button"
                            onClick={() => setDialogOpen(false)}
                            disabled={saving}
                            className="ent-button-secondary !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:opacity-60"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={saving}
                            className="ent-button-primary inline-flex items-center gap-1.5 !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-60"
                        >
                            {saving ? <LoadingSpinner size="sm" /> : null}
                            {dialogMode === 'create' ? 'Create' : 'Save'}
                        </button>
                    </div>
                </div>
            </Dialog>
        </section>
    );
}
