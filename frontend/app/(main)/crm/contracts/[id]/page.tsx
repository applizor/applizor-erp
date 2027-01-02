'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ArrowLeft, Send, Edit, Download, Mail, Eye, Calendar, History, FileText, CheckCircle, Activity, Globe, Smartphone, Monitor } from 'lucide-react';
import Link from 'next/link';
import { useToast } from '@/hooks/useToast';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { formatCurrency as formatCurrencyValue, formatDate, formatDateTime } from '@/lib/format';
import { saveBlobResponse } from '@/lib/download';

export default function ContractDetailsPage({ params }: { params: { id: string } }) {
    const toast = useToast();
    const [loading, setLoading] = useState(true);
    const [contract, setContract] = useState<any>(null);
    const [activeTab, setActiveTab] = useState<'overview' | 'tracking'>('overview');
    const [sending, setSending] = useState(false);
    const [downloadingPdf, setDownloadingPdf] = useState(false);
    const [useLetterhead, setUseLetterhead] = useState(true);
    const [letterheadMode, setLetterheadMode] = useState<'MODE_A' | 'MODE_B'>('MODE_A');

    useEffect(() => {
        fetchContract();
    }, []);

    const fetchContract = async () => {
        try {
            const res = await api.get(`/contracts/${params.id}`);
            setContract(res.data);
        } catch (error) {
            console.error(error);
            toast.error('Failed to load contract');
        } finally {
            setLoading(false);
        }
    };

    const handleCompanySign = async () => {
        if (!confirm('Are you sure you want to digitally sign this contract as the authorized company representative?')) return;

        setSending(true);
        try {
            const canvas = document.createElement('canvas');
            canvas.width = 400;
            canvas.height = 100;
            const ctx = canvas.getContext('2d');
            if (ctx) {
                ctx.fillStyle = 'white';
                ctx.fillRect(0, 0, 400, 100);
                ctx.font = 'bold 24px Arial';
                ctx.fillStyle = '#065f46';
                ctx.fillText('Authorized Signatory', 20, 40);
                ctx.font = '16px monospace';
                ctx.fillStyle = '#333';
                ctx.fillText(`Date: ${formatDate(new Date())}`, 20, 70);
            }
            const signature = canvas.toDataURL();

            await api.post(`/contracts/${params.id}/sign-company`, { signature });
            toast.success('Contract signed successfully');
            fetchContract();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to sign contract');
        } finally {
            setSending(false);
        }
    };

    const handleDownloadPdf = async () => {
        if (!contract) return;
        setDownloadingPdf(true);
        try {
            const response = await api.get(`/contracts/${contract.id}/pdf`, {
                params: { useLetterhead, letterheadMode },
                responseType: 'blob'
            });
            saveBlobResponse(response, `Contract-${contract.title}.pdf`);
            toast.success('Contract PDF downloaded');
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to download PDF');
        } finally {
            setDownloadingPdf(false);
        }
    };

    const handleSend = async () => {
        setSending(true);
        try {
            await api.post(`/contracts/${params.id}/send`);
            toast.success('Contract sent to client successfully');
            fetchContract();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to send contract');
        } finally {
            setSending(false);
        }
    };

    if (loading) {
        return (
            <div className="flex justify-center items-center h-96">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    const getStatusBadge = (status: string) => {
        const styles: Record<string, string> = {
            draft: 'ent-badge ent-badge-neutral',
            sent: 'ent-badge ent-badge-info',
            viewed: 'ent-badge ent-badge-warning',
            signed: 'ent-badge ent-badge-success',
            expired: 'ent-badge ent-badge-danger',
            cancelled: 'ent-badge ent-badge-neutral'
        };
        const label = status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Draft';
        return (
            <span className={styles[status] || styles.draft}>
                <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden="true" />
                {label}
            </span>
        );
    };

    if (!contract) {
        return (
            <div className="ent-card p-12 text-center text-[#64748b] text-[13px]">
                Contract not found.
            </div>
        );
    }

    const stats = [
        { label: 'Contract value', value: formatCurrencyValue(contract.contractValue, contract.currency || 'INR'), icon: FileText, pillBg: 'bg-[#e6f7ee] text-[#15803d]' },
        { label: 'Total views', value: contract.viewCount || 0, icon: Eye, pillBg: 'bg-[#e8f2ff] text-[#1d4ed8]' },
        { label: 'Email opens', value: contract.emailOpens || 0, icon: Mail, pillBg: 'bg-[#f1ebff] text-[#6d28d9]' },
        { label: 'Last viewed', value: contract.lastViewedAt ? formatDate(contract.lastViewedAt) : 'Never', icon: Calendar, pillBg: 'bg-[#fff2e5] text-[#c2410c]' },
    ];

    return (
        <div className="max-w-6xl mx-auto space-y-5 pb-16 animate-fade-in">
            {/* Header */}
            <div className="ent-page-header-container">
                <div className="min-w-0 flex-1">
                    <Link
                        href="/crm/contracts"
                        className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#64748b] hover:text-[#0f172a] transition-colors mb-2"
                    >
                        <ArrowLeft size={13} aria-hidden="true" />
                        Back to contracts
                    </Link>
                    <h1 className="ent-page-title text-[22px] break-words">{contract.title}</h1>
                    <div className="flex flex-wrap items-center gap-2.5 mt-2">
                        {getStatusBadge(contract.status)}
                        <span className="text-[12px] text-[#64748b]">
                            Client: <span className="font-medium text-[#0f172a]">{contract.client.name}</span>
                        </span>
                        {contract.project && (
                            <span className="text-[12px] text-[#64748b]">
                                · Project: <span className="font-medium text-[#0f172a]">{contract.project.name}</span>
                            </span>
                        )}
                        {contract.contractType && (
                            <span className="text-[12px] text-[#64748b]">
                                · Type: <span className="font-medium text-[#0f172a]">{contract.contractType}</span>
                            </span>
                        )}
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-start lg:justify-end">
                    {!contract.companySignature && (
                        <button
                            type="button"
                            onClick={handleCompanySign}
                            disabled={sending}
                            className="btn-secondary gap-1.5 whitespace-nowrap"
                        >
                            <CheckCircle size={14} aria-hidden="true" />
                            Sign as company
                        </button>
                    )}

                    {contract.status === 'draft' && (
                        <Link
                            href={`/crm/contracts/${params.id}/edit`}
                            className="btn-secondary gap-1.5 whitespace-nowrap"
                        >
                            <Edit size={14} aria-hidden="true" />
                            Edit
                        </Link>
                    )}
                    {contract.status === 'draft' && (
                        <button
                            type="button"
                            onClick={handleSend}
                            disabled={sending}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Send size={14} aria-hidden="true" />
                            Publish &amp; send
                        </button>
                    )}
                    {(contract.status === 'sent' || contract.status === 'signed') && (
                        <button
                            type="button"
                            onClick={handleSend}
                            disabled={sending}
                            className="btn-secondary gap-1.5 whitespace-nowrap"
                        >
                            <Send size={14} aria-hidden="true" />
                            Resend email
                        </button>
                    )}

                    <div className="inline-flex items-center gap-2 rounded-lg bg-white/80 border border-slate-900/[0.08] px-3 py-1.5">
                        <label htmlFor="useLetterhead" className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#334155] cursor-pointer select-none whitespace-nowrap">
                            <input
                                type="checkbox"
                                id="useLetterhead"
                                checked={useLetterhead}
                                onChange={(e) => setUseLetterhead(e.target.checked)}
                                className="w-3.5 h-3.5 rounded border-slate-300 text-[#111827] focus:ring-slate-900 cursor-pointer"
                            />
                            Letterhead
                        </label>
                        {useLetterhead && (
                            <div className="w-32">
                                <CustomSelect
                                    value={letterheadMode}
                                    onChange={(val) => setLetterheadMode(val as 'MODE_A' | 'MODE_B')}
                                    searchable={false}
                                    options={[
                                        { label: 'All pages', value: 'MODE_A' },
                                        { label: 'First page', value: 'MODE_B' },
                                    ]}
                                    ariaLabel="Letterhead page mode"
                                />
                            </div>
                        )}
                    </div>

                    <button
                        type="button"
                        onClick={handleDownloadPdf}
                        disabled={downloadingPdf}
                        className="btn-primary gap-1.5 whitespace-nowrap"
                    >
                        <Download size={14} aria-hidden="true" />
                        {downloadingPdf ? 'Downloading…' : 'Download PDF'}
                    </button>
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Contract value"
                    value={formatCurrencyValue(contract.contractValue, contract.currency || 'INR')}
                    sublabel={contract.contractType || 'Standard agreement'}
                    badge={contract.status}
                    badgeTone={contract.status === 'signed' ? 'success' : contract.status === 'expired' ? 'danger' : 'neutral'}
                    highlight
                />
                <MicroBentoCard
                    label="Total views"
                    value={contract.viewCount || 0}
                    sublabel={contract.lastViewedAt ? `Last viewed ${formatDate(contract.lastViewedAt)}` : 'Not viewed yet'}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Email engagement"
                    value={contract.emailOpens || 0}
                    sublabel="Tracked email opens"
                />
                <MicroBentoCard
                    label="Signing status"
                    value={
                        contract.companySignature && contract.clientSignature
                            ? '2 / 2 signed'
                            : contract.companySignature || contract.clientSignature
                                ? '1 / 2 signed'
                                : '0 / 2 signed'
                    }
                    sublabel={contract.signedAt ? `Completed ${formatDate(contract.signedAt)}` : 'Awaiting signatures'}
                    visual="progress"
                    progress={
                        contract.companySignature && contract.clientSignature
                            ? 100
                            : contract.companySignature || contract.clientSignature
                                ? 50
                                : 0
                    }
                />
            </div>

            {/* Segmented Pill Tabs */}
            <div className="ent-seg-tabs" role="tablist" aria-label="Contract sections">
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
                    aria-selected={activeTab === 'tracking'}
                    data-active={activeTab === 'tracking'}
                    onClick={() => setActiveTab('tracking')}
                    className="ent-seg-tab inline-flex items-center gap-1.5"
                >
                    Tracking
                    <span className="px-1.5 py-0.5 rounded-md bg-[#e8f2ff] text-[#1d4ed8] text-[10px] font-semibold tabular-nums">
                        {contract.viewCount || 0}
                    </span>
                </button>
            </div>

            {/* Overview Tab */}
            {activeTab === 'overview' && (
                <div className="ent-card overflow-hidden relative animate-fade-in">
                    <div className="p-8 md:p-12 min-h-[500px] prose prose-slate max-w-none prose-headings:font-semibold prose-p:text-[#334155]">
                        {contract.status === 'draft' && (
                            <div className="absolute top-10 right-10 opacity-10 pointer-events-none select-none">
                                <span className="text-7xl font-semibold text-[#0f172a] -rotate-12 block border-4 border-[#0f172a] px-4 py-2 rounded-xl">
                                    Draft
                                </span>
                            </div>
                        )}
                        <div dangerouslySetInnerHTML={{ __html: contract.content }} />
                    </div>

                    {(contract.clientSignature || contract.companySignature) && (
                        <div className="p-6 md:p-8 border-t border-slate-900/[0.06] grid grid-cols-1 md:grid-cols-2 gap-6">
                            {/* Company Signature */}
                            <div className="rounded-xl bg-white/80 border border-slate-900/[0.06] p-5 space-y-3">
                                <h3 className="text-[12.5px] font-semibold text-[#475569] pb-2 border-b border-slate-900/[0.06]">
                                    Company signature
                                </h3>
                                {contract.companySignature ? (
                                    <>
                                        <div className="bg-white p-3.5 border border-slate-900/[0.06] rounded-xl inline-block">
                                            <img src={contract.companySignature} alt="Company Signature" className="h-16 opacity-90" />
                                        </div>
                                        <div className="text-[12px] space-y-1 text-[#475569]">
                                            <p className="font-medium text-[#15803d] flex items-center gap-1.5">
                                                <CheckCircle size={13} aria-hidden="true" />
                                                Signed by authorized representative
                                            </p>
                                            <p>Date: {formatDateTime(contract.companySignedAt)}</p>
                                        </div>
                                    </>
                                ) : (
                                    <div className="py-5 text-center border-t border-dashed border-slate-900/[0.08]">
                                        <p className="text-[12px] text-[#64748b]">Waiting for company signature</p>
                                    </div>
                                )}
                            </div>

                            {/* Client Signature */}
                            <div className="rounded-xl bg-white/80 border border-slate-900/[0.06] p-5 space-y-3">
                                <h3 className="text-[12.5px] font-semibold text-[#475569] pb-2 border-b border-slate-900/[0.06]">
                                    Client signature
                                </h3>
                                {contract.clientSignature ? (
                                    <>
                                        <div className="bg-white p-3.5 border border-slate-900/[0.06] rounded-xl inline-block">
                                            <img src={contract.clientSignature} alt="Client Signature" className="h-16 opacity-90" />
                                        </div>
                                        <div className="text-[12px] space-y-1 text-[#475569]">
                                            <p className="font-medium text-[#15803d] flex items-center gap-1.5">
                                                <CheckCircle size={13} aria-hidden="true" />
                                                Signed by {contract.signerName}
                                            </p>
                                            <p>Date: {formatDateTime(contract.signedAt)}</p>
                                            <p className="font-mono text-[11px] text-[#64748b]">IP: {contract.signerIp}</p>
                                        </div>
                                    </>
                                ) : (
                                    <div className="py-5 text-center border-t border-dashed border-slate-900/[0.08]">
                                        <p className="text-[12px] text-[#64748b]">Waiting for client signature</p>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* Tracking Tab */}
            {activeTab === 'tracking' && (
                <div className="space-y-5 animate-fade-in">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        {stats.map((stat) => (
                            <div key={stat.label} className="ent-card p-5 flex items-center gap-4">
                                <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${stat.pillBg}`}>
                                    <stat.icon size={17} aria-hidden="true" />
                                </div>
                                <div className="min-w-0">
                                    <span className="stat-label block">{stat.label}</span>
                                    <span className="block text-[20px] font-semibold text-[#0f172a] tabular-nums tracking-[-0.02em] truncate">
                                        {stat.value}
                                    </span>
                                </div>
                            </div>
                        ))}
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                        <div className="lg:col-span-2 ent-card p-6">
                            <h3 className="text-[14px] font-semibold text-[#0f172a] flex items-center gap-2 mb-5">
                                <History size={15} className="text-[#64748b]" aria-hidden="true" />
                                Activity timeline
                            </h3>

                            {contract.activities && contract.activities.length > 0 ? (
                                <div className="divide-y divide-slate-900/[0.06]">
                                    {contract.activities.map((activity: any) => (
                                        <div key={activity.id} className="py-4 first:pt-0 last:pb-0 flex items-start gap-3.5">
                                            <div className="flex items-center justify-center w-9 h-9 rounded-full bg-slate-100/80 text-[#334155] shrink-0">
                                                {activity.type === 'VIEWED' ? <Eye size={15} className="text-[#1d4ed8]" /> :
                                                    (activity.type === 'EMAIL_SENT' || activity.type === 'RESENT_EMAIL') ? <Mail size={15} className="text-[#6d28d9]" /> :
                                                        (activity.type === 'SIGNED' || activity.type === 'COMPANY_SIGNED') ? <CheckCircle size={15} className="text-[#15803d]" /> :
                                                            activity.type === 'DOWNLOADED' ? <Download size={15} className="text-[#334155]" /> :
                                                                <Activity size={15} />}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                                                    <div className="font-medium text-[#0f172a] text-[13px] capitalize">
                                                        {activity.type.replace(/_/g, ' ').toLowerCase()}
                                                    </div>
                                                    <time className="font-mono text-[11px] text-[#64748b]">
                                                        {formatDateTime(activity.createdAt)}
                                                    </time>
                                                </div>
                                                <div className="text-[#475569] text-[12.5px] leading-relaxed">
                                                    {activity.type === 'VIEWED' && 'Client viewed the contract details page.'}
                                                    {activity.type === 'EMAIL_SENT' && `Contract sent to ${activity.metadata?.recipient || 'client'}.`}
                                                    {(activity.type === 'SIGNED' || activity.type === 'COMPANY_SIGNED') && `Signed by ${activity.metadata?.name}.`}
                                                    {activity.type === 'DOWNLOADED' && 'Contract PDF was downloaded.'}

                                                    {(activity.ipAddress || activity.userAgent) && (
                                                        <div className="mt-2 flex flex-wrap gap-2">
                                                            {activity.ipAddress && (
                                                                <span className="inline-flex items-center gap-1 text-[11px] text-[#64748b] bg-slate-50/80 px-2 py-0.5 rounded-md border border-slate-200/60">
                                                                    <Globe size={11} aria-hidden="true" /> {activity.ipAddress}
                                                                </span>
                                                            )}
                                                            {activity.userAgent && (
                                                                <span className="inline-flex items-center gap-1 text-[11px] text-[#64748b] bg-slate-50/80 px-2 py-0.5 rounded-md border border-slate-200/60">
                                                                    {activity.userAgent.includes('Mobile') ? <Smartphone size={11} /> : <Monitor size={11} />}
                                                                    {activity.userAgent.split(')')[0].split('(')[1]?.substring(0, 24) || 'Device'}
                                                                </span>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p className="text-center py-10 text-[#64748b] text-[13px]">
                                    No activity recorded yet.
                                </p>
                            )}
                        </div>

                        <div>
                            <div className="ent-card p-6">
                                <h3 className="text-[14px] font-semibold text-[#0f172a] mb-4">Device analytics</h3>
                                {contract.activities?.some((a: any) => a.userAgent?.includes('Mobile')) ? (
                                    <div className="flex items-center gap-3">
                                        <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                            <Smartphone size={16} aria-hidden="true" />
                                        </div>
                                        <div>
                                            <p className="text-[13px] font-medium text-[#0f172a]">Mobile access</p>
                                            <p className="text-[11.5px] text-[#64748b]">Client accessed via mobile device</p>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="flex items-center gap-3">
                                        <div className="w-9 h-9 rounded-full bg-[#eef2f6] text-[#475569] flex items-center justify-center shrink-0">
                                            <Monitor size={16} aria-hidden="true" />
                                        </div>
                                        <div>
                                            <p className="text-[13px] font-medium text-[#0f172a]">Desktop access</p>
                                            <p className="text-[11.5px] text-[#64748b]">Primary access via desktop</p>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
