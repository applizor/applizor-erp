'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Search, Plus, Eye, Edit, Trash2, LayoutGrid, List as ListIcon, TrendingUp } from 'lucide-react';
import api from '@/lib/api';
import { PermissionGuard } from '@/components/PermissionGuard';
import { LeadListSkeleton } from '@/components/leads/LeadListSkeleton';
import { LeadEmptyState } from '@/components/leads/LeadEmptyState';
import { LeadFilterBar } from '@/components/leads/LeadFilterBar';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Pagination } from '@/components/ui/Pagination';
import { useToast } from '@/hooks/useToast';
import { useCurrency } from '@/context/CurrencyContext';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';

export default function LeadsListPage() {
    const toast = useToast();
    const { formatCurrency } = useCurrency();

    const [leads, setLeads] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [filters, setFilters] = useState({ status: '', source: '', priority: '' });
    const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, totalPages: 1 });
    const [deleteDialog, setDeleteDialog] = useState<{ isOpen: boolean; leadId: string | null; leadName: string }>({
        isOpen: false,
        leadId: null,
        leadName: ''
    });
    const [deleting, setDeleting] = useState(false);

    useEffect(() => {
        const timeoutId = setTimeout(() => {
            fetchLeads(pagination.page, search, filters);
        }, 300);
        return () => clearTimeout(timeoutId);
    }, [pagination.page, search, filters]);

    const fetchLeads = async (page: number, searchQuery: string, currentFilters: typeof filters) => {
        setLoading(true);
        try {
            const params = {
                page,
                limit: pagination.limit,
                search: searchQuery,
                ...currentFilters
            };
            const response = await api.get('/leads', { params });
            setLeads(response.data.leads || []);
            if (response.data.pagination) {
                setPagination(response.data.pagination);
            }
        } catch (error) {
            console.error('Failed to fetch leads');
            toast.error('Failed to load leads');
        } finally {
            setLoading(false);
        }
    };

    const handleFilterChange = (key: string, value: string) => {
        setFilters(prev => ({ ...prev, [key]: value }));
        setPagination(prev => ({ ...prev, page: 1 }));
    };

    const handleClearFilters = () => {
        setFilters({ status: '', source: '', priority: '' });
        setPagination(prev => ({ ...prev, page: 1 }));
    };

    const handleDeleteClick = (lead: any) => {
        setDeleteDialog({
            isOpen: true,
            leadId: lead.id,
            leadName: lead.name
        });
    };

    const handleDeleteConfirm = async () => {
        if (!deleteDialog.leadId) return;

        setDeleting(true);
        try {
            await api.delete(`/leads/${deleteDialog.leadId}`);
            toast.success('Lead deleted');
            setDeleteDialog({ isOpen: false, leadId: null, leadName: '' });
            fetchLeads(pagination.page, search, filters);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete lead');
        } finally {
            setDeleting(false);
        }
    };

    const getStatusBadge = (status: string) => {
        const statusMap: Record<string, string> = {
            won: 'ent-badge-success',
            lost: 'ent-badge-danger',
            proposal: 'ent-badge-warning',
            qualified: 'ent-badge-info',
            negotiation: 'ent-badge-lavender',
            contacted: 'ent-badge-info',
            new: 'ent-badge-neutral',
        };
        return statusMap[status] || 'ent-badge-neutral';
    };

    const getPriorityBadge = (priority: string) => {
        if (priority === 'high' || priority === 'urgent') return 'ent-badge-danger';
        if (priority === 'medium') return 'ent-badge-warning';
        return 'ent-badge-neutral';
    };

    const totalValue = leads.reduce((sum, l) => sum + (parseFloat(l.value) || 0), 0);
    const qualifiedOrWon = leads.filter((l) => ['qualified', 'proposal', 'negotiation', 'won'].includes(l.status)).length;
    const highPriority = leads.filter((l) => l.priority === 'high' || l.priority === 'urgent').length;
    const activeRate = leads.length > 0 ? Math.round((qualifiedOrWon / leads.length) * 100) : 0;

    return (
        <div className="space-y-4">
            <PageHeader
                title="Leads"
                subtitle="Prospects, pipeline stages, and conversion tracking"
                icon={TrendingUp}
                actions={
                    <>
                        <div role="group" aria-label="Leads view" className="ent-seg-tabs">
                            <Link
                                href="/leads/kanban"
                                className="ent-seg-tab inline-flex items-center gap-1.5"
                            >
                                <LayoutGrid size={12} aria-hidden="true" />
                                Board
                            </Link>
                            <span
                                data-active="true"
                                className="ent-seg-tab inline-flex items-center gap-1.5 !bg-[#111827] !text-white shadow-[0_4px_10px_-3px_rgba(17,24,39,0.4)]"
                            >
                                <ListIcon size={12} aria-hidden="true" />
                                List
                            </span>
                        </div>
                        <PermissionGuard module="Lead" action="create">
                            <Link
                                href="/leads/create"
                                className="btn-primary gap-1.5 whitespace-nowrap"
                            >
                                <Plus size={14} aria-hidden="true" />
                                Add lead
                            </Link>
                        </PermissionGuard>
                    </>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Total leads"
                    value={pagination.total || leads.length}
                    sublabel={`Page ${pagination.page} of ${Math.max(pagination.totalPages, 1)}`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Pipeline value"
                    value={formatCurrency(totalValue)}
                    sublabel={`Across ${leads.length} loaded leads`}
                    highlight
                />
                <MicroBentoCard
                    label="Qualified & late stage"
                    value={qualifiedOrWon}
                    sublabel={`${activeRate}% progression`}
                    visual="ring"
                    progress={activeRate}
                />
                <MicroBentoCard
                    label="High priority"
                    value={highPriority}
                    sublabel="Urgent follow-ups"
                    badge={highPriority > 0 ? 'Focus' : undefined}
                    badgeTone="warning"
                />
            </div>

            {/* Search & Filters */}
            <div className="space-y-3">
                <div className="ent-card p-3">
                    <div className="relative">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" size={15} aria-hidden="true" />
                        <input
                            type="text"
                            placeholder="Search by name, company, email, or phone..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="ent-input w-full pl-10 h-9"
                        />
                    </div>
                </div>

                <LeadFilterBar
                    filters={filters}
                    onFilterChange={handleFilterChange}
                    onClearFilters={handleClearFilters}
                />
            </div>

            {/* Content */}
            <div>
                {loading ? (
                    <LeadListSkeleton />
                ) : leads.length === 0 ? (
                    <LeadEmptyState />
                ) : (
                    <div className="ent-card overflow-hidden">
                        <div className="ent-table-container hidden md:block">
                            <table className="ent-table">
                                <thead>
                                    <tr>
                                        <th>Lead</th>
                                        <th>Contact</th>
                                        <th>Company</th>
                                        <th>Stage</th>
                                        <th>Priority</th>
                                        <th>Source</th>
                                        <th className="text-right">Value</th>
                                        <th className="text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {leads.map((lead) => (
                                        <tr key={lead.id}>
                                            <td>
                                                <div className="flex items-center gap-3">
                                                    <div className="w-9 h-9 rounded-full bg-[#111827] text-white flex items-center justify-center font-medium text-[12px] shrink-0">
                                                        {lead.name?.charAt(0).toUpperCase() || 'L'}
                                                    </div>
                                                    <div className="min-w-0">
                                                        <Link
                                                            href={`/leads/${lead.id}`}
                                                            className="text-[13px] font-medium text-[#0f172a] hover:underline block truncate max-w-[200px]"
                                                        >
                                                            {lead.name}
                                                        </Link>
                                                        {lead.jobTitle && (
                                                            <div className="text-[11.5px] text-[#64748b] truncate max-w-[200px]">{lead.jobTitle}</div>
                                                        )}
                                                    </div>
                                                </div>
                                            </td>
                                            <td>
                                                <div className="text-[12.5px] text-[#334155]">{lead.email || '—'}</div>
                                                <div className="text-[11.5px] text-[#64748b] mt-0.5">{lead.phone || '—'}</div>
                                            </td>
                                            <td>
                                                <div className="text-[13px] text-[#334155]">{lead.company || '—'}</div>
                                            </td>
                                            <td>
                                                <span className={`ent-badge capitalize ${getStatusBadge(lead.status)}`}>
                                                    <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden="true" />
                                                    {lead.status}
                                                </span>
                                            </td>
                                            <td>
                                                <span className={`ent-badge capitalize ${getPriorityBadge(lead.priority)}`}>
                                                    {lead.priority}
                                                </span>
                                            </td>
                                            <td>
                                                <div className="text-[12.5px] text-[#64748b] capitalize">
                                                    {lead.source ? lead.source.replace(/_/g, ' ') : 'Organic'}
                                                </div>
                                            </td>
                                            <td className="text-right">
                                                <div className="text-[13px] font-medium text-[#0f172a] tabular-nums">
                                                    {lead.value ? formatCurrency(parseFloat(lead.value)) : '—'}
                                                </div>
                                            </td>
                                            <td className="text-right">
                                                <div className="flex justify-end gap-1">
                                                    <Link
                                                        href={`/leads/${lead.id}`}
                                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-slate-900/[0.06] transition-colors"
                                                        title="View lead"
                                                        aria-label={`View ${lead.name}`}
                                                    >
                                                        <Eye size={14} aria-hidden="true" />
                                                    </Link>
                                                    <PermissionGuard module="Lead" action="update">
                                                        <Link
                                                            href={`/leads/${lead.id}/edit`}
                                                            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#c2410c] hover:bg-[#fff2e5] transition-colors"
                                                            title="Edit lead"
                                                            aria-label={`Edit ${lead.name}`}
                                                        >
                                                            <Edit size={14} aria-hidden="true" />
                                                        </Link>
                                                    </PermissionGuard>
                                                    <PermissionGuard module="Lead" action="delete">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDeleteClick(lead)}
                                                            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                                            title="Delete lead"
                                                            aria-label={`Delete ${lead.name}`}
                                                        >
                                                            <Trash2 size={14} aria-hidden="true" />
                                                        </button>
                                                    </PermissionGuard>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile card layout (< md) */}
                        <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Leads">
                            {leads.map((lead) => (
                                <li key={lead.id} className="p-4 space-y-3">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="w-9 h-9 rounded-full bg-[#111827] text-white flex items-center justify-center font-medium text-[12px] shrink-0" aria-hidden="true">
                                                {lead.name?.charAt(0).toUpperCase() || 'L'}
                                            </div>
                                            <div className="min-w-0">
                                                <Link href={`/leads/${lead.id}`} className="text-[13.5px] font-semibold text-[#0f172a] truncate block">
                                                    {lead.name}
                                                </Link>
                                                {lead.jobTitle && (
                                                    <p className="text-[11.5px] text-[#64748b] truncate">{lead.jobTitle}</p>
                                                )}
                                            </div>
                                        </div>
                                        <div className="flex flex-col items-end gap-1 shrink-0">
                                            <span className={`ent-badge capitalize ${getStatusBadge(lead.status)}`}>{lead.status}</span>
                                            <span className={`ent-badge capitalize ${getPriorityBadge(lead.priority)}`}>{lead.priority}</span>
                                        </div>
                                    </div>

                                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                                        <div className="min-w-0">
                                            <dt className="text-[11px] font-medium text-[#64748b]">Contact</dt>
                                            <dd className="text-[12.5px] text-[#0f172a] truncate">{lead.email || '—'}</dd>
                                            <dd className="text-[11.5px] text-[#64748b]">{lead.phone || '—'}</dd>
                                        </div>
                                        <div className="min-w-0">
                                            <dt className="text-[11px] font-medium text-[#64748b]">Company</dt>
                                            <dd className="text-[12.5px] text-[#0f172a] truncate">{lead.company || '—'}</dd>
                                        </div>
                                        <div>
                                            <dt className="text-[11px] font-medium text-[#64748b]">Source</dt>
                                            <dd className="text-[12.5px] text-[#334155] capitalize">
                                                {lead.source ? lead.source.replace(/_/g, ' ') : 'Organic'}
                                            </dd>
                                        </div>
                                        <div>
                                            <dt className="text-[11px] font-medium text-[#64748b]">Value</dt>
                                            <dd className="text-[13px] font-semibold text-[#0f172a] tabular-nums">
                                                {lead.value ? formatCurrency(parseFloat(lead.value)) : '—'}
                                            </dd>
                                        </div>
                                    </dl>

                                    <div className="flex items-center justify-end gap-2 pt-2.5 border-t border-slate-900/[0.06]">
                                        <Link
                                            href={`/leads/${lead.id}`}
                                            className="btn-secondary h-8 px-3 text-[12px]"
                                        >
                                            View
                                        </Link>
                                        <PermissionGuard module="Lead" action="update">
                                            <Link
                                                href={`/leads/${lead.id}/edit`}
                                                className="btn-secondary h-8 px-3 text-[12px]"
                                            >
                                                Edit
                                            </Link>
                                        </PermissionGuard>
                                        <PermissionGuard module="Lead" action="delete">
                                            <button
                                                type="button"
                                                onClick={() => handleDeleteClick(lead)}
                                                className="ent-button-danger h-8 px-3 text-[12px]"
                                            >
                                                Delete
                                            </button>
                                        </PermissionGuard>
                                    </div>
                                </li>
                            ))}
                        </ul>

                        {pagination.totalPages > 1 && (
                            <Pagination
                                page={pagination.page}
                                pageSize={pagination.limit}
                                total={pagination.total}
                                onPageChange={(nextPage) => setPagination(prev => ({ ...prev, page: nextPage }))}
                            />
                        )}
                    </div>
                )}

                <ConfirmDialog
                    isOpen={deleteDialog.isOpen}
                    onClose={() => setDeleteDialog({ isOpen: false, leadId: null, leadName: '' })}
                    onConfirm={handleDeleteConfirm}
                    title="Delete lead"
                    message={`Are you sure you want to delete "${deleteDialog.leadName}"? This action cannot be undone.`}
                    confirmText="Delete"
                    type="danger"
                    isLoading={deleting}
                />
            </div>
        </div>
    );
}
