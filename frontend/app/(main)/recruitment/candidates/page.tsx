'use client';

import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/context/ConfirmationContext';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { candidatesApi, jobOpeningsApi, Candidate, JobOpening } from '@/lib/api/recruitment';
import { Users, Plus, Search, Trash2, Mail, Briefcase, Edit2, Calendar, Zap } from 'lucide-react';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { CustomSelect } from '@/components/ui/CustomSelect';
import CandidateModal from '@/components/recruitment/CandidateModal';
import ScheduleInterviewModal from '@/components/recruitment/ScheduleInterviewModal';
import { formatDate, formatTime } from '@/lib/format';

export default function CandidatesPage() {
    const toast = useToast();
    const { confirm } = useConfirm();
    const [candidates, setCandidates] = useState<Candidate[]>([]);
    const [jobs, setJobs] = useState<JobOpening[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');

    // Modal State
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
    const [editingCandidate, setEditingCandidate] = useState<Candidate | null>(null);
    const [schedulingCandidate, setSchedulingCandidate] = useState<Candidate | null>(null);

    const [filters, setFilters] = useState({
        jobOpeningId: '',
        status: ''
    });

    useEffect(() => {
        loadData();
    }, [filters]);

    const loadData = async () => {
        try {
            setLoading(true);
            const [candidatesData, jobsData] = await Promise.all([
                candidatesApi.getAll(filters.jobOpeningId),
                jobOpeningsApi.getAll()
            ]);
            setCandidates(candidatesData);
            setJobs(jobsData);
        } catch (error) {
            console.error('Failed to load data:', error);
        } finally {
            setLoading(false);
        }
    };

    const filteredCandidates = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return candidates;
        return candidates.filter((c) => {
            const fullName = `${c.firstName || ''} ${c.lastName || ''}`.toLowerCase();
            return (
                fullName.includes(q) ||
                (c.email || '').toLowerCase().includes(q) ||
                (c.phone || '').toLowerCase().includes(q) ||
                (c.jobOpening?.title || '').toLowerCase().includes(q)
            );
        });
    }, [candidates, searchQuery]);

    const handleDelete = async (id: string) => {
        if (await confirm({ message: 'Are you sure you want to delete this candidate?', type: 'danger' })) {
            try {
                await candidatesApi.delete(id);
                loadData();
                toast.success('Candidate deleted');
            } catch (error) {
                console.error('Failed to delete candidate:', error);
                toast.error('Failed to delete candidate');
            }
        }
    };

    const handleEdit = (candidate: Candidate) => {
        setEditingCandidate(candidate);
        setIsModalOpen(true);
    };

    const handleSchedule = (candidate: Candidate) => {
        setSchedulingCandidate(candidate);
        setIsScheduleModalOpen(true);
    };

    const handleAddNew = () => {
        setEditingCandidate(null);
        setIsModalOpen(true);
    };

    const handleSuccess = () => {
        loadData();
    };

    const runAIAnalysis = async (id: string) => {
        try {
            toast.info('Analyzing resume...');
            await candidatesApi.parseResume(id);
            toast.success('Resume analysis complete');
            loadData();
        } catch (error) {
            toast.error('Resume analysis failed');
        }
    };

    const getStatusBadgeClass = (status: string) => {
        if (status === 'hired') return 'ent-badge-success';
        if (status === 'rejected') return 'ent-badge-danger';
        if (status === 'interview') return 'ent-badge-warning';
        if (status === 'offer') return 'ent-badge-lavender';
        return 'ent-badge-info';
    };

    return (
        <div className="space-y-5">
            {/* Header Bar */}
            <div className="ent-card p-4 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3">
                <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                        <Users size={17} aria-hidden="true" />
                    </div>
                    <div>
                        <h2 className="text-[15px] font-semibold text-[#0f172a] leading-snug">Candidates</h2>
                        <p className="text-[12px] text-[#64748b] mt-0.5">Browse applicants, schedule interviews, and review status</p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto justify-start lg:justify-end">
                    <div className="w-52">
                        <CustomSelect
                            options={[
                                { label: 'All job openings', value: '' },
                                ...jobs.map(job => ({ label: job.title, value: job.id }))
                            ]}
                            value={filters.jobOpeningId}
                            onChange={(val) => setFilters({ ...filters, jobOpeningId: val })}
                            placeholder="All job openings"
                            ariaLabel="Filter by job opening"
                        />
                    </div>
                    <button
                        type="button"
                        onClick={handleAddNew}
                        className="btn-primary gap-1.5 whitespace-nowrap"
                    >
                        <Plus size={14} aria-hidden="true" /> Add candidate
                    </button>
                </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <MicroBentoCard
                    label="Total candidates"
                    value={loading && candidates.length === 0 ? '—' : candidates.length}
                    sublabel="Active applicant pipeline"
                    highlight
                    visual="bars"
                />
                <MicroBentoCard
                    label="Interview & offer"
                    value={
                        loading && candidates.length === 0
                            ? '—'
                            : candidates.filter((c) => c.status === 'interview' || c.status === 'offer').length
                    }
                    sublabel="Active evaluation & closing"
                    badge="Active"
                    badgeTone="warning"
                />
                <MicroBentoCard
                    label="Hired"
                    value={
                        loading && candidates.length === 0
                            ? '—'
                            : candidates.filter((c) => c.status === 'hired').length
                    }
                    sublabel="Accepted offers"
                    badgeTone="success"
                    badge={
                        candidates.length > 0
                            ? `${Math.round(
                                  (candidates.filter((c) => c.status === 'hired').length / candidates.length) * 100
                              )}%`
                            : '0%'
                    }
                    visual="ring"
                    progress={
                        candidates.length > 0
                            ? (candidates.filter((c) => c.status === 'hired').length / candidates.length) * 100
                            : 0
                    }
                />
                <MicroBentoCard
                    label="Visible results"
                    value={loading && candidates.length === 0 ? '—' : filteredCandidates.length}
                    sublabel="Matching search & job filter"
                    badge={searchQuery || filters.jobOpeningId ? 'Filtered' : 'All'}
                    badgeTone={searchQuery || filters.jobOpeningId ? 'lavender' : 'neutral'}
                />
            </div>

            {/* Search Bar */}
            <div className="ent-card p-2.5 flex items-center gap-3">
                <div className="relative flex-1 flex items-center">
                    <Search size={15} className="absolute left-3.5 text-[#64748b]" aria-hidden="true" />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search by name, email, phone, or job title..."
                        className="w-full pl-10 pr-4 py-1.5 bg-transparent border-none text-[13px] font-normal text-[#0f172a] placeholder:text-[#94a3b8] focus:ring-0 outline-none"
                    />
                </div>
                <span className="ent-badge ent-badge-info shrink-0 tabular-nums">
                    {filteredCandidates.length} {filteredCandidates.length === 1 ? 'candidate' : 'candidates'}
                </span>
            </div>

            {/* Data Table */}
            <div className="ent-card overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th className="text-left">Candidate</th>
                                <th className="text-left">Job opening</th>
                                <th className="text-left">Stage</th>
                                <th className="text-left">Status</th>
                                <th className="text-left">Applied on</th>
                                <th className="text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading && filteredCandidates.length === 0 ? (
                                <TableRowSkeleton columns={6} rows={5} />
                            ) : filteredCandidates.map((candidate) => {
                                const initials = `${candidate.firstName?.[0] || ''}${candidate.lastName?.[0] || ''}`.toUpperCase() || '?';
                                const matchScore = candidate.parsedData?.matchScore;
                                return (
                                    <tr key={candidate.id} className="group">
                                        <td>
                                            <div className="flex items-center gap-3">
                                                <div className="h-9 w-9 rounded-full bg-[#111827] text-white flex items-center justify-center text-[12px] font-medium shrink-0">
                                                    {initials}
                                                </div>
                                                <div className="min-w-0">
                                                    <Link
                                                        href={`/recruitment/candidates/${candidate.id}`}
                                                        className="text-[13px] font-semibold text-[#0f172a] hover:text-[#334155] transition-colors block truncate"
                                                    >
                                                        {candidate.firstName} {candidate.lastName}
                                                    </Link>
                                                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                                        {candidate.email && (
                                                            <span className="text-[11.5px] text-[#64748b] flex items-center gap-1">
                                                                <Mail size={11} className="text-[#94a3b8]" aria-hidden="true" /> {candidate.email}
                                                            </span>
                                                        )}
                                                        {candidate.tags?.map((tag: string) => (
                                                            <span key={tag} className="ent-badge ent-badge-neutral !text-[10.5px] !py-0">
                                                                {tag}
                                                            </span>
                                                        ))}
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div className="flex items-center gap-1.5 text-[12.5px] text-[#334155]">
                                                <Briefcase size={13} className="text-[#94a3b8] shrink-0" aria-hidden="true" />
                                                <span>{candidate.jobOpening?.title || 'General pool'}</span>
                                            </div>
                                        </td>
                                        <td>
                                            {typeof matchScore === 'number' ? (
                                                <div className="flex items-center gap-2">
                                                    <div className="w-16 bg-slate-900/[0.08] h-1.5 rounded-full overflow-hidden">
                                                        <div
                                                            className="h-full bg-[#111827] rounded-full"
                                                            style={{ width: `${Math.min(100, Math.max(0, matchScore))}%` }}
                                                        />
                                                    </div>
                                                    <span className="text-[12px] font-medium text-[#0f172a] tabular-nums">{matchScore}%</span>
                                                </div>
                                            ) : (
                                                <span className="text-[12.5px] text-[#475569] capitalize">
                                                    {candidate.currentStage || 'Initial review'}
                                                </span>
                                            )}
                                        </td>
                                        <td>
                                            <span className={`ent-badge capitalize ${getStatusBadgeClass(candidate.status)}`}>
                                                {candidate.status}
                                            </span>
                                        </td>
                                        <td className="text-[12px] text-[#64748b] tabular-nums">
                                            {formatDate(candidate.createdAt, { month: 'short', day: 'numeric', year: 'numeric' })} · {formatTime(candidate.createdAt, { hour: '2-digit', minute: '2-digit', hour12: true })}
                                        </td>
                                        <td className="text-right">
                                            <div className="flex justify-end gap-1.5 opacity-80 group-hover:opacity-100 transition-opacity">
                                                <button
                                                    type="button"
                                                    onClick={() => handleSchedule(candidate)}
                                                    className="w-8 h-8 rounded-full bg-white/90 border border-slate-900/[0.08] text-[#475569] hover:text-[#1d4ed8] hover:bg-[#e8f2ff] inline-flex items-center justify-center transition-colors"
                                                    title="Schedule interview"
                                                    aria-label={`Schedule interview for ${candidate.firstName} ${candidate.lastName}`}
                                                >
                                                    <Calendar size={14} aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => runAIAnalysis(candidate.id)}
                                                    className="w-8 h-8 rounded-full bg-white/90 border border-slate-900/[0.08] text-[#6d28d9] hover:bg-[#f1ebff] inline-flex items-center justify-center transition-colors"
                                                    title="Analyze resume"
                                                    aria-label={`Analyze resume for ${candidate.firstName} ${candidate.lastName}`}
                                                >
                                                    <Zap size={14} aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleEdit(candidate)}
                                                    className="w-8 h-8 rounded-full bg-white/90 border border-slate-900/[0.08] text-[#475569] hover:text-[#0f172a] hover:bg-white inline-flex items-center justify-center transition-colors"
                                                    title="Edit candidate"
                                                    aria-label={`Edit ${candidate.firstName} ${candidate.lastName}`}
                                                >
                                                    <Edit2 size={14} aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDelete(candidate.id)}
                                                    className="w-8 h-8 rounded-full bg-white/90 border border-slate-900/[0.08] text-[#be123c] hover:bg-[#fdecec] inline-flex items-center justify-center transition-colors"
                                                    title="Delete candidate"
                                                    aria-label={`Delete ${candidate.firstName} ${candidate.lastName}`}
                                                >
                                                    <Trash2 size={14} aria-hidden="true" />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                            {!loading && filteredCandidates.length === 0 && (
                                <tr>
                                    <td colSpan={6} className="p-12 text-center">
                                        <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mx-auto mb-3">
                                            <Users className="w-5 h-5" aria-hidden="true" />
                                        </div>
                                        <p className="text-[13px] font-medium text-[#475569]">No candidates found</p>
                                        <p className="text-[12px] text-[#94a3b8] mt-1">Add a candidate or adjust your search filters.</p>
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            <CandidateModal
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                onSuccess={handleSuccess}
                candidate={editingCandidate}
            />

            {schedulingCandidate && (
                <ScheduleInterviewModal
                    isOpen={isScheduleModalOpen}
                    onClose={() => setIsScheduleModalOpen(false)}
                    onSuccess={() => {
                        setIsScheduleModalOpen(false);
                        handleSuccess();
                    }}
                    candidateId={schedulingCandidate.id}
                    candidateName={`${schedulingCandidate.firstName} ${schedulingCandidate.lastName}`}
                />
            )}
        </div>
    );
}
