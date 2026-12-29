'use client';

import React, { useState } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Textarea';
import { CheckCircle, XCircle, AlertCircle } from 'lucide-react';

interface ReviewDocumentModalProps {
    isOpen: boolean;
    onClose: () => void;
    onReview: (status: 'approved' | 'rejected', remarks?: string) => Promise<void>;
    documentName: string;
}

export const ReviewDocumentModal: React.FC<ReviewDocumentModalProps> = ({
    isOpen,
    onClose,
    onReview,
    documentName
}) => {
    const [remarks, setRemarks] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [actionType, setActionType] = useState<'initial' | 'rejecting'>('initial');

    const handleApprove = async () => {
        setIsLoading(true);
        try {
            await onReview('approved');
            onClose();
        } catch (error) {
            console.error(error);
        } finally {
            setIsLoading(false);
        }
    };

    const handleReject = async () => {
        if (!remarks.trim()) return;
        setIsLoading(true);
        try {
            await onReview('rejected', remarks);
            onClose();
        } catch (error) {
            console.error(error);
        } finally {
            setIsLoading(false);
        }
    };

    const reset = () => {
        setRemarks('');
        setActionType('initial');
        setIsLoading(false);
    };

    // Reset on open/close
    React.useEffect(() => {
        if (isOpen) reset();
    }, [isOpen]);

    return (
        <Dialog isOpen={isOpen} onClose={onClose} title="Review document" maxWidth="md">
            <div className="space-y-5">
                <div className="pb-4 border-b border-slate-900/[0.06]">
                    <p className="text-[11.5px] font-medium text-[#64748b] mb-1">Document</p>
                    <p className="text-[14px] font-semibold text-[#0f172a]">{documentName}</p>
                </div>

                {actionType === 'initial' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <button
                            type="button"
                            onClick={handleApprove}
                            disabled={isLoading}
                            className="flex flex-col items-center justify-center gap-3 p-6 rounded-xl bg-[#e6f7ee]/75 hover:bg-[#e6f7ee] transition-colors group"
                        >
                            <div className="w-12 h-12 bg-white rounded-full flex items-center justify-center text-[#15803d] shadow-[var(--shadow-pill)]">
                                <CheckCircle size={24} />
                            </div>
                            <span className="text-[13px] font-semibold text-[#15803d]">Approve document</span>
                        </button>

                        <button
                            type="button"
                            onClick={() => setActionType('rejecting')}
                            disabled={isLoading}
                            className="flex flex-col items-center justify-center gap-3 p-6 rounded-xl bg-[#fdecec]/75 hover:bg-[#fdecec] transition-colors group"
                        >
                            <div className="w-12 h-12 bg-white rounded-full flex items-center justify-center text-[#be123c] shadow-[var(--shadow-pill)]">
                                <XCircle size={24} />
                            </div>
                            <span className="text-[13px] font-semibold text-[#be123c]">Reject document</span>
                        </button>
                    </div>
                ) : (
                    <div className="space-y-4 animate-in fade-in zoom-in-95 duration-200">
                        <div className="flex items-start gap-3 p-3.5 bg-[#fdecec] text-[#be123c] rounded-xl text-[12.5px]">
                            <AlertCircle size={17} className="shrink-0 mt-0.5" />
                            <p>You are about to reject this document. Please provide a reason for the employee.</p>
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Rejection reason <span className="text-[#be123c]">*</span></label>
                            <Textarea
                                value={remarks}
                                onChange={(e) => setRemarks(e.target.value)}
                                placeholder="e.g. Signature missing on page 2, incorrect details..."
                                className="min-h-[100px]"
                                autoFocus
                            />
                        </div>

                        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-900/[0.06]">
                            <Button variant="secondary" onClick={() => setActionType('initial')} disabled={isLoading}>
                                Back
                            </Button>
                            <Button
                                variant="danger"
                                onClick={handleReject}
                                disabled={!remarks.trim() || isLoading}
                                isLoading={isLoading}
                            >
                                Confirm rejection
                            </Button>
                        </div>
                    </div>
                )}
            </div>
        </Dialog>
    );
};
