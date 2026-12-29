'use client';

import { useEffect, useState } from 'react';
import { useToast } from '@/hooks/useToast';
import { ErrorState } from '@/components/ui/ErrorState';
import { Plus, LayoutTemplate, Edit, Trash2 } from 'lucide-react';
import Link from 'next/link';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import { useConfirm } from '../../../../hooks/useConfirm';

export default function SalaryTemplateListPage() {
    const toast = useToast();
    const { confirm } = useConfirm();
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [templates, setTemplates] = useState<any[]>([]);

    useEffect(() => {
        loadTemplates();
    }, []);

    const loadTemplates = async () => {
        try {
            setLoading(true);
            setLoadError('');
            const res = await api.get('/payroll/templates');
            setTemplates(res.data);
        } catch (error: any) {
            console.error('Failed to load templates:', error);
            setLoadError(error?.response?.data?.error || 'Failed to load salary templates');
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async (id: string, name: string) => {
        if (await confirm({
            title: 'Delete template?',
            message: `Are you sure you want to delete "${name}"? This action cannot be undone.`
        })) {
            try {
                await api.delete(`/payroll/templates/${id}`);
                toast.success('Template deleted successfully');
                loadTemplates();
            } catch (error: any) {
                console.error('Failed to delete template:', error);
                toast.error(error.response?.data?.error || 'Failed to delete template');
            }
        }
    };

    return (
        <div className="space-y-5">
            <PageHeader
                title="Salary templates"
                subtitle="Reusable compensation structures and formula templates"
                icon={LayoutTemplate}
                actions={
                    <Link
                        href="/payroll/templates/create"
                        className="btn-primary gap-1.5 whitespace-nowrap"
                    >
                        <Plus size={14} aria-hidden="true" /> Create template
                    </Link>
                }
            />

            {/* Template List */}
            {!loadError && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <MicroBentoCard
                        label="Salary templates"
                        value={loading ? '—' : templates.length}
                        sublabel="Active compensation structures"
                        highlight
                        visual="bars"
                    />
                    <MicroBentoCard
                        label="Linked components"
                        value={loading ? '—' : templates.reduce((sum, t) => sum + (t.components?.length || 0), 0)}
                        sublabel="Across all templates"
                        badge="Configured"
                        badgeTone="info"
                    />
                    <MicroBentoCard
                        label="Avg components / template"
                        value={
                            loading
                                ? '—'
                                : templates.length > 0
                                    ? (
                                          templates.reduce((sum, t) => sum + (t.components?.length || 0), 0) /
                                          templates.length
                                      ).toFixed(1)
                                    : '0'
                        }
                        sublabel="Earnings & deductions mix"
                        badge={templates.length > 0 ? 'Ready' : 'Empty'}
                        badgeTone={templates.length > 0 ? 'success' : 'neutral'}
                    />
                </div>
            )}

            <div className="ent-card overflow-hidden">
                <div className="ent-table-container">
                    <table className="ent-table w-full">
                        <thead>
                            <tr>
                                <th className="text-left">Template name</th>
                                <th className="text-left">Description</th>
                                <th className="text-center">Components</th>
                                <th className="text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <TableRowSkeleton columns={4} rows={3} />
                            ) : loadError ? (
                                <tr>
                                    <td colSpan={4} className="p-6">
                                        <ErrorState
                                            title="Couldn't load salary templates"
                                            message={loadError}
                                            onRetry={loadTemplates}
                                        />
                                    </td>
                                </tr>
                            ) : templates.length === 0 ? (
                                <tr>
                                    <td colSpan={4} className="text-center p-12 text-[#64748b]">
                                        <div className="flex flex-col items-center gap-3">
                                            <div className="w-12 h-12 bg-[#eef2f6] rounded-full flex items-center justify-center text-[#64748b]">
                                                <LayoutTemplate size={22} aria-hidden="true" />
                                            </div>
                                            <p className="text-[12.5px]">No templates found. Create one to get started.</p>
                                        </div>
                                    </td>
                                </tr>
                            ) : (
                                templates.map((template) => (
                                    <tr key={template.id} className="group">
                                        <td>
                                            <div className="text-[13px] font-semibold text-[#0f172a]">
                                                {template.name}
                                            </div>
                                        </td>
                                        <td>
                                            <div className="text-[12.5px] text-[#475569] truncate max-w-[320px]">
                                                {template.description || '—'}
                                            </div>
                                        </td>
                                        <td className="text-center">
                                            <span className="ent-badge ent-badge-neutral tabular-nums">
                                                {template.components?.length || 0}
                                            </span>
                                        </td>
                                        <td className="text-right">
                                            <div className="flex items-center justify-end gap-1.5">
                                                <Link
                                                    href={`/payroll/templates/${template.id}`}
                                                    className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] inline-flex items-center justify-center transition-colors"
                                                    title="Edit template"
                                                    aria-label={`Edit ${template.name}`}
                                                >
                                                    <Edit size={14} aria-hidden="true" />
                                                </Link>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDelete(template.id, template.name)}
                                                    className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] inline-flex items-center justify-center transition-colors"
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
