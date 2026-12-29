'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Search, Plus, Eye, Download, Mail, Filter,
  TrendingUp, Clock, AlertCircle, CheckCircle2,
  Calendar, FileText,
  DollarSign, Receipt, Info
} from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { invoicesApi } from '@/lib/api/invoices';
import { clientsApi } from '@/lib/api/clients';
import { useToast } from '@/hooks/useToast';
import { useCurrency } from '@/context/CurrencyContext';
import { InvoiceListSkeleton } from '@/components/invoices/InvoiceListSkeleton';
import { Button } from '@/components/ui/Button';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Pagination } from '@/components/ui/Pagination';
import { formatDate } from '@/lib/format';

const PAGE_LIMIT = 25;
const CLIENT_FILTER_LIMIT = 100;

export default function InvoicesPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { formatCurrency } = useCurrency();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filters, setFilters] = useState({ status: '', clientId: '', startDate: '', endDate: '' });
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Debounce search input and reset to page 1 when the term settles.
  useEffect(() => {
    const timeoutId = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 400);
    return () => clearTimeout(timeoutId);
  }, [search]);

  const updateFilters = (patch: Partial<typeof filters>) => {
    setFilters(prev => ({ ...prev, ...patch }));
    setPage(1);
  };

  // Server-side filtering + pagination: startDate/endDate/overdue/status/page go to the API.
  const {
    data: invoiceData,
    isPending,
    isError,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: [
      'invoices',
      {
        page,
        limit: PAGE_LIMIT,
        status: filters.status,
        clientId: filters.clientId,
        search: debouncedSearch,
        startDate: filters.startDate,
        endDate: filters.endDate,
        overdue: overdueOnly,
      },
    ],
    queryFn: () =>
      invoicesApi.getAll({
        page,
        limit: PAGE_LIMIT,
        status: filters.status || undefined,
        clientId: filters.clientId || undefined,
        search: debouncedSearch || undefined,
        startDate: filters.startDate || undefined,
        endDate: filters.endDate || undefined,
        overdue: overdueOnly || undefined,
      }),
    placeholderData: keepPreviousData,
  });

  // Stats + filter options are independent queries (not refetched on filter changes).
  const { data: stats } = useQuery({
    queryKey: ['invoices', 'stats'],
    queryFn: () => invoicesApi.getStats(),
  });

  const { data: clientsData } = useQuery({
    queryKey: ['clients', 'invoice-filter-options'],
    queryFn: () => clientsApi.getAll({ limit: CLIENT_FILTER_LIMIT }),
  });

  const invoices: any[] = invoiceData?.invoices || [];
  const pagination = invoiceData?.pagination || { page, limit: PAGE_LIMIT, total: 0, totalPages: 0 };
  const clients: any[] = clientsData?.clients || [];
  const clientsTotal = clientsData?.pagination?.total ?? clients.length;
  const loading = isPending || (isFetching && invoices.length === 0);

  useEffect(() => {
    setSelectedIds([]);
  }, [invoiceData]);

  // If a mutation empties the last page, step back to the last valid page.
  useEffect(() => {
    if (pagination.totalPages > 0 && page > pagination.totalPages) {
      setPage(pagination.totalPages);
    }
  }, [page, pagination.totalPages]);

  const invalidateInvoices = () => {
    queryClient.invalidateQueries({ queryKey: ['invoices'] });
  };

  const statusStyles: Record<string, { pill: string, icon: any }> = {
    draft: { pill: 'ent-badge-neutral', icon: Clock },
    sent: { pill: 'ent-badge-info', icon: TrendingUp },
    paid: { pill: 'ent-badge-success', icon: CheckCircle2 },
    partial: { pill: 'ent-badge-warning', icon: Info },
    overdue: { pill: 'ent-badge-danger', icon: AlertCircle },
    cancelled: { pill: 'ent-badge-danger', icon: AlertCircle },
  };

  const renderStatCard = (title: string, value: string | number, icon: any, badgeText: string, badgeClass: string, subValue?: string) => (
    <div className="ent-card ent-card-interactive p-4 flex flex-col justify-between gap-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-medium text-[#64748b] truncate">{title}</p>
          <h3 className="text-[22px] font-semibold text-[#0f172a] tracking-[-0.025em] tabular-nums leading-tight mt-1">{value}</h3>
        </div>
        <span className="w-8 h-8 rounded-full bg-white border border-slate-900/[0.06] text-[#111827] flex items-center justify-center shrink-0">
          {icon}
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-900/[0.05]">
        <span className="text-[11.5px] text-[#64748b] truncate">{subValue}</span>
        <span className={`ent-badge ${badgeClass} shrink-0`}>{badgeText}</span>
      </div>
    </div>
  );

  /* Delete Logic */
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);

  const handleDelete = async () => {
    if (!deleteId) return;
    try {
      await invoicesApi.delete(deleteId);
      toast.success('Invoice deleted successfully');
      setDeleteId(null);
      invalidateInvoices();
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to delete invoice');
    }
  };

  const handleCancel = async () => {
    if (!cancelId) return;
    try {
      await invoicesApi.cancel(cancelId);
      toast.success('Invoice cancelled successfully');
      setCancelId(null);
      invalidateInvoices();
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to cancel invoice');
    }
  };

  return (
    <div className="space-y-4">
      {/* Standardized Header */}
      <PageHeader
        title="Invoices"
        subtitle="Manage billing, collections, and payment status"
        icon={Receipt}
        actions={
          <Link href="/invoices/create">
            <Button variant="primary" icon={Plus}>
              Create invoice
            </Button>
          </Link>
        }
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {renderStatCard(
          'Pending drafts',
          stats?.byStatus?.find((s: any) => s.status === 'draft')?._count || 0,
          <Clock size={15} />,
          'Draft',
          'ent-badge-neutral',
          'Work in progress',
        )}
        {renderStatCard(
          'Receivables',
          formatCurrency(stats?.byStatus?.filter((s: any) => s.status !== 'paid' && s.status !== 'cancelled').reduce((acc: any, s: any) => acc + Number(s._sum.total), 0) || 0),
          <TrendingUp size={15} />,
          'Open',
          'ent-badge-info',
          'Awaiting clearance',
        )}
        {renderStatCard(
          'Overdue',
          formatCurrency(stats?.overdueAmount || 0),
          <AlertCircle size={15} />,
          'Urgent',
          'ent-badge-danger',
          `${stats?.overdueCount || 0} overdue invoices`,
        )}
        {renderStatCard(
          'Collected',
          formatCurrency(stats?.byStatus?.reduce((acc: any, s: any) => acc + Number(s._sum.paidAmount || 0), 0) || 0),
          <DollarSign size={15} />,
          'Paid',
          'ent-badge-success',
          'Realised revenue',
        )}
      </div>

      {/* Operations Toolbar */}
      <div className="space-y-2">
        <div className="ent-card p-3 flex flex-col lg:flex-row items-center gap-3">
          <div className="relative flex-1 w-full">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#667085]" size={15} />
            <input
              type="text"
              placeholder="Search invoices, clients, or reference numbers..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="ent-input pl-9 pr-4 h-9"
            />
          </div>
          <div className="flex items-center gap-2 w-full lg:w-auto">
            <CustomSelect
              options={[
                { label: 'All statuses', value: '' },
                ...Object.keys(statusStyles).map(s => ({ label: s.charAt(0).toUpperCase() + s.slice(1), value: s }))
              ]}
              value={filters.status}
              onChange={val => updateFilters({ status: val })}
              className="flex-1 lg:flex-none min-w-[140px]"
            />
            <CustomSelect
              options={[
                { label: 'All clients', value: '' },
                ...clients.map(c => ({ label: c.name, value: c.id }))
              ]}
              value={filters.clientId}
              onChange={val => updateFilters({ clientId: val })}
              className="flex-1 lg:flex-none min-w-[160px]"
            />
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className={`h-9 w-9 inline-flex items-center justify-center border rounded-lg transition-colors ${showAdvanced || overdueOnly || filters.startDate || filters.endDate ? 'bg-[#111827] border-[#111827] text-white' : 'bg-white/90 border-white text-[#475569] shadow-[var(--shadow-pill)] hover:bg-white hover:text-[#0f172a]'}`}
              title="Advanced filters"
              aria-label="Toggle advanced filters"
            >
              <Filter size={15} />
            </button>
          </div>
        </div>
        {clientsTotal > clients.length && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-[12px] font-medium text-amber-800">
            Client filter: showing first {clients.length} of {clientsTotal} clients.
          </div>
        )}
        {showAdvanced && (
          <div className="ent-card p-3 flex flex-wrap items-end gap-3">
            <div>
              <label className="ent-label mb-1">From</label>
              <input
                type="date"
                className="ent-input h-9"
                value={filters.startDate}
                onChange={(e) => updateFilters({ startDate: e.target.value })}
              />
            </div>
            <div>
              <label className="ent-label mb-1">To</label>
              <input
                type="date"
                className="ent-input h-9"
                value={filters.endDate}
                onChange={(e) => updateFilters({ endDate: e.target.value })}
              />
            </div>
            <label className="flex items-center gap-2 px-3 h-9 bg-[#f6f7f9] border border-[#e6e9ef] rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={overdueOnly}
                onChange={(e) => {
                  setOverdueOnly(e.target.checked);
                  setPage(1);
                }}
                className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20"
              />
              <span className="text-[12.5px] font-medium text-[#344054]">Overdue only</span>
            </label>
            {(filters.startDate || filters.endDate || overdueOnly) && (
              <button
                type="button"
                onClick={() => {
                  updateFilters({ startDate: '', endDate: '' });
                  setOverdueOnly(false);
                }}
                className="text-[12px] font-medium text-[#0f172a] hover:underline px-2 h-9"
              >
                Clear filters
              </button>
            )}
          </div>
        )}
      </div>

      {/* Data Visualization Grid */}
      <div className="ent-card overflow-hidden">
        {loading ? (
          <InvoiceListSkeleton />
        ) : isError ? (
          <div className="py-16 flex flex-col items-center justify-center text-center">
            <div className="w-12 h-12 bg-[#fdecec] rounded-full flex items-center justify-center mb-3.5">
              <AlertCircle size={22} className="text-[#be123c]" />
            </div>
            <h3 className="text-[14.5px] font-semibold text-[#0f172a]">Unable to load invoices</h3>
            <p className="text-[12.5px] text-[#64748b] mt-1">The ledger could not be fetched. Retry the request.</p>
            <button
              type="button"
              onClick={() => refetch()}
              className="btn-primary mt-4"
            >
              Retry
            </button>
          </div>
        ) : invoices.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No documents found"
            description="Adjust filters or create a new invoice."
          />
        ) : (
          <div className="ent-table-container">
            <table className="ent-table">
              <thead>
                <tr>
                  <th className="w-10">
                    <input
                      type="checkbox"
                      checked={selectedIds.length === invoices.length && invoices.length > 0}
                      onChange={(e) => {
                        if (e.target.checked) setSelectedIds(invoices.map(i => i.id));
                        else setSelectedIds([]);
                      }}
                      className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20 cursor-pointer"
                    />
                  </th>
                  <th className="text-left">Invoice</th>
                  <th className="text-left">Client</th>
                  <th className="text-left">Dates</th>
                  <th className="text-right">Amount</th>
                  <th className="text-center">Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((invoice) => {
                  const isSelected = selectedIds.includes(invoice.id);
                  return (
                    <tr key={invoice.id} className={`group transition-colors ${isSelected ? 'bg-slate-900/[0.04]' : ''}`}>
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => setSelectedIds(prev => prev.includes(invoice.id) ? prev.filter(i => i !== invoice.id) : [...prev, invoice.id])}
                          className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20 cursor-pointer"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <div className={`w-8 h-8 rounded-xl flex items-center justify-center font-semibold text-[10.5px] ${invoice.type === 'quotation' ? 'bg-[#fff2e5] text-[#c2410c]' : 'bg-[#111827] text-white'}`}>
                            {invoice.type === 'quotation' ? 'QT' : 'IN'}
                          </div>
                          <div>
                            <Link href={`/invoices/${invoice.id}`} className="text-[13px] font-medium text-[#101828] hover:text-primary-700 transition-colors tabular-nums">
                              {invoice.invoiceNumber}
                            </Link>
                            {invoice.isRecurring && (
                              <div className="text-[11px] font-normal text-primary-700 mt-0.5">Recurring</div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="text-[13px] font-medium text-[#101828] truncate max-w-[200px]">{invoice.client?.name}</div>
                        <div className="text-[11.5px] text-[#667085] font-normal truncate max-w-[200px]">{invoice.client?.email || 'No email'}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-0.5 tabular-nums">
                          <div className="flex items-center gap-1.5 text-[12px] font-normal text-[#344054]">
                            <Calendar size={11} className="text-[#98a2b3]" />
                            {formatDate(invoice.invoiceDate, { month: 'short', day: 'numeric' })}
                          </div>
                          <div className={`flex items-center gap-1.5 text-[11.5px] font-normal ${invoice.status === 'overdue' ? 'text-rose-700' : 'text-[#667085]'}`}>
                            <Clock size={11} />
                            {formatDate(invoice.dueDate, { month: 'short', day: 'numeric' })}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <div className="text-[13px] font-medium text-[#101828]">{formatCurrency(invoice.total)}</div>
                        {invoice.paidAmount > 0 && (
                          <div className="text-[11px] text-emerald-700 font-normal">Paid {formatCurrency(invoice.paidAmount)}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className={`ent-badge capitalize ${statusStyles[invoice.status]?.pill || 'ent-badge-neutral'}`}>
                          {invoice.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                          <Link
                            href={`/invoices/${invoice.id}`}
                            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-slate-100 transition-colors"
                            title="View invoice"
                            aria-label={`View ${invoice.invoiceNumber}`}
                          >
                            <Eye size={14} aria-hidden="true" />
                          </Link>
                          {invoice.status === 'draft' && (
                            <Link
                              href={`/invoices/${invoice.id}/edit`}
                              className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#c2410c] hover:bg-[#fff2e5] transition-colors"
                              title="Edit invoice"
                              aria-label={`Edit ${invoice.invoiceNumber}`}
                            >
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                className="lucide lucide-pencil"
                                aria-hidden="true"
                              >
                                <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
                                <path d="m15 5 4 4" />
                              </svg>
                            </Link>
                          )}
                          {invoice.status === 'draft' ? (
                            <button
                              type="button"
                              onClick={() => setDeleteId(invoice.id)}
                              className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                              title="Delete draft invoice"
                              aria-label={`Delete ${invoice.invoiceNumber}`}
                            >
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                className="lucide lucide-trash-2"
                                aria-hidden="true"
                              >
                                <path d="M3 6h18" />
                                <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                                <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                                <line x1="10" x2="10" y1="11" y2="17" />
                                <line x1="14" x2="14" y1="11" y2="17" />
                              </svg>
                            </button>
                          ) : invoice.status !== 'cancelled' ? (
                            <button
                              type="button"
                              onClick={() => setCancelId(invoice.id)}
                              className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#c2410c] hover:bg-[#fff2e5] transition-colors"
                              title="Cancel invoice"
                              aria-label={`Cancel ${invoice.invoiceNumber}`}
                            >
                              <svg
                                xmlns="http://www.w3.org/2000/svg"
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                className="lucide lucide-ban"
                                aria-hidden="true"
                              >
                                <circle cx="12" cy="12" r="10" />
                                <path d="m4.9 4.9 14.2 14.2" />
                              </svg>
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                toast.info('Preparing PDF...');
                                const blob = await invoicesApi.generatePDF(invoice.id);
                                const url = window.URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = `${invoice.invoiceNumber}.pdf`;
                                a.click();
                                toast.success('Invoice PDF downloaded');
                              } catch (e) { toast.error('Failed to download PDF'); }
                            }}
                            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#1d4ed8] hover:bg-[#e8f2ff] transition-colors"
                            title="Download PDF"
                            aria-label={`Download PDF for ${invoice.invoiceNumber}`}
                          >
                            <Download size={14} aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Server-side Pagination */}
        {!loading && !isError && pagination.totalPages > 1 && (
          <Pagination
            page={pagination.page}
            pageSize={pagination.limit}
            total={pagination.total}
            onPageChange={setPage}
          />
        )}
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="fixed bottom-6 right-6 left-6 md:left-auto md:w-auto bg-[#111827] text-white p-2.5 rounded-xl shadow-[0_20px_44px_-12px_rgba(17,24,39,0.48)] flex flex-wrap items-center gap-3 animate-slide-up z-50 border border-white/10">
          <div className="flex items-center gap-2 pl-1.5 pr-3 border-r border-white/15">
            <div className="w-7 h-7 rounded-full bg-white text-[#111827] flex items-center justify-center font-semibold text-xs tabular-nums">
              {selectedIds.length}
            </div>
            <span className="text-[12.5px] font-medium">selected</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={async () => {
                try {
                  await invoicesApi.batchSend(selectedIds);
                  toast.success('Invoices queued for sending');
                  invalidateInvoices();
                } catch (e) { toast.error('Failed to send invoices'); }
              }}
              className="px-3 py-1.5 bg-white/10 hover:bg-white/20 rounded-lg text-[12.5px] font-medium transition-colors flex items-center gap-1.5 border border-white/10"
            >
              <Mail size={14} /> Send
            </button>

            <CustomSelect
              options={[
                { label: 'Update status', value: '' },
                { label: 'Paid', value: 'paid' },
                { label: 'Sent', value: 'sent' },
                { label: 'Overdue', value: 'overdue' }
              ]}
              value=""
              onChange={async (val) => {
                if (!val) return;
                try {
                  await invoicesApi.batchUpdateStatus(selectedIds, val);
                  toast.success('Invoices updated');
                  invalidateInvoices();
                } catch (e) { toast.error('Update failed'); }
              }}
              className="min-w-[140px]"
            />
          </div>

          <button
            onClick={() => setSelectedIds([])}
            className="text-slate-300 hover:text-white text-[12px] font-medium px-2"
          >
            Clear
          </button>
        </div>
      )}

      <ConfirmDialog
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="Delete Invoice"
        message="Are you sure you want to delete this invoice? This action cannot be undone."
        type="danger"
        confirmText="Delete"
        cancelText="Cancel"
      />

      <ConfirmDialog
        isOpen={!!cancelId}
        onClose={() => setCancelId(null)}
        onConfirm={handleCancel}
        title="Cancel Invoice"
        message="This will mark the invoice as cancelled for GST compliance. The invoice number will be permanently reserved and cannot be reused. Continue?"
        type="warning"
        confirmText="Cancel Invoice"
        cancelText="Go Back"
      />
    </div>
  );
}
