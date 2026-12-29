'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/hooks/useToast';
import { Plus, ExternalLink, CreditCard, DollarSign, CheckCircle2, Clock, Receipt } from 'lucide-react';
import { auth } from '@/lib/auth';
import { paymentsApi, Payment } from '@/lib/api/payments';
import { useCurrency } from '@/context/CurrencyContext';
import { invoicesApi } from '@/lib/api/invoices';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { formatDate } from '@/lib/format';

const getStatusBadge = (status: string) => {
  const s = status?.toLowerCase();
  if (s === 'success' || s === 'completed') return 'ent-badge-success';
  if (s === 'pending' || s === 'processing') return 'ent-badge-warning';
  if (s === 'failed' || s === 'error') return 'ent-badge-danger';
  return 'ent-badge-neutral';
};

export default function PaymentsPage() {
  const toast = useToast();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { formatCurrency } = useCurrency();
  const [isAuthed, setIsAuthed] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [formData, setFormData] = useState({
    invoiceId: '',
    amount: '',
  });

  useEffect(() => {
    if (!auth.isAuthenticated()) {
      router.push('/login');
      return;
    }
    setIsAuthed(true);
  }, [router]);

  const {
    data: paymentsData,
    isPending,
  } = useQuery({
    queryKey: ['payments', { limit: 50 }],
    queryFn: () => paymentsApi.getAll({ limit: 50 }),
    enabled: isAuthed,
  });

  const {
    data: invoicesData,
  } = useQuery({
    queryKey: ['invoices', 'payment-filter-options', { limit: 100 }],
    queryFn: () => invoicesApi.getAll({ limit: 100 }),
    enabled: isAuthed,
  });

  const payments: Payment[] = paymentsData?.payments || [];
  const invoices: any[] = invoicesData?.invoices || [];
  const loading = isPending;

  const createPaymentLinkMutation = useMutation({
    mutationFn: (payload: { invoiceId: string; amount?: number }) => paymentsApi.createPaymentLink(payload),
    onSuccess: (response: any) => {
      if (response.paymentLink?.short_url) {
        window.open(response.paymentLink.short_url, '_blank');
        toast.success('Payment link created and opened in a new tab');
        setShowModal(false);
        setFormData({ invoiceId: '', amount: '' });
        queryClient.invalidateQueries({ queryKey: ['payments'] });
      }
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || 'Failed to create payment link');
    },
  });

  const handleCreatePaymentLink = (e: React.FormEvent) => {
    e.preventDefault();
    createPaymentLinkMutation.mutate({
      invoiceId: formData.invoiceId,
      amount: formData.amount ? parseFloat(formData.amount) : undefined,
    });
  };

  const completedTotal = payments
    .filter((p) => ['success', 'completed'].includes(p.status?.toLowerCase()))
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const pendingCount = payments.filter((p) => ['pending', 'processing'].includes(p.status?.toLowerCase())).length;

  return (
    <div className="space-y-4 pb-8">
      <PageHeader
        title="Payments"
        subtitle="Track payment links, gateway transactions, and invoice settlements"
        icon={CreditCard}
        actions={
          <button
            type="button"
            onClick={() => setShowModal(true)}
            className="btn-primary gap-2 whitespace-nowrap"
          >
            <Plus size={15} aria-hidden="true" />
            Create payment link
          </button>
        }
      />

      {!loading && payments.length > 0 && (
        <div className="ent-kpi-strip grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-900/[0.06]">
          <div className="ent-kpi-cell flex items-center justify-between gap-3">
            <div>
              <p className="text-[12px] font-medium text-[#64748b]">Transactions</p>
              <p className="text-[22px] font-semibold text-[#0f172a] tracking-[-0.025em] tabular-nums mt-0.5">{payments.length}</p>
            </div>
            <span className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
              <Receipt size={16} aria-hidden="true" />
            </span>
          </div>
          <div className="ent-kpi-cell flex items-center justify-between gap-3">
            <div>
              <p className="text-[12px] font-medium text-[#64748b]">Settled volume</p>
              <p className="text-[22px] font-semibold text-[#15803d] tracking-[-0.025em] tabular-nums mt-0.5">{formatCurrency(completedTotal)}</p>
            </div>
            <span className="w-9 h-9 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
              <CheckCircle2 size={16} aria-hidden="true" />
            </span>
          </div>
          <div className="ent-kpi-cell flex items-center justify-between gap-3">
            <div>
              <p className="text-[12px] font-medium text-[#64748b]">Pending</p>
              <p className="text-[22px] font-semibold text-[#0f172a] tracking-[-0.025em] tabular-nums mt-0.5">{pendingCount}</p>
            </div>
            <span className="w-9 h-9 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
              <Clock size={16} aria-hidden="true" />
            </span>
          </div>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="ent-card p-5 space-y-3">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-7 w-28" />
              <Skeleton className="h-3 w-full" />
            </div>
          ))}
        </div>
      ) : payments.length === 0 ? (
        <EmptyState
          icon={CreditCard}
          title="No payments recorded"
          description="Create a payment link or record a payment from an invoice to see transactions here."
          action={
            <button
              type="button"
              onClick={() => setShowModal(true)}
              className="btn-primary gap-2 whitespace-nowrap"
            >
              <Plus size={15} aria-hidden="true" />
              Create payment link
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {payments.map((payment) => (
            <div key={payment.id} className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-full bg-[#111827] text-white flex items-center justify-center shrink-0">
                    <CreditCard size={15} aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-[13.5px] font-semibold text-[#0f172a] truncate tabular-nums">
                      TXN-{payment.id.slice(0, 8).toUpperCase()}
                    </h3>
                    <p className="text-[12px] text-[#64748b] truncate capitalize">
                      {payment.paymentMethod?.replace('-', ' ') || 'Gateway'} · {payment.gateway || 'Direct'}
                    </p>
                  </div>
                </div>
                <span className={`ent-badge capitalize shrink-0 ${getStatusBadge(payment.status)}`}>
                  {payment.status}
                </span>
              </div>

              <div>
                <p className="text-[11.5px] font-medium text-[#64748b]">Amount</p>
                <p className="text-[22px] font-semibold text-[#0f172a] tracking-[-0.025em] tabular-nums mt-0.5">
                  {formatCurrency(payment.amount)}
                </p>
              </div>

              <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-900/[0.06] text-[12px]">
                <div className="min-w-0">
                  <span className="text-[#64748b] block text-[11px]">Invoice</span>
                  <span className="font-medium text-[#0f172a] tabular-nums truncate block">
                    {payment.invoiceId ? `INV-${payment.invoiceId.slice(0, 8).toUpperCase()}` : 'Unlinked'}
                  </span>
                </div>
                <div className="text-right shrink-0">
                  <span className="text-[#64748b] block text-[11px]">Date</span>
                  <span className="font-medium text-[#334155] tabular-nums">
                    {formatDate(payment.paymentDate)}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        title="Create payment link"
        subtitle="Generate a shareable checkout link for an invoice"
        icon={<CreditCard size={16} />}
        maxWidth="md"
      >
        <form onSubmit={handleCreatePaymentLink} className="space-y-4">
          <div className="ent-form-group">
            <label className="ent-label">Invoice *</label>
            <CustomSelect
              options={invoices.map((invoice) => ({
                label: `${invoice.invoiceNumber} — ${formatCurrency(invoice.total)}`,
                value: invoice.id
              }))}
              value={formData.invoiceId}
              onChange={(val) => setFormData({ ...formData, invoiceId: val })}
              placeholder="Select an invoice…"
              ariaLabel="Invoice"
            />
          </div>

          <div className="ent-form-group">
            <label htmlFor="payment-link-amount" className="ent-label">Custom amount (optional)</label>
            <div className="relative flex items-center">
              <DollarSign size={14} className="absolute left-3.5 text-[#64748b]" aria-hidden="true" />
              <input
                id="payment-link-amount"
                type="number"
                step="0.01"
                min="0"
                placeholder="Leave blank for full invoice balance"
                value={formData.amount}
                onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                className="ent-input pl-9 tabular-nums"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="btn-secondary whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!formData.invoiceId || createPaymentLinkMutation.isPending}
              className="btn-primary gap-2 whitespace-nowrap"
            >
              <ExternalLink size={14} aria-hidden="true" />
              {createPaymentLinkMutation.isPending ? 'Creating…' : 'Create link'}
            </button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
