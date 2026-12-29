'use client';

import { useEffect, useState } from 'react';
import { useRouter, useParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Edit, Trash2, Mail, MapPin, Building2, FileText, Calendar, Check, X, AlertCircle, Download, UserPlus, Users } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import api from '@/lib/api';
import { getBaseUrl, resolveUrl } from '@/lib/utils/url';
import { clientsApi } from '@/lib/api/clients';
import { quotationsApi } from '@/lib/api/quotations';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { PermissionGuard } from '@/components/PermissionGuard';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { MicroBentoCard, InfoGrid, InfoField } from '@/components/ui/DetailBentoPrimitives';
import { ProfileSkeleton } from '@/components/skeletons/ProfileSkeleton';
import { useCurrency } from '@/context/CurrencyContext';
import { ClientQuotationsDialog } from '@/components/clients/ClientQuotationsDialog';
import {
    getClientTeam,
    inviteClientTeamMember,
    updateClientTeamMember,
    removeClientTeamMember,
    type ClientTeamMember,
    type ClientTeamMemberStatus,
} from '@/lib/api/portal-team';
import { formatDate } from '@/lib/format';

const SERVER_URL = getBaseUrl();

export default function ClientDetailPage() {
    const router = useRouter();
    const params = useParams();
    const toast = useToast();
    const { confirm: confirmAction } = useConfirm();
    const { formatCurrency } = useCurrency();
    const [client, setClient] = useState<any>(null);
    const [documents, setDocuments] = useState<any[]>([]);
    const [activeTab, setActiveTab] = useState('overview');
    const [quotationsList, setQuotationsList] = useState<any[]>([]);
    const [quotationsTotal, setQuotationsTotal] = useState(0);
    const [showQuotationsDialog, setShowQuotationsDialog] = useState(false);
    const [loading, setLoading] = useState(true);
    const [deleteDialog, setDeleteDialog] = useState(false);
    const [deleting, setDeleting] = useState(false);

    const [rejectDialog, setRejectDialog] = useState(false);
    const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
    const [rejectReason, setRejectReason] = useState('');
    const [processingDoc, setProcessingDoc] = useState(false);

    const [team, setTeam] = useState<ClientTeamMember[]>([]);
    const [teamLoading, setTeamLoading] = useState(false);
    const [inviteName, setInviteName] = useState('');
    const [inviteEmail, setInviteEmail] = useState('');
    const [inviting, setInviting] = useState(false);
    const [busyTeamMemberId, setBusyTeamMemberId] = useState<string | null>(null);

    const clientId = typeof params.id === 'string' ? params.id : '';

    const { data: summary } = useQuery({
        queryKey: ['client-summary', clientId],
        queryFn: () => clientsApi.getSummary(clientId),
        enabled: !!clientId,
    });

    useEffect(() => {
        if (params.id) {
            loadClient(params.id as string);
            loadDocuments(params.id as string);
            loadTeam(params.id as string);
        }
    }, [params.id]);

    const loadTeam = async (id: string) => {
        try {
            setTeamLoading(true);
            const members = await getClientTeam(id);
            setTeam(members || []);
        } catch (error: any) {
            console.error('Failed to load client team', error);
        } finally {
            setTeamLoading(false);
        }
    };

    const handleInviteTeamMember = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!client || !inviteName.trim() || !inviteEmail.trim()) return;

        try {
            setInviting(true);
            await inviteClientTeamMember(client.id, {
                name: inviteName.trim(),
                email: inviteEmail.trim(),
            });
            toast.success('Portal team member invited');
            setInviteName('');
            setInviteEmail('');
            loadTeam(client.id);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to invite team member');
        } finally {
            setInviting(false);
        }
    };

    const handleToggleTeamMember = async (member: ClientTeamMember) => {
        if (!client) return;
        const nextStatus: Exclude<ClientTeamMemberStatus, 'invited'> =
            member.status === 'disabled' ? 'active' : 'disabled';

        if (nextStatus === 'disabled') {
            const ok = await confirmAction({
                title: 'Disable portal member',
                message: `${member.name} will no longer be able to sign in to the portal. Continue?`,
                type: 'warning',
                confirmText: 'Disable',
            });
            if (!ok) return;
        }

        try {
            setBusyTeamMemberId(member.id);
            await updateClientTeamMember(client.id, member.id, { status: nextStatus });
            toast.success(nextStatus === 'active' ? 'Member enabled' : 'Member disabled');
            loadTeam(client.id);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to update team member');
        } finally {
            setBusyTeamMemberId(null);
        }
    };

    const handleRemoveTeamMember = async (member: ClientTeamMember) => {
        if (!client) return;
        const ok = await confirmAction({
            title: 'Remove portal member',
            message: `Remove ${member.name} from this client's portal team? This cannot be undone.`,
            type: 'danger',
            confirmText: 'Remove',
        });
        if (!ok) return;

        try {
            setBusyTeamMemberId(member.id);
            await removeClientTeamMember(client.id, member.id);
            toast.success('Team member removed');
            loadTeam(client.id);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to remove team member');
        } finally {
            setBusyTeamMemberId(null);
        }
    };

    const loadClient = async (id: string) => {
        try {
            setLoading(true);
            const [clientRes, quotationsRes] = await Promise.all([
                clientsApi.getById(id),
                quotationsApi.getAll({ clientId: id, limit: 1000 }).catch(() => ({ quotations: [], pagination: null })),
            ]);

            setClient(clientRes.client || clientRes);

            const quotations = quotationsRes.quotations || [];
            setQuotationsList(quotations);
            setQuotationsTotal(quotationsRes.pagination?.total ?? quotations.length);
        } catch (error: any) {
            console.error(error);
            toast.error(error.response?.data?.error || 'Failed to load client data');
            router.push('/clients');
        } finally {
            setLoading(false);
        }
    };

    const loadDocuments = async (id: string) => {
        try {
            const { data } = await api.get(`/clients/${id}/documents`);
            setDocuments(data);
        } catch (error) {
            console.error('Failed to load documents:', error);
        }
    };

    const handleDelete = async () => {
        if (!client) return;
        setDeleting(true);
        try {
            await clientsApi.delete(client.id);
            toast.success('Client deleted successfully');
            router.push('/clients');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete client');
            setDeleting(false);
        }
    };

    const handleApproveDocument = async (docId: string) => {
        try {
            setProcessingDoc(true);
            await api.post(`/clients/${client.id}/documents/${docId}/approve`);
            toast.success('Document approved');
            loadDocuments(client.id);
        } catch (error: any) {
            toast.error('Failed to approve document');
        } finally {
            setProcessingDoc(false);
        }
    };

    const handleRejectDocument = async () => {
        if (!selectedDocId || !rejectReason) return;
        try {
            setProcessingDoc(true);
            await api.post(`/clients/${client.id}/documents/${selectedDocId}/reject`, { reason: rejectReason });
            toast.success('Document rejected');
            setRejectDialog(false);
            setRejectReason('');
            setSelectedDocId(null);
            loadDocuments(client.id);
        } catch (error: any) {
            toast.error('Failed to reject document');
        } finally {
            setProcessingDoc(false);
        }
    };

    const openRejectDialog = (docId: string) => {
        setSelectedDocId(docId);
        setRejectDialog(true);
    };

    const handleDownloadDocument = async (docId: string, docName: string, docFilePath: string) => {
        try {
            const res = await api.get(`/clients/${client.id}/documents/${docId}/download`, {
                responseType: 'blob'
            });
            const contentType = res.headers['content-type'];
            const blob = new Blob([res.data], { type: typeof contentType === 'string' ? contentType : 'application/octet-stream' });
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;

            let finalName = docName;
            if (!finalName.includes('.')) {
                const ext = docFilePath.split('.').pop();
                if (ext && ext.length <= 4) {
                    finalName = `${finalName}.${ext}`;
                }
            }

            link.setAttribute('download', finalName);
            document.body.appendChild(link);
            link.click();
            link.parentNode?.removeChild(link);
            window.URL.revokeObjectURL(url);
        } catch (error) {
            console.error('Download failed:', error);
            toast.error('Failed to download file');
        }
    };

    const handleDeleteDocument = async (docId: string, docName: string) => {
        if (!confirm(`Are you sure you want to delete ${docName}?`)) return;
        try {
            await api.delete(`/clients/${client.id}/documents/${docId}`);
            toast.success('Document deleted');
            loadDocuments(client.id);
        } catch (error) {
            toast.error('Failed to delete document');
        }
    };

    if (loading) {
        return (
            <div className="max-w-7xl mx-auto py-4">
                <ProfileSkeleton />
            </div>
        );
    }

    if (!client) {
        return null;
    }

    return (
        <div className="max-w-7xl mx-auto space-y-5 pb-16">
            {/* Header */}
            <div className="ent-page-header-container">
                <div className="flex items-start sm:items-center gap-4 min-w-0 flex-1">
                    <div className="w-14 h-14 rounded-full bg-[#111827] text-white relative overflow-hidden flex items-center justify-center shrink-0">
                        {client.profilePicture ? (
                            <img
                                src={`${SERVER_URL}${client.profilePicture}`}
                                alt={client.name}
                                className="absolute inset-0 w-full h-full object-cover"
                            />
                        ) : (
                            <span className="font-semibold text-[20px]">
                                {client.name?.charAt(0).toUpperCase() || 'C'}
                            </span>
                        )}
                    </div>
                    <div className="min-w-0 flex-1">
                        <Link
                            href="/clients"
                            className="text-[12px] font-medium text-[#64748b] hover:text-[#0f172a] transition-colors inline-flex items-center gap-1 mb-1"
                        >
                            <ArrowLeft size={12} aria-hidden="true" /> Clients
                        </Link>
                        <div className="flex flex-wrap items-center gap-2.5">
                            <h1 className="ent-page-title text-[21px] truncate">{client.name}</h1>
                            <span className={`ent-badge capitalize ${client.clientType === 'customer' ? 'ent-badge-info' : 'ent-badge-neutral'}`}>
                                {client.clientType}
                            </span>
                            <span className={`ent-badge capitalize ${client.status === 'active' ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden="true" />
                                {client.status}
                            </span>
                        </div>
                        {client.companyName && (
                            <p className="ent-page-subtitle truncate">{client.companyName}</p>
                        )}
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-start lg:justify-end">
                    <PermissionGuard module="Client" action="update">
                        <Link
                            href={`/clients/${client.id}/edit`}
                            className="btn-secondary gap-1.5 whitespace-nowrap"
                        >
                            <Edit size={14} aria-hidden="true" />
                            Edit
                        </Link>
                    </PermissionGuard>
                    <PermissionGuard module="Client" action="delete">
                        <button
                            type="button"
                            onClick={() => setDeleteDialog(true)}
                            className="ent-button-danger gap-1.5 whitespace-nowrap"
                        >
                            <Trash2 size={14} aria-hidden="true" />
                            Delete
                        </button>
                    </PermissionGuard>
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Total invoiced"
                    value={summary ? formatCurrency(summary.invoices.totalInvoiced) : '—'}
                    sublabel={`${quotationsTotal} quotations linked`}
                    highlight
                />
                <MicroBentoCard
                    label="Outstanding balance"
                    value={summary ? formatCurrency(summary.invoices.outstanding) : '—'}
                    sublabel={(summary?.invoices?.outstanding ?? 0) > 0 ? 'Balance due' : 'All settled'}
                    badge={(summary?.invoices?.outstanding ?? 0) > 0 ? 'Open' : undefined}
                    badgeTone="warning"
                />
                <MicroBentoCard
                    label="Projects & tasks"
                    value={summary ? summary.projects.total : '—'}
                    sublabel={`${summary ? summary.tasks.total : 0} linked tasks`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Portal & docs"
                    value={team.length}
                    sublabel={`${documents.length} client documents`}
                    visual="progress"
                    progress={documents.length > 0 ? Math.min(100, documents.length * 20) : 0}
                />
            </div>

            {/* Segmented Pill Tabs */}
            <div className="ent-seg-tabs" role="tablist" aria-label="Client sections">
                <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'overview'}
                    data-active={activeTab === 'overview'}
                    onClick={() => setActiveTab('overview')}
                    className="ent-seg-tab"
                >
                    Overview
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'documents'}
                    data-active={activeTab === 'documents'}
                    onClick={() => setActiveTab('documents')}
                    className="ent-seg-tab"
                >
                    Documents ({documents.length})
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'team'}
                    data-active={activeTab === 'team'}
                    onClick={() => setActiveTab('team')}
                    className="ent-seg-tab"
                >
                    Team ({team.length})
                </button>
            </div>

            {activeTab === 'overview' ? (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    {/* Main Info */}
                    <div className="lg:col-span-2 space-y-5">
                        {/* Contact Information */}
                        <div className="ent-card p-6">
                            <div className="flex items-center gap-2.5 pb-3 mb-4 border-b border-slate-900/[0.06]">
                                <span className="w-7 h-7 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                    <Mail size={14} aria-hidden="true" />
                                </span>
                                <h2 className="text-[14px] font-semibold text-[#0f172a]">Contact details</h2>
                            </div>
                            <InfoGrid columns={2}>
                                <InfoField label="Email" value={client.email || '—'} />
                                <InfoField label="Phone" value={client.phone || '—'} valueClassName="font-mono" />
                                <InfoField label="Mobile" value={client.mobile || '—'} valueClassName="font-mono" />
                                <InfoField
                                    label="Website"
                                    value={
                                        client.website ? (
                                            <a href={client.website} target="_blank" rel="noopener noreferrer" className="text-[#1d4ed8] hover:underline">
                                                {client.website}
                                            </a>
                                        ) : '—'
                                    }
                                />
                            </InfoGrid>
                        </div>

                        {/* Address */}
                        <div className="ent-card p-6">
                            <div className="flex items-center gap-2.5 pb-3 mb-4 border-b border-slate-900/[0.06]">
                                <span className="w-7 h-7 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
                                    <MapPin size={14} aria-hidden="true" />
                                </span>
                                <h2 className="text-[14px] font-semibold text-[#0f172a]">Address</h2>
                            </div>
                            <InfoGrid columns={2}>
                                <InfoField label="Street address" value={client.address || '—'} className="sm:col-span-2" />
                                <InfoField label="City" value={client.city || '—'} />
                                <InfoField label="State" value={client.state || '—'} />
                                <InfoField label="Country" value={client.country || '—'} />
                                <InfoField label="Postal code" value={client.pincode || '—'} valueClassName="font-mono" />
                            </InfoGrid>
                        </div>

                        {/* Business & Tax Details */}
                        <div className="ent-card p-6">
                            <div className="flex items-center gap-2.5 pb-3 mb-4 border-b border-slate-900/[0.06]">
                                <span className="w-7 h-7 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                                    <Building2 size={14} aria-hidden="true" />
                                </span>
                                <h2 className="text-[14px] font-semibold text-[#0f172a]">Company &amp; tax details</h2>
                            </div>
                            <InfoGrid columns={2}>
                                <InfoField label="Company name" value={client.companyName || '—'} />
                                <InfoField label="Tax name" value={client.taxName || '—'} />
                                <InfoField label="GSTIN" value={client.gstin || 'Not provided'} valueClassName="font-mono" />
                                <InfoField label="PAN" value={client.pan || 'Not provided'} valueClassName="font-mono" />
                            </InfoGrid>
                        </div>

                        {/* Notes */}
                        {client.notes && (
                            <div className="ent-card p-6">
                                <div className="flex items-center gap-2.5 pb-3 mb-4 border-b border-slate-900/[0.06]">
                                    <span className="w-7 h-7 rounded-full bg-[#eef2f6] text-[#475569] flex items-center justify-center shrink-0">
                                        <FileText size={14} aria-hidden="true" />
                                    </span>
                                    <h2 className="text-[14px] font-semibold text-[#0f172a]">Notes</h2>
                                </div>
                                <p className="text-[13px] text-[#334155] whitespace-pre-wrap leading-relaxed">{client.notes}</p>
                            </div>
                        )}
                    </div>

                    {/* Sidebar */}
                    <div className="space-y-5">
                        {/* Summary Metrics */}
                        <div className="ent-card ent-hero-tint p-5 space-y-3">
                            <h2 className="text-[14px] font-semibold text-[#0f172a] mb-1">Account summary</h2>
                            <button
                                type="button"
                                onClick={() => setShowQuotationsDialog(true)}
                                className="w-full flex items-center justify-between p-3.5 bg-white/80 hover:bg-white rounded-xl border border-slate-900/[0.06] transition-colors text-left"
                            >
                                <span className="text-[12.5px] font-medium text-[#1d4ed8]">Quotations</span>
                                <span className="text-[16px] font-semibold text-[#0f172a] tabular-nums">{quotationsTotal}</span>
                            </button>
                            <div className="flex items-center justify-between p-3.5 bg-white/80 rounded-xl border border-slate-900/[0.06]">
                                <span className="text-[12.5px] font-medium text-[#6d28d9]">Total invoiced</span>
                                <span className="text-[16px] font-semibold text-[#0f172a] tabular-nums">
                                    {summary ? formatCurrency(summary.invoices.totalInvoiced) : '—'}
                                </span>
                            </div>
                            <div className="flex items-center justify-between p-3.5 bg-[#e6f7ee]/80 rounded-xl border border-[#15803d]/10">
                                <span className="text-[12.5px] font-medium text-[#15803d]">Outstanding balance</span>
                                <span className="text-[16px] font-semibold text-[#15803d] tabular-nums">
                                    {summary ? formatCurrency(summary.invoices.outstanding) : '—'}
                                </span>
                            </div>
                            <div className="flex items-center justify-between p-3.5 bg-white/80 rounded-xl border border-slate-900/[0.06]">
                                <span className="text-[12.5px] font-medium text-[#475569]">Projects</span>
                                <span className="text-[16px] font-semibold text-[#0f172a] tabular-nums">
                                    {summary ? summary.projects.total : '—'}
                                </span>
                            </div>
                            <div className="flex items-center justify-between p-3.5 bg-white/80 rounded-xl border border-slate-900/[0.06]">
                                <span className="text-[12.5px] font-medium text-[#c2410c]">Tasks</span>
                                <span className="text-[16px] font-semibold text-[#0f172a] tabular-nums">
                                    {summary ? summary.tasks.total : '—'}
                                </span>
                            </div>
                        </div>

                        {/* Company Logo */}
                        {client.companyLogo && (
                            <div className="ent-card p-5">
                                <h2 className="text-[14px] font-semibold text-[#0f172a] mb-3">Company logo</h2>
                                <div className="w-full flex items-center justify-center py-3">
                                    <img
                                        src={`${SERVER_URL}${client.companyLogo}`}
                                        alt="Company Logo"
                                        className="max-w-full max-h-28 object-contain"
                                    />
                                </div>
                            </div>
                        )}

                        {/* Record Info */}
                        <div className="ent-card p-5 space-y-4">
                            <div className="flex items-center gap-2 pb-2.5 border-b border-slate-900/[0.06]">
                                <Calendar className="w-4 h-4 text-[#64748b]" aria-hidden="true" />
                                <h2 className="text-[14px] font-semibold text-[#0f172a]">Record details</h2>
                            </div>
                            <dl className="space-y-3">
                                <div>
                                    <dt className="text-[11.5px] font-medium text-[#64748b] mb-0.5">Created on</dt>
                                    <dd className="text-[13px] font-medium text-[#0f172a]">
                                        {formatDate(client.createdAt, { year: 'numeric', month: 'long', day: 'numeric' })}
                                    </dd>
                                </div>
                                <div>
                                    <dt className="text-[11.5px] font-medium text-[#64748b] mb-0.5">Last updated</dt>
                                    <dd className="text-[13px] font-medium text-[#0f172a]">
                                        {formatDate(client.updatedAt, { year: 'numeric', month: 'long', day: 'numeric' })}
                                    </dd>
                                </div>
                            </dl>
                        </div>
                    </div>
                </div>
            ) : activeTab === 'documents' ? (
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container hidden md:block">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th>Document</th>
                                    <th>Type</th>
                                    <th>Status</th>
                                    <th>Uploaded</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {documents.length === 0 ? (
                                    <tr>
                                        <td colSpan={5} className="text-center py-10 text-[#64748b] text-[13px]">
                                            No documents uploaded
                                        </td>
                                    </tr>
                                ) : (
                                    documents.map((doc) => (
                                        <tr key={doc.id}>
                                            <td>
                                                <div className="font-medium text-[#0f172a]">{doc.name}</div>
                                                {doc.rejectionReason && (
                                                    <div className="text-[11.5px] text-[#be123c] mt-1 flex items-center gap-1">
                                                        <AlertCircle size={11} aria-hidden="true" />
                                                        Reason: {doc.rejectionReason}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="text-[#475569]">{doc.type}</td>
                                            <td>
                                                <span className={`ent-badge capitalize ${
                                                    doc.status === 'approved'
                                                        ? 'ent-badge-success'
                                                        : doc.status === 'rejected'
                                                            ? 'ent-badge-danger'
                                                            : 'ent-badge-warning'
                                                }`}>
                                                    {doc.status}
                                                </span>
                                            </td>
                                            <td className="text-[#475569] text-[12.5px]">
                                                {formatDate(doc.createdAt)}
                                            </td>
                                            <td className="text-right">
                                                <div className="flex items-center justify-end gap-1">
                                                    <a
                                                        href={resolveUrl(doc.filePath)}
                                                        target="_blank"
                                                        rel="noreferrer"
                                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-slate-900/[0.06] transition-colors"
                                                        title="View"
                                                    >
                                                        <FileText size={14} aria-hidden="true" />
                                                    </a>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDownloadDocument(doc.id, doc.name, doc.filePath)}
                                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#1d4ed8] hover:bg-[#e8f2ff] transition-colors"
                                                        title="Download"
                                                    >
                                                        <Download size={14} aria-hidden="true" />
                                                    </button>
                                                    {(doc.status === 'pending' || doc.status === 'submitted') && (
                                                        <>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleApproveDocument(doc.id)}
                                                                disabled={processingDoc}
                                                                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#15803d] hover:bg-[#e6f7ee] transition-colors disabled:opacity-50"
                                                                title="Approve"
                                                            >
                                                                <Check size={14} aria-hidden="true" />
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => openRejectDialog(doc.id)}
                                                                disabled={processingDoc}
                                                                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#be123c] hover:bg-[#fdecec] transition-colors disabled:opacity-50"
                                                                title="Reject"
                                                            >
                                                                <X size={14} aria-hidden="true" />
                                                            </button>
                                                        </>
                                                    )}
                                                    <PermissionGuard module="Client" action="delete">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDeleteDocument(doc.id, doc.name)}
                                                            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                                            title="Delete"
                                                        >
                                                            <Trash2 size={14} aria-hidden="true" />
                                                        </button>
                                                    </PermissionGuard>
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile card layout (< md) */}
                    <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Client documents">
                        {documents.length === 0 ? (
                            <li className="text-center py-8 text-[#64748b] text-[13px]">
                                No documents uploaded
                            </li>
                        ) : (
                            documents.map((doc) => (
                                <li key={doc.id} className="p-4 space-y-2.5">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <p className="font-medium text-[#0f172a] text-[13px] truncate">{doc.name}</p>
                                            <p className="text-[11.5px] text-[#64748b]">{doc.type}</p>
                                        </div>
                                        <span className={`ent-badge capitalize shrink-0 ${
                                            doc.status === 'approved'
                                                ? 'ent-badge-success'
                                                : doc.status === 'rejected'
                                                    ? 'ent-badge-danger'
                                                    : 'ent-badge-warning'
                                        }`}>
                                            {doc.status}
                                        </span>
                                    </div>
                                    <p className="text-[12px] text-[#64748b]">{formatDate(doc.createdAt)}</p>
                                    {doc.rejectionReason && (
                                        <p className="text-[11.5px] text-[#be123c] flex items-center gap-1">
                                            <AlertCircle size={11} aria-hidden="true" /> Reason: {doc.rejectionReason}
                                        </p>
                                    )}
                                    <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-900/[0.06]">
                                        <a href={resolveUrl(doc.filePath)} target="_blank" rel="noreferrer" className="btn-secondary h-8 px-3 text-[12px]">
                                            View
                                        </a>
                                        <button type="button" onClick={() => handleDownloadDocument(doc.id, doc.name, doc.filePath)} className="btn-secondary h-8 px-3 text-[12px]">
                                            Download
                                        </button>
                                        {(doc.status === 'pending' || doc.status === 'submitted') && (
                                            <>
                                                <button type="button" onClick={() => handleApproveDocument(doc.id)} disabled={processingDoc} className="btn-secondary h-8 px-3 text-[12px] text-[#15803d]">
                                                    Approve
                                                </button>
                                                <button type="button" onClick={() => openRejectDialog(doc.id)} disabled={processingDoc} className="ent-button-danger h-8 px-3 text-[12px]">
                                                    Reject
                                                </button>
                                            </>
                                        )}
                                        <PermissionGuard module="Client" action="delete">
                                            <button type="button" onClick={() => handleDeleteDocument(doc.id, doc.name)} className="ent-button-danger h-8 px-3 text-[12px]">
                                                Delete
                                            </button>
                                        </PermissionGuard>
                                    </div>
                                </li>
                            ))
                        )}
                    </ul>
                </div>
            ) : (
                // Team Tab
                <div className="space-y-5">
                    <PermissionGuard module="Client" action="update">
                        <form onSubmit={handleInviteTeamMember} className="ent-card p-5">
                            <div className="flex items-center gap-2.5 pb-3 mb-4 border-b border-slate-900/[0.06]">
                                <span className="w-7 h-7 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                    <UserPlus size={14} aria-hidden="true" />
                                </span>
                                <h2 className="text-[14px] font-semibold text-[#0f172a]">Invite portal member</h2>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 md:items-end">
                                <div>
                                    <label className="ent-label mb-1.5" htmlFor="client-team-invite-name">Name</label>
                                    <input
                                        id="client-team-invite-name"
                                        type="text"
                                        className="ent-input"
                                        placeholder="e.g. Priya Sharma"
                                        value={inviteName}
                                        onChange={(e) => setInviteName(e.target.value)}
                                        maxLength={200}
                                        required
                                    />
                                </div>
                                <div>
                                    <label className="ent-label mb-1.5" htmlFor="client-team-invite-email">Email</label>
                                    <input
                                        id="client-team-invite-email"
                                        type="email"
                                        className="ent-input"
                                        placeholder="name@company.com"
                                        value={inviteEmail}
                                        onChange={(e) => setInviteEmail(e.target.value)}
                                        required
                                    />
                                </div>
                                <button
                                    type="submit"
                                    disabled={inviting || !inviteName.trim() || !inviteEmail.trim()}
                                    className="btn-primary whitespace-nowrap h-[38px]"
                                >
                                    {inviting ? 'Sending...' : 'Send invite'}
                                </button>
                            </div>
                            <p className="text-[11.5px] text-[#64748b] mt-3">
                                An invite email with a temporary password is sent. Project-level permissions can be configured per project under Members → Client team.
                            </p>
                        </form>
                    </PermissionGuard>

                    <div className="ent-card overflow-hidden">
                        <div className="px-5 py-4 border-b border-slate-900/[0.06] flex justify-between items-center">
                            <h2 className="text-[14px] font-semibold text-[#0f172a] flex items-center gap-2">
                                <Users size={15} className="text-[#64748b]" aria-hidden="true" />
                                Portal team ({team.length})
                            </h2>
                        </div>
                        <div className="ent-table-container hidden md:block">
                            <table className="ent-table">
                                <thead>
                                    <tr>
                                        <th>Member</th>
                                        <th>Status</th>
                                        <th>Last login</th>
                                        <th>Added</th>
                                        <th className="text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {teamLoading ? (
                                        <tr>
                                            <td colSpan={5} className="text-center py-8 text-[#64748b] text-[13px]">
                                                Loading portal team...
                                            </td>
                                        </tr>
                                    ) : team.length === 0 ? (
                                        <tr>
                                            <td colSpan={5} className="text-center py-8 text-[#64748b] text-[13px]">
                                                No portal team members yet.
                                            </td>
                                        </tr>
                                    ) : (
                                        team.map((member) => (
                                            <tr key={member.id}>
                                                <td>
                                                    <div className="flex items-center gap-3">
                                                        <div className="w-8 h-8 rounded-full bg-[#111827] text-white font-medium text-[12px] flex items-center justify-center shrink-0">
                                                            {member.name?.charAt(0)?.toUpperCase() || 'M'}
                                                        </div>
                                                        <div>
                                                            <div className="font-medium text-[#0f172a]">{member.name}</div>
                                                            <div className="text-[11.5px] text-[#64748b]">{member.email}</div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td>
                                                    <span className={`ent-badge capitalize ${member.status === 'active' ? 'ent-badge-success' : member.status === 'invited' ? 'ent-badge-warning' : 'ent-badge-neutral'}`}>
                                                        {member.status}
                                                    </span>
                                                </td>
                                                <td className="text-[#475569] text-[12.5px]">
                                                    {member.lastLogin ? formatDate(member.lastLogin) : 'Never'}
                                                </td>
                                                <td className="text-[#475569] text-[12.5px]">
                                                    {formatDate(member.createdAt)}
                                                </td>
                                                <td className="text-right">
                                                    <div className="flex items-center justify-end gap-1">
                                                        <PermissionGuard module="Client" action="update">
                                                            {member.status !== 'invited' && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleToggleTeamMember(member)}
                                                                    disabled={busyTeamMemberId === member.id}
                                                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#1d4ed8] hover:bg-[#e8f2ff] transition-colors disabled:opacity-50"
                                                                    title={member.status === 'disabled' ? 'Enable' : 'Disable'}
                                                                >
                                                                    {member.status === 'disabled' ? <Check size={14} /> : <X size={14} />}
                                                                </button>
                                                            )}
                                                            <button
                                                                type="button"
                                                                onClick={() => handleRemoveTeamMember(member)}
                                                                disabled={busyTeamMemberId === member.id}
                                                                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors disabled:opacity-50"
                                                                title="Remove"
                                                            >
                                                                <Trash2 size={14} aria-hidden="true" />
                                                            </button>
                                                        </PermissionGuard>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile card layout (< md) */}
                        <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Client portal team">
                            {teamLoading ? (
                                <li className="text-center py-8 text-[#64748b] text-[13px]">Loading portal team...</li>
                            ) : team.length === 0 ? (
                                <li className="text-center py-8 text-[#64748b] text-[13px]">No portal team members yet.</li>
                            ) : (
                                team.map((member) => (
                                    <li key={member.id} className="p-4 space-y-2.5">
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="flex items-center gap-3 min-w-0">
                                                <div className="w-8 h-8 rounded-full bg-[#111827] text-white font-medium text-[12px] flex items-center justify-center shrink-0" aria-hidden="true">
                                                    {member.name?.charAt(0)?.toUpperCase() || 'M'}
                                                </div>
                                                <div className="min-w-0">
                                                    <p className="font-medium text-[#0f172a] text-[13px] truncate">{member.name}</p>
                                                    <p className="text-[11.5px] text-[#64748b] truncate">{member.email}</p>
                                                </div>
                                            </div>
                                            <span className={`ent-badge capitalize shrink-0 ${member.status === 'active' ? 'ent-badge-success' : member.status === 'invited' ? 'ent-badge-warning' : 'ent-badge-neutral'}`}>
                                                {member.status}
                                            </span>
                                        </div>
                                        <dl className="grid grid-cols-2 gap-2">
                                            <div>
                                                <dt className="text-[11px] font-medium text-[#64748b]">Last login</dt>
                                                <dd className="text-[12.5px] text-[#334155]">{member.lastLogin ? formatDate(member.lastLogin) : 'Never'}</dd>
                                            </div>
                                            <div>
                                                <dt className="text-[11px] font-medium text-[#64748b]">Added</dt>
                                                <dd className="text-[12.5px] text-[#334155]">{formatDate(member.createdAt)}</dd>
                                            </div>
                                        </dl>
                                        <PermissionGuard module="Client" action="update">
                                            <div className="flex justify-end gap-2 pt-2 border-t border-slate-900/[0.06]">
                                                {member.status !== 'invited' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleToggleTeamMember(member)}
                                                        disabled={busyTeamMemberId === member.id}
                                                        className="btn-secondary h-8 px-3 text-[12px] disabled:opacity-50"
                                                    >
                                                        {member.status === 'disabled' ? 'Enable' : 'Disable'}
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => handleRemoveTeamMember(member)}
                                                    disabled={busyTeamMemberId === member.id}
                                                    className="ent-button-danger h-8 px-3 text-[12px] disabled:opacity-50"
                                                >
                                                    Remove
                                                </button>
                                            </div>
                                        </PermissionGuard>
                                    </li>
                                ))
                            )}
                        </ul>
                    </div>
                </div>
            )}

            <ClientQuotationsDialog
                isOpen={showQuotationsDialog}
                onClose={() => setShowQuotationsDialog(false)}
                quotations={quotationsList}
                clientName={client.name}
                total={quotationsTotal}
            />

            <ConfirmDialog
                isOpen={deleteDialog}
                onClose={() => setDeleteDialog(false)}
                onConfirm={handleDelete}
                title="Delete client"
                message={`Are you sure you want to delete "${client.name}"? This action cannot be undone.`}
                confirmText="Delete"
                cancelText="Cancel"
                type="danger"
                isLoading={deleting}
            />

            <Dialog
                isOpen={!!rejectDialog}
                onClose={() => setRejectDialog(false)}
                title="Reject document"
                maxWidth="sm"
            >
                <div className="space-y-4">
                    <div>
                        <label htmlFor="reject-reason" className="ent-label mb-1.5">Reason for rejection</label>
                        <textarea
                            id="reject-reason"
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder="e.g. Unclear image, expired document"
                            className="ent-textarea min-h-[100px] resize-none"
                            autoFocus
                        />
                    </div>
                    <div className="pt-2 flex justify-end gap-2">
                        <button
                            type="button"
                            onClick={() => setRejectDialog(false)}
                            className="btn-secondary"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={handleRejectDocument}
                            disabled={!rejectReason || processingDoc}
                            className="ent-button-danger"
                        >
                            {processingDoc ? 'Rejecting...' : 'Reject document'}
                        </button>
                    </div>
                </div>
            </Dialog>
        </div>
    );
}
