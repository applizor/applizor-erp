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
        <Dialog isOpen={isOpen} onClose={onClose} title="Generate Offer" maxWidth="md">
            <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400 -mt-3 mb-4">Compensation Proposal</p>

                <div className="-mx-6 px-6 py-3 bg-emerald-50/50 border-b border-emerald-100/50 text-center mb-4">
                    <p className="text-[10px] font-bold text-emerald-800 uppercase tracking-wide">
                        Target Recipient: <span className="font-black">{candidateName}</span>
                    </p>
                </div>

                <form onSubmit={handleSubmit} className="space-y-5">
                    <div className="ent-form-group">
                        <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block flex items-center gap-1">
                            <Briefcase size={10} /> Position Title
                        </label>
                        <input
                            type="text"
                            required
                            value={formData.position}
                            onChange={(e) => setFormData({ ...formData, position: e.target.value })}
                            className="ent-input w-full"
                            placeholder="EX: SENIOR ENGINEER"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block flex items-center gap-1">
                            <Building size={10} /> Department
                        </label>
                        <input
                            type="text"
                            value={formData.department}
                            onChange={(e) => setFormData({ ...formData, department: e.target.value })}
                            className="ent-input w-full"
                            placeholder="EX: PRODUCT DEVELOPMENT"
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                        <div className="ent-form-group">
                            <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block flex items-center gap-1">
                                <DollarSign size={10} /> Annual CTC
                            </label>
                            <input
                                type="number"
                                required
                                min="0"
                                value={formData.salary}
                                onChange={(e) => setFormData({ ...formData, salary: e.target.value })}
                                className="ent-input w-full"
                                placeholder="0.00"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block flex items-center gap-1">
                                <Calendar size={10} /> Joining Date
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

                    <div className="flex justify-end gap-3 pt-4 border-t border-gray-100">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-4 py-2 text-[10px] font-black uppercase tracking-widest text-gray-500 hover:text-gray-900 transition-colors"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={submitting}
                            className="px-5 py-2 bg-emerald-600 text-white rounded text-[10px] font-black uppercase tracking-widest hover:bg-emerald-700 transition-all shadow-lg shadow-emerald-900/10 disabled:opacity-50"
                        >
                            {submitting ? 'Generating...' : 'Confirm Proposal'}
                        </button>
                    </div>
                </form>
        </Dialog>
    );
}
