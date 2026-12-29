'use client';

import { Award, ArrowLeft, Download, Mail, ShieldAlert, Edit2, CheckCircle, Clock, FileText } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useConfirm } from '@/context/ConfirmationContext';
import PageHeader from '@/components/ui/PageHeader';
import { InfoGrid, InfoField } from '@/components/ui/DetailBentoPrimitives';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { certificateApi, Certificate } from '@/lib/api/certificate';
import { formatDate, formatDateTime } from '@/lib/format';

export default function CertificateDetailsPage({ params }: { params: { id: string } }) {
    const router = useRouter();
    const toast = useToast();
    const { confirm } = useConfirm();
    const { can, user } = usePermission();

    const [certificate, setCertificate] = useState<Certificate | null>(null);
    const [loading, setLoading] = useState(true);
    const [actionLoading, setActionLoading] = useState(false);

    useEffect(() => {
        if (user && params.id) {
            loadCertificate();
        }
    }, [user, params.id]);

    const loadCertificate = async () => {
        try {
            setLoading(true);
            const res = await certificateApi.get(params.id);
            setCertificate(res.data);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to load certificate details');
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async () => {
        if (!certificate) return;
        if (!await confirm({ message: 'Are you sure you want to delete this certificate? This is permanent.', type: 'danger' })) return;
        try {
            setActionLoading(true);
            await certificateApi.delete(certificate.id);
            toast.success('Certificate deleted successfully');
            router.push('/hrms/certificates');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete certificate');
        } finally {
            setActionLoading(false);
        }
    };

    const handleIssue = async () => {
        if (!certificate) return;
        try {
            setActionLoading(true);
            await certificateApi.issue(certificate.id);
            toast.success('Certificate issued successfully');
            loadCertificate();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to issue certificate');
        } finally {
            setActionLoading(false);
        }
    };

    const handleGeneratePdf = async () => {
        if (!certificate) return;
        try {
            setActionLoading(true);
            await certificateApi.generatePdf(certificate.id);
            toast.success('PDF generated successfully');
            loadCertificate();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to generate PDF');
        } finally {
            setActionLoading(false);
        }
    };

    const handleSendEmail = async () => {
        if (!certificate) return;
        try {
            setActionLoading(true);
            await certificateApi.sendEmail(certificate.id);
            toast.success('Certificate sent via email successfully');
            loadCertificate();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to email certificate');
        } finally {
            setActionLoading(false);
        }
    };

    const handleDownload = async () => {
        if (!certificate) return;
        try {
            setActionLoading(true);
            const response = await certificateApi.downloadPdf(certificate.id);
            const url = window.URL.createObjectURL(new Blob([response]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `CERTIFICATE_${certificate.certificateNo}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            toast.success('Download started');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to download PDF');
        } finally {
            setActionLoading(false);
        }
    };

    const handleRevoke = async () => {
        if (!certificate) return;
        if (!await confirm({ message: 'Are you sure you want to revoke this certificate? This marks it permanently as invalid.', type: 'danger' })) return;
        try {
            setActionLoading(true);
            await certificateApi.revoke(certificate.id, 'Revoked by admin request');
            toast.success('Certificate revoked successfully');
            loadCertificate();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to revoke certificate');
        } finally {
            setActionLoading(false);
        }
    };

    if (user && !can('Certificate', 'read')) {
        return <AccessDenied />;
    }

    if (loading) {
        return (
            <div className="flex justify-center items-center py-24">
                <LoadingSpinner />
            </div>
        );
    }

    if (!certificate) {
        return (
            <div className="ent-card p-8 text-center text-[#64748b]">
                Certificate not found.
            </div>
        );
    }

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Certificate details"
                subtitle={`Reference: ${certificate.certificateNo}`}
                icon={Award}
                actions={
                    <div className="flex items-center gap-2">
                        <Link href="/hrms/certificates" className="btn-secondary h-9 gap-1.5">
                            <ArrowLeft size={14} /> Back to certificates
                        </Link>

                        {certificate.status === 'draft' && can('Certificate', 'update') && (
                            <Link href={`/hrms/certificates/${certificate.id}/edit`} className="btn-secondary h-9 gap-1.5">
                                <Edit2 size={14} /> Edit
                            </Link>
                        )}
                    </div>
                }
            />

            {certificate.status === 'revoked' && (
                <div className="bg-[#fdecec] text-[#be123c] rounded-xl p-4 flex items-start gap-3">
                    <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5" />
                    <div>
                        <h4 className="font-semibold text-[14px]">Document revoked</h4>
                        <p className="text-[12.5px] mt-1">
                            This certificate has been officially revoked and is no longer valid.
                        </p>
                        {certificate.remarks && (
                            <p className="text-[12px] font-mono mt-2 bg-white/70 px-3 py-2 rounded-xl">
                                Remarks: {certificate.remarks}
                            </p>
                        )}
                    </div>
                </div>
            )}

            {certificate.status === 'draft' && (
                <div className="bg-[#fff2e5] text-[#c2410c] rounded-xl p-4 flex items-start gap-3">
                    <Clock className="h-5 w-5 shrink-0 mt-0.5" />
                    <div className="space-y-2.5">
                        <div>
                            <h4 className="font-semibold text-[14px]">Draft mode</h4>
                            <p className="text-[12.5px] mt-0.5">
                                This certificate is a draft. Issue it to generate the PDF and share it with the recipient.
                            </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <button
                                onClick={handleIssue}
                                disabled={actionLoading}
                                className="btn-primary h-8.5 px-4 text-[12px]"
                            >
                                {actionLoading ? 'Processing…' : 'Issue certificate'}
                            </button>
                            <button
                                onClick={handleDelete}
                                disabled={actionLoading}
                                className="btn-secondary h-8.5 px-4 text-[12px]"
                            >
                                Delete draft
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {certificate.status === 'issued' && (
                <div className="bg-[#e6f7ee] text-[#15803d] rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                        <CheckCircle className="h-5 w-5 shrink-0 mt-0.5" />
                        <div>
                            <h4 className="font-semibold text-[14px]">Issued &amp; active</h4>
                            <p className="text-[12.5px] mt-0.5">
                                This certificate is issued and ready to share.
                                {certificate.emailSentAt && ` Emailed on ${formatDateTime(certificate.emailSentAt)}.`}
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                        {actionLoading ? (
                            <LoadingSpinner size="sm" />
                        ) : (
                            <>
                                <button
                                    onClick={handleGeneratePdf}
                                    className="btn-secondary h-8.5 px-3.5 text-[12px] gap-1.5"
                                >
                                    <FileText size={13} /> {certificate.pdfPath ? 'Regenerate PDF' : 'Generate PDF'}
                                </button>

                                {certificate.pdfPath && (
                                    <>
                                        <button
                                            onClick={handleDownload}
                                            className="btn-primary h-8.5 px-3.5 text-[12px] gap-1.5"
                                        >
                                            <Download size={13} /> Download
                                        </button>

                                        <button
                                            onClick={handleSendEmail}
                                            className="btn-secondary h-8.5 px-3.5 text-[12px] gap-1.5"
                                        >
                                            <Mail size={13} /> Email recipient
                                        </button>
                                    </>
                                )}

                                <button
                                    onClick={handleRevoke}
                                    className="ent-button-danger h-8.5 px-3.5 text-[12px] gap-1.5"
                                >
                                    <ShieldAlert size={13} /> Revoke
                                </button>
                            </>
                        )}
                    </div>
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                <div className="lg:col-span-2 space-y-5">
                    <div className="ent-card p-6">
                        <h3 className="text-[14.5px] font-semibold text-[#0f172a] border-b border-slate-900/[0.06] pb-3 mb-4">
                            Recipient details
                        </h3>

                        <InfoGrid columns={2}>
                            <InfoField
                                label="Full name"
                                value={
                                    certificate.employee
                                        ? `${certificate.employee.firstName} ${certificate.employee.lastName}`
                                        : 'Recruitment candidate'
                                }
                            />
                            <InfoField
                                label="Email address"
                                value={certificate.employee?.email || 'N/A'}
                            />
                            <InfoField
                                label="Recipient type"
                                value={<span className="capitalize">{certificate.recipientType}</span>}
                            />
                            <InfoField
                                label="Reference number"
                                value={certificate.certificateNo}
                                valueClassName="font-mono"
                            />
                        </InfoGrid>
                    </div>

                    <div className="ent-card p-6">
                        <h3 className="text-[14.5px] font-semibold text-[#0f172a] border-b border-slate-900/[0.06] pb-3 mb-4">
                            Certificate details
                        </h3>

                        <InfoGrid columns={2}>
                            <InfoField label="Title" value={certificate.title} />
                            <InfoField
                                label="Issue date"
                                value={formatDate(certificate.issuedDate, { locale: 'en-IN', day: '2-digit', month: 'long', year: 'numeric' })}
                            />

                            {certificate.type === 'course' && (
                                <>
                                    <InfoField label="Course name" value={certificate.courseName || '—'} />
                                    <InfoField label="Duration" value={certificate.duration || '—'} />
                                    <InfoField label="Grade" value={certificate.grade || '—'} />
                                    <InfoField label="Score" value={certificate.score || '—'} />
                                </>
                            )}

                            {certificate.type === 'internship' && (
                                <>
                                    <InfoField label="Internship role" value={certificate.internshipRole || '—'} />
                                    <InfoField label="Project name" value={certificate.projectName || '—'} />
                                    <InfoField label="Mentor / guide name" value={certificate.guideName || '—'} />
                                    <InfoField label="Duration" value={certificate.duration || '—'} />
                                </>
                            )}

                            {certificate.type === 'experience' && (
                                <>
                                    <InfoField label="Department" value={certificate.department || '—'} />
                                    <InfoField label="Designation" value={certificate.designation || '—'} />
                                </>
                            )}

                            {certificate.expiryDate && (
                                <InfoField
                                    label="Expiry date"
                                    value={formatDate(certificate.expiryDate, { locale: 'en-IN', day: '2-digit', month: 'long', year: 'numeric' })}
                                    valueClassName="text-[#be123c]"
                                />
                            )}
                        </InfoGrid>

                        {certificate.customFields && Object.keys(certificate.customFields).length > 0 && (
                            <div className="mt-5 border-t border-slate-900/[0.06] pt-4">
                                <label className="ent-label mb-3 block">Custom template variables</label>
                                <InfoGrid columns={2}>
                                    {Object.entries(certificate.customFields).map(([key, val]) => (
                                        <InfoField key={key} label={key} value={String(val || '—')} />
                                    ))}
                                </InfoGrid>
                            </div>
                        )}
                    </div>
                </div>

                <div className="space-y-5">
                    <div className="ent-card p-6">
                        <h3 className="text-[14.5px] font-semibold text-[#0f172a] border-b border-slate-900/[0.06] pb-3 mb-4">
                            Template &amp; file
                        </h3>

                        <InfoGrid columns={1}>
                            <InfoField
                                label="Design template"
                                value={certificate.template?.name || 'Default layout'}
                            />
                            <InfoField
                                label="Remarks"
                                value={
                                    <span className="font-normal text-[#475569]">
                                        {certificate.remarks || 'No internal remarks.'}
                                    </span>
                                }
                            />
                        </InfoGrid>

                        <div className="mt-5">
                            {certificate.pdfPath ? (
                                <div className="border-t border-slate-900/[0.06] pt-4">
                                    <div className="bg-[#e6f7ee] rounded-xl p-4 text-center space-y-2">
                                        <FileText className="h-7 w-7 text-[#15803d] mx-auto" />
                                        <span className="text-[13px] font-semibold text-[#15803d] block">PDF ready</span>
                                        <button
                                            onClick={handleDownload}
                                            className="btn-primary h-8 px-4 text-[12px] gap-1.5"
                                        >
                                            <Download size={12} /> Download PDF
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <div className="border-t border-slate-900/[0.06] pt-4 text-center text-[12.5px] text-[#64748b] space-y-2.5">
                                    <p>PDF not generated yet.</p>
                                    {certificate.status === 'issued' && (
                                        <button
                                            onClick={handleGeneratePdf}
                                            disabled={actionLoading}
                                            className="btn-primary w-full"
                                        >
                                            {actionLoading ? 'Generating…' : 'Generate PDF'}
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
