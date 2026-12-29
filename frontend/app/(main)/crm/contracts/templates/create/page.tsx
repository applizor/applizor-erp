'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Save, ArrowLeft, LayoutTemplate } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import Link from 'next/link';
import dynamic from 'next/dynamic';

const PagedRichTextEditor = dynamic(() => import('@/components/ui/PagedRichTextEditor'), {
  ssr: false,
  loading: () => <div className="h-64 w-full animate-pulse rounded-xl bg-slate-100/70" />,
});

export default function CreateTemplatePage({ params }: { params: { id?: string } }) {
    const router = useRouter();
    const toast = useToast();
    const [loading, setLoading] = useState(false);
    const [initialLoading, setInitialLoading] = useState(!!params?.id);

    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [content, setContent] = useState(`
        <h2 style="text-align: center;">AGREEMENT TEMPLATE</h2>
        <p style="text-align: center;">This is a standard agreement template.</p>
        <p><br></p>
        <h3>1. Scope</h3>
        <p>Type your agreement terms here...</p>
    `);

    useEffect(() => {
        if (params?.id) {
            fetchTemplate(params.id);
        }
    }, [params?.id]);

    const fetchTemplate = async (id: string) => {
        try {
            const res = await api.get(`/contract-templates/${id}`);
            const t = res.data;
            setName(t.name);
            setDescription(t.description || '');
            setContent(t.content);
        } catch (error) {
            toast.error('Failed to load template');
            router.push('/crm/contracts/templates');
        } finally {
            setInitialLoading(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        try {
            if (params?.id) {
                await api.put(`/contract-templates/${params.id}`, { name, description, content });
                toast.success('Template updated');
            } else {
                await api.post('/contract-templates', { name, description, content });
                toast.success('Template created');
            }
            router.push('/crm/contracts/templates');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to save template');
        } finally {
            setLoading(false);
        }
    };

    if (initialLoading) {
        return (
            <div className="flex justify-center items-center h-96">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    return (
        <div className="max-w-7xl mx-auto pb-16 space-y-5 animate-fade-in">
            <PageHeader
                title={params?.id ? 'Edit template' : 'New template'}
                subtitle="Design a reusable contract layout"
                icon={LayoutTemplate}
                actions={
                    <>
                        <Link
                            href="/crm/contracts/templates"
                            className="btn-secondary gap-1.5 whitespace-nowrap"
                        >
                            <ArrowLeft size={14} aria-hidden="true" />
                            Cancel
                        </Link>
                        <button
                            type="button"
                            onClick={handleSubmit}
                            disabled={loading}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Save size={14} aria-hidden="true" />
                            {loading ? 'Saving...' : 'Save template'}
                        </button>
                    </>
                }
            />

            <form onSubmit={handleSubmit} className="flex flex-col gap-5">
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <div className="ent-card p-5 lg:col-span-2">
                        <div className="ent-form-group">
                            <label className="ent-label">Template name</label>
                            <input
                                type="text"
                                required
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                className="ent-input text-[15px] font-medium"
                                placeholder="e.g. Standard NDA Agreement"
                            />
                        </div>
                    </div>
                    <div className="ent-card p-5">
                        <div className="ent-form-group">
                            <label className="ent-label">Description</label>
                            <textarea
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                className="ent-textarea resize-none h-[44px]"
                                placeholder="Brief description..."
                            />
                        </div>
                    </div>
                </div>

                <div className="ent-card overflow-hidden">
                    <div className="bg-slate-50/75 border-b border-slate-900/[0.06] px-4 py-2 text-[12px] text-center text-[#64748b] font-medium">
                        Document editor — A4 page preview
                    </div>
                    <PagedRichTextEditor
                        value={content}
                        onChange={setContent}
                        className="h-[800px]"
                        showLetterhead={true}
                    />
                </div>
            </form>
        </div>
    );
}
