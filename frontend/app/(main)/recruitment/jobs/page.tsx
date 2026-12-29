'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { Briefcase, Plus, Edit2, Trash2, Users, ChevronRight, Activity, Filter, Search } from 'lucide-react';
import Link from 'next/link';
import { CardSkeleton } from '@/components/ui/Skeleton';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { useToast } from '@/hooks/useToast';
import { Dialog } from '@/components/ui/Dialog';

interface JobOpening {
    id: string;
    title: string;
    department: string;
    status: string;
    companyId?: string;
    isPublic?: boolean;
    publicId?: string;
    _count?: {
        candidates: number;
    };
}

export default function JobsPage() {
    const [jobs, setJobs] = useState<JobOpening[]>([]);
    const [loading, setLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingJob, setEditingJob] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('');
    const [showFilters, setShowFilters] = useState(false);
    const toast = useToast();

    // Metadata for dropdowns
    const [departments, setDepartments] = useState<{ label: string, value: string }[]>([]);
    const [positions, setPositions] = useState<{ label: string, value: string }[]>([]);

    const [formData, setFormData] = useState({
        title: '',
        department: '',
        position: '',
        description: '',
        requirements: '',
        status: 'open',
        isPublic: false
    });

    useEffect(() => {
        loadJobs();
        loadMetadata();
    }, []);

    const loadMetadata = async () => {
        try {
            const [deptRes, posRes] = await Promise.all([
                api.get('/departments'),
                api.get('/positions')
            ]);
            const deptOptions = deptRes.data.map((d: any) => ({ label: d.name, value: d.name }));
            setDepartments(deptOptions);
            const posOptions = posRes.data.map((p: any) => ({ label: p.title, value: p.title }));
            setPositions(posOptions);
        } catch (error) {
            console.error('Failed to load metadata:', error);
        }
    };

    const loadJobs = async () => {
        try {
            setLoading(true);
            const res = await api.get('/recruitment/jobs');
            setJobs(res.data);
        } catch (error) {
            console.error('Failed to load jobs:', error);
        } finally {
            setLoading(false);
        }
    };

    const filteredJobs = jobs.filter((job) => {
        const q = searchQuery.trim().toLowerCase();
        if (q) {
            const hay = `${job.title || ''} ${job.department || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        if (statusFilter && (job.status || '').toLowerCase() !== statusFilter.toLowerCase()) return false;
        return true;
    });

    const handleEdit = (job: JobOpening) => {
        setEditingJob(job.id);
        setFormData({
            title: job.title,
            department: job.department,
            position: job.title,
            description: (job as any).description || '',
            requirements: (job as any).requirements || '',
            status: job.status,
            isPublic: job.isPublic || false
        });
        setIsModalOpen(true);
    };

    const handleDelete = async (id: string) => {
        if (!confirm('Are you sure you want to delete this requisition?')) return;
        try {
            await api.delete(`/recruitment/jobs/${id}`);
            loadJobs();
        } catch (error) {
            console.error('Failed to delete job:', error);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setSubmitting(true);
        try {
            if (editingJob) {
                await api.put(`/recruitment/jobs/${editingJob}`, formData);
                toast.success('Requisition updated successfully');
            } else {
                await api.post('/recruitment/jobs', formData);
                toast.success('New requisition initialized');
            }
            setIsModalOpen(false);
            setEditingJob(null);
            setFormData({ title: '', department: '', position: '', description: '', requirements: '', status: 'open', isPublic: false });
            loadJobs();
        } catch (error: any) {
            console.error('Failed to save job:', error);
            toast.error(error.response?.data?.error || 'Failed to save requisition');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="space-y-5">
            {/* Header Bar */}
            <div className="ent-card p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                        <Briefcase size={17} aria-hidden="true" />
                    </div>
                    <div>
                        <h2 className="text-[15px] font-semibold text-[#0f172a] leading-snug">Job openings</h2>
                        <p className="text-[12px] text-[#64748b] mt-0.5">Create and manage active roles across departments</p>
                    </div>
                </div>

                <button
                    type="button"
                    onClick={() => {
                        setEditingJob(null);
                        setFormData({ title: '', department: '', position: '', description: '', requirements: '', status: 'open', isPublic: false });
                        setIsModalOpen(true);
                    }}
                    className="btn-primary gap-1.5 whitespace-nowrap"
                >
                    <Plus size={14} aria-hidden="true" /> New job opening
                </button>
            </div>

            {/* Filter / Search Bar */}
            <div className="space-y-2.5">
                <div className="ent-card p-2.5 flex items-center gap-3">
                    <div className="relative flex-1 flex items-center">
                        <Search size={15} className="absolute left-3.5 text-[#64748b]" aria-hidden="true" />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search by job title or department..."
                            className="w-full pl-10 pr-4 py-1.5 bg-transparent border-none text-[13px] font-normal text-[#0f172a] placeholder:text-[#94a3b8] focus:ring-0 outline-none"
                        />
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                        <button
                            type="button"
                            onClick={() => setShowFilters((v) => !v)}
                            className={`w-8 h-8 rounded-lg inline-flex items-center justify-center border transition-colors ${
                                showFilters || statusFilter
                                    ? 'bg-[#111827] text-white border-[#111827]'
                                    : 'bg-white/90 border-slate-900/[0.08] text-[#475569] hover:text-[#0f172a]'
                            }`}
                            title="Toggle filters"
                            aria-label="Toggle status filter"
                        >
                            <Filter size={13.5} aria-hidden="true" />
                        </button>
                        <span className="ent-badge ent-badge-info tabular-nums">
                            {filteredJobs.length} {filteredJobs.length === 1 ? 'opening' : 'openings'}
                        </span>
                    </div>
                </div>
                {showFilters && (
                    <div className="ent-card p-3.5 flex flex-wrap items-center gap-3">
                        <div className="min-w-[190px]">
                            <CustomSelect
                                options={[
                                    { value: '', label: 'All statuses' },
                                    { value: 'open', label: 'Open' },
                                    { value: 'closed', label: 'Closed' },
                                    { value: 'draft', label: 'Draft' },
                                    { value: 'on_hold', label: 'On hold' },
                                ]}
                                value={statusFilter}
                                onChange={setStatusFilter}
                                placeholder="All statuses"
                                searchable={false}
                            />
                        </div>
                        {(searchQuery || statusFilter) && (
                            <button
                                type="button"
                                onClick={() => { setSearchQuery(''); setStatusFilter(''); }}
                                className="btn-secondary py-1.5 px-3 text-[12px]"
                            >
                                Clear filters
                            </button>
                        )}
                    </div>
                )}
            </div>

            {/* Content Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {loading && jobs.length === 0 ? (
                    <>
                        <CardSkeleton />
                        <CardSkeleton />
                        <CardSkeleton />
                    </>
                ) : filteredJobs.length === 0 ? (
                    <div className="col-span-full py-16 text-center ent-card">
                        <p className="text-[14px] font-semibold text-[#0f172a]">No job openings match your filters</p>
                        <p className="text-[12.5px] text-[#64748b] mt-1">Try a different search term or clear the status filter.</p>
                    </div>
                ) : filteredJobs.map((job) => (
                    <div key={job.id} className="ent-card ent-card-interactive group p-5 flex flex-col justify-between gap-4">
                        <div className="space-y-3">
                            <div className="flex justify-between items-start gap-2">
                                <div className="min-w-0">
                                    <span className="text-[11.5px] text-[#64748b] block">{job.department}</span>
                                    <h3 className="text-[15.5px] font-semibold text-[#0f172a] leading-snug mt-0.5 truncate">
                                        {job.title}
                                    </h3>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    {job.isPublic && (
                                        <Link
                                            href={`/careers/${job.companyId || job.id}`}
                                            target="_blank"
                                            className="ent-badge ent-badge-info hover:opacity-90 transition-opacity"
                                        >
                                            <Activity size={11} aria-hidden="true" />
                                            Public
                                        </Link>
                                    )}
                                    <span className={`ent-badge capitalize ${
                                        job.status === 'open' ? 'ent-badge-success' : 'ent-badge-neutral'
                                    }`}>
                                        {job.status}
                                    </span>
                                </div>
                            </div>
                        </div>

                        <div className="flex items-center justify-between pt-3.5 border-t border-slate-900/[0.06]">
                            <Link
                                href={`/recruitment/candidates?job=${job.id}`}
                                className="flex items-center gap-2.5 group/link"
                            >
                                <div className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] group-hover/link:bg-[#111827] group-hover/link:text-white flex items-center justify-center transition-colors">
                                    <Users size={14} aria-hidden="true" />
                                </div>
                                <div className="flex items-baseline gap-1.5">
                                    <span className="text-[14px] font-semibold text-[#0f172a] tabular-nums">{job._count?.candidates || 0}</span>
                                    <span className="text-[11.5px] text-[#64748b]">candidates</span>
                                </div>
                            </Link>

                            <div className="flex gap-1.5 opacity-80 group-hover:opacity-100 transition-opacity">
                                <button
                                    type="button"
                                    onClick={() => handleEdit(job)}
                                    className="w-8 h-8 rounded-full bg-white/90 border border-slate-900/[0.08] text-[#475569] hover:text-[#0f172a] hover:bg-white inline-flex items-center justify-center transition-colors"
                                    title="Edit opening"
                                    aria-label={`Edit ${job.title}`}
                                >
                                    <Edit2 size={13.5} aria-hidden="true" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleDelete(job.id)}
                                    className="w-8 h-8 rounded-full bg-white/90 border border-slate-900/[0.08] text-[#be123c] hover:bg-[#fdecec] inline-flex items-center justify-center transition-colors"
                                    title="Delete opening"
                                    aria-label={`Delete ${job.title}`}
                                >
                                    <Trash2 size={13.5} aria-hidden="true" />
                                </button>
                            </div>
                        </div>
                    </div>
                ))}
            </div>

            {/* Create/Edit Modal */}
            <Dialog
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title={editingJob ? 'Edit job opening' : 'New job opening'}
                maxWidth="2xl"
            >
                <form onSubmit={handleSubmit} className="space-y-5">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="ent-form-group">
                            <label className="ent-label">Position title <span className="text-[#be123c]">*</span></label>
                            <CustomSelect
                                options={positions}
                                value={formData.title}
                                onChange={(val) => setFormData({ ...formData, title: val, position: val })}
                                placeholder="Select position..."
                                searchable
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Department <span className="text-[#be123c]">*</span></label>
                            <CustomSelect
                                options={departments}
                                value={formData.department}
                                onChange={(val) => setFormData({ ...formData, department: val })}
                                placeholder="Select department..."
                                searchable
                            />
                        </div>
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Role description <span className="text-[#be123c]">*</span></label>
                        <textarea
                            required
                            rows={4}
                            value={formData.description}
                            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                            className="ent-textarea w-full resize-none"
                            placeholder="Describe key responsibilities and team context..."
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Requirements</label>
                        <textarea
                            rows={3}
                            value={formData.requirements}
                            onChange={(e) => setFormData({ ...formData, requirements: e.target.value })}
                            className="ent-textarea w-full resize-none"
                            placeholder="List required experience, skills, or certifications..."
                        />
                    </div>

                    <div className="flex items-center justify-between p-4 bg-[#f8fafc] rounded-xl border border-slate-900/[0.06]">
                        <div className="flex items-center gap-3">
                            <div className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${formData.isPublic ? 'bg-[#e8f2ff] text-[#1d4ed8]' : 'bg-[#eef2f6] text-[#64748b]'}`}>
                                <Activity size={15} aria-hidden="true" />
                            </div>
                            <div>
                                <p className="text-[13px] font-semibold text-[#0f172a]">Publish to public careers page</p>
                                <p className="text-[11.5px] text-[#64748b] mt-0.5">Allow external applicants to apply online</p>
                            </div>
                        </div>
                        <label className="relative inline-flex items-center cursor-pointer">
                            <input
                                type="checkbox"
                                className="sr-only peer"
                                checked={formData.isPublic}
                                onChange={(e) => setFormData({ ...formData, isPublic: e.target.checked })}
                            />
                            <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-[#111827]" />
                        </label>
                    </div>

                    <div className="pt-4 flex items-center justify-end gap-2 border-t border-slate-900/[0.06]">
                        <button
                            type="button"
                            onClick={() => setIsModalOpen(false)}
                            className="btn-secondary"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={submitting}
                            className="btn-primary"
                        >
                            {submitting ? 'Saving…' : editingJob ? 'Save changes' : 'Create opening'}
                        </button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}
