'use client';

import { useEffect, useState } from 'react';
import { useRouter, useParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Edit, Trash2, Mail, Phone, MapPin, Building2, FileText, Calendar, Check, X, AlertCircle, Download, UserPlus, Users } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import api from '@/lib/api';
import { getBaseUrl, resolveUrl } from '@/lib/utils/url';
import { clientsApi } from '@/lib/api/clients';
import { quotationsApi } from '@/lib/api/quotations';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { usePermission } from '@/hooks/usePermission';
import { PermissionGuard } from '@/components/PermissionGuard';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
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

// Used getBaseUrl() directly instead of static API_URL
const SERVER_URL = getBaseUrl();

export default function ClientDetailPage() {
    const router = useRouter();
    const params = useParams();
    const toast = useToast();
    const { can } = usePermission();
    const { confirm: confirmAction } = useConfirm();
    const { formatCurrency } = useCurrency();
    const [client, setClient] = useState<any>(null);
    const [documents, setDocuments] = useState<any[]>([]);
    const [activeTab, setActiveTab] = useState('overview'); // overview, documents, team
    const [quotationsList, setQuotationsList] = useState<any[]>([]);
    const [quotationsTotal, setQuotationsTotal] = useState(0);
    const [showQuotationsDialog, setShowQuotationsDialog] = useState(false);
    const [loading, setLoading] = useState(true);
    const [deleteDialog, setDeleteDialog] = useState(false);
    const [deleting, setDeleting] = useState(false);

    // Document Rejection
    const [rejectDialog, setRejectDialog] = useState(false);
    const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
    const [rejectReason, setRejectReason] = useState('');
    const [processingDoc, setProcessingDoc] = useState(false);

    // Portal Team (client team members)
    const [team, setTeam] = useState<ClientTeamMember[]>([]);
    const [teamLoading, setTeamLoading] = useState(false);
    const [inviteName, setInviteName] = useState('');
    const [inviteEmail, setInviteEmail] = useState('');
    const [inviting, setInviting] = useState(false);
    const [busyTeamMemberId, setBusyTeamMemberId] = useState<string | null>(null);

    const clientId = typeof params.id === 'string' ? params.id : '';

    // Counts + outstanding balance come from the backend aggregate — no capped 1000-invoice fetch.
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

    const loadTeam = async (clientId: string) => {
        try {
            setTeamLoading(true);
            const members = await getClientTeam(clientId);
            setTeam(members || []);
        } catch (error: any) {
            // Client read permission na ho to tab silently khali rahe — baaki page normal chalta hai.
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
                message: `${member.name} portal login band ho jayega. Continue?`,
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
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
                <ProfileSkeleton />
            </div>
        );
    }

    if (!client) {
        return null;
    }

    return (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
            {/* Header */}
            <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center bg-white p-5 rounded-md border border-gray-200 shadow-sm gap-4 mb-6">
                <div className="flex items-center gap-4">
                    <div className="p-4 bg-primary-900 rounded-md shadow-xl shadow-primary-900/20 relative overflow-hidden w-16 h-16 flex items-center justify-center">
                        {client.profilePicture ? (
                            <img
                                src={`${SERVER_URL}${client.profilePicture}`}
                                alt={client.name}
                                className="absolute inset-0 w-full h-full object-cover"
                            />
                        ) : (
                            <span className="text-white font-black text-2xl">
                                {client.name?.charAt(0).toUpperCase() || 'C'}
                            </span>
                        )}
                    </div>
                    <div>
                        <div className="flex items-center gap-2 mb-1">
                            <Link
                                href="/clients"
                                className="text-[10px] font-black text-gray-400 uppercase tracking-widest hover:text-primary-600 transition-colors flex items-center gap-1"
                            >
                                <ArrowLeft size={10} /> Registry
                            </Link>
                        </div>
                        <h1 className="text-2xl font-black text-gray-900 tracking-tight leading-none uppercase">{client.name}</h1>
                        <div className="mt-2 flex items-center gap-2">
                            <span className={`ent-badge ${client.clientType === 'customer' ? 'ent-badge-primary' : 'ent-badge-neutral'}`}>
                                {client.clientType}
                            </span>
                            <span className={`ent-badge ${client.status === 'active' ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                {client.status}
                            </span>
                        </div>
                    </div>
                </div>

                <div className="flex items-center gap-3">
                    <PermissionGuard module="Client" action="update">
                        <Link
                            href={`/clients/${client.id}/edit`}
                            className="px-4 py-2 bg-white border border-gray-200 text-gray-600 rounded-md text-[10px] font-black uppercase tracking-widest hover:bg-gray-50 hover:text-primary-600 transition-all flex items-center gap-2 shadow-sm"
                        >
                            <Edit size={14} /> Modify
                        </Link>
                    </PermissionGuard>
                    <PermissionGuard module="Client" action="delete">
                        <button
                            onClick={() => setDeleteDialog(true)}
                            className="px-4 py-2 bg-white border border-rose-100 text-rose-600 rounded-md text-[10px] font-black uppercase tracking-widest hover:bg-rose-50 transition-all flex items-center gap-2 shadow-sm"
                        >
                            <Trash2 size={14} /> Purge
                        </button>
                    </PermissionGuard>
                </div>
            </div>

            {/* Tabs */}
            <div className="flex gap-4 mb-6 border-b border-gray-200">
                <button
                    onClick={() => setActiveTab('overview')}
                    className={`pb-3 text-xs font-black uppercase tracking-widest ${activeTab === 'overview' ? 'text-primary-600 border-b-2 border-primary-600' : 'text-gray-400 hover:text-gray-600'}`}
                >
                    Overview
                </button>
                <button
                    onClick={() => setActiveTab('documents')}
                    className={`pb-3 text-xs font-black uppercase tracking-widest ${activeTab === 'documents' ? 'text-primary-600 border-b-2 border-primary-600' : 'text-gray-400 hover:text-gray-600'}`}
                >
                    Documents ({documents.length})
                </button>
                <button
                    onClick={() => setActiveTab('team')}
                    className={`pb-3 text-xs font-black uppercase tracking-widest ${activeTab === 'team' ? 'text-primary-600 border-b-2 border-primary-600' : 'text-gray-400 hover:text-gray-600'}`}
                >
                    Team ({team.length})
                </button>
            </div>

            {/* Content Grid */}
            {activeTab === 'overview' ? (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    {/* Main Info */}
                    <div className="lg:col-span-2 space-y-6">
                        {/* Contact Information */}
                        <div className="ent-card p-6">
                            <h2 className="text-sm font-black text-gray-900 mb-6 flex items-center gap-2 uppercase tracking-tight border-b border-gray-100 pb-2">
                                <Mail className="w-4 h-4 text-primary-600" />
                                Communication Protocols
                            </h2>
                            <dl className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                                <div className="ent-form-group">
                                    <dt className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">Digital Address</dt>
                                    <dd className="text-sm font-bold text-gray-900">{client.email || '-'}</dd>
                                </div>
                                <div className="ent-form-group">
                                    <dt className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">Telephony</dt>
                                    <dd className="text-sm font-bold text-gray-900 font-mono">{client.phone || '-'}</dd>
                                </div>
                                <div className="ent-form-group">
                                    <dt className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">Mobile</dt>
                                    <dd className="text-sm font-bold text-gray-900 font-mono">{client.mobile || '-'}</dd>
                                </div>
                                <div className="ent-form-group">
                                    <dt className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">Website</dt>
                                    <dd className="text-sm font-bold text-primary-600">
                                        {client.website ? (
                                            <a href={client.website} target="_blank" rel="noopener noreferrer" className="hover:underline flex items-center gap-1">
                                                {client.website}
                                            </a>
                                        ) : '-'}
                                    </dd>
                                </div>
                            </dl>
                        </div>

                        {/* Address */}
                        <div className="ent-card p-6">
                            <h2 className="text-sm font-black text-gray-900 mb-6 flex items-center gap-2 uppercase tracking-tight border-b border-gray-100 pb-2">
                                <MapPin className="w-4 h-4 text-primary-600" />
                                Geographic Coordinates
                            </h2>
                            <dl className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
                                <div className="sm:col-span-4 lg:col-span-4">
                                    <dt className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">Street Location</dt>
                                    <dd className="text-sm font-bold text-gray-900">{client.address || '-'}</dd>
                                </div>
                                <div>
                                    <dt className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">City / Metro</dt>
                                    <dd className="text-sm font-bold text-gray-900">{client.city || '-'}</dd>
                                </div>
                                <div>
                                    <dt className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">State / Province</dt>
                                    <dd className="text-sm font-bold text-gray-900">{client.state || '-'}</dd>
                                </div>
                                <div>
                                    <dt className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">Nation</dt>
                                    <dd className="text-sm font-bold text-gray-900">{client.country || '-'}</dd>
                                </div>
                                <div>
                                    <dt className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">Postal Code</dt>
                                    <dd className="text-sm font-bold text-gray-900 font-mono">{client.pincode || '-'}</dd>
                                </div>
                            </dl>
                        </div>

                        {/* Business Details */}
                        <div className="ent-card p-6">
                            <h2 className="text-sm font-black text-gray-900 mb-6 flex items-center gap-2 uppercase tracking-tight border-b border-gray-100 pb-2">
                                <Building2 className="w-4 h-4 text-primary-600" />
                                Fiscal Identity
                            </h2>
                            <dl className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                                <div>
                                    <dt className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">Company Name</dt>
                                    <dd className="text-sm font-bold text-gray-900">{client.companyName || '-'}</dd>
                                </div>
                                <div>
                                    <dt className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">Tax Name</dt>
                                    <dd className="text-sm font-bold text-gray-900">{client.taxName || '-'}</dd>
                                </div>
                                <div>
                                    <dt className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">GSTIN Identifier</dt>
                                    <dd className="text-sm font-bold text-gray-900 font-mono bg-gray-50 px-3 py-1.5 rounded-md border border-gray-200 inline-block">{client.gstin || 'N/A'}</dd>
                                </div>
                                <div>
                                    <dt className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1">PAN Reference</dt>
                                    <dd className="text-sm font-bold text-gray-900 font-mono bg-gray-50 px-3 py-1.5 rounded-md border border-gray-200 inline-block">{client.pan || 'N/A'}</dd>
                                </div>
                            </dl>
                        </div>

                        {/* Notes */}
                        {client.notes && (
                            <div className="ent-card p-6">
                                <h2 className="text-sm font-black text-gray-900 mb-4 flex items-center gap-2 uppercase tracking-tight border-b border-gray-100 pb-2">
                                    <FileText className="w-4 h-4 text-gray-400" />
                                    Internal Notes
                                </h2>
                                <p className="text-sm text-gray-600 whitespace-pre-wrap">{client.notes}</p>
                            </div>
                        )}
                    </div>

                    {/* Sidebar */}
                    <div className="space-y-6">
                        {/* Quick Stats */}
                        <div className="ent-card p-6">
                            <h2 className="text-sm font-black text-gray-900 mb-4 uppercase tracking-tight">Performance Metrics</h2>
                            <div className="space-y-4">
                                <div
                                    onClick={() => setShowQuotationsDialog(true)}
                                    className="flex items-center justify-between p-3 bg-primary-50/50 rounded-md border border-primary-100 cursor-pointer hover:bg-primary-50 transition-colors group"
                                >
                                    <span className="text-[10px] font-black text-primary-600 uppercase tracking-widest group-hover:text-primary-700 transition-colors">Quotations Generated</span>
                                    <span className="text-lg font-black text-gray-900 group-hover:text-primary-900 transition-colors">{quotationsTotal}</span>
                                </div>
                                <div className="flex items-center justify-between p-3 bg-violet-50/50 rounded-md border border-violet-100">
                                    <span className="text-[10px] font-black text-violet-600 uppercase tracking-widest">Invoices Issued</span>
                                    <span className="text-lg font-black text-gray-900">{summary ? formatCurrency(summary.invoices.totalInvoiced) : '—'}</span>
                                </div>
                                <div className="flex items-center justify-between p-3 bg-emerald-50/50 rounded-md border border-emerald-100">
                                    <span className="text-[10px] font-black text-emerald-600 uppercase tracking-widest">Outstanding Balance</span>
                                    <span className="text-lg font-black text-emerald-700">{summary ? formatCurrency(summary.invoices.outstanding) : '—'}</span>
                                </div>
                                <div className="flex items-center justify-between p-3 bg-sky-50/50 rounded-md border border-sky-100">
                                    <span className="text-[10px] font-black text-sky-600 uppercase tracking-widest">Projects</span>
                                    <span className="text-lg font-black text-gray-900">{summary ? summary.projects.total : '—'}</span>
                                </div>
                                <div className="flex items-center justify-between p-3 bg-amber-50/50 rounded-md border border-amber-100">
                                    <span className="text-[10px] font-black text-amber-600 uppercase tracking-widest">Tasks</span>
                                    <span className="text-lg font-black text-gray-900">{summary ? summary.tasks.total : '—'}</span>
                                </div>
                            </div>
                        </div>

                        {/* Company Logo */}
                        {client.companyLogo && (
                            <div className="ent-card p-6 flex flex-col items-center justify-center">
                                <h2 className="text-sm font-black text-gray-900 mb-4 w-full uppercase tracking-tight">Organization Identity</h2>
                                <div className="w-full relative flex items-center justify-center p-4 bg-gray-50 rounded-lg">
                                    <img
                                        src={`${SERVER_URL}${client.companyLogo}`}
                                        alt="Company Logo"
                                        className="max-w-full max-h-32 object-contain"
                                    />
                                </div>
                            </div>
                        )}

                        {/* Metadata */}
                        <div className="ent-card p-6">
                            <h2 className="text-sm font-black text-gray-900 mb-4 flex items-center gap-2 uppercase tracking-tight border-b border-gray-100 pb-2">
                                <Calendar className="w-4 h-4 text-gray-400" />
                                System Metadata
                            </h2>
                            <dl className="space-y-4">
                                <div>
                                    <dt className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">Record Inception</dt>
                                    <dd className="text-xs font-bold text-gray-900 font-mono">
                                        {formatDate(client.createdAt, {
                                            year: 'numeric',
                                            month: 'long',
                                            day: 'numeric'
                                        })}
                                    </dd>
                                </div>
                                <div>
                                    <dt className="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">Last Modification</dt>
                                    <dd className="text-xs font-bold text-gray-900 font-mono">
                                        {formatDate(client.updatedAt, {
                                            year: 'numeric',
                                            month: 'long',
                                            day: 'numeric'
                                        })}
                                    </dd>
                                </div>
                            </dl>
                        </div>
                    </div>
                </div>
            ) : activeTab === 'documents' ? (
                // Documents Tab
                <div className="ent-card overflow-hidden">
                    <div className="overflow-x-auto hidden md:block">
                        <table className="ent-table w-full">
                            <thead>
                                <tr>
                                    <th className="text-left pl-6">Document Name</th>
                                    <th>Type</th>
                                    <th>Status</th>
                                    <th>Uploaded At</th>
                                    <th className="text-right pr-6">Action</th>
                                </tr>
                            </thead>
                            <tbody>
                                {documents.length === 0 ? (
                                    <tr>
                                        <td colSpan={5} className="text-center py-8 text-slate-500 font-medium">
                                            No documents uploaded
                                        </td>
                                    </tr>
                                ) : (
                                    documents.map((doc) => (
                                        <tr key={doc.id}>
                                            <td className="pl-6">
                                                <div className="font-bold text-slate-900">{doc.name}</div>
                                                {doc.rejectionReason && (
                                                    <div className="text-[10px] text-rose-500 mt-1 flex items-center gap-1">
                                                        <AlertCircle size={10} />
                                                        Reason: {doc.rejectionReason}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="font-bold text-slate-500">{doc.type}</td>
                                            <td>
                                                <span className={`px-2 py-1 rounded text-[10px] font-black uppercase tracking-widest
                                                    ${doc.status === 'approved' ? 'bg-emerald-100 text-emerald-700' :
                                                        doc.status === 'rejected' ? 'bg-rose-100 text-rose-700' :
                                                            'bg-amber-100 text-amber-700'}`}
                                                >
                                                    {doc.status}
                                                </span>
                                            </td>
                                            <td className="font-bold text-slate-600 font-mono text-[10px]">
                                                {formatDate(doc.createdAt)}
                                            </td>
                                            <td className="pr-6 text-right">
                                                <div className="flex items-center justify-end gap-2">
                                                    <a
                                                        href={resolveUrl(doc.filePath)}
                                                        target="_blank"
                                                        rel="noreferrer"
                                                        className="p-1.5 text-slate-400 hover:text-slate-900 transition-colors"
                                                        title="View"
                                                    >
                                                        <FileText size={16} />
                                                    </a>
                                                    <button
                                                        onClick={() => handleDownloadDocument(doc.id, doc.name, doc.filePath)}
                                                        className="p-1.5 text-slate-400 hover:text-indigo-600 transition-colors"
                                                        title="Download"
                                                    >
                                                        <Download size={16} />
                                                    </button>
                                                    {(doc.status === 'pending' || doc.status === 'submitted') && (
                                                        <>
                                                            <button
                                                                onClick={() => handleApproveDocument(doc.id)}
                                                                disabled={processingDoc}
                                                                className="p-1.5 text-emerald-400 hover:text-emerald-600 transition-colors disabled:opacity-50"
                                                                title="Approve"
                                                            >
                                                                <Check size={16} />
                                                            </button>
                                                            <button
                                                                onClick={() => openRejectDialog(doc.id)}
                                                                disabled={processingDoc}
                                                                className="p-1.5 text-rose-400 hover:text-rose-600 transition-colors disabled:opacity-50"
                                                                title="Reject"
                                                            >
                                                                <X size={16} />
                                                            </button>
                                                        </>
                                                    )}
                                                    <PermissionGuard module="Client" action="delete">
                                                        <button
                                                            onClick={() => handleDeleteDocument(doc.id, doc.name)}
                                                            className="p-1.5 text-slate-400 hover:text-rose-600 transition-colors"
                                                            title="Delete"
                                                        >
                                                            <Trash2 size={16} />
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

                    {/* Mobile card layout (< md): same documents and actions as the table */}
                    <ul className="md:hidden divide-y divide-slate-100" aria-label="Client documents">
                        {documents.length === 0 ? (
                            <li className="text-center py-8 text-slate-500 font-medium text-xs">
                                No documents uploaded
                            </li>
                        ) : (
                            documents.map((doc) => (
                                <li key={doc.id} className="p-4 space-y-2">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <p className="font-bold text-slate-900 text-[11px] truncate">{doc.name}</p>
                                            <p className="text-[9px] font-bold text-slate-500 uppercase tracking-widest">{doc.type}</p>
                                        </div>
                                        <span className={`shrink-0 px-2 py-1 rounded text-[9px] font-black uppercase tracking-widest
                                            ${doc.status === 'approved' ? 'bg-emerald-100 text-emerald-700' :
                                                doc.status === 'rejected' ? 'bg-rose-100 text-rose-700' :
                                                    'bg-amber-100 text-amber-700'}`}>
                                            {doc.status}
                                        </span>
                                    </div>
                                    <p className="font-bold text-slate-600 font-mono text-[10px]">{formatDate(doc.createdAt)}</p>
                                    {doc.rejectionReason && (
                                        <p className="text-[10px] text-rose-600 flex items-center gap-1">
                                            <AlertCircle size={10} aria-hidden="true" /> Reason: {doc.rejectionReason}
                                        </p>
                                    )}
                                    <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100">
                                        <a
                                            href={resolveUrl(doc.filePath)}
                                            target="_blank"
                                            rel="noreferrer"
                                            className="px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest border border-slate-200 text-slate-600 rounded-md"
                                        >
                                            View
                                        </a>
                                        <button
                                            onClick={() => handleDownloadDocument(doc.id, doc.name, doc.filePath)}
                                            className="px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest border border-slate-200 text-slate-600 rounded-md"
                                        >
                                            Download
                                        </button>
                                        {(doc.status === 'pending' || doc.status === 'submitted') && (
                                            <>
                                                <button
                                                    onClick={() => handleApproveDocument(doc.id)}
                                                    disabled={processingDoc}
                                                    className="px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest border border-emerald-200 text-emerald-700 rounded-md disabled:opacity-50"
                                                >
                                                    Approve
                                                </button>
                                                <button
                                                    onClick={() => openRejectDialog(doc.id)}
                                                    disabled={processingDoc}
                                                    className="px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest border border-rose-200 text-rose-600 rounded-md disabled:opacity-50"
                                                >
                                                    Reject
                                                </button>
                                            </>
                                        )}
                                        <PermissionGuard module="Client" action="delete">
                                            <button
                                                onClick={() => handleDeleteDocument(doc.id, doc.name)}
                                                className="px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest border border-rose-200 text-rose-600 rounded-md"
                                            >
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
                // Team Tab — Client Portal Team (portal login identity per client)
                <div className="space-y-6">
                    <PermissionGuard module="Client" action="update">
                        <form onSubmit={handleInviteTeamMember} className="ent-card p-5">
                            <h2 className="text-sm font-black text-gray-900 mb-4 flex items-center gap-2 uppercase tracking-tight border-b border-gray-100 pb-2">
                                <UserPlus className="w-4 h-4 text-primary-600" />
                                Invite Portal Member
                            </h2>
                            <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 md:items-end">
                                <div>
                                    <label className="ent-label block mb-1" htmlFor="client-team-invite-name">Name</label>
                                    <input
                                        id="client-team-invite-name"
                                        type="text"
                                        className="ent-input w-full"
                                        placeholder="e.g. Priya Sharma"
                                        value={inviteName}
                                        onChange={(e) => setInviteName(e.target.value)}
                                        maxLength={200}
                                        required
                                    />
                                </div>
                                <div>
                                    <label className="ent-label block mb-1" htmlFor="client-team-invite-email">Email</label>
                                    <input
                                        id="client-team-invite-email"
                                        type="email"
                                        className="ent-input w-full"
                                        placeholder="name@company.com"
                                        value={inviteEmail}
                                        onChange={(e) => setInviteEmail(e.target.value)}
                                        required
                                    />
                                </div>
                                <button
                                    type="submit"
                                    disabled={inviting || !inviteName.trim() || !inviteEmail.trim()}
                                    className="px-4 py-2 bg-primary-600 text-white rounded-md text-[10px] font-black uppercase tracking-widest hover:bg-primary-700 transition-all disabled:bg-gray-300 disabled:cursor-not-allowed"
                                >
                                    {inviting ? 'Sending...' : 'Send Invite'}
                                </button>
                            </div>
                            <p className="text-[10px] text-gray-500 mt-3">
                                An invite email with a temporary password is sent. Portal access ke saath member
                                ko project-wise role flags se scope kiya jata hai (Projects → Members → Client team).
                            </p>
                        </form>
                    </PermissionGuard>

                    <div className="ent-card overflow-hidden">
                        <div className="p-4 border-b border-gray-100 bg-gray-50 flex justify-between items-center">
                            <h2 className="text-sm font-black text-gray-900 uppercase tracking-widest flex items-center gap-2">
                                <Users size={14} className="text-primary-600" />
                                Portal Team ({team.length})
                            </h2>
                        </div>
                        <div className="overflow-x-auto hidden md:block">
                            <table className="ent-table w-full">
                                <thead>
                                    <tr>
                                        <th className="text-left pl-6">Member</th>
                                        <th>Status</th>
                                        <th>Last Login</th>
                                        <th>Added</th>
                                        <th className="text-right pr-6">Action</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {teamLoading ? (
                                        <tr>
                                            <td colSpan={5} className="text-center py-8 text-slate-500 font-medium">
                                                Loading portal team...
                                            </td>
                                        </tr>
                                    ) : team.length === 0 ? (
                                        <tr>
                                            <td colSpan={5} className="text-center py-8 text-slate-500 font-medium">
                                                No portal team members yet.
                                            </td>
                                        </tr>
                                    ) : (
                                        team.map((member) => (
                                            <tr key={member.id}>
                                                <td className="pl-6">
                                                    <div className="flex items-center gap-3">
                                                        <div className="w-8 h-8 rounded-md bg-white border border-gray-200 text-gray-700 font-black text-xs flex items-center justify-center shadow-sm">
                                                            {member.name?.charAt(0)?.toUpperCase() || 'M'}
                                                        </div>
                                                        <div>
                                                            <div className="font-bold text-slate-900">{member.name}</div>
                                                            <div className="text-[10px] text-slate-500">{member.email}</div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td>
                                                    <span className={`ent-badge ${member.status === 'active' ? 'ent-badge-success' : member.status === 'invited' ? 'ent-badge-warning' : 'ent-badge-neutral'}`}>
                                                        {member.status}
                                                    </span>
                                                </td>
                                                <td className="font-bold text-slate-600 font-mono text-[10px]">
                                                    {member.lastLogin ? formatDate(member.lastLogin) : 'Never'}
                                                </td>
                                                <td className="font-bold text-slate-600 font-mono text-[10px]">
                                                    {formatDate(member.createdAt)}
                                                </td>
                                                <td className="pr-6 text-right">
                                                    <div className="flex items-center justify-end gap-2">
                                                        <PermissionGuard module="Client" action="update">
                                                            {member.status !== 'invited' && (
                                                                <button
                                                                    onClick={() => handleToggleTeamMember(member)}
                                                                    disabled={busyTeamMemberId === member.id}
                                                                    className="p-1.5 text-slate-400 hover:text-indigo-600 transition-colors disabled:opacity-50"
                                                                    title={member.status === 'disabled' ? 'Enable' : 'Disable'}
                                                                >
                                                                    {member.status === 'disabled' ? <Check size={16} /> : <X size={16} />}
                                                                </button>
                                                            )}
                                                            <button
                                                                onClick={() => handleRemoveTeamMember(member)}
                                                                disabled={busyTeamMemberId === member.id}
                                                                className="p-1.5 text-slate-400 hover:text-rose-600 transition-colors disabled:opacity-50"
                                                                title="Remove"
                                                            >
                                                                <Trash2 size={16} />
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

                        {/* Mobile card layout (< md): same team data and actions as the table */}
                        <ul className="md:hidden divide-y divide-slate-100" aria-label="Client portal team">
                            {teamLoading ? (
                                <li className="text-center py-8 text-slate-500 font-medium text-xs">Loading portal team...</li>
                            ) : team.length === 0 ? (
                                <li className="text-center py-8 text-slate-500 font-medium text-xs">No portal team members yet.</li>
                            ) : (
                                team.map((member) => (
                                    <li key={member.id} className="p-4 space-y-2">
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="flex items-center gap-3 min-w-0">
                                                <div className="w-8 h-8 rounded-md bg-white border border-gray-200 text-gray-700 font-black text-xs flex items-center justify-center shadow-sm shrink-0" aria-hidden="true">
                                                    {member.name?.charAt(0)?.toUpperCase() || 'M'}
                                                </div>
                                                <div className="min-w-0">
                                                    <p className="font-bold text-slate-900 text-[11px] truncate">{member.name}</p>
                                                    <p className="text-[10px] text-slate-500 truncate">{member.email}</p>
                                                </div>
                                            </div>
                                            <span className={`ent-badge shrink-0 ${member.status === 'active' ? 'ent-badge-success' : member.status === 'invited' ? 'ent-badge-warning' : 'ent-badge-neutral'}`}>
                                                {member.status}
                                            </span>
                                        </div>
                                        <dl className="grid grid-cols-2 gap-2">
                                            <div>
                                                <dt className="text-[9px] font-black uppercase tracking-widest text-slate-500">Last login</dt>
                                                <dd className="font-bold text-slate-600 font-mono text-[10px]">{member.lastLogin ? formatDate(member.lastLogin) : 'Never'}</dd>
                                            </div>
                                            <div>
                                                <dt className="text-[9px] font-black uppercase tracking-widest text-slate-500">Added</dt>
                                                <dd className="font-bold text-slate-600 font-mono text-[10px]">{formatDate(member.createdAt)}</dd>
                                            </div>
                                        </dl>
                                        <PermissionGuard module="Client" action="update">
                                            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                                                {member.status !== 'invited' && (
                                                    <button
                                                        onClick={() => handleToggleTeamMember(member)}
                                                        disabled={busyTeamMemberId === member.id}
                                                        className="px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest border border-slate-200 text-slate-600 rounded-md disabled:opacity-50"
                                                    >
                                                        {member.status === 'disabled' ? 'Enable' : 'Disable'}
                                                    </button>
                                                )}
                                                <button
                                                    onClick={() => handleRemoveTeamMember(member)}
                                                    disabled={busyTeamMemberId === member.id}
                                                    className="px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest border border-rose-200 text-rose-600 rounded-md disabled:opacity-50"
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

            {/* Delete Confirmation Dialog */}
            <ConfirmDialog
                isOpen={deleteDialog}
                onClose={() => setDeleteDialog(false)}
                onConfirm={handleDelete}
                title="Delete Client"
                message={`Are you sure you want to delete "${client.name}"? This action cannot be undone.`}
                confirmText="Delete"
                cancelText="Cancel"
                type="danger"
                isLoading={deleting}
            />

            {/* Reject Document Dialog */}
            <Dialog
                isOpen={!!rejectDialog}
                onClose={() => setRejectDialog(false)}
                title="Reject Document"
                maxWidth="sm"
            >
                <div className="space-y-4">
                    <div>
                        <label htmlFor="reject-reason" className="block text-xs font-bold text-slate-700 uppercase tracking-wide mb-1.5">Reason for Rejection</label>
                        <textarea
                            id="reject-reason"
                            value={rejectReason}
                            onChange={(e) => setRejectReason(e.target.value)}
                            placeholder="e.g. Unclear image, expired document"
                            className="w-full px-3 py-2 border border-slate-200 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-rose-500 focus:border-transparent font-medium min-h-[100px] resize-none"
                            autoFocus
                        />
                    </div>
                    <div className="pt-2 flex gap-3">
                        <button
                            onClick={() => setRejectDialog(false)}
                            className="flex-1 px-4 py-2 border border-slate-200 text-slate-600 rounded-md text-sm font-bold hover:bg-slate-50 transition-colors"
                        >
                            Cancel
                        </button>
                        <button
                            onClick={handleRejectDocument}
                            disabled={!rejectReason || processingDoc}
                            className="flex-1 px-4 py-2 bg-rose-600 text-white rounded-md text-sm font-bold hover:bg-rose-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {processingDoc ? 'Rejecting...' : 'Reject Document'}
                        </button>
                    </div>
                </div>
            </Dialog>
        </div>
    );
}
