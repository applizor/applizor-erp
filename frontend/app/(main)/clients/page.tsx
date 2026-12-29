'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Search, Plus, Users, Eye, Edit, Trash2 } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { clientsApi } from '@/lib/api/clients';
import { PermissionGuard } from '@/components/PermissionGuard';
import { ClientListSkeleton } from '@/components/clients/ClientListSkeleton';
import { ClientEmptyState } from '@/components/clients/ClientEmptyState';
import { ClientFilterBar } from '@/components/clients/ClientFilterBar';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Pagination } from '@/components/ui/Pagination';
import { useToast } from '@/hooks/useToast';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';

const PAGE_LIMIT = 10;

export default function ClientsPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filters, setFilters] = useState({ clientType: '', status: '' });
  const [page, setPage] = useState(1);
  const [deleteDialog, setDeleteDialog] = useState<{ isOpen: boolean; clientId: string | null; clientName: string }>({
    isOpen: false,
    clientId: null,
    clientName: ''
  });

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      setDebouncedSearch(search);
    }, 300);
    return () => clearTimeout(timeoutId);
  }, [search]);

  const {
    data: clientsData,
    isPending,
    isError,
  } = useQuery({
    queryKey: ['clients', {
      page,
      limit: PAGE_LIMIT,
      search: debouncedSearch,
      clientType: filters.clientType,
      status: filters.status,
    }],
    queryFn: () => clientsApi.getAll({
      page,
      limit: PAGE_LIMIT,
      search: debouncedSearch,
      ...filters,
    }),
  });

  useEffect(() => {
    if (isError) toast.error('Failed to load clients');
  }, [isError, toast]);

  const clients: any[] = clientsData?.clients || [];
  const pagination = clientsData?.pagination || { page, limit: PAGE_LIMIT, total: 0, totalPages: 1 };
  const loading = isPending;

  const handleFilterChange = (key: string, value: string) => {
    setFilters(prev => ({ ...prev, [key]: value }));
    setPage(1);
  };

  const handleClearFilters = () => {
    setFilters({ clientType: '', status: '' });
    setPage(1);
  };

  const handleDeleteClick = (client: any) => {
    setDeleteDialog({
      isOpen: true,
      clientId: client.id,
      clientName: client.name
    });
  };

  const deleteMutation = useMutation({
    mutationFn: (clientId: string) => clientsApi.delete(clientId),
    onSuccess: () => {
      toast.success('Client deleted successfully');
      setDeleteDialog({ isOpen: false, clientId: null, clientName: '' });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || 'Failed to delete client');
    },
  });

  const deleting = deleteMutation.isPending;

  const handleDeleteConfirm = () => {
    if (!deleteDialog.clientId) return;
    deleteMutation.mutate(deleteDialog.clientId);
  };

  const getClientTypeBadge = (type: string) => {
    const styles = {
      customer: 'ent-badge-info',
      vendor: 'ent-badge-lavender',
      partner: 'ent-badge-success'
    };
    return styles[type as keyof typeof styles] || 'ent-badge-neutral';
  };

  const activeClients = clients.filter((c) => c.status === 'active').length;
  const customerCount = clients.filter((c) => c.clientType === 'customer').length;
  const partnerVendorCount = clients.filter((c) => c.clientType === 'vendor' || c.clientType === 'partner').length;
  const activePct = clients.length > 0 ? Math.round((activeClients / clients.length) * 100) : 0;

  return (
    <div className="space-y-4 animate-fade-in pb-16">
      <PageHeader
        title="Clients"
        subtitle={
          loading || clients.length === 0
            ? 'Manage customers, vendors, and billing contacts'
            : `${pagination.total} clients in directory`
        }
        icon={Users}
        actions={
          <PermissionGuard module="Client" action="create">
            <Link
              href="/clients/create"
              className="btn-primary gap-1.5 whitespace-nowrap"
            >
              <Plus size={14} aria-hidden="true" />
              Add client
            </Link>
          </PermissionGuard>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MicroBentoCard
          label="Total clients"
          value={pagination.total || clients.length}
          sublabel={`${clients.length} shown on page ${page}`}
          visual="bars"
        />
        <MicroBentoCard
          label="Active accounts"
          value={activeClients}
          sublabel={`${activePct}% active status`}
          visual="ring"
          progress={activePct}
          highlight
        />
        <MicroBentoCard
          label="Customers"
          value={customerCount}
          sublabel="Direct billing entities"
        />
        <MicroBentoCard
          label="Partners & vendors"
          value={partnerVendorCount}
          sublabel="External collaborators"
        />
      </div>

      {/* Search & Filters */}
      <div className="flex flex-col lg:flex-row gap-3 items-stretch lg:items-center">
        <div className="ent-card p-3 flex-1">
          <div className="relative flex items-center">
            <Search size={15} className="absolute left-3.5 text-[#64748b]" aria-hidden="true" />
            <input
              type="text"
              placeholder="Search by name, company, email, or tax ID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="ent-input w-full pl-10 h-9"
            />
          </div>
        </div>
        <ClientFilterBar
          filters={filters}
          onFilterChange={handleFilterChange}
          onClearFilters={handleClearFilters}
        />
      </div>

      {/* Table */}
      <div>
        {loading ? (
          <ClientListSkeleton />
        ) : clients.length === 0 ? (
          <ClientEmptyState />
        ) : (
          <div className="ent-card overflow-hidden">
            <div className="ent-table-container">
              <table className="ent-table">
                <thead>
                  <tr>
                    <th>Client</th>
                    <th>Contact</th>
                    <th>Location</th>
                    <th>Type</th>
                    <th>Status</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {clients.map((client) => (
                    <tr key={client.id} className="group">
                      <td>
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center font-semibold text-[13px] shrink-0">
                            {client.name.charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <Link
                              href={`/clients/${client.id}`}
                              className="text-[13.5px] font-medium text-[#0f172a] hover:underline block truncate max-w-[240px]"
                            >
                              {client.companyName || client.name}
                            </Link>
                            {client.companyName && (
                              <div className="text-[11.5px] text-[#64748b] truncate max-w-[240px]">{client.name}</div>
                            )}
                            {client.gstin && (
                              <div className="text-[11px] text-[#64748b] font-mono mt-0.5">Tax ID: {client.gstin}</div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="text-[12.5px] text-[#334155]">{client.email || '—'}</div>
                        <div className="text-[11.5px] text-[#64748b] mt-0.5">{client.phone || 'No phone'}</div>
                      </td>
                      <td>
                        <div className="text-[13px] text-[#334155]">
                          {client.city && client.state
                            ? `${client.city}, ${client.state}`
                            : client.city || client.state || '—'
                          }
                        </div>
                      </td>
                      <td>
                        <span className={`ent-badge capitalize ${getClientTypeBadge(client.clientType)}`}>
                          {client.clientType}
                        </span>
                      </td>
                      <td>
                        <span className={`ent-badge capitalize ${client.status === 'active' ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                          <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden="true" />
                          {client.status}
                        </span>
                      </td>
                      <td className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Link
                            href={`/clients/${client.id}`}
                            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-slate-900/[0.06] transition-colors"
                            title="View client"
                            aria-label={`View ${client.name}`}
                          >
                            <Eye size={14} aria-hidden="true" />
                          </Link>
                          <PermissionGuard module="Client" action="update">
                            <Link
                              href={`/clients/${client.id}/edit`}
                              className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#c2410c] hover:bg-[#fff2e5] transition-colors"
                              title="Edit client"
                              aria-label={`Edit ${client.name}`}
                            >
                              <Edit size={14} aria-hidden="true" />
                            </Link>
                          </PermissionGuard>
                          <PermissionGuard module="Client" action="delete">
                            <button
                              type="button"
                              onClick={() => handleDeleteClick(client)}
                              className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                              title="Delete client"
                              aria-label={`Delete ${client.name}`}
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

            {pagination.totalPages > 1 && (
              <Pagination
                page={pagination.page}
                pageSize={pagination.limit}
                total={pagination.total}
                onPageChange={setPage}
              />
            )}
          </div>
        )}
      </div>

      <ConfirmDialog
        isOpen={deleteDialog.isOpen}
        onClose={() => setDeleteDialog({ isOpen: false, clientId: null, clientName: '' })}
        onConfirm={handleDeleteConfirm}
        title="Delete client"
        message={`Are you sure you want to delete "${deleteDialog.clientName}"? This action cannot be undone.`}
        confirmText="Delete"
        cancelText="Cancel"
        type="danger"
        isLoading={deleting}
      />
    </div>
  );
}
