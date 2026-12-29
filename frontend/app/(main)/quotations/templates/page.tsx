'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { Plus, Search, Edit, Trash2, Copy, TrendingUp, LayoutTemplate, Filter, FileText } from 'lucide-react';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';

interface Template {
    id: string;
    name: string;
    description: string;
    category: string;
    title: string;
    usageCount: number;
    createdAt: string;
}

export default function QuotationTemplatesPage() {
    const router = useRouter();
    const toast = useToast();
    const { can } = usePermission();

    const [templates, setTemplates] = useState<Template[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedCategory, setSelectedCategory] = useState('');
    const [showDeleteDialog, setShowDeleteDialog] = useState(false);
    const [templateToDelete, setTemplateToDelete] = useState<string | null>(null);

    useEffect(() => {
        loadTemplates();
    }, [selectedCategory]);

    const loadTemplates = async () => {
        try {
            setLoading(true);
            const params = new URLSearchParams();
            if (selectedCategory) params.append('category', selectedCategory);
            if (searchTerm) params.append('search', searchTerm);

            const response = await api.get(`/quotation-templates?${params.toString()}`);
            setTemplates(response.data.templates || []);
        } catch (error: any) {
            toast.error('Failed to load templates');
        } finally {
            setLoading(false);
        }
    };

    const handleSearch = () => {
        loadTemplates();
    };

    const handleDelete = (id: string) => {
        setTemplateToDelete(id);
        setShowDeleteDialog(true);
    };

    const confirmDelete = async () => {
        if (!templateToDelete) return;

        try {
            await api.delete(`/quotation-templates/${templateToDelete}`);
            toast.success('Template deleted successfully');
            loadTemplates();
            setShowDeleteDialog(false);
            setTemplateToDelete(null);
        } catch (error: any) {
            toast.error('Failed to delete template');
        }
    };

    const handleUseTemplate = async (id: string) => {
        try {
            // Apply template (increments usage count)
            const response = await api.post(`/quotation-templates/${id}/apply`);

            // Navigate to create quotation with template data
            router.push(`/quotations/create?templateId=${id}`);
        } catch (error: any) {
            toast.error('Failed to apply template');
        }
    };

    const categories = Array.from(new Set(templates.map(t => t.category).filter(Boolean)));

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-screen">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    const totalUses = templates.reduce((sum, t) => sum + (t.usageCount || 0), 0);
    const mostUsed = templates.reduce<Template | null>((best, t) => (!best || t.usageCount > best.usageCount ? t : best), null);

    return (
        <div className="space-y-5 animate-fade-in pb-10">
            <PageHeader
                title="Quotation templates"
                subtitle="Manage and organize reusable commercial proposal structures"
                icon={LayoutTemplate}
                actions={
                    can('Quotation', 'create') && (
                        <button
                            onClick={() => router.push('/quotations/templates/create')}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Plus className="w-4 h-4" aria-hidden="true" />
                            Create template
                        </button>
                    )
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Saved templates"
                    value={templates.length}
                    sublabel={`${categories.length} categories`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Total usage"
                    value={totalUses}
                    sublabel="Quotations generated from templates"
                    highlight
                />
                <MicroBentoCard
                    label="Top template"
                    value={mostUsed ? mostUsed.name : '—'}
                    sublabel={mostUsed ? `${mostUsed.usageCount} uses` : 'No usage recorded'}
                />
                <MicroBentoCard
                    label="Categories"
                    value={categories.length}
                    sublabel={selectedCategory ? `Filter: ${selectedCategory}` : 'All categories active'}
                />
            </div>

            {/* Filters */}
            <div className="ent-card p-3 flex flex-col md:flex-row gap-3">
                <div className="relative flex-1">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b] w-4 h-4 pointer-events-none" />
                    <input
                        type="text"
                        placeholder="Search templates by name or description…"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                        className="ent-input pl-9 h-9 text-[12.5px]"
                    />
                </div>

                <div className="min-w-[200px]">
                    <CustomSelect
                        options={[
                            { label: 'All categories', value: '' },
                            ...categories.map(cat => ({ label: cat, value: cat }))
                        ]}
                        value={selectedCategory}
                        onChange={(val) => setSelectedCategory(val)}
                        className="w-full"
                    />
                </div>
            </div>

            {/* Templates Grid */}
            {templates.length === 0 ? (
                <div className="ent-card py-14 px-6 text-center border-dashed">
                    <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-[#f1f5f9] text-[#64748b] mb-3">
                        <Copy className="w-5 h-5" />
                    </div>
                    <h3 className="text-[16px] font-semibold text-[#0f172a] mb-1.5">No templates found</h3>
                    <p className="text-[12.5px] text-[#64748b] mb-5 max-w-sm mx-auto">
                        {searchTerm || selectedCategory
                            ? "Try adjusting your search or filters to find what you're looking for."
                            : 'Create your first quotation template to standardize proposals and save time.'}
                    </p>
                    {can('Quotation', 'create') && !searchTerm && !selectedCategory && (
                        <button
                            onClick={() => router.push('/quotations/templates/create')}
                            className="btn-primary gap-1.5"
                        >
                            <Plus className="w-4 h-4" />
                            Draft template
                        </button>
                    )}
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {templates.map((template) => (
                        <div
                            key={template.id}
                            className="ent-card ent-card-interactive flex flex-col justify-between p-5 gap-4"
                        >
                            <div className="space-y-3">
                                <div className="flex justify-between items-start gap-2">
                                    <span className={`ent-badge ${template.category ? 'ent-badge-info' : 'ent-badge-neutral'}`}>
                                        {template.category || 'General'}
                                    </span>
                                    <span className="ent-badge ent-badge-neutral tabular-nums gap-1">
                                        <TrendingUp className="w-3 h-3 text-[#15803d]" />
                                        {template.usageCount}
                                    </span>
                                </div>

                                <div>
                                    <h3 className="text-[15px] font-semibold text-[#0f172a] line-clamp-1">
                                        {template.name}
                                    </h3>
                                    <p className="text-[12.5px] text-[#64748b] mt-1 line-clamp-3 leading-relaxed">
                                        {template.description || 'No description provided.'}
                                    </p>
                                </div>

                                <div className="flex items-center text-[11.5px] text-[#64748b] font-medium pt-1">
                                    <FileText size={12} className="mr-1.5 shrink-0" />
                                    <span className="truncate">{template.title || 'Untitled proposal'}</span>
                                </div>
                            </div>

                            {/* Actions */}
                            <div className="pt-3 border-t border-slate-900/[0.06] flex items-center gap-2">
                                <button
                                    onClick={() => handleUseTemplate(template.id)}
                                    className="btn-primary h-8 flex-1 text-[12px]"
                                >
                                    Use template
                                </button>

                                {can('Quotation', 'update') && (
                                    <button
                                        onClick={() => router.push(`/quotations/templates/${template.id}/edit`)}
                                        className="w-8 h-8 rounded-lg border border-slate-900/[0.08] bg-white text-[#475569] hover:text-[#0f172a] hover:bg-[#f8fafc] inline-flex items-center justify-center transition-colors"
                                        title="Edit template"
                                    >
                                        <Edit className="w-3.5 h-3.5" />
                                    </button>
                                )}

                                {can('Quotation', 'delete') && (
                                    <button
                                        onClick={() => handleDelete(template.id)}
                                        className="w-8 h-8 rounded-lg border border-slate-900/[0.08] bg-white text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] inline-flex items-center justify-center transition-colors"
                                        title="Delete template"
                                    >
                                        <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {/* Delete Confirmation Dialog */}
            <Dialog
                isOpen={showDeleteDialog}
                onClose={() => setShowDeleteDialog(false)}
                title="Delete template"
                maxWidth="md"
            >
                <div className="space-y-4">
                    <div className="flex items-start gap-3">
                        <div className="w-9 h-9 rounded-full bg-[#fdecec] text-[#be123c] flex items-center justify-center shrink-0">
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </div>
                        <p className="text-[13px] text-[#475569] leading-relaxed">
                            Are you sure you want to delete this template? Any existing quotations created from it will not be affected.
                        </p>
                    </div>
                    <div className="flex justify-end gap-2 pt-3 border-t border-slate-900/[0.06]">
                        <button
                            type="button"
                            onClick={() => setShowDeleteDialog(false)}
                            className="btn-secondary"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={confirmDelete}
                            className="ent-button-danger"
                        >
                            Delete template
                        </button>
                    </div>
                </div>
            </Dialog>
        </div>
    );
}
