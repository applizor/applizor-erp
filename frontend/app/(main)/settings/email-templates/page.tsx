'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Mail, Pencil, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect, SelectOption } from '@/components/ui/CustomSelect';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import {
    MobileCardList,
    MobileCard,
    MobileCardHeader,
    MobileCardFields,
    MobileCardField,
    MobileCardActions,
    MobileCardSkeleton,
} from '@/components/ui/MobileCardList';
import AccessDenied from '@/components/AccessDenied';
import { usePermission } from '@/hooks/usePermission';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';
import {
    emailTemplateApi,
    EmailTemplate,
    EmailTemplatePagination,
    EmailTemplateTypeMeta,
} from '@/lib/api/email-templates';
import { formatDate } from '@/lib/format';

const LIST_PATH = '/settings/email-templates';
const DEFAULT_LIMIT = 25;

const STATUS_OPTIONS: SelectOption[] = [
    { label: 'All statuses', value: '' },
    { label: 'Active', value: 'true' },
    { label: 'Inactive', value: 'false' },
];

/** Status badge = token background + dot + text label (never color-only). */
type TemplateStatusKind = 'active' | 'inactive' | 'reserved' | 'legacy';

const STATUS_STYLES: Record<TemplateStatusKind, { label: string; badge: string; dot: string }> = {
    active: { label: 'Active', badge: 'ent-badge-success', dot: 'bg-emerald-500' },
    inactive: { label: 'Inactive', badge: 'ent-badge-neutral', dot: 'bg-slate-400' },
    reserved: { label: 'Not wired', badge: 'ent-badge-info', dot: 'bg-sky-500' },
    legacy: { label: 'Legacy', badge: 'ent-badge-warning', dot: 'bg-amber-500' },
};

function getStatusKind(
    template: EmailTemplate,
    meta: EmailTemplateTypeMeta | undefined,
    registryLoaded: boolean
): TemplateStatusKind {
    if (meta) {
        if (meta.status === 'reserved') return 'reserved';
        return template.isActive ? 'active' : 'inactive';
    }
    // Registry request failed or has not returned yet: do not mislabel a known
    // type as legacy just because /types is unavailable.
    if (!registryLoaded) return template.isActive ? 'active' : 'inactive';
    return 'legacy';
}

function TemplateStatusBadge({ kind }: { kind: TemplateStatusKind }) {
    const style = STATUS_STYLES[kind];
    return (
        <span className={`ent-badge inline-flex items-center gap-1.5 ${style.badge}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} aria-hidden="true" />
            {style.label}
        </span>
    );
}

function DuplicateTypeBadge() {
    return (
        <span
            className="ent-badge ent-badge-warning inline-flex items-center gap-1"
            title="Another template with the same type exists. Senders use the newest active one; delete extras."
        >
            <AlertTriangle size={9} aria-hidden="true" />
            Duplicate type
        </span>
    );
}

/** Pull the server's `{ error }` message out of an axios-shaped failure without importing axios. */
function getApiError(err: unknown, fallback: string): string {
    if (typeof err === 'object' && err !== null && 'response' in err) {
        const response = (err as { response?: { data?: { error?: unknown } } }).response;
        const message = response?.data?.error;
        if (typeof message === 'string' && message) return message;
    }
    return fallback;
}

export default function EmailTemplatesPage() {
    const { can } = usePermission();
    const canRead = can('Company', 'read');
    const canUpdate = can('Company', 'update');
    const { confirm } = useConfirm();
    const toast = useToast();

    const [templates, setTemplates] = useState<EmailTemplate[]>([]);
    const [types, setTypes] = useState<EmailTemplateTypeMeta[]>([]);
    const [typesLoaded, setTypesLoaded] = useState(false);
    const [pagination, setPagination] = useState<EmailTemplatePagination>({
        page: 1,
        limit: DEFAULT_LIMIT,
        total: 0,
        totalPages: 1,
    });
    const [page, setPage] = useState(1);
    const [limit, setLimit] = useState(DEFAULT_LIMIT);
    const [search, setSearch] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [typeFilter, setTypeFilter] = useState('');
    const [statusFilter, setStatusFilter] = useState<'' | 'true' | 'false'>('');
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState('');
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [installingPresets, setInstallingPresets] = useState(false);

    // Guards against out-of-order responses when filters change quickly.
    const requestIdRef = useRef(0);

    // 300 ms search debounce: typing must not spam the API.
    useEffect(() => {
        const timeoutId = setTimeout(() => setDebouncedSearch(search), 300);
        return () => clearTimeout(timeoutId);
    }, [search]);

    const load = useCallback(async () => {
        const requestId = ++requestIdRef.current;
        setIsLoading(true);
        setError('');
        try {
            const data = await emailTemplateApi.list({
                page,
                limit,
                search: debouncedSearch.trim() || undefined,
                type: typeFilter || undefined,
                isActive: statusFilter || undefined,
            });
            if (requestId !== requestIdRef.current) return;
            setTemplates(data.templates);
            setPagination(data.pagination);
        } catch (err) {
            if (requestId !== requestIdRef.current) return;
            setTemplates([]);
            setError(getApiError(err, 'Failed to load email templates'));
        } finally {
            if (requestId === requestIdRef.current) setIsLoading(false);
        }
    }, [page, limit, debouncedSearch, typeFilter, statusFilter]);

    useEffect(() => {
        if (!canRead) return;
        load();
    }, [canRead, load]);

    useEffect(() => {
        if (!canRead) return;
        let cancelled = false;
        emailTemplateApi
            .types()
            .then((list) => {
                if (cancelled) return;
                setTypes(list);
                setTypesLoaded(true);
            })
            .catch(() => {
                // The registry is metadata only: the list still renders without it.
                if (!cancelled) setTypes([]);
            });
        return () => {
            cancelled = true;
        };
    }, [canRead]);

    const metaByKey = useMemo(() => {
        const map = new Map<string, EmailTemplateTypeMeta>();
        types.forEach((meta) => map.set(meta.key, meta));
        return map;
    }, [types]);

    const typeOptions = useMemo<SelectOption[]>(
        () => [{ label: 'All types', value: '' }, ...types.map((meta) => ({ label: meta.label, value: meta.key }))],
        [types]
    );

    const hasFilters = Boolean(search || typeFilter || statusFilter);

    const clearFilters = () => {
        setSearch('');
        setTypeFilter('');
        setStatusFilter('');
        setPage(1);
    };

    const handleInstallPresets = async () => {
        const hasExisting = templates.length > 0;
        const ok = await confirm({
            title: hasExisting ? 'Refresh & install email presets' : 'Install default email presets',
            message: hasExisting
                ? 'This will update your active company email templates with the redesigned responsive HTML presets and add any missing types.'
                : 'This will create all default responsive email templates for Finance, Sales, Legal, and Recruitment.',
            type: hasExisting ? 'warning' : 'info',
            confirmText: hasExisting ? 'Refresh Presets' : 'Install Presets',
        });
        if (!ok) return;
        setInstallingPresets(true);
        try {
            const res = await emailTemplateApi.installPresets(hasExisting);
            toast.success(
                `Presets synced (${res.created} created, ${res.updated} updated)`
            );
            await load();
        } catch (err) {
            toast.error(getApiError(err, 'Failed to install presets'));
        } finally {
            setInstallingPresets(false);
        }
    };

    const handleDelete = async (template: EmailTemplate) => {
        const ok = await confirm({
            title: 'Delete email template',
            message: `Delete "${template.name}"? Senders fall back to their hardcoded email until a template is re-created.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!ok) return;
        setDeletingId(template.id);
        try {
            await emailTemplateApi.remove(template.id);
            toast.success('Template deleted');
            if (templates.length === 1 && page > 1) {
                setPage((current) => current - 1);
            } else {
                load();
            }
        } catch (err) {
            toast.error(getApiError(err, 'Failed to delete template'));
        } finally {
            setDeletingId(null);
        }
    };

    if (!canRead) return <AccessDenied />;

    return (
        <div className="space-y-4">
            <PageHeader
                title="Email Templates"
                subtitle="Manage the emails sent for invoices, quotations, contracts and recruitment"
                icon={Mail}
                actions={
                    canUpdate ? (
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={() => void handleInstallPresets()}
                                disabled={installingPresets}
                                className="ent-button-secondary inline-flex items-center gap-2"
                            >
                                <Sparkles size={14} aria-hidden="true" />
                                {installingPresets ? 'Syncing…' : 'Install / Refresh Presets'}
                            </button>
                            <Link href={`${LIST_PATH}/new`} className="ent-button-primary inline-flex items-center gap-2">
                                <Plus size={14} aria-hidden="true" />
                                New Template
                            </Link>
                        </div>
                    ) : undefined
                }
            />

            <div className="ent-card flex flex-col gap-3 p-3 lg:flex-row lg:items-center">
                <div className="relative lg:w-72">
                    <label htmlFor="email-template-search" className="sr-only">
                        Search email templates
                    </label>
                    <Search
                        size={14}
                        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                        aria-hidden="true"
                    />
                    <input
                        id="email-template-search"
                        type="search"
                        className="ent-input pl-9"
                        placeholder="Search name, subject or type…"
                        value={search}
                        onChange={(event) => {
                            setSearch(event.target.value);
                            setPage(1);
                        }}
                    />
                </div>
                <div className="lg:w-56">
                    <CustomSelect
                        options={typeOptions}
                        value={typeFilter}
                        onChange={(value) => {
                            setTypeFilter(value);
                            setPage(1);
                        }}
                        className="w-full"
                        ariaLabel="Filter by type"
                    />
                </div>
                <div className="lg:w-44">
                    <CustomSelect
                        options={STATUS_OPTIONS}
                        value={statusFilter}
                        onChange={(value) => {
                            setStatusFilter(value as '' | 'true' | 'false');
                            setPage(1);
                        }}
                        className="w-full"
                        ariaLabel="Filter by status"
                    />
                </div>
                {hasFilters && (
                    <button
                        type="button"
                        onClick={clearFilters}
                        className="inline-flex items-center gap-1 self-start rounded px-2 py-1 text-[11.5px] font-medium text-slate-500 transition-colors hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 lg:self-auto"
                    >
                        <X size={12} aria-hidden="true" />
                        Clear
                    </button>
                )}
            </div>

            {error ? (
                <ErrorState title="Unable to load email templates" message={error} onRetry={load} />
            ) : isLoading ? (
                <>
                    <div
                        className="ent-card hidden overflow-hidden md:block"
                        role="status"
                        aria-label="Loading email templates"
                    >
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th>Name</th>
                                    <th>Subject</th>
                                    <th>Type</th>
                                    <th>Status</th>
                                    <th>Updated</th>
                                    <th className="text-center">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                <TableRowSkeleton columns={6} rows={4} />
                            </tbody>
                        </table>
                    </div>
                    <MobileCardSkeleton label="Loading email templates" rows={4} />
                </>
            ) : templates.length === 0 ? (
                <EmptyState
                    icon={Mail}
                    title="No email templates"
                    description={
                        hasFilters
                            ? 'No email templates match the current filters.'
                            : 'Default templates are auto-created on server start. You can also create one manually.'
                    }
                    action={
                        canUpdate ? (
                            <Link href={`${LIST_PATH}/new`} className="ent-button-primary inline-flex items-center gap-2">
                                <Plus size={14} aria-hidden="true" />
                                New Template
                            </Link>
                        ) : undefined
                    }
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container hidden md:block">
                        <table className="ent-table">
                            <caption className="sr-only">Email templates</caption>
                            <thead>
                                <tr>
                                    <th>Name</th>
                                    <th>Subject</th>
                                    <th>Type</th>
                                    <th>Status</th>
                                    <th>Updated</th>
                                    <th className="text-center">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {templates.map((template) => {
                                    const meta = metaByKey.get(template.type);
                                    const statusKind = getStatusKind(template, meta, typesLoaded);
                                    return (
                                        <tr key={template.id}>
                                            <td className="max-w-[220px]">
                                                <Link
                                                    href={`${LIST_PATH}/${template.id}`}
                                                    className="block truncate font-bold text-slate-900 hover:text-primary-600"
                                                >
                                                    {template.name}
                                                </Link>
                                                <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
                                                    <span className="truncate text-[9px] font-medium text-slate-400">
                                                        {meta?.label ?? template.type}
                                                    </span>
                                                    {template.duplicateType && <DuplicateTypeBadge />}
                                                </div>
                                            </td>
                                            <td className="max-w-[280px]">
                                                <div className="truncate font-medium text-slate-600" title={template.subject}>
                                                    {template.subject || '—'}
                                                </div>
                                            </td>
                                            <td className="whitespace-nowrap">
                                                <span
                                                    className="font-mono text-[10px] font-bold text-slate-500"
                                                    title={meta?.label}
                                                >
                                                    {template.type}
                                                </span>
                                            </td>
                                            <td>
                                                <TemplateStatusBadge kind={statusKind} />
                                            </td>
                                            <td className="whitespace-nowrap text-slate-500">
                                                {formatDate(template.updatedAt)}
                                            </td>
                                            <td className="text-center">
                                                <div className="flex items-center justify-center gap-1">
                                                    <Link
                                                        href={`${LIST_PATH}/${template.id}`}
                                                        className="inline-flex rounded-md p-1.5 text-slate-400 transition-colors hover:bg-amber-50 hover:text-amber-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                                                        aria-label={`Edit ${template.name}`}
                                                    >
                                                        <Pencil size={14} aria-hidden="true" />
                                                    </Link>
                                                    {canUpdate && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDelete(template)}
                                                            disabled={deletingId === template.id}
                                                            className="inline-flex rounded-md p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                                                            aria-label={`Delete ${template.name}`}
                                                        >
                                                            <Trash2 size={14} aria-hidden="true" />
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile card layout (< md): same data, gates and aria-labels as the table */}
                    <MobileCardList label="Email templates">
                        {templates.map((template) => {
                            const meta = metaByKey.get(template.type);
                            const statusKind = getStatusKind(template, meta, typesLoaded);
                            return (
                                <MobileCard key={template.id}>
                                    <MobileCardHeader
                                        primary={
                                            <Link
                                                href={`${LIST_PATH}/${template.id}`}
                                                className="hover:text-primary-600"
                                            >
                                                {template.name}
                                            </Link>
                                        }
                                        secondary={meta?.label ?? template.type}
                                        right={<TemplateStatusBadge kind={statusKind} />}
                                    />
                                    {template.duplicateType && (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <DuplicateTypeBadge />
                                        </div>
                                    )}
                                    <MobileCardFields>
                                        <MobileCardField
                                            label="Subject"
                                            value={template.subject || '—'}
                                            className="col-span-2"
                                        />
                                        <MobileCardField label="Type" value={template.type} mono />
                                        <MobileCardField label="Updated" value={formatDate(template.updatedAt)} />
                                    </MobileCardFields>
                                    <MobileCardActions>
                                        <Link
                                            href={`${LIST_PATH}/${template.id}`}
                                            className="rounded-md border border-amber-200 px-2.5 py-1.5 text-[11.5px] font-medium text-amber-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                                            aria-label={`Edit ${template.name}`}
                                        >
                                            Edit
                                        </Link>
                                        {canUpdate && (
                                            <button
                                                type="button"
                                                onClick={() => handleDelete(template)}
                                                disabled={deletingId === template.id}
                                                className="rounded-md border border-rose-200 px-2.5 py-1.5 text-[11.5px] font-medium text-rose-600 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                                                aria-label={`Delete ${template.name}`}
                                            >
                                                Delete
                                            </button>
                                        )}
                                    </MobileCardActions>
                                </MobileCard>
                            );
                        })}
                    </MobileCardList>

                    <Pagination
                        page={page}
                        pageSize={limit}
                        total={pagination.total}
                        onPageChange={setPage}
                        onPageSizeChange={(size) => {
                            setLimit(size);
                            setPage(1);
                        }}
                        disabled={isLoading}
                    />
                </div>
            )}
        </div>
    );
}
