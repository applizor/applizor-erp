'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';

import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { documentTemplatesApi, DocumentTemplate } from '@/lib/api/documents';
import { useConfirm } from '@/context/ConfirmationContext';
import { FileText, Plus, ChevronRight, Activity, Shield, Download, Trash2, UploadCloud, LayoutTemplate } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { FilePickerButton } from '@/components/ui/FilePickerButton';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { formatDate } from '@/lib/format';

export default function DocumentTemplatesPage() {
    const toast = useToast();
    const [templates, setTemplates] = useState<DocumentTemplate[]>([]);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [showForm, setShowForm] = useState(false);

    // Form
    const [name, setName] = useState('');
    const [type, setType] = useState('OfferLetter');
    const [letterheadMode, setLetterheadMode] = useState('NONE');
    const [file, setFile] = useState<File | null>(null);

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            setLoading(true);
            const data = await documentTemplatesApi.getAll();
            setTemplates(data);
        } catch (error) {
            console.error('Failed to load templates', error);
        } finally {
            setLoading(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!file) return toast.warning('Please select a file');

        try {
            setSubmitting(true);
            const formData = new FormData();
            formData.append('name', name);
            formData.append('type', type);
            formData.append('letterheadMode', letterheadMode);
            formData.append('file', file!);

            await documentTemplatesApi.upload(formData);

            // Reset
            setName('');
            setFile(null);
            setShowForm(false);
            loadData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to upload template');
        } finally {
            setSubmitting(false);
        }
    };

    const { confirm } = useConfirm();

    const handleDelete = async (id: string) => {
        if (!await confirm({ message: 'Delete this template?', type: 'danger' })) return;
        try {
            await documentTemplatesApi.delete(id);
            loadData();
        } catch (error) {
            toast.error('Failed to delete');
        }
    };

    return (
        <div className="flex flex-col gap-5">
            {/* Standardized Header */}
            <PageHeader
                title="Document templates"
                subtitle="Manage reusable Word (.docx) layouts for letters, contracts, and payslips"
                icon={LayoutTemplate}
                actions={
                    <button
                        type="button"
                        onClick={() => setShowForm(!showForm)}
                        className="btn-primary flex items-center gap-2 whitespace-nowrap"
                    >
                        {showForm ? <Trash2 size={14} /> : <Plus size={14} />}
                        {showForm ? 'Cancel' : 'New template'}
                    </button>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <MicroBentoCard
                    label="Document templates"
                    value={loading ? '—' : templates.length}
                    sublabel="Uploaded .docx layouts"
                    highlight
                    visual="bars"
                />
                <MicroBentoCard
                    label="Offer letters"
                    value={
                        loading
                            ? '—'
                            : templates.filter((t) => (t.type || '').toLowerCase().includes('offer')).length
                    }
                    sublabel="Onboarding & offer formats"
                    badge="HR"
                    badgeTone="info"
                />
                <MicroBentoCard
                    label="Branded letterhead"
                    value={
                        loading
                            ? '—'
                            : templates.filter((t) => t.letterheadMode && t.letterheadMode !== 'NONE').length
                    }
                    sublabel="First or all pages branded"
                    badge="Branded"
                    badgeTone="success"
                />
                <MicroBentoCard
                    label="Template types"
                    value={loading ? '—' : new Set(templates.map((t) => t.type).filter(Boolean)).size}
                    sublabel="Distinct document categories"
                    badge="Categories"
                    badgeTone="lavender"
                />
            </div>

            {showForm && (
                <div className="ent-card p-6">
                    <div className="flex items-start gap-3.5 mb-5">
                        <div className="w-9 h-9 rounded-full bg-[#111827] text-white flex items-center justify-center shrink-0">
                            <UploadCloud size={16} />
                        </div>
                        <div>
                            <h3 className="text-sm font-semibold text-slate-900">Upload Word template</h3>
                            <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">
                                Upload a .docx template used to generate automated offer letters, contracts, and financial documents.
                            </p>
                        </div>
                    </div>
                    <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-5">
                        <div className="md:col-span-6 ent-form-group">
                            <label className="ent-label">Template name</label>
                            <input
                                type="text" required
                                value={name} onChange={e => setName(e.target.value)}
                                className="ent-input"
                                placeholder="e.g. Standard Offer Letter 2026"
                            />
                        </div>
                        <div className="md:col-span-6 ent-form-group">
                            <label className="ent-label">Document type</label>
                            <CustomSelect
                                options={[
                                    { label: 'Offer Letter', value: 'OfferLetter' },
                                    { label: 'Payslip', value: 'Payslip' },
                                    { label: 'Contract', value: 'Contract' },
                                    { label: 'Invoice', value: 'Invoice' }
                                ]}
                                value={type}
                                onChange={val => setType(val)}
                            />
                        </div>
                        <div className="md:col-span-6 ent-form-group">
                            <label className="ent-label">Letterhead placement</label>
                            <CustomSelect
                                options={[
                                    { label: 'None (use template design)', value: 'NONE' },
                                    { label: 'First page only', value: 'FIRST_PAGE' },
                                    { label: 'All pages', value: 'ALL_PAGES' }
                                ]}
                                value={letterheadMode}
                                onChange={val => setLetterheadMode(val)}
                            />
                            <p className="text-xs text-slate-400 mt-1.5">Requires a verified company letterhead PDF in settings.</p>
                        </div>
                        <div className="md:col-span-6 ent-form-group">
                            <label className="ent-label">Template file (.docx)</label>
                            <FilePickerButton
                                accept=".docx"
                                file={file}
                                onFileSelect={setFile}
                                ariaLabel="Template file (.docx)"
                                placeholder="Choose .docx file"
                            />
                        </div>

                        <div className="md:col-span-12 flex justify-end gap-2.5 pt-4 border-t border-slate-100">
                            <button
                                type="button" onClick={() => setShowForm(false)}
                                className="btn-secondary whitespace-nowrap"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit" disabled={submitting}
                                className="btn-primary whitespace-nowrap"
                            >
                                {submitting ? <LoadingSpinner size="sm" className="mr-2" /> : <UploadCloud size={14} className="mr-2" />}
                                {submitting ? 'Uploading...' : 'Save template'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {loading ? (
                <div className="p-20 flex flex-col items-center justify-center">
                    <LoadingSpinner size="lg" />
                    <p className="mt-4 text-xs font-medium text-slate-400">Loading templates...</p>
                </div>
            ) : templates.length === 0 ? (
                <div className="ent-card p-16 flex flex-col items-center justify-center border-dashed border-slate-200/80">
                    <Shield size={36} className="text-slate-300 mb-3" />
                    <p className="text-xs font-medium text-slate-500 text-center">No templates uploaded yet.</p>
                </div>
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th>Template name</th>
                                    <th>Type</th>
                                    <th>Letterhead mode</th>
                                    <th>Created</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {templates.map(t => (
                                    <tr key={t.id}>
                                        <td>
                                            <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                                    <FileText size={14} />
                                                </div>
                                                <span className="text-[13px] font-semibold text-slate-900">{t.name}</span>
                                            </div>
                                        </td>
                                        <td>
                                            <span className="ent-badge ent-badge-info">
                                                {t.type}
                                            </span>
                                        </td>
                                        <td className="text-xs font-medium text-slate-600">
                                            {t.letterheadMode}
                                        </td>
                                        <td className="text-xs text-slate-500 tabular-nums">
                                            {formatDate(t.createdAt)}
                                        </td>
                                        <td className="text-right">
                                            <button
                                                type="button"
                                                onClick={() => handleDelete(t.id)}
                                                className="text-xs font-medium text-slate-400 hover:text-rose-600 transition-colors px-2 py-1 rounded-md hover:bg-rose-50"
                                            >
                                                Delete
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </div>
    );
}
