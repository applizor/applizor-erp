'use client';

import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/context/ConfirmationContext';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Dialog } from '@/components/ui/Dialog';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
    candidatesApi,
    interviewsApi,
    offersApi,
    Candidate,
    Interview,
    OfferLetter
} from '@/lib/api/recruitment';
import { employeesApi } from '@/lib/api/hrms';
import ScheduleInterviewModal from '@/components/recruitment/ScheduleInterviewModal';
import OfferLetterModal from '@/components/hrms/recruitment/OfferLetterModal';
import OnboardEmployeeModal from '@/components/hrms/recruitment/OnboardEmployeeModal';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { ArrowLeft, Mail, Phone, Clock, CheckCircle, FileText, ChevronRight, Briefcase, DollarSign, Award, Activity } from 'lucide-react';
import { formatDate, formatDateTime } from '@/lib/format';
import { useCurrency } from '@/context/CurrencyContext';

export default function CandidateDetailsPage({ params }: { params: { id: string } }) {
    const { formatCurrency } = useCurrency();
    const toast = useToast();
    const router = useRouter();
    const { confirm } = useConfirm();
    const [candidate, setCandidate] = useState<Candidate | null>(null);
    const [interviews, setInterviews] = useState<Interview[]>([]);
    const [offer, setOffer] = useState<OfferLetter | null>(null);

    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [isInterviewModalOpen, setIsInterviewModalOpen] = useState(false);
    const [isOfferModalOpen, setIsOfferModalOpen] = useState(false);
    const [isOnboardModalOpen, setIsOnboardModalOpen] = useState(false);

    // Status update form
    const [statusFormData, setStatusFormData] = useState({
        status: '',
        currentStage: '',
        notes: ''
    });

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            setLoading(true);
            const [cand] = await Promise.all([
                candidatesApi.getById(params.id)
            ]);
            setCandidate(cand);
            setStatusFormData({
                status: cand.status,
                currentStage: cand.currentStage || '',
                notes: cand.notes || ''
            });

            // Load related data
            loadInterviews();
            loadOffer();
        } catch (error) {
            console.error('Failed to load candidate data:', error);
            toast.error('Failed to load candidate details');
            router.push('/recruitment/candidates');
        } finally {
            setLoading(false);
        }
    };

    const loadInterviews = async () => {
        try {
            const data = await interviewsApi.getByCandidate(params.id);
            setInterviews(data);
        } catch (error) {
            console.error('Failed to load interviews:', error);
        }
    };

    const loadOffer = async () => {
        try {
            const data = await offersApi.getByCandidate(params.id);
            setOffer(data);
        } catch (error) {
            // Normalize 404
            console.log('No offer found');
        }
    };

    const handleUpdateStatus = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setSaving(true);
            await candidatesApi.updateStatus(params.id, statusFormData);
            loadData();
            toast.success('Candidate status updated');
        } catch (error) {
            console.error('Failed to update status:', error);
            toast.error('Failed to update candidate status');
        } finally {
            setSaving(false);
        }
    };

    const handleGenerateOffer = async (data: any) => {
        await offersApi.create({ ...data, candidateId: params.id });
        loadData();
    };

    const handleOnboard = async (data: any) => {
        await employeesApi.create(data);
        toast.success('Employee onboarded successfully! User account created.');
        loadData();
    };

    const [feedbackModal, setFeedbackModal] = useState({
        isOpen: false,
        interviewId: '',
        feedback: '',
        rating: 3
    });

    const openFeedbackModal = (id: string) => {
        setFeedbackModal({
            isOpen: true,
            interviewId: id,
            feedback: '',
            rating: 3
        });
    };

    const submitFeedback = async () => {
        if (!feedbackModal.feedback) return toast.error('Please enter feedback');

        try {
            await interviewsApi.updateFeedback(feedbackModal.interviewId, {
                feedback: feedbackModal.feedback,
                rating: feedbackModal.rating,
                status: 'completed'
            });
            toast.success('Feedback recorded');
            setFeedbackModal({ ...feedbackModal, isOpen: false });
            loadData();
        } catch (error) {
            toast.error('Failed to submit feedback');
        }
    };

    const acceptOffer = async (id: string) => {
        if (await confirm({ message: 'Mark offer as ACCEPTED? This will mark the candidate as HIRED.', type: 'success' })) {
            await offersApi.updateStatus(id, 'accepted');
            loadData();
        }
    };

    const rejectOffer = async (id: string) => {
        if (await confirm({ message: 'Mark offer as REJECTED? This will mark the candidate as REJECTED.', type: 'danger' })) {
            await offersApi.updateStatus(id, 'rejected');
            loadData();
        }
    };

    if (loading) return (
        <div className="p-20 flex flex-col items-center justify-center">
            <LoadingSpinner size="lg" />
            <p className="mt-4 text-[12.5px] font-medium text-[#64748b]">Loading candidate profile…</p>
        </div>
    );
    if (!candidate) return <div className="ent-card p-8 text-center text-[13px] text-[#64748b]">Candidate not found</div>;

    const initials = `${candidate.firstName?.[0] || ''}${candidate.lastName?.[0] || ''}`.toUpperCase() || '?';
    const getStatusBadgeClass = (status: string) => {
        if (status === 'hired') return 'ent-badge-success';
        if (status === 'rejected') return 'ent-badge-danger';
        if (status === 'interview') return 'ent-badge-warning';
        if (status === 'offer') return 'ent-badge-lavender';
        return 'ent-badge-info';
    };

    return (
        <div className="space-y-5 pb-16">
            {/* Header */}
            <div className="ent-card p-5 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                    <Link
                        href="/recruitment/candidates"
                        className="w-9 h-9 rounded-full bg-white/90 border border-white shadow-[var(--shadow-pill)] hover:bg-white flex items-center justify-center transition-colors text-[#475569] hover:text-[#0f172a] shrink-0"
                        title="Back to candidates"
                        aria-label="Back to candidates"
                    >
                        <ArrowLeft size={16} aria-hidden="true" />
                    </Link>
                    <div className="w-11 h-11 rounded-full bg-[#111827] text-white flex items-center justify-center text-[13.5px] font-medium shrink-0">
                        {initials}
                    </div>
                    <div className="min-w-0">
                        <h2 className="text-[19px] font-semibold text-[#0f172a] tracking-[-0.02em] leading-snug truncate">
                            {candidate.firstName} {candidate.lastName}
                        </h2>
                        <p className="text-[12.5px] text-[#64748b] mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span>{candidate.jobOpening?.title || 'General pool'}</span>
                            <ChevronRight size={12} className="text-[#94a3b8]" aria-hidden="true" />
                            <span className="capitalize">{candidate.currentStage || 'Screening'}</span>
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto justify-start lg:justify-end">
                    <Link
                        href="/recruitment/candidates"
                        className="btn-secondary gap-1.5 whitespace-nowrap"
                    >
                        <ArrowLeft size={13} aria-hidden="true" /> All candidates
                    </Link>
                    {candidate.status === 'hired' && (
                        <button
                            type="button"
                            onClick={() => setIsOnboardModalOpen(true)}
                            className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg bg-[#15803d] text-white text-[12.5px] font-medium shadow-[0_6px_14px_-4px_rgba(21,128,61,0.42)] hover:bg-[#166534] transition-colors whitespace-nowrap"
                        >
                            <Briefcase size={14} aria-hidden="true" /> Onboard employee
                        </button>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                {/* Main Info */}
                <div className="lg:col-span-2 space-y-5">

                    {/* Candidate Identity Card */}
                    <div className="ent-card p-6">
                        <div className="flex justify-between items-start gap-4 mb-5 border-b border-slate-900/[0.06] pb-4">
                            <div className="flex items-center gap-3">
                                <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                    <FileText size={15} aria-hidden="true" />
                                </div>
                                <div>
                                    <h3 className="text-[14.5px] font-semibold text-[#0f172a] leading-snug">
                                        Candidate profile
                                    </h3>
                                    <p className="text-[12px] text-[#64748b] mt-0.5 tabular-nums">
                                        Applied on {formatDate(candidate.createdAt)}
                                    </p>
                                </div>
                            </div>
                            <span className={`ent-badge capitalize ${getStatusBadgeClass(candidate.status)}`}>
                                {candidate.status}
                            </span>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div className="space-y-4">
                                <div>
                                    <span className="ent-label mb-1.5">Contact details</span>
                                    <div className="flex flex-col gap-1.5">
                                        {candidate.email && (
                                            <a href={`mailto:${candidate.email}`} className="text-[12.5px] font-medium text-[#334155] hover:text-[#0f172a] flex items-center gap-2 transition-colors">
                                                <Mail size={13} className="text-[#64748b]" aria-hidden="true" /> {candidate.email}
                                            </a>
                                        )}
                                        {candidate.phone && (
                                            <a href={`tel:${candidate.phone}`} className="text-[12.5px] font-medium text-[#334155] hover:text-[#0f172a] flex items-center gap-2 transition-colors">
                                                <Phone size={13} className="text-[#64748b]" aria-hidden="true" /> {candidate.phone}
                                            </a>
                                        )}
                                    </div>
                                </div>
                                <div>
                                    <span className="ent-label mb-1.5">Current stage</span>
                                    <div className="px-3.5 py-2 bg-[#f8fafc] border border-slate-900/[0.06] rounded-xl text-[13px] font-medium text-[#0f172a] capitalize">
                                        {candidate.currentStage || 'Initial review'}
                                    </div>
                                </div>
                            </div>

                            <div>
                                <span className="ent-label mb-1.5">Notes</span>
                                <div className="p-3.5 bg-[#f8fafc] border border-slate-900/[0.06] rounded-xl text-[12.5px] text-[#475569] min-h-[104px] leading-relaxed">
                                    {candidate.notes || 'No notes recorded yet.'}
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Interviews Section */}
                    <div className="ent-card overflow-hidden">
                        <div className="px-6 py-4 border-b border-slate-900/[0.06] flex justify-between items-center">
                            <div className="flex items-center gap-3">
                                <div className="w-9 h-9 rounded-full bg-[#f1ebff] text-[#6d28d9] flex items-center justify-center shrink-0">
                                    <Clock size={15} aria-hidden="true" />
                                </div>
                                <h3 className="text-[14.5px] font-semibold text-[#0f172a]">
                                    Interviews
                                </h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsInterviewModalOpen(true)}
                                className="btn-secondary py-1.5 px-3 text-[12px] whitespace-nowrap"
                            >
                                + Schedule
                            </button>
                        </div>
                        <div className="divide-y divide-slate-900/[0.05]">
                            {interviews.length === 0 ? (
                                <div className="p-8 text-center">
                                    <p className="text-[12.5px] text-[#64748b]">No interviews scheduled yet.</p>
                                </div>
                            ) : (
                                interviews.map((interview) => (
                                    <div key={interview.id} className="p-5 hover:bg-white/60 transition-colors">
                                        <div className="flex items-center justify-between gap-3 mb-2">
                                            <div className="flex items-center gap-3">
                                                <div className="w-9 h-9 rounded-full bg-[#eef2f6] text-[#334155] flex items-center justify-center font-semibold text-[12px] shrink-0">
                                                    R{interview.round}
                                                </div>
                                                <div>
                                                    <div className="text-[13px] font-semibold text-[#0f172a]">
                                                        {interview.type}
                                                    </div>
                                                    <div className="text-[11.5px] text-[#64748b] tabular-nums mt-0.5">
                                                        {formatDateTime(interview.scheduledAt)} · {interview.interviewer}
                                                    </div>
                                                </div>
                                            </div>
                                            <span className={`ent-badge capitalize ${
                                                interview.status === 'completed'
                                                    ? 'ent-badge-success'
                                                    : interview.status === 'cancelled'
                                                        ? 'ent-badge-danger'
                                                        : 'ent-badge-warning'
                                            }`}>
                                                {interview.status}
                                            </span>
                                        </div>

                                        {interview.feedback && (
                                            <div className="mt-3 ml-12 p-3.5 bg-white/75 rounded-xl border border-slate-900/[0.08]">
                                                <div className="flex justify-between items-start gap-3">
                                                    <p className="text-[12.5px] text-[#334155] italic leading-relaxed">&ldquo;{interview.feedback}&rdquo;</p>
                                                    <div className="inline-flex items-center gap-1 bg-white px-2 py-0.5 rounded-[6px] border border-slate-900/[0.06] shadow-sm shrink-0">
                                                        <Award size={12} className="text-[#c2410c]" aria-hidden="true" />
                                                        <span className="text-[11.5px] font-semibold text-[#0f172a] tabular-nums">{interview.rating}/5</span>
                                                    </div>
                                                </div>
                                            </div>
                                        )}

                                        {interview.status === 'scheduled' && (
                                            <div className="mt-3 ml-12">
                                                <button
                                                    type="button"
                                                    onClick={() => openFeedbackModal(interview.id)}
                                                    className="text-[12px] font-medium text-[#1d4ed8] hover:underline inline-flex items-center gap-1.5"
                                                >
                                                    <CheckCircle size={12} aria-hidden="true" /> Record feedback
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>
                    </div>

                    {/* Offer Section */}
                    <div className="ent-card overflow-hidden">
                        <div className="px-6 py-4 border-b border-slate-900/[0.06] flex justify-between items-center">
                            <div className="flex items-center gap-3">
                                <div className="w-9 h-9 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
                                    <DollarSign size={15} aria-hidden="true" />
                                </div>
                                <h3 className="text-[14.5px] font-semibold text-[#0f172a]">
                                    Compensation offer
                                </h3>
                            </div>
                            {!offer && (
                                <button
                                    type="button"
                                    onClick={() => setIsOfferModalOpen(true)}
                                    className="btn-secondary py-1.5 px-3 text-[12px] whitespace-nowrap"
                                >
                                    + Create offer
                                </button>
                            )}
                        </div>
                        <div>
                            {offer ? (
                                <div className="p-6 space-y-5">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                        <div className="rounded-xl bg-[#f8fafc] border border-slate-900/[0.05] p-4 space-y-3">
                                            <div>
                                                <span className="text-[11.5px] text-[#64748b] block">Offer status</span>
                                                <span className={`ent-badge capitalize mt-1 ${
                                                    offer.status === 'accepted'
                                                        ? 'ent-badge-success'
                                                        : offer.status === 'rejected'
                                                            ? 'ent-badge-danger'
                                                            : 'ent-badge-info'
                                                }`}>
                                                    {offer.status}
                                                </span>
                                            </div>
                                            <div>
                                                <span className="text-[11.5px] text-[#64748b] block">Position</span>
                                                <div className="text-[13px] font-semibold text-[#0f172a] mt-0.5">{offer.position}</div>
                                            </div>
                                        </div>

                                        <div className="rounded-xl ent-hero-tint border border-white shadow-[var(--shadow-sm)] p-4 flex flex-col justify-between">
                                            <div>
                                                <span className="text-[11.5px] text-[#64748b] block">Annual CTC</span>
                                                <div className="text-[22px] font-semibold text-[#0f172a] tracking-[-0.02em] tabular-nums mt-0.5">
                                                    {formatCurrency(offer.salary)}
                                                </div>
                                            </div>
                                            <div className="pt-2 border-t border-slate-900/[0.07] mt-2 flex justify-between items-center text-[12px]">
                                                <span className="text-[#64748b]">Start date</span>
                                                <span className="font-medium text-[#0f172a] tabular-nums">{formatDate(offer.startDate)}</span>
                                            </div>
                                        </div>
                                    </div>

                                    {(offer.status === 'pending' || offer.status === 'sent') && (
                                        <div className="flex flex-wrap gap-2.5 pt-1">
                                            <button
                                                type="button"
                                                onClick={() => acceptOffer(offer.id)}
                                                className="inline-flex items-center justify-center h-9 px-4 rounded-lg bg-[#15803d] text-white text-[12.5px] font-medium shadow-[0_6px_14px_-4px_rgba(21,128,61,0.42)] hover:bg-[#166534] transition-colors whitespace-nowrap"
                                            >
                                                Mark accepted (Hire)
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => rejectOffer(offer.id)}
                                                className="ent-button-danger h-9"
                                            >
                                                Mark rejected
                                            </button>
                                            {offer.status === 'pending' && (
                                                <button
                                                    type="button"
                                                    onClick={() => offersApi.updateStatus(offer.id, 'sent').then(loadData)}
                                                    className="btn-secondary h-9 sm:ml-auto"
                                                >
                                                    Mark as sent
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <div className="p-8 text-center">
                                    <p className="text-[12.5px] text-[#64748b]">No offer generated yet.</p>
                                </div>
                            )}
                        </div>
                    </div>

                </div>

                {/* Sidebar Actions */}
                <div className="lg:col-span-1 space-y-5">
                    <div className="ent-card p-5">
                        <div className="flex items-center gap-2.5 mb-4 pb-3 border-b border-slate-900/[0.06]">
                            <div className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                <Activity size={14} aria-hidden="true" />
                            </div>
                            <h3 className="text-[14.5px] font-semibold text-[#0f172a]">
                                Update status
                            </h3>
                        </div>
                        <form onSubmit={handleUpdateStatus} className="space-y-4">
                            <div className="ent-form-group">
                                <CustomSelect
                                    label="Pipeline status"
                                    options={[
                                        { label: 'Applied', value: 'applied' },
                                        { label: 'Screening', value: 'screening' },
                                        { label: 'Interview', value: 'interview' },
                                        { label: 'Offer', value: 'offer' },
                                        { label: 'Hired', value: 'hired' },
                                        { label: 'Rejected', value: 'rejected' },
                                    ]}
                                    value={statusFormData.status}
                                    onChange={(val) => setStatusFormData({ ...statusFormData, status: val })}
                                    searchable={false}
                                />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Current stage</label>
                                <input
                                    type="text"
                                    value={statusFormData.currentStage}
                                    onChange={(e) => setStatusFormData({ ...statusFormData, currentStage: e.target.value })}
                                    placeholder="e.g. Technical Round 1"
                                    className="ent-input w-full"
                                />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Internal notes</label>
                                <textarea
                                    rows={4}
                                    value={statusFormData.notes}
                                    onChange={(e) => setStatusFormData({ ...statusFormData, notes: e.target.value })}
                                    className="ent-textarea w-full resize-none"
                                    placeholder="Add notes about this candidate..."
                                />
                            </div>
                            <button
                                type="submit"
                                disabled={saving}
                                className="btn-primary w-full"
                            >
                                {saving ? 'Saving…' : 'Save status'}
                            </button>
                        </form>
                    </div>
                </div>
            </div>

            <ScheduleInterviewModal
                isOpen={isInterviewModalOpen}
                onClose={() => setIsInterviewModalOpen(false)}
                candidateId={params.id}
                candidateName={candidate ? `${candidate.firstName} ${candidate.lastName}` : ''}
                onSuccess={() => {
                    setIsInterviewModalOpen(false);
                    loadData();
                }}
            />

            <OfferLetterModal
                isOpen={isOfferModalOpen}
                onClose={() => setIsOfferModalOpen(false)}
                onSubmit={handleGenerateOffer}
                candidateName={`${candidate.firstName} ${candidate.lastName}`}
            />

            <OnboardEmployeeModal
                isOpen={isOnboardModalOpen}
                onClose={() => setIsOnboardModalOpen(false)}
                onSubmit={handleOnboard}
                candidate={candidate}
                offer={offer}
            />

            {/* Feedback Modal */}
            <Dialog
                isOpen={feedbackModal.isOpen}
                onClose={() => setFeedbackModal({ ...feedbackModal, isOpen: false })}
                title="Record interview feedback"
                maxWidth="md"
            >
                <div className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label">Rating (1-5)</label>
                        <input
                            type="number"
                            min="1"
                            max="5"
                            value={feedbackModal.rating}
                            onChange={(e) => setFeedbackModal({ ...feedbackModal, rating: parseInt(e.target.value) })}
                            className="ent-input w-full tabular-nums"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label">Feedback</label>
                        <textarea
                            rows={4}
                            value={feedbackModal.feedback}
                            onChange={(e) => setFeedbackModal({ ...feedbackModal, feedback: e.target.value })}
                            className="ent-textarea w-full"
                            placeholder="Enter detailed interview feedback..."
                        />
                    </div>
                    <div className="flex justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
                        <button
                            type="button"
                            onClick={() => setFeedbackModal({ ...feedbackModal, isOpen: false })}
                            className="btn-secondary"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={submitFeedback}
                            className="btn-primary"
                        >
                            Submit feedback
                        </button>
                    </div>
                </div>
            </Dialog>

        </div>
    );
}
