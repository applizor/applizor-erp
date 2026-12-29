'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Plus, Search, Copy, Edit, Trash2, ArrowLeft, LayoutTemplate } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { formatDate } from '@/lib/format';

export default function ContractTemplatesList() {
    const toast = useToast();
    const [loading, setLoading] = useState(true);
    const [templates, setTemplates] = useState<any[]>([]);
    const [searchTerm, setSearchTerm] = useState('');

    useEffect(() => {
        fetchTemplates();
    }, []);

    const fetchTemplates = async () => {
        try {
            const res = await api.get('/contract-templates');
            setTemplates(res.data);
        } catch (error) {
            console.error(error);
            toast.error('Failed to load templates');
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async (id: string) => {
        if (!confirm('Are you sure you want to delete this template?')) return;
        try {
            await api.delete(`/contract-templates/${id}`);
            toast.success('Template deleted');
            fetchTemplates();
        } catch (error) {
            toast.error('Failed to delete template');
        }
    };

    const filteredTemplates = templates.filter(t =>
        t.name.toLowerCase().includes(searchTerm.toLowerCase())
    );

    if (loading) {
        return (
            <div className="flex justify-center items-center h-96">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    return (
        <div className="space-y-4 animate-fade-in">
            <PageHeader
                title="Contract templates"
                subtitle="Manage reusable legal agreement templates"
                icon={LayoutTemplate}
                actions={
                    <>
                        <Link
                            href="/crm/contracts"
                            className="btn-secondary gap-1.5 whitespace-nowrap"
                        >
                            <ArrowLeft size={14} aria-hidden="true" />
                            Back to contracts
                        </Link>
                        <Link
                            href="/crm/contracts/templates/create"
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Plus size={14} aria-hidden="true" />
                            Create template
                        </Link>
                    </>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <MicroBentoCard
                    label="Contract templates"
                    value={templates.length}
                    sublabel="Saved legal agreement drafts"
                    visual="bars"
                    highlight
                />
                <MicroBentoCard
                    label="With descriptions"
                    value={templates.filter((t) => Boolean(t.description?.trim())).length}
                    sublabel="Documented templates"
                />
                <MicroBentoCard
                    label="Showing"
                    value={filteredTemplates.length}
                    sublabel={searchTerm ? `Filter: "${searchTerm}"` : 'All templates visible'}
                />
            </div>

            {/* Filters */}
            <div className="ent-card p-3">
                <div className="relative w-full md:w-96">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748b]" size={14} aria-hidden="true" />
                    <input
                        type="text"
                        placeholder="Search templates..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="ent-input pl-9 h-9"
                    />
                </div>
            </div>

            {/* Table */}
            <div className="ent-card overflow-hidden">
                <div className="ent-table-container">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th>Template name</th>
                                <th>Description</th>
                                <th>Last updated</th>
                                <th className="text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredTemplates.length === 0 ? (
                                <tr>
                                    <td colSpan={4} className="px-6 py-12 text-center text-[#64748b] text-[13px]">
                                        No templates found. Create one to get started.
                                    </td>
                                </tr>
                            ) : (
                                filteredTemplates.map((template) => (
                                    <tr key={template.id} className="group">
                                        <td>
                                            <div className="flex items-center gap-3">
                                                <div className="w-9 h-9 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                                                    <Copy size={14} aria-hidden="true" />
                                                </div>
                                                <p className="font-medium text-[#0f172a]">{template.name}</p>
                                            </div>
                                        </td>
                                        <td>
                                            <p className="text-[12.5px] text-[#64748b] max-w-md truncate">{template.description || '—'}</p>
                                        </td>
                                        <td>
                                            <div className="text-[12.5px] text-[#475569]">
                                                {formatDate(template.updatedAt)}
                                            </div>
                                        </td>
                                        <td className="text-right">
                                            <div className="flex items-center justify-end gap-1">
                                                <Link
                                                    href={`/crm/contracts/templates/${template.id}/edit`}
                                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#c2410c] hover:bg-[#fff2e5] transition-colors"
                                                    title="Edit template"
                                                    aria-label={`Edit ${template.name}`}
                                                >
                                                    <Edit size={14} aria-hidden="true" />
                                                </Link>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDelete(template.id)}
                                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                                    title="Delete template"
                                                    aria-label={`Delete ${template.name}`}
                                                >
                                                    <Trash2 size={14} aria-hidden="true" />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
