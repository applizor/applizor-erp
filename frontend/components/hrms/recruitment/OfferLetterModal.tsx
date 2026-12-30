'use client';

import { useState } from 'react';
import { DollarSign, Briefcase, Calendar, Building } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';

interface OfferLetterModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSubmit: (data: any) => Promise<void>;
    candidateName: string;
}

export default function OfferLetterModal({ isOpen, onClose, onSubmit, candidateName }: OfferLetterModalProps) {
    const [submitting, setSubmitting] = useState(false);
    const [formData, setFormData] = useState({
        position: '',
        department: '',
        salary: '',
        startDate: ''
    });

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setSubmitting(true);
            await onSubmit(formData);
            onClose();
        } catch (error) {
            console.error('Failed to generate offer:', error);
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Dialog isOpen={isOpen} onClose={onClose} title="Generate offer" subtitle="Compensation proposal" maxWidth="lg">
            <div className="ent-hero-tint rounded-xl px-4 py-3 mb-5 flex items-center justify-between gap-3">
                <span className="text-[12px] font-medium text-[#64748b]">Recipient</span>
                <span className="text-[13.5px] font-semibold text-[#0f172a] truncate">{candidateName}</span>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
                <div className="ent-form-group">
                    <label className="ent-label flex items-center gap-1.5">
                        <Briefcase size={12} className="text-[#64748b]" aria-hidden="true" /> Position title
                    </label>
                    <input
                        type="text"
                        required
                        value={formData.position}
                        onChange={(e) => setFormData({ ...formData, position: e.target.value })}
                        className="ent-input w-full"
                        placeholder="e.g. Senior Engineer"
                    />
                </div>
                <div className="ent-form-group">
                    <label className="ent-label flex items-center gap-1.5">
                        <Building size={12} className="text-[#64748b]" aria-hidden="true" /> Department
                    </label>
                    <input
                        type="text"
                        value={formData.department}
                        onChange={(e) => setFormData({ ...formData, department: e.target.value })}
                        className="ent-input w-full"
                        placeholder="e.g. Product Engineering"
                    />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="ent-form-group">
                        <label className="ent-label flex items-center gap-1.5">
                            <DollarSign size={12} className="text-[#64748b]" aria-hidden="true" /> Annual CTC
                        </label>
                        <input
                            type="number"
                            required
                            min="0"
                            value={formData.salary}
                            onChange={(e) => setFormData({ ...formData, salary: e.target.value })}
                            className="ent-input w-full tabular-nums"
                            placeholder="0.00"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label flex items-center gap-1.5">
                            <Calendar size={12} className="text-[#64748b]" aria-hidden="true" /> Joining date
                        </label>
                        <input
                            type="date"
                            required
                            value={formData.startDate}
                            onChange={(e) => setFormData({ ...formData, startDate: e.target.value })}
                            className="ent-input w-full"
                        />
                    </div>
                </div>

                <div className="flex justify-end gap-2.5 pt-4 border-t border-slate-900/[0.06]">
                    <button
                        type="button"
                        onClick={onClose}
                        className="btn-secondary whitespace-nowrap"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        disabled={submitting}
                        className="btn-primary whitespace-nowrap"
                    >
                        {submitting ? 'Generating…' : 'Send proposal'}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}
