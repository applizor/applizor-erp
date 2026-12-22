'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Layers, LayoutTemplate, RefreshCw, Users } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { CustomSelect, SelectOption } from '@/components/ui/CustomSelect';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { Switch } from '@/components/ui/Switch';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import {
    BULK_GENERATE_MAX_ITEMS,
    BulkGenerateItemResult,
    BulkGenerateResponse,
    documentBulkApi
} from '@/lib/api/documents';

/** Minimal shapes the dialog needs from the page's already-loaded lists. */
export interface BulkGenerateTemplate {
    id: string;
    name: string;
    type?: string;
}

export interface BulkGenerateEmployee {
    id: string;
    firstName: string;
    lastName?: string;
    email?: string;
    employeeId?: string;
}

interface BulkGenerateDialogProps {
    isOpen: boolean;
    onClose: () => void;
    templates: BulkGenerateTemplate[];
    employees: BulkGenerateEmployee[];
}

const STATUS_META: Record<
    BulkGenerateItemResult['status'],
    { label: string; badge: string }
> = {
    succeeded: { label: 'Generated', badge: 'ent-badge-success' },
    skipped: { label: 'Skipped', badge: 'ent-badge-neutral' },
    not_found: { label: 'Not found', badge: 'ent-badge-warning' },
    failed: { label: 'Failed', badge: 'ent-badge-danger' }
};

function StatusBadge({ status }: { status: BulkGenerateItemResult['status'] }) {
    const meta = STATUS_META[status];
    return (
        <span className={`ent-badge inline-flex shrink-0 items-center gap-1 ${meta.badge}`}>
            <span className="h-1 w-1 rounded-full bg-current" aria-hidden="true" />
            {meta.label}
        </span>
    );
}

function SummaryTile({
    label,
    value,
    tone
}: {
    label: string;
    value: number;
    tone: 'success' | 'neutral' | 'warning' | 'danger';
}) {
    const toneClass =
        tone === 'success'
            ? 'text-emerald-700'
            : tone === 'warning'
              ? 'text-amber-700'
              : tone === 'danger'
                ? 'text-rose-700'
                : 'text-slate-700';
    return (
        <div className="rounded-md border border-slate-200 bg-white px-3 py-2">
            <p className="text-[9px] font-black uppercase tracking-widest text-slate-500">{label}</p>
            <p className={`mt-0.5 font-mono text-lg font-black tabular-nums ${toneClass}`}>{value}</p>
        </div>
    );
}

/**
 * D12-B5: bulk document generation from one template for many employees.
 * Contract: POST /documents/bulk-generate (max 25 employees per request).
 * The endpoint returns HTTP 200 with per-item results, so partial failures
 * keep the dialog open with the failed employee names and a retry that
 * resubmits only those ids.
 */
export function BulkGenerateDialog({ isOpen, onClose, templates, employees }: BulkGenerateDialogProps) {
    const { can } = usePermission();
    const toast = useToast();

    const [templateId, setTemplateId] = useState('');
    const [employeeIds, setEmployeeIds] = useState<string[]>([]);
    const [saveAsDraft, setSaveAsDraft] = useState(false);
    const [useLetterhead, setUseLetterhead] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [requestError, setRequestError] = useState<string | null>(null);
    const [response, setResponse] = useState<BulkGenerateResponse | null>(null);
    const summaryRef = useRef<HTMLDivElement>(null);

    // A stale batch summary must not survive closing the dialog.
    useEffect(() => {
        if (!isOpen) {
            setResponse(null);
            setRequestError(null);
            setSubmitting(false);
        }
    }, [isOpen]);

    // Announce the batch outcome and put keyboard focus on it after a submit.
    useEffect(() => {
        if (response) summaryRef.current?.focus();
    }, [response]);

    const employeeById = useMemo(() => new Map(employees.map(e => [e.id, e])), [employees]);

    const employeeOptions = useMemo(
        () =>
            employees.map(e => ({
                label: `${e.firstName} ${e.lastName || ''}`.trim() || e.email || e.id,
                value: e.id,
                description: [e.employeeId, e.email].filter(Boolean).join(' · ') || undefined
            })),
        [employees]
    );

    const templateOptions: SelectOption[] = useMemo(
        () => templates.map(t => ({ label: t.name, value: t.id, description: t.type })),
        [templates]
    );

    const selectedTemplate = templates.find(t => t.id === templateId);
    const overCap = employeeIds.length > BULK_GENERATE_MAX_ITEMS;
    const canSubmit =
        !!templateId && employeeIds.length >= 1 && !overCap && !submitting;

    const employeeName = (id: string) => {
        const employee = employeeById.get(id);
        return employee ? `${employee.firstName} ${employee.lastName || ''}`.trim() : id;
    };

    const setTemplate = (value: string) => {
        setTemplateId(value);
        setResponse(null);
        setRequestError(null);
    };

    const setEmployees = (value: string[]) => {
        setEmployeeIds(value);
        setResponse(null);
        setRequestError(null);
    };

    const runGenerate = async (ids: string[]) => {
        if (!templateId || ids.length === 0 || submitting) return;
        setSubmitting(true);
        setRequestError(null);
        try {
            const data = await documentBulkApi.generate({
                templateId,
                employeeIds: ids,
                saveAsDraft,
                useLetterhead
            });
            setResponse(data);
            const needingAttention = data.summary.failed + data.summary.notFound;
            if (needingAttention === 0) {
                toast.success(
                    `${data.summary.succeeded} document${data.summary.succeeded === 1 ? '' : 's'} generated`
                );
            } else {
                toast.warning(
                    `${data.summary.succeeded} generated · ${needingAttention} need attention`
                );
            }
        } catch (error: any) {
            const message =
                error?.response?.data?.error || 'Bulk generation failed. Please try again.';
            setRequestError(message);
            toast.error(message);
        } finally {
            setSubmitting(false);
        }
    };

    const handleSubmit = () => runGenerate(employeeIds);

    const handleClose = () => {
        if (submitting) return;
        onClose();
    };

    const problems = response?.results.filter(r => r.status !== 'succeeded') ?? [];
    const failedIds = response?.results.filter(r => r.status === 'failed').map(r => r.id) ?? [];
    const needingAttention = response ? response.summary.failed + response.summary.notFound : 0;

    const handleRetryFailed = () => {
        if (failedIds.length === 0 || submitting) return;
        setEmployeeIds(failedIds);
        runGenerate(failedIds);
    };

    if (!can('Document', 'create')) return null;

    return (
        <Dialog isOpen={isOpen} onClose={handleClose} title="Bulk Generate Documents" maxWidth="lg">
            <div className="space-y-5">
                <p className="text-[11px] font-medium leading-relaxed text-slate-500">
                    Generate one document per employee from a single template. Generated files are
                    saved to each employee&apos;s profile files.
                </p>

                {templates.length === 0 ? (
                    <EmptyState
                        icon={LayoutTemplate}
                        title="No templates available"
                        description="Create a template first, then generate documents for many employees at once."
                    />
                ) : employees.length === 0 ? (
                    <EmptyState
                        icon={Users}
                        title="No employees available"
                        description="Add employees to the directory before generating documents in bulk."
                    />
                ) : (
                    <div className="space-y-4">
                        {/* Template */}
                        <div>
                            <CustomSelect
                                label="Template *"
                                ariaLabel="Template"
                                options={templateOptions}
                                value={templateId}
                                onChange={setTemplate}
                                placeholder="Select a template"
                                disabled={submitting}
                                className="w-full"
                            />
                        </div>

                        {/* Employees */}
                        <div aria-live="polite">
                            <MultiSelect
                                label={`Employees * (${employeeIds.length}/${BULK_GENERATE_MAX_ITEMS} selected)`}
                                ariaLabel="Employees"
                                options={employeeOptions}
                                value={employeeIds}
                                onChange={setEmployees}
                                placeholder="Select one or more employees"
                                disabled={submitting}
                                error={
                                    overCap
                                        ? `Select at most ${BULK_GENERATE_MAX_ITEMS} employees per batch`
                                        : undefined
                                }
                            />
                        </div>

                        {/* Toggles */}
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <div className="flex items-center justify-between gap-3 rounded-md border border-slate-200 px-3 py-2">
                                <span className="text-[10px] font-black uppercase tracking-wider text-slate-600">
                                    Save as draft
                                </span>
                                <Switch
                                    checked={saveAsDraft}
                                    onCheckedChange={(value) => {
                                        setSaveAsDraft(value);
                                        setResponse(null);
                                    }}
                                    disabled={submitting}
                                    size="sm"
                                    ariaLabel="Save as draft"
                                />
                            </div>
                            <div className="flex items-center justify-between gap-3 rounded-md border border-slate-200 px-3 py-2">
                                <span className="text-[10px] font-black uppercase tracking-wider text-slate-600">
                                    Use letterhead
                                </span>
                                <Switch
                                    checked={useLetterhead}
                                    onCheckedChange={(value) => {
                                        setUseLetterhead(value);
                                        setResponse(null);
                                    }}
                                    disabled={submitting}
                                    size="sm"
                                    ariaLabel="Use letterhead"
                                />
                            </div>
                        </div>

                        {/* Preflight count */}
                        <div className="rounded-md border border-primary-100 bg-primary-50/50 p-3">
                            <p className="text-[10px] font-black uppercase tracking-widest text-primary-900">
                                Batch preflight
                            </p>
                            <p className="mt-1 text-[11px] font-bold text-primary-700">
                                {templateId && employeeIds.length > 0
                                    ? `Will generate ${employeeIds.length} document${employeeIds.length === 1 ? '' : 's'} from "${selectedTemplate?.name}"${saveAsDraft ? ' as drafts' : ''}.`
                                    : 'Select a template and at least one employee to see the batch count.'}
                            </p>
                        </div>
                    </div>
                )}

                {/* Request-level error (validation/permission/template) with retry */}
                {requestError && (
                    <ErrorState
                        title="Bulk generation failed"
                        message={requestError}
                        onRetry={canSubmit ? handleSubmit : undefined}
                        className="px-4 py-6"
                    />
                )}

                {/* Per-item result summary (partial failures never close the dialog) */}
                {response && (
                    <div
                        ref={summaryRef}
                        tabIndex={-1}
                        role="status"
                        className="space-y-3 focus:outline-none"
                    >
                        <div className="flex flex-wrap items-center gap-2">
                            {needingAttention === 0 ? (
                                <CheckCircle2 size={16} className="text-emerald-600" aria-hidden="true" />
                            ) : (
                                <AlertTriangle size={16} className="text-amber-600" aria-hidden="true" />
                            )}
                            <h4 className="text-[10px] font-black uppercase tracking-widest text-slate-700">
                                {needingAttention === 0
                                    ? `All ${response.summary.requested} documents generated`
                                    : `${response.summary.succeeded} of ${response.summary.requested} documents generated`}
                            </h4>
                        </div>

                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            <SummaryTile label="Generated" value={response.summary.succeeded} tone="success" />
                            <SummaryTile label="Skipped" value={response.summary.skipped} tone="neutral" />
                            <SummaryTile label="Not found" value={response.summary.notFound} tone="warning" />
                            <SummaryTile label="Failed" value={response.summary.failed} tone="danger" />
                        </div>

                        {problems.length > 0 && (
                            <ul
                                aria-label="Employees that need attention"
                                className="max-h-40 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200 bg-white"
                            >
                                {problems.map(result => (
                                    <li
                                        key={result.id}
                                        className="flex items-start justify-between gap-2 px-3 py-2"
                                    >
                                        <div className="min-w-0">
                                            <p className="truncate text-[11px] font-bold text-slate-700">
                                                {employeeName(result.id)}
                                            </p>
                                            <p className="text-[10px] font-medium text-slate-500">
                                                {result.error ||
                                                    result.reason ||
                                                    (result.status === 'not_found'
                                                        ? 'Employee not found'
                                                        : result.status === 'skipped'
                                                          ? 'Skipped'
                                                          : 'Document generation failed')}
                                            </p>
                                        </div>
                                        <StatusBadge status={result.status} />
                                    </li>
                                ))}
                            </ul>
                        )}

                        {failedIds.length > 0 && (
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={handleRetryFailed}
                                disabled={submitting}
                            >
                                <RefreshCw size={12} className="mr-1.5" aria-hidden="true" />
                                Retry failed ({failedIds.length})
                            </Button>
                        )}
                    </div>
                )}

                {/* Footer */}
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-4">
                    <Button
                        type="button"
                        variant="outline"
                        onClick={handleClose}
                        disabled={submitting}
                    >
                        Close
                    </Button>
                    <Button
                        type="button"
                        onClick={handleSubmit}
                        disabled={!canSubmit}
                        isLoading={submitting}
                    >
                        <Layers size={13} className="mr-1.5" aria-hidden="true" />
                        Generate
                    </Button>
                </div>
            </div>
        </Dialog>
    );
}
