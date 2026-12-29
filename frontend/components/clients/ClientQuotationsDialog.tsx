import { Dialog } from '@/components/ui/Dialog';
import { useRouter } from 'next/navigation';
import { useCurrency } from '@/context/CurrencyContext';
import { FileText, Calendar, CheckCircle, Clock, XCircle, AlertCircle } from 'lucide-react';
import { formatDate } from '@/lib/format';

interface ClientQuotationsDialogProps {
    isOpen: boolean;
    onClose: () => void;
    quotations: any[];
    clientName: string;
    total?: number;
}

export function ClientQuotationsDialog({ isOpen, onClose, quotations, clientName, total }: ClientQuotationsDialogProps) {
    const router = useRouter();
    const { formatCurrency } = useCurrency();
    const isTruncated = typeof total === 'number' && total > quotations.length;

    const getStatusBadge = (status: string) => {
        const styles: Record<string, string> = {
            draft: 'ent-badge-neutral',
            sent: 'ent-badge-info',
            accepted: 'ent-badge-success',
            rejected: 'ent-badge-danger',
            expired: 'ent-badge-warning',
        };

        const icons: Record<string, any> = {
            draft: FileText,
            sent: Clock,
            accepted: CheckCircle,
            rejected: XCircle,
            expired: AlertCircle,
        };

        const Icon = icons[status] || FileText;

        return (
            <span className={`ent-badge capitalize ${styles[status] || styles.draft}`}>
                <Icon size={11} aria-hidden="true" />
                {status}
            </span>
        );
    };

    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title={`Quotations — ${clientName}`}
            maxWidth="4xl"
        >
            <div className="mt-1">
                {quotations.length === 0 ? (
                    <div className="text-center py-12 rounded-xl border border-dashed border-slate-900/[0.12]">
                        <FileText className="w-10 h-10 text-[#94a3b8] mx-auto mb-2.5" aria-hidden="true" />
                        <p className="text-[14px] font-semibold text-[#0f172a]">No quotations found</p>
                        <p className="text-[12.5px] text-[#64748b] mt-1">This client has not received any quotations yet.</p>
                    </div>
                ) : (
                    <div className="space-y-3">
                        {isTruncated && (
                            <div className="rounded-xl border border-amber-200/80 bg-[#fff2e5] px-4 py-2.5 text-[12px] font-medium text-[#c2410c]">
                                Showing first {quotations.length} of {total} quotations.
                            </div>
                        )}
                        <div className="ent-card overflow-hidden">
                            <div className="ent-table-container">
                                <table className="ent-table">
                                    <thead>
                                        <tr>
                                            <th>Reference</th>
                                            <th>Date</th>
                                            <th>Status</th>
                                            <th className="text-right">Amount</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {quotations.map((quotation) => (
                                            <tr
                                                key={quotation.id}
                                                className="cursor-pointer"
                                                onClick={() => router.push(`/quotations/${quotation.id}`)}
                                            >
                                                <td>
                                                    <div className="flex items-center gap-3">
                                                        <div className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                                            <FileText className="w-4 h-4" aria-hidden="true" />
                                                        </div>
                                                        <div className="min-w-0">
                                                            <div className="text-[13px] font-medium text-[#0f172a] font-mono">
                                                                {quotation.quotationNumber}
                                                            </div>
                                                            <div className="text-[11.5px] text-[#64748b] truncate max-w-[220px]">
                                                                {quotation.title}
                                                            </div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td>
                                                    <div className="flex items-center gap-1.5 text-[12.5px] text-[#475569]">
                                                        <Calendar size={12} className="text-[#94a3b8]" aria-hidden="true" />
                                                        {formatDate(quotation.quotationDate, {
                                                            year: 'numeric',
                                                            month: 'short',
                                                            day: 'numeric'
                                                        })}
                                                    </div>
                                                </td>
                                                <td>
                                                    {getStatusBadge(quotation.status)}
                                                </td>
                                                <td className="text-right">
                                                    <div className="text-[13px] font-semibold text-[#0f172a] font-mono tabular-nums">
                                                        {formatCurrency(quotation.total)}
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            <div className="mt-5 flex justify-end">
                <button
                    type="button"
                    onClick={onClose}
                    className="btn-secondary"
                >
                    Close
                </button>
            </div>
        </Dialog>
    );
}
