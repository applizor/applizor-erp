'use client';

import { useState, useEffect } from 'react';
import { User, Mail, Phone, Briefcase, FileText } from 'lucide-react';
import { Candidate, candidatesApi, jobOpeningsApi, JobOpening } from '@/lib/api/recruitment';
import { useToast } from '@/hooks/useToast';
import { Dialog } from '@/components/ui/Dialog';
import { CustomSelect } from '@/components/ui/CustomSelect';

interface CandidateModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSuccess: () => void;
    candidate?: Candidate | null; // If present, Edit mode
}

export default function CandidateModal({ isOpen, onClose, onSuccess, candidate }: CandidateModalProps) {
    const toast = useToast();
    const [loading, setLoading] = useState(false);
    const [jobs, setJobs] = useState<JobOpening[]>([]);

    const [formData, setFormData] = useState({
        firstName: '',
        lastName: '',
        email: '',
        phone: '',
        jobOpeningId: '',
        notes: ''
    });

    useEffect(() => {
        if (isOpen) {
            loadJobs();
            if (candidate) {
                setFormData({
                    firstName: candidate.firstName || '',
                    lastName: candidate.lastName || '',
                    email: candidate.email || '',
                    phone: candidate.phone || '',
                    jobOpeningId: candidate.jobOpeningId || '',
                    notes: candidate.notes || ''
                });
            } else {
                setFormData({ firstName: '', lastName: '', email: '', phone: '', jobOpeningId: '', notes: '' });
            }
        }
    }, [isOpen, candidate]);

    const loadJobs = async () => {
        try {
            const data = await jobOpeningsApi.getAll();
            setJobs(data);
        } catch (error) {
            console.error('Failed to load jobs', error);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        try {
            if (candidate) {
                await candidatesApi.update(candidate.id, formData);
                toast.success('Candidate profile updated');
            } else {
                await candidatesApi.create(formData);
                toast.success('Candidate added successfully');
            }
            onSuccess();
            onClose();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Operation failed');
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title={candidate ? 'Edit candidate' : 'Add candidate'}
            subtitle={candidate ? 'Update candidate contact and role details' : 'Add a new applicant to the pipeline'}
            maxWidth="lg"
        >
            <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="ent-form-group">
                        <label className="ent-label flex items-center gap-1.5">
                            <User size={12} className="text-[#64748b]" aria-hidden="true" /> First name <span className="text-[#be123c]">*</span>
                        </label>
                        <input
                            required
                            value={formData.firstName}
                            onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                            className="ent-input"
                            placeholder="John"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label">
                            Last name <span className="text-[#be123c]">*</span>
                        </label>
                        <input
                            required
                            value={formData.lastName}
                            onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                            className="ent-input"
                            placeholder="Doe"
                        />
                    </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="ent-form-group">
                        <label className="ent-label flex items-center gap-1.5">
                            <Mail size={12} className="text-[#64748b]" aria-hidden="true" /> Email <span className="text-[#be123c]">*</span>
                        </label>
                        <input
                            type="email"
                            required
                            value={formData.email}
                            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                            className="ent-input"
                            placeholder="email@example.com"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label flex items-center gap-1.5">
                            <Phone size={12} className="text-[#64748b]" aria-hidden="true" /> Phone
                        </label>
                        <input
                            type="tel"
                            value={formData.phone}
                            onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                            className="ent-input"
                            placeholder="+1 555 000 0000"
                        />
                    </div>
                </div>

                <div className="ent-form-group">
                    <label className="ent-label flex items-center gap-1.5">
                        <Briefcase size={12} className="text-[#64748b]" aria-hidden="true" /> Job opening
                    </label>
                    <CustomSelect
                        options={[
                            { label: 'General pool', value: '' },
                            ...jobs.map(job => ({ label: job.title, value: job.id }))
                        ]}
                        value={formData.jobOpeningId}
                        onChange={(val) => setFormData({ ...formData, jobOpeningId: val })}
                        placeholder="General pool"
                    />
                </div>

                <div className="ent-form-group">
                    <label className="ent-label flex items-center gap-1.5">
                        <FileText size={12} className="text-[#64748b]" aria-hidden="true" /> Notes
                    </label>
                    <textarea
                        rows={3}
                        value={formData.notes}
                        onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                        className="ent-textarea"
                        placeholder="Add background, referral source, or interview notes..."
                    />
                </div>

                <div className="pt-4 flex justify-end gap-2 border-t border-slate-900/[0.06]">
                    <button
                        type="button"
                        onClick={onClose}
                        className="btn-secondary"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        disabled={loading}
                        className="btn-primary"
                    >
                        {loading ? 'Saving…' : candidate ? 'Save changes' : 'Add candidate'}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}
