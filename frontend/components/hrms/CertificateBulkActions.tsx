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
    succeeded: 'ent-badge-success',
    skipped: 'ent-badge-warning',
    not_found: 'ent-badge-neutral',
    failed: 'ent-badge-danger',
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
        <div className={`rounded-xl px-3.5 py-2.5 ${className}`}>
            <div className="text-[11.5px] font-medium opacity-80">{label}</div>
            <div className="text-[18px] font-semibold leading-tight tabular-nums mt-0.5">{value}</div>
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
                    <div className="ent-card ent-hero-tint sticky top-14 z-30 flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                        <span
                            aria-live="polite"
                            className="text-[13px] font-semibold text-[#0f172a]"
                        >
                            {count} selected
                        </span>
                        <span className="hidden text-[11.5px] text-[#64748b] sm:inline">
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
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white bg-white/90 text-[#64748b] shadow-[var(--shadow-pill)] transition-colors hover:bg-white hover:text-[#0f172a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20 disabled:cursor-not-allowed disabled:opacity-50"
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
                        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                            <SummaryTile label="Requested" value={summary.requested} className="bg-[#eef2f6] text-[#334155]" />
                            <SummaryTile label="Succeeded" value={summary.succeeded} className="bg-[#e6f7ee] text-[#15803d]" />
                            <SummaryTile label="Skipped" value={summary.skipped} className="bg-[#fff2e5] text-[#c2410c]" />
                            <SummaryTile label="Not found" value={summary.notFound} className="bg-[#f8fafc] text-[#475569]" />
                            <SummaryTile label="Failed" value={summary.failed} className="bg-[#fdecec] text-[#be123c]" />
                        </div>

                        {attention.length > 0 ? (
                            <div>
                                <h4 className="mb-2 text-[12px] font-medium text-[#64748b]">
                                    Needs attention ({attention.length})
                                </h4>
                                <ul className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                                    {attention.map((item) => (
                                        <li
                                            key={item.id}
                                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#f8fafc] px-3.5 py-2.5"
                                        >
                                            <div className="min-w-0">
                                                <p className="truncate font-mono text-[12px] font-semibold text-[#0f172a]">
                                                    {result.labels[item.id] || item.id}
                                                </p>
                                                <p className="text-[11.5px] text-[#64748b]">
                                                    {describeItem(item)}
                                                </p>
                                            </div>
                                            <span
                                                className={`ent-badge shrink-0 ${STATUS_CHIP_CLASSES[item.status]}`}
                                            >
                                                {STATUS_LABELS[item.status]}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ) : (
                            <div className="flex items-center gap-2 rounded-xl bg-[#e6f7ee] px-3.5 py-2.5 text-[12.5px] font-medium text-[#15803d]">
                                <CheckCircle2 size={15} aria-hidden="true" />
                                All selected certificates were processed successfully.
                            </div>
                        )}

                        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-900/[0.06] pt-4">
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
