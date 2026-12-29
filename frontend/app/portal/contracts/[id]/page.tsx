'use client';

import { useEffect, useState, useRef } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import DOMPurify from 'dompurify';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorState } from '@/components/ui/ErrorState';
import { FileSignature, Download, CheckCircle, AlertCircle, ArrowLeft, ShieldAlert } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useIsMainClient } from '@/lib/portal-access';
import { useTheme } from '@/context/ThemeContext';
import SignatureCanvas from 'react-signature-canvas';
import { formatDate, formatDateTime } from '@/lib/format';
import { Dialog } from '@/components/ui/Dialog';

const sanitizeContractHtml = (html?: string | null): string => {
    if (!html) return '';
    if (typeof window === 'undefined') return html.replace(/<[^>]*>/g, '');
    return DOMPurify.sanitize(html);
};

export default function ContractDetailPage() {
    const params = useParams();
    const toast = useToast();
    const isMain = useIsMainClient();
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const signaturePadRef = useRef<any>(null);
    const viewedRef = useRef(false);

    const [contract, setContract] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [signing, setSigning] = useState(false);
    const [showSignatureModal, setShowSignatureModal] = useState(false);
    const [signerName, setSignerName] = useState('');

    const fetchContract = async () => {
        if (!isMain) return;
        setLoading(true);
        setLoadError('');
        try {
            const res = await api.get(`/portal/contracts/${params.id}`);
            setContract(res.data);

            if (!viewedRef.current) {
                viewedRef.current = true;
                api.post(`/portal/contracts/${params.id}/view`).catch(() => {});
            }

            const userData = localStorage.getItem('user');
            if (userData) {
                try {
                    const user = JSON.parse(userData);
                    setSignerName(user?.name || '');
                } catch { /* ignore malformed session */ }
            }
        } catch (error: any) {
            setLoadError(error?.response?.data?.error || 'Failed to load contract');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchContract();
    }, [params.id, isMain]);

    const handleDownloadPdf = async () => {
        try {
            const response = await api.get(`/portal/contracts/${params.id}/pdf?useLetterhead=true`, {
                responseType: 'blob'
            });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            const safeTitle = (contract?.title || 'contract').replace(/[^a-zA-Z0-9-_]+/g, '-');
            link.setAttribute('download', `Contract-${safeTitle}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
            toast.success('Contract PDF downloaded');
        } catch {
            toast.error('Failed to download PDF');
        }
    };

    const handleSignContract = async () => {
        if (!signerName.trim()) {
            toast.error('Please enter your full name');
            return;
        }

        if (signaturePadRef.current?.isEmpty()) {
            toast.error('Please provide your signature');
            return;
        }

        setSigning(true);
        try {
            const signatureDataUrl = signaturePadRef.current.toDataURL();

            await api.post(`/portal/contracts/${params.id}/sign`, {
                signature: signatureDataUrl,
                name: signerName,
                useLetterhead: true
            });

            toast.success('Contract signed successfully!');
            setShowSignatureModal(false);
            fetchContract(); // Refresh to show signed status
        } catch (error: any) {
            console.error(error);
            toast.error(error.response?.data?.error || 'Failed to sign contract');
        } finally {
            setSigning(false);
        }
    };

    const clearSignature = () => {
        signaturePadRef.current?.clear();
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-[400px]">
                <LoadingSpinner />
            </div>
        );
    }

    if (!isMain) {
        return (
            <div className="ent-card p-10 text-center space-y-3 max-w-lg mx-auto my-8">
                <ShieldAlert className="mx-auto text-amber-500" size={32} />
                <h2 className="text-base font-semibold text-slate-900">Billing Access Restricted</h2>
                <p className="text-sm text-slate-600">Contracts are available only to the primary client administrator.</p>
                <Link href="/portal/dashboard" className="btn-secondary inline-flex px-4 py-2 text-xs">Back to Dashboard</Link>
            </div>
        );
    }

    if (loadError || !contract) {
        return <ErrorState message={loadError || 'Contract not found'} onRetry={fetchContract} />;
    }

    return (
        <div className={`animate-fade-in space-y-5${isGlass ? ' portal-page' : ''}`}>
            <PageHeader
                title={contract.title || 'Contract'}
                subtitle={`Created on ${formatDate(contract.createdAt)}`}
                icon={FileSignature}
                actions={
                    <div className="flex flex-wrap gap-2">
                        <Link href="/portal/contracts" className="btn-secondary">
                            <ArrowLeft size={14} className="mr-2" />
                            Back
                        </Link>
                        <button onClick={handleDownloadPdf} className="btn-secondary">
                            <Download size={14} className="mr-2" />
                            Download PDF
                        </button>
                        {!contract.signedAt && (
                            <button
                                onClick={() => setShowSignatureModal(true)}
                                className="btn-primary whitespace-nowrap"
                            >
                                <FileSignature size={14} className="mr-2" />
                                Sign contract
                            </button>
                        )}
                    </div>
                }
            />

            {/* Status Banner */}
            {contract.signedAt ? (
                <div className="bg-[#e6f7ee] border border-emerald-200/70 rounded-xl p-4 flex items-center gap-3">
                    <CheckCircle size={20} className="text-[#15803d] shrink-0" />
                    <div>
                        <p className="text-sm font-semibold text-emerald-900">Contract signed</p>
                        <p className="text-xs text-emerald-700 mt-0.5">
                            Signed on {formatDateTime(contract.signedAt)} from IP {contract.signerIp}
                        </p>
                    </div>
                </div>
            ) : (
                <div className="bg-[#fff2e5] border border-amber-200/70 rounded-xl p-4 flex items-center gap-3">
                    <AlertCircle size={20} className="text-[#c2410c] shrink-0" />
                    <div>
                        <p className="text-sm font-semibold text-amber-900">Signature required</p>
                        <p className="text-xs text-amber-800 mt-0.5">
                            Please review the contract and add your digital signature below.
                        </p>
                    </div>
                </div>
            )}

            {/* Contract Content */}
            <div className="ent-card p-4 sm:p-6">
                <div
                    className="prose prose-sm max-w-none break-words"
                    dangerouslySetInnerHTML={{ __html: sanitizeContractHtml(contract.content) }}
                />
            </div>

            {/* Signature Modal */}
            <Dialog
                isOpen={showSignatureModal}
                onClose={() => setShowSignatureModal(false)}
                title="Sign contract"
                subtitle="Provide your legal name and digital signature"
                maxWidth="2xl"
            >

                <div className="space-y-4">
                    <div>
                        <label className="ent-label">Full Name</label>
                        <input
                            type="text"
                            value={signerName}
                            onChange={(e) => setSignerName(e.target.value)}
                            className="ent-input w-full"
                            placeholder="Enter your full legal name"
                        />
                    </div>

                    <div>
                        <label className="ent-label">Signature</label>
                        <div className="border-2 border-slate-200 rounded-lg bg-white">
                            <SignatureCanvas
                                ref={signaturePadRef}
                                canvasProps={{
                                    className: 'w-full h-48 cursor-crosshair',
                                }}
                            />
                        </div>
                        <button
                            onClick={clearSignature}
                            className="text-xs text-slate-500 hover:text-slate-700 mt-2 font-bold"
                        >
                            Clear Signature
                        </button>
                    </div>

                    <div className="bg-white/70 border border-slate-900/[0.08] rounded-xl p-3.5">
                        <p className="text-[11.5px] text-[#475569] leading-relaxed">
                            By signing this contract, you agree to the terms and conditions outlined above.
                            Your signature will be legally binding.
                        </p>
                    </div>
                </div>

                <div className="pt-4 mt-6 border-t border-slate-900/[0.06] flex justify-end gap-3">
                    <button
                        onClick={() => setShowSignatureModal(false)}
                        className="ent-button-secondary"
                        disabled={signing}
                    >
                        Cancel
                    </button>
                    <button
                        onClick={handleSignContract}
                        className="btn-primary"
                        disabled={signing}
                    >
                        {signing ? (
                            <>
                                <LoadingSpinner />
                                Signing...
                            </>
                        ) : (
                            <>
                                <FileSignature size={14} className="mr-2" />
                                Sign Contract
                            </>
                        )}
                    </button>
                </div>
            </Dialog>
        </div>
    );
}
