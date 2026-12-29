'use client';

import { useState, useEffect } from 'react';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { BookOpen, Plus, FileText, Download, Trash2, ShieldCheck, ChevronRight, Search } from 'lucide-react';
import { PermissionGuard } from '@/components/PermissionGuard';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { FilePickerButton } from '@/components/ui/FilePickerButton';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import PageHeader from '@/components/ui/PageHeader';
import { resolveUrl } from '@/lib/utils/url';
import apiClient from '@/lib/api';

import dynamic from 'next/dynamic';

const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
  ssr: false,
  loading: () => <div className="h-48 w-full animate-pulse rounded-xl bg-slate-100" />,
});

export default function PoliciesPage() {
    const toast = useToast();
    const [policies, setPolicies] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [isDialogOpen, setIsDialogOpen] = useState(false);
    const [isEditMode, setIsEditMode] = useState(false);
    const [editingPolicyId, setEditingPolicyId] = useState<string | null>(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState<'ALL' | 'DRAFT' | 'PUBLISHED'>('ALL');

    const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
    const [policyToDelete, setPolicyToDelete] = useState<string | null>(null);

    const [isViewDialogOpen, setIsViewDialogOpen] = useState(false);
    const [viewingPolicy, setViewingPolicy] = useState<any>(null);

    const [formData, setFormData] = useState({ title: '', description: '', category: '', status: 'DRAFT' });
    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [submitting, setSubmitting] = useState(false);

    const fetchPolicies = async () => {
        try {
            setLoading(true);
            const { data } = await apiClient.get('/policies');
            setPolicies(data);
        } catch (error) {
            console.error('Failed to fetch policies:', error);
            toast.error('Failed to load policies');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchPolicies();
    }, []);

    const handleSubmit = async (e: React.FormEvent, statusOverride?: string) => {
        if (e) e.preventDefault();
        try {
            setSubmitting(true);
            const status = statusOverride || formData.status;
            const submitData = new FormData();
            submitData.append('title', formData.title);
            submitData.append('description', formData.description);
            submitData.append('category', formData.category);
            submitData.append('status', status);
            if (selectedFile) {
                submitData.append('file', selectedFile);
            }

            if (isEditMode && editingPolicyId) {
                await apiClient.put(`/policies/${editingPolicyId}`, submitData, {
                    headers: { 'Content-Type': 'multipart/form-data' }
                });
                toast.success('Policy updated successfully');
            } else {
                await apiClient.post('/policies', submitData, {
                    headers: { 'Content-Type': 'multipart/form-data' }
                });
                toast.success(status === 'PUBLISHED' ? 'Policy published successfully' : 'Policy saved as draft');
            }

            setIsDialogOpen(false);
            resetForm();
            fetchPolicies();
        } catch (error) {
            console.error('Submission error:', error);
            toast.error('Failed to process policy');
        } finally {
            setSubmitting(false);
        }
    };

    const handleDelete = async () => {
        if (!policyToDelete) return;
        try {
            setSubmitting(true);
            await apiClient.delete(`/policies/${policyToDelete}`);
            toast.success('Policy deleted');
            setIsDeleteConfirmOpen(false);
            setPolicyToDelete(null);
            fetchPolicies();
        } catch {
            toast.error('Failed to delete policy');
        } finally {
            setSubmitting(false);
        }
    };

    const openEdit = (policy: any) => {
        setIsEditMode(true);
        setEditingPolicyId(policy.id);
        setFormData({
            title: policy.title,
            description: policy.description || '',
            category: policy.category || '',
            status: policy.status || 'DRAFT'
        });
        setIsDialogOpen(true);
    };

    const resetForm = () => {
        setFormData({ title: '', description: '', category: '', status: 'DRAFT' });
        setSelectedFile(null);
        setIsEditMode(false);
        setEditingPolicyId(null);
    };

    const openPolicy = (url?: string) => {
        if (!url) return;
        const fullUrl = resolveUrl(url);
        window.open(fullUrl, '_blank');
    };

    const openViewPolicy = (policy: any) => {
        setViewingPolicy(policy);
        setIsViewDialogOpen(true);
    };

    const filteredPolicies = policies.filter(p => {
        const matchesSearch = p.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
            p.category?.toLowerCase().includes(searchTerm.toLowerCase());
        const matchesStatus = statusFilter === 'ALL' || p.status === statusFilter;
        return matchesSearch && matchesStatus;
    });

    if (loading) return <div className="flex justify-center py-20"><LoadingSpinner /></div>;

    const publishedCount = policies.filter((p) => p.status === 'PUBLISHED').length;
    const draftCount = policies.filter((p) => p.status !== 'PUBLISHED').length;
    const withPdfCount = policies.filter((p) => Boolean(p.fileUrl)).length;
    const publishRate = policies.length > 0 ? Math.round((publishedCount / policies.length) * 100) : 0;

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Company policies"
                subtitle="HR handbook, workplace guidelines, and compliance documents"
                icon={BookOpen}
                actions={
                    <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
                        <div className="relative flex-1 lg:w-56">
                            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b] pointer-events-none" size={14} />
                            <input
                                type="text"
                                placeholder="Search policies…"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="ent-input pl-9 h-9 text-[12.5px]"
                            />
                        </div>
                        <div className="min-w-[140px]">
                            <CustomSelect
                                value={statusFilter}
                                onChange={(val) => setStatusFilter(val as any)}
                                options={[
                                    { label: 'All statuses', value: 'ALL' },
                                    { label: 'Draft', value: 'DRAFT' },
                                    { label: 'Published', value: 'PUBLISHED' },
                                ]}
                                searchable={false}
                            />
                        </div>
                        <PermissionGuard module="Policy" action="create">
                            <button
                                onClick={() => { resetForm(); setIsDialogOpen(true); }}
                                className="btn-primary h-9 gap-1.5 shrink-0 whitespace-nowrap"
                            >
                                <Plus size={14} /> New policy
                            </button>
                        </PermissionGuard>
                    </div>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Total policies"
                    value={policies.length}
                    sublabel={`${filteredPolicies.length} matching filter`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Published"
                    value={publishedCount}
                    sublabel={`${publishRate}% live for employees`}
                    visual="progress"
                    progress={publishRate}
                    highlight
                />
                <MicroBentoCard
                    label="Drafts"
                    value={draftCount}
                    sublabel="Awaiting review and publish"
                    badge={draftCount > 0 ? 'In draft' : undefined}
                    badgeTone="warning"
                />
                <MicroBentoCard
                    label="PDF attachments"
                    value={withPdfCount}
                    sublabel="Policies with downloadable PDF"
                    visual="ring"
                    progress={policies.length > 0 ? Math.round((withPdfCount / policies.length) * 100) : 0}
                />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredPolicies.length === 0 ? (
                    <div className="col-span-full ent-card py-14 text-center text-[#64748b] text-[13px]">
                        No policies found.
                    </div>
                ) : (
                    filteredPolicies.map((policy) => (
                        <div key={policy.id} className="ent-card ent-card-interactive group flex flex-col cursor-pointer" onClick={() => openViewPolicy(policy)}>
                            <div className="p-5 space-y-3.5 flex-1">
                                <div className="flex justify-between items-start gap-2">
                                    <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${policy.status === 'PUBLISHED' ? 'bg-[#e6f7ee] text-[#15803d]' : 'bg-[#fff2e5] text-[#c2410c]'}`}>
                                        <ShieldCheck size={17} />
                                    </div>
                                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                                        <span className="ent-badge ent-badge-neutral">
                                            {policy.category || 'General'}
                                        </span>
                                        <span className={`ent-badge ${policy.status === 'PUBLISHED' ? 'ent-badge-success' : 'ent-badge-warning'}`}>
                                            {policy.status === 'PUBLISHED' ? 'Published' : 'Draft'}
                                        </span>
                                    </div>
                                </div>

                                <div>
                                    <h3 className="text-[15px] font-semibold text-[#0f172a] mb-1.5">
                                        {policy.title}
                                    </h3>
                                    <div
                                        className="text-[12.5px] text-[#64748b] line-clamp-3 leading-relaxed"
                                        dangerouslySetInnerHTML={{ __html: policy.description }}
                                    />
                                </div>
                            </div>
                            <div className="px-5 py-3.5 border-t border-slate-900/[0.06] flex items-center justify-between mt-auto">
                                <div className="flex gap-1">
                                    <PermissionGuard module="Policy" action="update">
                                        <button
                                            onClick={(e) => { e.stopPropagation(); openEdit(policy); }}
                                            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-white transition-colors"
                                            title="Edit policy"
                                        >
                                            <FileText size={14} />
                                        </button>
                                    </PermissionGuard>
                                    <PermissionGuard module="Policy" action="delete">
                                        <button
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setPolicyToDelete(policy.id);
                                                setIsDeleteConfirmOpen(true);
                                            }}
                                            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                            title="Delete policy"
                                        >
                                            <Trash2 size={14} />
                                        </button>
                                    </PermissionGuard>
                                </div>
                                <div className="flex items-center gap-2">
                                    {policy.fileUrl && (
                                        <button
                                            onClick={(e) => { e.stopPropagation(); openPolicy(policy.fileUrl); }}
                                            className="w-8 h-8 rounded-lg flex items-center justify-center bg-[#e8f2ff] text-[#1d4ed8] hover:bg-[#dbeafe] transition-colors"
                                            title="Download PDF"
                                        >
                                            <Download size={14} />
                                        </button>
                                    )}
                                    <button
                                        onClick={(e) => { e.stopPropagation(); openViewPolicy(policy); }}
                                        className="btn-secondary h-8 px-3 text-[12px] gap-1"
                                    >
                                        Read <ChevronRight size={12} />
                                    </button>
                                </div>
                            </div>
                        </div>
                    ))
                )}
            </div>

            <Dialog
                isOpen={isDialogOpen}
                onClose={() => setIsDialogOpen(false)}
                title={isEditMode ? "Edit policy" : "New policy"}
                maxWidth="4xl"
            >
                <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                            <Label>Policy title</Label>
                            <Input
                                required
                                value={formData.title}
                                onChange={e => setFormData({ ...formData, title: e.target.value })}
                                placeholder="e.g. Employee Code of Conduct"
                            />
                        </div>
                        <div className="space-y-1.5">
                            <Label>Category</Label>
                            <Input
                                value={formData.category}
                                onChange={e => setFormData({ ...formData, category: e.target.value })}
                                placeholder="e.g. HR, IT, Safety"
                            />
                        </div>
                    </div>

                    <div className="space-y-1.5">
                        <Label>Policy content</Label>
                        <div className="h-[300px]">
                            <RichTextEditor
                                value={formData.description}
                                onChange={(value) => setFormData({ ...formData, description: value })}
                                placeholder="Enter policy guidelines here…"
                            />
                        </div>
                    </div>

                    <div className="space-y-1.5">
                        <Label>Policy document (PDF attachment)</Label>
                        <FilePickerButton
                            variant="dropzone"
                            accept="application/pdf"
                            file={selectedFile}
                            onFileSelect={setSelectedFile}
                            buttonLabel={isEditMode ? 'Replace PDF document (optional)' : 'Upload policy PDF'}
                            placeholder="PDF attachment"
                            helperText="PDF document visible to staff when published"
                        />
                    </div>

                    <div className="pt-4 flex justify-between items-center border-t border-slate-900/[0.06]">
                        <Button type="button" variant="ghost" onClick={() => setIsDialogOpen(false)}>Close</Button>
                        <div className="flex gap-2">
                            <Button
                                type="button"
                                variant="secondary"
                                onClick={(e) => handleSubmit(e, 'DRAFT')}
                                disabled={submitting}
                            >
                                {submitting ? 'Saving…' : 'Save as draft'}
                            </Button>
                            <Button
                                type="button"
                                onClick={(e) => handleSubmit(e, 'PUBLISHED')}
                                disabled={submitting}
                            >
                                {submitting ? 'Publishing…' : (isEditMode ? 'Update & publish' : 'Publish policy')}
                            </Button>
                        </div>
                    </div>
                </div>
            </Dialog>

            <ConfirmDialog
                isOpen={isDeleteConfirmOpen}
                onClose={() => setIsDeleteConfirmOpen(false)}
                onConfirm={handleDelete}
                title="Delete policy"
                message="Are you sure you want to delete this policy? This action cannot be undone."
                type="danger"
                isLoading={submitting}
            />

            <Dialog
                isOpen={isViewDialogOpen}
                onClose={() => setIsViewDialogOpen(false)}
                title={viewingPolicy?.title || "Policy details"}
                maxWidth="6xl"
            >
                <div className="space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-900/[0.06]">
                        <div className="flex items-center gap-3">
                            <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${viewingPolicy?.status === 'PUBLISHED' ? 'bg-[#e6f7ee] text-[#15803d]' : 'bg-[#fff2e5] text-[#c2410c]'}`}>
                                <ShieldCheck size={20} />
                            </div>
                            <div>
                                <h3 className="text-[17px] font-semibold text-[#0f172a] leading-snug">
                                    {viewingPolicy?.title}
                                </h3>
                                <p className="text-[12px] text-[#64748b] mt-0.5">
                                    ID: #{viewingPolicy?.id?.split('-')[0]} · Category: {viewingPolicy?.category || 'General'}
                                </p>
                            </div>
                        </div>
                        <span className={`ent-badge ${viewingPolicy?.status === 'PUBLISHED' ? 'ent-badge-success' : 'ent-badge-warning'}`}>
                            {viewingPolicy?.status === 'PUBLISHED' ? 'Published' : 'Draft'}
                        </span>
                    </div>

                    <div className="py-2 min-h-[280px]">
                        <div
                            className="prose prose-sm max-w-none text-[#334155] leading-relaxed"
                            dangerouslySetInnerHTML={{ __html: viewingPolicy?.description || '<p class="text-[#94a3b8]">No description added yet.</p>' }}
                        />
                    </div>

                    {viewingPolicy?.fileUrl && (
                        <div className="p-4 bg-[#e8f2ff] rounded-xl flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-3">
                                <div className="w-9 h-9 rounded-full bg-white text-[#1d4ed8] flex items-center justify-center shrink-0">
                                    <FileText size={16} />
                                </div>
                                <div>
                                    <p className="text-[13px] font-semibold text-[#0f172a]">Attached policy PDF</p>
                                    <p className="text-[11.5px] text-[#1d4ed8]">Downloadable official policy document</p>
                                </div>
                            </div>
                            <Button onClick={() => openPolicy(viewingPolicy.fileUrl)}>
                                <Download size={14} className="mr-1.5" /> Download PDF
                            </Button>
                        </div>
                    )}

                    <div className="pt-4 flex justify-end gap-2 border-t border-slate-900/[0.06]">
                        <PermissionGuard module="Policy" action="update">
                            <Button
                                variant="secondary"
                                onClick={() => { setIsViewDialogOpen(false); openEdit(viewingPolicy); }}
                            >
                                <FileText size={14} className="mr-1.5" /> Edit policy
                            </Button>
                        </PermissionGuard>
                        <Button onClick={() => setIsViewDialogOpen(false)}>
                            Close
                        </Button>
                    </div>
                </div>
            </Dialog>
        </div>
    );
}
