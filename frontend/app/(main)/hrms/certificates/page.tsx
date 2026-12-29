'use client';

import { Award, Plus, Download, Mail, Eye, Trash2, ShieldAlert, FileText, Settings, Search } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useConfirm } from '@/context/ConfirmationContext';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { certificateApi, Certificate } from '@/lib/api/certificate';
import { CertificateBulkActions } from '@/components/hrms/CertificateBulkActions';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { formatDate } from '@/lib/format';

function statusBadge(status: string): string {
    switch (status) {
        case 'issued':
            return 'ent-badge-success';
        case 'revoked':
            return 'ent-badge-danger';
        default:
            return 'ent-badge-warning';
    }
}

function typeBadge(type: string): string {
    switch (type) {
        case 'course':
            return 'ent-badge-info';
        case 'internship':
            return 'ent-badge-lavender';
        case 'experience':
            return 'ent-badge-success';
        default:
            return 'ent-badge-neutral';
    }
}

export default function CertificatesPage() {
    const toast = useToast();
    const { confirm } = useConfirm();
    const { can, user } = usePermission();

    const [certificates, setCertificates] = useState<Certificate[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [type, setType] = useState('');
    const [status, setStatus] = useState('');
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);

    useEffect(() => {
        setSelectedIds([]);
    }, [search, type, status, page]);

    useEffect(() => {
        if (user) {
            loadCertificates();
        }
    }, [user, search, type, status, page]);

    const loadCertificates = async () => {
        try {
            setLoading(true);
            const res = await certificateApi.list({
                search: search || undefined,
                type: type || undefined,
                status: status || undefined,
                page,
                limit: 10,
            });
            setCertificates(res.data.data);
            setTotalPages(res.data.totalPages);
            setSelectedIds(prev => prev.filter(id => res.data.data.some(cert => cert.id === id)));
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to load certificates');
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async (id: string) => {
        if (!await confirm({ message: 'Are you sure you want to delete this certificate? This action cannot be undone.', type: 'danger' })) return;
        try {
            setActionLoadingId(id);
            await certificateApi.delete(id);
            toast.success('Certificate deleted successfully');
            loadCertificates();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete certificate');
        } finally {
            setActionLoadingId(null);
        }
    };

    const handleSendEmail = async (id: string) => {
        try {
            setActionLoadingId(id);
            await certificateApi.sendEmail(id);
            toast.success('Certificate sent via email successfully');
            loadCertificates();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to email certificate');
        } finally {
            setActionLoadingId(null);
        }
    };

    const handleGeneratePdf = async (id: string) => {
        try {
            setActionLoadingId(id);
            await certificateApi.generatePdf(id);
            toast.success('PDF generated successfully');
            loadCertificates();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to generate PDF');
        } finally {
            setActionLoadingId(null);
        }
    };

    const handleRevoke = async (id: string) => {
        if (!await confirm({ message: 'Are you sure you want to revoke this certificate? It will mark it permanently as invalid/revoked.', type: 'danger' })) return;
        try {
            setActionLoadingId(id);
            await certificateApi.revoke(id, 'Manually revoked by administrator');
            toast.success('Certificate revoked successfully');
            loadCertificates();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to revoke certificate');
        } finally {
            setActionLoadingId(null);
        }
    };

    const handleDownload = async (id: string, certificateNo: string) => {
        try {
            setActionLoadingId(id);
            const response = await certificateApi.downloadPdf(id);
            const url = window.URL.createObjectURL(new Blob([response]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `CERTIFICATE_${certificateNo}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            toast.success('Download started');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to download PDF');
        } finally {
            setActionLoadingId(null);
        }
    };

    const handleIssue = async (id: string) => {
        try {
            setActionLoadingId(id);
            await certificateApi.issue(id);
            toast.success('Certificate issued successfully');
            loadCertificates();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to issue certificate');
        } finally {
            setActionLoadingId(null);
        }
    };

    const canUpdate = can('Certificate', 'update');
    const allSelected = certificates.length > 0 && selectedIds.length === certificates.length;
    const someSelected = selectedIds.length > 0 && !allSelected;

    const toggleSelectAll = () => {
        setSelectedIds(allSelected ? [] : certificates.map(cert => cert.id));
    };

    const toggleSelect = (id: string) => {
        setSelectedIds(prev => (prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]));
    };

    if (user && !can('Certificate', 'read')) {
        return <AccessDenied />;
    }

    const issuedCount = certificates.filter((c) => c.status === 'issued').length;
    const draftCount = certificates.filter((c) => c.status === 'draft').length;
    const pdfCount = certificates.filter((c) => Boolean(c.pdfPath)).length;
    const issuedRate = certificates.length > 0 ? Math.round((issuedCount / certificates.length) * 100) : 0;

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Certificates"
                subtitle="Issue and verify training, internship, and experience certificates"
                icon={Award}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        {can('CertificateTemplate', 'read') && (
                            <Link href="/settings/certificate-templates" className="btn-secondary h-9 gap-1.5">
                                <Settings size={14} /> Templates
                            </Link>
                        )}
                        {can('Certificate', 'create') && (
                            <Link href="/hrms/certificates/new" className="btn-primary h-9 gap-1.5">
                                <Plus size={14} /> New certificate
                            </Link>
                        )}
                    </div>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Certificates shown"
                    value={certificates.length}
                    sublabel={`Page ${page} of ${Math.max(totalPages, 1)}`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Issued"
                    value={issuedCount}
                    sublabel={`${issuedRate}% issued rate`}
                    visual="ring"
                    progress={issuedRate}
                    highlight
                />
                <MicroBentoCard
                    label="Drafts"
                    value={draftCount}
                    sublabel="Awaiting issue action"
                    badge={draftCount > 0 ? 'In draft' : undefined}
                    badgeTone="warning"
                />
                <MicroBentoCard
                    label="PDFs generated"
                    value={pdfCount}
                    sublabel={`${selectedIds.length} currently selected`}
                    visual="progress"
                    progress={certificates.length > 0 ? Math.round((pdfCount / certificates.length) * 100) : 0}
                />
            </div>

            <div className="ent-card p-3.5 flex flex-col md:flex-row md:items-center gap-3">
                <div className="flex-1 relative">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748b] pointer-events-none" />
                    <input
                        type="text"
                        placeholder="Search by certificate number, title, or course…"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="ent-input pl-9 h-9"
                    />
                </div>
                <div className="w-full md:w-48">
                    <CustomSelect
                        value={type}
                        onChange={(val) => setType(val)}
                        options={[
                            { label: 'All types', value: '' },
                            { label: 'Course certificate', value: 'course' },
                            { label: 'Internship certificate', value: 'internship' },
                            { label: 'Experience letter', value: 'experience' },
                            { label: 'Custom document', value: 'custom' }
                        ]}
                    />
                </div>
                <div className="w-full md:w-44">
                    <CustomSelect
                        value={status}
                        onChange={(val) => setStatus(val)}
                        options={[
                            { label: 'All statuses', value: '' },
                            { label: 'Draft', value: 'draft' },
                            { label: 'Issued', value: 'issued' },
                            { label: 'Revoked', value: 'revoked' }
                        ]}
                    />
                </div>
            </div>

            <CertificateBulkActions
                certificates={certificates}
                selectedIds={selectedIds}
                onSelectionChange={setSelectedIds}
                onCompleted={loadCertificates}
            />

            {loading ? (
                <div className="ent-card flex justify-center items-center py-16">
                    <LoadingSpinner />
                </div>
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container hidden md:block">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    {canUpdate && (
                                        <th className="w-10">
                                            <label className="inline-flex cursor-pointer items-center justify-center p-1">
                                                <input
                                                    type="checkbox"
                                                    checked={allSelected}
                                                    onChange={toggleSelectAll}
                                                    ref={(el) => { if (el) el.indeterminate = someSelected; }}
                                                    aria-label="Select all certificates on this page"
                                                    className="w-3.5 h-3.5 cursor-pointer rounded border-slate-300 text-[#111827]"
                                                />
                                            </label>
                                        </th>
                                    )}
                                    <th className="text-left">Ref number</th>
                                    <th className="text-left">Recipient</th>
                                    <th className="text-left">Type</th>
                                    <th className="text-left">Title</th>
                                    <th className="text-left">Issue date</th>
                                    <th className="text-left">Status</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {certificates.map((cert) => {
                                    const isActionLoading = actionLoadingId === cert.id;
                                    const isSelected = selectedIds.includes(cert.id);
                                    return (
                                        <tr key={cert.id} className={isSelected ? 'bg-[#e8f2ff]/40' : ''}>
                                            {canUpdate && (
                                                <td className="w-10">
                                                    <label className="inline-flex cursor-pointer items-center justify-center p-1">
                                                        <input
                                                            type="checkbox"
                                                            checked={isSelected}
                                                            onChange={() => toggleSelect(cert.id)}
                                                            aria-label={`Select certificate ${cert.certificateNo}`}
                                                            className="w-3.5 h-3.5 cursor-pointer rounded border-slate-300 text-[#111827]"
                                                        />
                                                    </label>
                                                </td>
                                            )}
                                            <td className="font-mono text-[#0f172a] font-medium whitespace-nowrap">
                                                {cert.certificateNo}
                                            </td>
                                            <td className="whitespace-nowrap">
                                                {cert.employee ? (
                                                    <div className="flex flex-col">
                                                        <span className="font-medium text-[#0f172a]">
                                                            {cert.employee.firstName} {cert.employee.lastName}
                                                        </span>
                                                        <span className="text-[11px] text-[#64748b]">
                                                            {cert.employee.employeeId} · {cert.employee.email}
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <span className="text-[#64748b]">Candidate / Other</span>
                                                )}
                                            </td>
                                            <td className="whitespace-nowrap">
                                                <span className={`ent-badge capitalize ${typeBadge(cert.type)}`}>
                                                    {cert.type}
                                                </span>
                                            </td>
                                            <td>
                                                <div className="font-medium text-[#0f172a]">{cert.title}</div>
                                                {cert.courseName && (
                                                    <div className="text-[11.5px] text-[#64748b]">{cert.courseName}</div>
                                                )}
                                            </td>
                                            <td className="whitespace-nowrap text-[#475569] tabular-nums">
                                                {formatDate(cert.issuedDate, { locale: 'en-IN', day: '2-digit', month: 'short', year: 'numeric' })}
                                            </td>
                                            <td className="whitespace-nowrap">
                                                <span className={`ent-badge capitalize ${statusBadge(cert.status)}`}>
                                                    {cert.status}
                                                </span>
                                            </td>
                                            <td className="text-right whitespace-nowrap">
                                                {isActionLoading ? (
                                                    <div className="inline-block"><LoadingSpinner size="sm" /></div>
                                                ) : (
                                                    <div className="flex justify-end gap-1">
                                                        <Link
                                                            href={`/hrms/certificates/${cert.id}`}
                                                            title="View details"
                                                            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-white transition-colors"
                                                        >
                                                            <Eye size={14} />
                                                        </Link>

                                                        {cert.status === 'draft' && (
                                                            <button
                                                                onClick={() => handleIssue(cert.id)}
                                                                title="Issue certificate"
                                                                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#c2410c] hover:bg-[#e6f7ee] hover:text-[#15803d] transition-colors"
                                                            >
                                                                <FileText size={14} />
                                                            </button>
                                                        )}

                                                        {cert.status === 'issued' && (
                                                            <>
                                                                {!cert.pdfPath ? (
                                                                    <button
                                                                        onClick={() => handleGeneratePdf(cert.id)}
                                                                        title="Generate PDF"
                                                                        className="w-8 h-8 rounded-lg flex items-center justify-center text-[#1d4ed8] hover:bg-[#e8f2ff] transition-colors"
                                                                    >
                                                                        <FileText size={14} />
                                                                    </button>
                                                                ) : (
                                                                    <button
                                                                        onClick={() => handleDownload(cert.id, cert.certificateNo)}
                                                                        title="Download PDF"
                                                                        className="w-8 h-8 rounded-lg flex items-center justify-center text-[#15803d] hover:bg-[#e6f7ee] transition-colors"
                                                                    >
                                                                        <Download size={14} />
                                                                    </button>
                                                                )}
                                                                <button
                                                                    onClick={() => handleSendEmail(cert.id)}
                                                                    title="Email to recipient"
                                                                    className="w-8 h-8 rounded-lg flex items-center justify-center text-[#6d28d9] hover:bg-[#f1ebff] disabled:opacity-40 transition-colors"
                                                                    disabled={!cert.pdfPath}
                                                                >
                                                                    <Mail size={14} />
                                                                </button>
                                                                <button
                                                                    onClick={() => handleRevoke(cert.id)}
                                                                    title="Revoke certificate"
                                                                    className="w-8 h-8 rounded-lg flex items-center justify-center text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                                                >
                                                                    <ShieldAlert size={14} />
                                                                </button>
                                                            </>
                                                        )}

                                                        {cert.status !== 'issued' && can('Certificate', 'delete') && (
                                                            <button
                                                                onClick={() => handleDelete(cert.id)}
                                                                title="Delete"
                                                                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                                            >
                                                                <Trash2 size={14} />
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                                {certificates.length === 0 && (
                                    <tr>
                                        <td colSpan={canUpdate ? 8 : 7} className="px-6 py-12 text-center text-[12.5px] text-[#64748b]">
                                            No certificates found.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>

                    {canUpdate && certificates.length > 0 && (
                        <div className="md:hidden flex items-center justify-between gap-3 border-b border-slate-900/[0.06] bg-[#f8fafc] px-4 py-2.5">
                            <label className="flex items-center gap-2 text-[12px] font-medium text-[#475569]">
                                <input
                                    type="checkbox"
                                    checked={allSelected}
                                    onChange={toggleSelectAll}
                                    ref={(el) => { if (el) el.indeterminate = someSelected; }}
                                    aria-label="Select all certificates on this page"
                                    className="w-3.5 h-3.5 cursor-pointer rounded border-slate-300 text-[#111827]"
                                />
                                Select all on this page
                            </label>
                            <span className="text-[11.5px] text-[#64748b] tabular-nums">{selectedIds.length} selected</span>
                        </div>
                    )}

                    <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Certificates">
                        {certificates.map((cert) => {
                            const isActionLoading = actionLoadingId === cert.id;
                            const isSelected = selectedIds.includes(cert.id);
                            return (
                                <li key={cert.id} className={`p-4 space-y-3 ${isSelected ? 'bg-[#e8f2ff]/40' : ''}`}>
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                            {canUpdate && (
                                                <label className="inline-flex shrink-0 cursor-pointer items-center justify-center p-1">
                                                    <input
                                                        type="checkbox"
                                                        checked={isSelected}
                                                        onChange={() => toggleSelect(cert.id)}
                                                        aria-label={`Select certificate ${cert.certificateNo}`}
                                                        className="w-3.5 h-3.5 cursor-pointer rounded border-slate-300 text-[#111827]"
                                                    />
                                                </label>
                                            )}
                                            <div className="min-w-0">
                                                <p className="font-mono text-[12px] font-medium text-[#0f172a] truncate">{cert.certificateNo}</p>
                                                <p className="font-semibold text-[#0f172a] text-[13.5px] truncate">{cert.title}</p>
                                                <p className="text-[11.5px] text-[#64748b] truncate">
                                                    {cert.employee ? `${cert.employee.firstName} ${cert.employee.lastName} · ${cert.employee.employeeId}` : 'Candidate / Other'}
                                                </p>
                                            </div>
                                        </div>
                                        <span className={`ent-badge shrink-0 capitalize ${statusBadge(cert.status)}`}>
                                            {cert.status}
                                        </span>
                                    </div>

                                    <dl className="grid grid-cols-2 gap-2 text-[12px]">
                                        <div>
                                            <dt className="text-[11px] font-medium text-[#64748b]">Type</dt>
                                            <dd className="font-medium text-[#0f172a] capitalize">{cert.type}</dd>
                                        </div>
                                        <div>
                                            <dt className="text-[11px] font-medium text-[#64748b]">Issued</dt>
                                            <dd className="font-medium text-[#0f172a] tabular-nums">{formatDate(cert.issuedDate, { locale: 'en-IN', day: '2-digit', month: 'short', year: 'numeric' })}</dd>
                                        </div>
                                    </dl>

                                    {isActionLoading ? (
                                        <div className="flex justify-end pt-2 border-t border-slate-900/[0.06]"><LoadingSpinner size="sm" /></div>
                                    ) : (
                                        <div className="flex flex-wrap justify-end gap-1.5 pt-2 border-t border-slate-900/[0.06]">
                                            <Link
                                                href={`/hrms/certificates/${cert.id}`}
                                                className="btn-secondary h-7.5 px-3 text-[11.5px]"
                                            >
                                                View
                                            </Link>
                                            {cert.status === 'draft' && (
                                                <button
                                                    onClick={() => handleIssue(cert.id)}
                                                    className="h-7.5 px-3 rounded-lg text-[11.5px] font-medium text-[#c2410c] bg-[#fff2e5]"
                                                >
                                                    Issue
                                                </button>
                                            )}
                                            {cert.status === 'issued' && (
                                                <>
                                                    {!cert.pdfPath ? (
                                                        <button
                                                            onClick={() => handleGeneratePdf(cert.id)}
                                                            className="h-7.5 px-3 rounded-lg text-[11.5px] font-medium text-[#1d4ed8] bg-[#e8f2ff]"
                                                        >
                                                            Generate PDF
                                                        </button>
                                                    ) : (
                                                        <button
                                                            onClick={() => handleDownload(cert.id, cert.certificateNo)}
                                                            className="h-7.5 px-3 rounded-lg text-[11.5px] font-medium text-[#15803d] bg-[#e6f7ee]"
                                                        >
                                                            Download
                                                        </button>
                                                    )}
                                                    <button
                                                        onClick={() => handleSendEmail(cert.id)}
                                                        disabled={!cert.pdfPath}
                                                        className="h-7.5 px-3 rounded-lg text-[11.5px] font-medium text-[#6d28d9] bg-[#f1ebff] disabled:opacity-50"
                                                    >
                                                        Email
                                                    </button>
                                                    <button
                                                        onClick={() => handleRevoke(cert.id)}
                                                        className="h-7.5 px-3 rounded-lg text-[11.5px] font-medium text-[#be123c] bg-[#fdecec]"
                                                    >
                                                        Revoke
                                                    </button>
                                                </>
                                            )}
                                            {cert.status !== 'issued' && can('Certificate', 'delete') && (
                                                <button
                                                    onClick={() => handleDelete(cert.id)}
                                                    className="ent-button-danger h-7.5 px-3 text-[11.5px]"
                                                >
                                                    Delete
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                        {certificates.length === 0 && (
                            <li className="px-6 py-12 text-center text-[#64748b] text-[12.5px]">No certificates found.</li>
                        )}
                    </ul>

                    {totalPages > 1 && (
                        <div className="flex items-center justify-between border-t border-slate-900/[0.06] px-6 py-3.5 bg-[#f8fafc]/70">
                            <div className="text-[12px] text-[#64748b] font-medium tabular-nums">
                                Page {page} of {totalPages}
                            </div>
                            <div className="flex gap-2">
                                <button
                                    onClick={() => setPage(p => Math.max(p - 1, 1))}
                                    disabled={page === 1}
                                    className="btn-secondary h-8 px-3 text-[12px]"
                                >
                                    Previous
                                </button>
                                <button
                                    onClick={() => setPage(p => Math.min(p + 1, totalPages))}
                                    disabled={page === totalPages}
                                    className="btn-secondary h-8 px-3 text-[12px]"
                                >
                                    Next
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
