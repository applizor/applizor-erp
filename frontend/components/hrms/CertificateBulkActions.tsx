'use client';

import { useRef, useState } from 'react';
import { CheckCircle2, FileText, Mail, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { PermissionGuard } from '@/components/PermissionGuard';
import { useConfirm } from '@/context/ConfirmationContext';
import { useToast } from '@/hooks/useToast';
import {
    certificateApi,
    Certificate,
    CertificateBulkAction,
    CertificateBulkItemResult,
    CertificateBulkResponse,
} from '@/lib/api/certificate';

/**
 * D12-B4: sticky bulk toolbar + result dialog for the certificates list.
 *
 * - Selection is owned by the page and is current-page scoped: the page clears
 *   it on every page/filter change (spec §5.3).
 * - Backend caps a request at 25 ids; the page lists 10 rows, so select-all on
 *   the current page can never exceed the cap.
 * - "Retry failed" only reselects the failed ids; the toolbar action re-runs them.
 */

const ACTION_LABELS: Record<CertificateBulkAction, string> = {
    'generate-pdf': 'Generate PDFs',
    'send-email': 'Send emails',
};

const RESULT_TITLES: Record<CertificateBulkAction, string> = {
    'generate-pdf': 'Bulk PDF generation',
    'send-email': 'Bulk email sending',
};

const SKIP_REASON_LABELS: Record<string, string> = {
    pdf_exists: 'PDF already exists',
    not_issued: 'Certificate is not issued',
    recipient_missing: 'Recipient email is missing',
    already_sent: 'Email already sent',
    pdf_missing: 'Certificate PDF is missing',
};

const STATUS_LABELS: Record<CertificateBulkItemResult['status'], string> = {
    succeeded: 'Succeeded',
    skipped: 'Skipped',
    not_found: 'Not found',
    failed: 'Failed',
};

const STATUS_CHIP_CLASSES: Record<CertificateBulkItemResult['status'], string> = {
    succeeded: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    skipped: 'border-amber-200 bg-amber-50 text-amber-700',
    not_found: 'border-slate-200 bg-slate-100 text-slate-600',
    failed: 'border-rose-200 bg-rose-50 text-rose-700',
};

interface BulkRunResult {
    action: CertificateBulkAction;
    response: CertificateBulkResponse;
    /** id -> certificateNo captured at run time (the list reloads afterwards). */
    labels: Record<string, string>;
}

interface CertificateBulkActionsProps {
    /** Current page rows; used for result labels. */
    certificates: Certificate[];
    selectedIds: string[];
    onSelectionChange: (ids: string[]) => void;
    /** Refresh the list after a run (pdfPath / emailSentAt change). */
    onCompleted: () => void;
}

function describeItem(item: CertificateBulkItemResult): string {
    if (item.status === 'skipped') {
        return item.reason ? SKIP_REASON_LABELS[item.reason] || item.reason : 'Skipped';
    }
    if (item.status === 'not_found') return 'Not found or outside your access scope';
    if (item.status === 'failed') return item.error || 'Processing failed';
    return '';
}

function SummaryTile({ label, value, className }: { label: string; value: number; className: string }) {
    return (
        <div className={`rounded-md border px-3 py-2 ${className}`}>
            <div className="text-[9px] font-black uppercase tracking-widest opacity-80">{label}</div>
            <div className="text-lg font-black leading-tight tabular-nums">{value}</div>
        </div>
    );
}

export function CertificateBulkActions({
    certificates,
    selectedIds,
    onSelectionChange,
    onCompleted,
}: CertificateBulkActionsProps) {
    const { confirm } = useConfirm();
    const toast = useToast();
    const [pendingAction, setPendingAction] = useState<CertificateBulkAction | null>(null);
    const [result, setResult] = useState<BulkRunResult | null>(null);
    // Synchronous guard: state updates lag behind a fast double-click, and a
    // second confirm() would orphan the first promise.
    const runLockRef = useRef(false);

    const count = selectedIds.length;
    const isPending = pendingAction !== null;

    const run = async (action: CertificateBulkAction, ids: string[]) => {
        setPendingAction(action);
        try {
            const labels: Record<string, string> = {};
            for (const cert of certificates) labels[cert.id] = cert.certificateNo;

            const res =
                action === 'generate-pdf'
                    ? await certificateApi.bulkGeneratePdf(ids)
                    : await certificateApi.bulkSendEmail(ids);

            setResult({ action, response: res.data, labels });
            onCompleted();
        } catch (error: any) {
            // Request-level failure (permission/validation/network) - item results never throw.
            toast.error(error.response?.data?.error || `${ACTION_LABELS[action]} failed`);
        } finally {
            setPendingAction(null);
        }
    };

    const handleAction = async (action: CertificateBulkAction) => {
        if (count === 0 || isPending || runLockRef.current) return;
        runLockRef.current = true;
        try {
            const ok = await confirm({
                title: RESULT_TITLES[action],
                message:
                    action === 'generate-pdf'
                        ? `Generate PDFs for ${count} selected certificate${count === 1 ? '' : 's'}? Certificates that already have a PDF are skipped.`
                        : `Send emails for ${count} selected certificate${count === 1 ? '' : 's'}? Certificates that were already emailed are skipped.`,
                type: 'warning',
                confirmText: ACTION_LABELS[action],
            });
            if (!ok) return;
            await run(action, selectedIds);
        } finally {
            runLockRef.current = false;
        }
    };

    const failedIds = result
        ? result.response.results.filter((item) => item.status === 'failed').map((item) => item.id)
        : [];

    const handleRetryFailed = () => {
        if (failedIds.length === 0) return;
        onSelectionChange(failedIds);
        setResult(null);
        toast.info(
            `${failedIds.length} failed certificate${failedIds.length === 1 ? '' : 's'} selected. Run the action again to retry.`
        );
    };

    const summary = result?.response.summary;
    const attention = result
        ? result.response.results.filter((item) => item.status !== 'succeeded')
        : [];

    return (
        <>
            {count > 0 && (
                <PermissionGuard module="Certificate" action="update">
                    <div className="ent-card sticky top-14 z-30 flex flex-wrap items-center gap-x-3 gap-y-2 border-primary-200 bg-primary-50/70 px-3 py-2 md:px-4">
                        <span
                            aria-live="polite"
                            className="text-[10px] font-black uppercase tracking-widest text-primary-900"
                        >
                            {count} selected
                        </span>
                        <span className="hidden text-[9px] font-bold uppercase tracking-widest text-slate-500 sm:inline">
                            Max 25 per run
                        </span>
                        <div className="ml-auto flex flex-wrap items-center gap-2">
                            <Button
                                size="sm"
                                variant="secondary"
                                icon={FileText}
                                onClick={() => handleAction('generate-pdf')}
                                disabled={isPending}
                                isLoading={pendingAction === 'generate-pdf'}
                            >
                                Generate PDFs
                            </Button>
                            <Button
                                size="sm"
                                variant="secondary"
                                icon={Mail}
                                onClick={() => handleAction('send-email')}
                                disabled={isPending}
                                isLoading={pendingAction === 'send-email'}
                            >
                                Send emails
                            </Button>
                            <button
                                type="button"
                                onClick={() => onSelectionChange([])}
                                disabled={isPending}
                                aria-label="Clear selection"
                                className="rounded-md border border-slate-200 bg-white p-2 text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                <X size={14} aria-hidden="true" />
                            </button>
                        </div>
                    </div>
                </PermissionGuard>
            )}

            <Dialog
                isOpen={result !== null}
                onClose={() => setResult(null)}
                title={result ? RESULT_TITLES[result.action] : 'Bulk action results'}
                maxWidth="lg"
            >
                {result && summary && (
                    <div className="space-y-4">
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                            <SummaryTile label="Requested" value={summary.requested} className="border-slate-200 bg-slate-50 text-slate-700" />
                            <SummaryTile label="Succeeded" value={summary.succeeded} className="border-emerald-200 bg-emerald-50 text-emerald-700" />
                            <SummaryTile label="Skipped" value={summary.skipped} className="border-amber-200 bg-amber-50 text-amber-700" />
                            <SummaryTile label="Not found" value={summary.notFound} className="border-slate-200 bg-slate-50 text-slate-600" />
                            <SummaryTile label="Failed" value={summary.failed} className="border-rose-200 bg-rose-50 text-rose-700" />
                        </div>

                        {attention.length > 0 ? (
                            <div>
                                <h4 className="mb-2 text-[10px] font-black uppercase tracking-widest text-slate-500">
                                    Needs attention ({attention.length})
                                </h4>
                                <ul className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                                    {attention.map((item) => (
                                        <li
                                            key={item.id}
                                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-100 px-3 py-2"
                                        >
                                            <div className="min-w-0">
                                                <p className="truncate font-mono text-[11px] font-bold text-slate-800">
                                                    {result.labels[item.id] || item.id}
                                                </p>
                                                <p className="text-[10px] font-medium text-slate-500">
                                                    {describeItem(item)}
                                                </p>
                                            </div>
                                            <span
                                                className={`shrink-0 rounded border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${STATUS_CHIP_CLASSES[item.status]}`}
                                            >
                                                {STATUS_LABELS[item.status]}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ) : (
                            <div className="flex items-center gap-2 rounded-md border border-emerald-100 bg-emerald-50 px-3 py-2 text-[11px] font-bold text-emerald-700">
                                <CheckCircle2 size={14} aria-hidden="true" />
                                All selected certificates were processed successfully.
                            </div>
                        )}

                        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
                            {summary.failed > 0 && (
                                <Button
                                    variant="secondary"
                                    icon={RotateCcw}
                                    onClick={handleRetryFailed}
                                    disabled={isPending}
                                >
                                    Retry failed ({summary.failed})
                                </Button>
                            )}
                            <Button onClick={() => setResult(null)} disabled={isPending}>
                                Close
                            </Button>
                        </div>
                    </div>
                )}
            </Dialog>
        </>
    );
}
