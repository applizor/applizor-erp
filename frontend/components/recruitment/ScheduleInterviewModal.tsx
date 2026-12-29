import { useState } from 'react';
import { Calendar, Link as LinkIcon, User } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { Dialog } from '@/components/ui/Dialog';
import { CustomSelect } from '@/components/ui/CustomSelect';

interface ScheduleInterviewModalProps {
    isOpen: boolean;
    onClose: () => void;
    candidateId: string;
    candidateName: string;
    onSuccess: () => void;
    interviewId?: string; // If present, Reschedule Mode
    initialData?: {
        round: number;
        type: string;
        scheduledAt: string;
        interviewer: string;
        meetingLink?: string;
    };
}

export default function ScheduleInterviewModal({
    isOpen, onClose, candidateId, candidateName, onSuccess, interviewId, initialData
}: ScheduleInterviewModalProps) {
    const toast = useToast();
    const [loading, setLoading] = useState(false);
    const [formData, setFormData] = useState({
        round: initialData?.round ? String(initialData.round) : '1',
        type: initialData?.type || 'Telephonic',
        scheduledAt: initialData?.scheduledAt ? new Date(initialData.scheduledAt).toISOString().slice(0, 16) : '',
        interviewer: initialData?.interviewer || '',
        meetingLink: initialData?.meetingLink || ''
    });

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setLoading(true);

            if (interviewId) {
                await api.put(`/recruitment/interviews/${interviewId}/reschedule`, {
                    candidateId,
                    ...formData
                });
                toast.success('Interview rescheduled successfully');
            } else {
                await api.post('/recruitment/interviews', {
                    candidateId,
                    ...formData
                });
                toast.success('Interview scheduled successfully');
            }

            onSuccess();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to schedule interview');
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title={interviewId ? 'Reschedule interview' : 'Schedule interview'}
            subtitle={`Candidate: ${candidateName}`}
            maxWidth="md"
        >
            <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="ent-form-group">
                        <CustomSelect
                            label="Round"
                            options={[1, 2, 3, 4, 5].map(r => ({ label: `Round ${r}`, value: String(r) }))}
                            value={formData.round}
                            onChange={(val) => setFormData({ ...formData, round: val })}
                            searchable={false}
                        />
                    </div>
                    <div className="ent-form-group">
                        <CustomSelect
                            label="Interview type"
                            options={[
                                { label: 'Telephonic', value: 'Telephonic' },
                                { label: 'Video call', value: 'Video Call' },
                                { label: 'Face-to-face', value: 'Face to Face' },
                                { label: 'Technical test', value: 'Technical' }
                            ]}
                            value={formData.type}
                            onChange={(val) => setFormData({ ...formData, type: val })}
                            searchable={false}
                        />
                    </div>
                </div>

                <div className="ent-form-group">
                    <label className="ent-label flex items-center gap-1.5">
                        <Calendar size={12} className="text-[#64748b]" aria-hidden="true" /> Date &amp; time <span className="text-[#be123c]">*</span>
                    </label>
                    <input
                        type="datetime-local"
                        required
                        className="ent-input tabular-nums"
                        value={formData.scheduledAt}
                        onChange={e => setFormData({ ...formData, scheduledAt: e.target.value })}
                    />
                </div>

                <div className="ent-form-group">
                    <label className="ent-label flex items-center gap-1.5">
                        <User size={12} className="text-[#64748b]" aria-hidden="true" /> Interviewer <span className="text-[#be123c]">*</span>
                    </label>
                    <input
                        type="text"
                        required
                        placeholder="e.g. John Doe (Tech Lead)"
                        className="ent-input"
                        value={formData.interviewer}
                        onChange={e => setFormData({ ...formData, interviewer: e.target.value })}
                    />
                </div>

                <div className="ent-form-group">
                    <label className="ent-label flex items-center gap-1.5">
                        <LinkIcon size={12} className="text-[#64748b]" aria-hidden="true" /> Meeting link (optional)
                    </label>
                    <input
                        type="url"
                        placeholder="https://meet.google.com/..."
                        className="ent-input"
                        value={formData.meetingLink}
                        onChange={e => setFormData({ ...formData, meetingLink: e.target.value })}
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
                        {loading ? 'Scheduling…' : interviewId ? 'Save schedule' : 'Schedule interview'}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}
