'use client';

import { useState, useEffect } from 'react';
import { FileText, FilePlus2, Folder, UploadCloud, Download, Trash2, Search, Eye, X } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import {
    MobileCard,
    MobileCardActions,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
} from '@/components/ui/MobileCardList';
import { ProjectSharePointPanel } from '@/components/projects/ProjectSharePointPanel';
import {
    MicrosoftFilePreviewDialog,
    type PreviewTargetFile,
} from '@/components/files/MicrosoftFilePreviewDialog';
import {
    CreateMicrosoftFileDialog,
    type CreateFilePayload,
} from '@/components/files/CreateMicrosoftFileDialog';
import { MicrosoftLogo } from '@/components/ui/MicrosoftLogo';
import { formatDate } from '@/lib/format';

export default function ProjectFiles({ params }: { params: { id: string } }) {
    const toast = useToast();
    const [documents, setDocuments] = useState<any[]>([]);
    const [project, setProject] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [uploading, setUploading] = useState(false);
    const [activeTab, setActiveTab] = useState<'uploaded' | 'sharepoint'>(() => {
        if (typeof window !== 'undefined') {
            const urlTab = new URLSearchParams(window.location.search).get('tab');
            if (urlTab === 'sharepoint' || urlTab === 'uploaded') return urlTab;
            const saved =
                localStorage.getItem(`applizor_project_files_tab:${params.id}`) ||
                localStorage.getItem('applizor_project_files_tab');
            if (saved === 'sharepoint' || saved === 'uploaded') return saved;
        }
        return 'uploaded';
    });

    const handleSelectTab = (tab: 'uploaded' | 'sharepoint') => {
        setActiveTab(tab);
        if (typeof window !== 'undefined') {
            localStorage.setItem(`applizor_project_files_tab:${params.id}`, tab);
            localStorage.setItem('applizor_project_files_tab', tab);
            const url = new URL(window.location.href);
            url.searchParams.set('tab', tab);
            window.history.replaceState({}, '', url.toString());
        }
    };
    const [previewDoc, setPreviewDoc] = useState<PreviewTargetFile | null>(null);
    const [showNewErpFile, setShowNewErpFile] = useState(false);

    const { can } = useProjectPermissions(project);
    const canUpload = can('files', 'create');
    const canDelete = can('files', 'delete');

    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [category, setCategory] = useState('General');
    const [categoryFilter, setCategoryFilter] = useState<string | null>(null);

    useEffect(() => {
        fetchDocuments();
        fetchProject();
    }, [params.id]);

    const fetchProject = async () => {
        try {
            const res = await api.get(`/projects/${params.id}`);
            setProject(res.data);
        } catch (error) {
            console.error('Failed to load project permissions', error);
        }
    };

    const fetchDocuments = async () => {
        try {
            const res = await api.get(`/projects/${params.id}/documents`);
            setDocuments(res.data);
        } catch (error) {
            console.error(error);
        } finally {
            setLoading(false);
        }
    };

    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            setSelectedFile(e.target.files[0]);
        }
    };

    const handleUpload = async () => {
        if (!selectedFile || !canUpload) return;
        setUploading(true);

        const formData = new FormData();
        formData.append('file', selectedFile);
        formData.append('category', category);

        try {
            await api.post(`/projects/${params.id}/documents`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });
            toast.success('Document uploaded');
            setSelectedFile(null);
            fetchDocuments();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to upload');
        } finally {
            setUploading(false);
        }
    };

    const handleCreateErpFile = async (payload: CreateFilePayload) => {
        const res = await api.post(`/projects/${params.id}/documents/create`, {
            name: payload.name,
            fileType: payload.fileType,
            content: payload.content,
            category: payload.category || category,
        });
        toast.success(`Created ${res.data?.name || payload.name}`);
        fetchDocuments();
    };

    const handleDelete = async (docId: string) => {
        if (!canDelete) return;
        if (!confirm('Convert to trash?')) return;
        try {
            await api.delete(`/projects/documents/${docId}`);
            toast.success('Document removed');
            fetchDocuments();
        } catch {
            toast.error('Failed to delete');
        }
    };

    const handleDownload = async (doc: any) => {
        try {
            const res = await api.get(`/projects/${params.id}/documents/${doc.id}/download`, {
                responseType: 'blob',
            });
            const url = URL.createObjectURL(res.data as Blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = doc.name || 'document';
            a.click();
            URL.revokeObjectURL(url);
        } catch (error: any) {
            if (doc.fileUrl) {
                window.open(doc.fileUrl, '_blank');
                return;
            }
            toast.error(error?.response?.data?.error || 'Failed to download file');
        }
    };

    if (loading) return <div className="p-12"><LoadingSpinner /></div>;

    const categories = ['Contracts', 'Design Assets', 'Specifications', 'Invoices', 'General'];
    const visibleDocuments = categoryFilter ? documents.filter((d) => d.category === categoryFilter) : documents;

    return (
        <div className="space-y-5 pb-12">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                    <h2 className="text-lg font-semibold text-slate-900 tracking-tight">Project files</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Contracts, specifications, and shared project assets</p>
                </div>

                <div className="inline-flex self-start sm:self-auto rounded-full bg-white border border-slate-900/[0.08] p-1">
                    <button
                        type="button"
                        onClick={() => handleSelectTab('uploaded')}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap ${
                            activeTab === 'uploaded'
                                ? 'bg-[#111827] text-white'
                                : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                        ERP Uploaded Files
                    </button>
                    <button
                        type="button"
                        onClick={() => handleSelectTab('sharepoint')}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap ${
                            activeTab === 'sharepoint'
                                ? 'bg-[#111827] text-white'
                                : 'text-slate-600 hover:text-slate-900'
                        }`}
                    >
                        <MicrosoftLogo className="w-3.5 h-3.5 shrink-0" />
                        SharePoint Folder
                    </button>
                </div>
            </div>

            {activeTab === 'sharepoint' ? (
                <ProjectSharePointPanel
                    projectId={params.id}
                    canUpload={canUpload}
                    canDelete={canDelete}
                />
            ) : (
                <>
                    {canUpload && (
                        <div className="ent-card p-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
                                <CustomSelect
                                    searchable={false}
                                    ariaLabel="File category"
                                    className="w-full sm:w-44"
                                    value={category}
                                    onChange={setCategory}
                                    options={categories.map(c => ({ label: c, value: c }))}
                                />
                                <label className="cursor-pointer btn-secondary h-9 gap-2 flex-1 sm:flex-initial min-w-0 justify-center sm:justify-start">
                                    <input type="file" className="hidden" onChange={handleFileSelect} />
                                    <span className="truncate max-w-[200px]">{selectedFile ? selectedFile.name : 'Select file to upload'}</span>
                                </label>
                            </div>
                            <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                                <button
                                    type="button"
                                    onClick={handleUpload}
                                    disabled={!selectedFile || uploading}
                                    className="btn-primary h-9 px-3.5 gap-1.5 whitespace-nowrap"
                                >
                                    {uploading ? <LoadingSpinner size="sm" /> : <UploadCloud size={14} aria-hidden="true" />}
                                    Upload
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowNewErpFile(true)}
                                    className="btn-secondary h-9 px-3.5 gap-1.5 whitespace-nowrap"
                                >
                                    <FilePlus2 size={14} aria-hidden="true" />
                                    New file
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Folder Category Filters */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                        {categories.map(cat => {
                            const count = documents.filter(d => d.category === cat).length;
                            const isActive = categoryFilter === cat;
                            return (
                                <button
                                    type="button"
                                    key={cat}
                                    onClick={() => {
                                        setCategoryFilter((curr) => (curr === cat ? null : cat));
                                        setCategory(cat);
                                    }}
                                    className={`ent-card ent-card-interactive p-3.5 text-left flex items-center gap-3 cursor-pointer group ${
                                        isActive
                                            ? 'ring-2 ring-[#111827]/20 border-slate-300 bg-white'
                                            : count > 0
                                                ? ''
                                                : 'opacity-80'
                                    }`}
                                >
                                    <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${
                                        isActive
                                            ? 'bg-[#111827] text-white'
                                            : count > 0
                                                ? 'bg-amber-50 text-amber-600'
                                                : 'bg-slate-100 text-slate-400'
                                    }`}>
                                        <Folder className="w-4 h-4" aria-hidden="true" />
                                    </div>
                                    <div className="min-w-0">
                                        <h4 className="text-xs font-semibold text-slate-900 truncate">{cat}</h4>
                                        <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">{count} {count === 1 ? 'file' : 'files'}</p>
                                    </div>
                                </button>
                            );
                        })}
                    </div>

                    {categoryFilter && (
                        <div className="flex items-center justify-between gap-2 px-1">
                            <span className="text-xs text-slate-500">
                                Showing <span className="font-semibold text-slate-800">{visibleDocuments.length}</span> file(s) in{' '}
                                <span className="font-semibold text-slate-800">{categoryFilter}</span>
                            </span>
                            <button
                                type="button"
                                onClick={() => setCategoryFilter(null)}
                                className="inline-flex items-center gap-1 rounded-full bg-white border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                            >
                                Clear filter <X size={11} aria-hidden="true" />
                            </button>
                        </div>
                    )}

                    {/* File List (Desktop Table + Mobile Card List) */}
                    <div className="ent-card overflow-hidden">
                        {visibleDocuments.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-14 text-center px-6">
                                <div className="w-11 h-11 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mb-3">
                                    <Search className="w-5 h-5" aria-hidden="true" />
                                </div>
                                <p className="text-sm font-semibold text-slate-700">
                                    {categoryFilter ? `No files in ${categoryFilter}` : 'No files uploaded yet'}
                                </p>
                                <p className="text-xs text-slate-500 mt-1">
                                    {categoryFilter ? 'Clear the category filter or upload into this category above.' : 'Upload contracts, specs, or design assets above.'}
                                </p>
                            </div>
                        ) : (
                            <>
                                <div className="ent-table-container hidden md:block">
                                    <table className="ent-table w-full">
                                        <caption className="sr-only">Project uploaded files</caption>
                                        <thead>
                                            <tr>
                                                <th className="text-left">Name</th>
                                                <th className="text-left">Category</th>
                                                <th className="text-left">Size</th>
                                                <th className="text-left">Date</th>
                                                <th className="text-right">Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {visibleDocuments.map(doc => (
                                                <tr key={doc.id}>
                                                    <td className="max-w-[380px]">
                                                        <div className="flex items-center gap-3 min-w-0">
                                                            <span className="w-8 h-8 rounded-full bg-sky-50 text-sky-700 inline-flex items-center justify-center shrink-0">
                                                                <FileText size={14} aria-hidden="true" />
                                                            </span>
                                                            <span className="text-[13px] font-medium text-slate-900 truncate" title={doc.name}>{doc.name}</span>
                                                        </div>
                                                    </td>
                                                    <td className="whitespace-nowrap">
                                                        <span className="ent-badge ent-badge-neutral">{doc.category}</span>
                                                    </td>
                                                    <td className="text-xs font-mono text-slate-600 tabular-nums whitespace-nowrap">
                                                        {((doc.fileSize || 0) / 1024).toFixed(1)} KB
                                                    </td>
                                                    <td className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
                                                        {formatDate(doc.createdAt)}
                                                    </td>
                                                    <td className="text-right whitespace-nowrap">
                                                        <div className="inline-flex justify-end gap-1">
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    setPreviewDoc({
                                                                        id: doc.id,
                                                                        name: doc.name,
                                                                        mimeType: doc.mimeType,
                                                                    })
                                                                }
                                                                aria-label={`Preview ${doc.name}`}
                                                                className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-slate-100 text-slate-500 hover:text-slate-900 transition-colors"
                                                            >
                                                                <Eye size={14} aria-hidden="true" />
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDownload(doc)}
                                                                aria-label={`Download ${doc.name}`}
                                                                className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-slate-100 text-slate-500 hover:text-slate-900 transition-colors"
                                                            >
                                                                <Download size={14} aria-hidden="true" />
                                                            </button>
                                                            {canDelete && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleDelete(doc.id)}
                                                                    aria-label={`Delete ${doc.name}`}
                                                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-rose-50 text-slate-400 hover:text-rose-600 transition-colors"
                                                                >
                                                                    <Trash2 size={14} aria-hidden="true" />
                                                                </button>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>

                                <MobileCardList label="Project uploaded files">
                                    {visibleDocuments.map((doc) => (
                                        <MobileCard key={doc.id}>
                                            <MobileCardHeader
                                                primary={doc.name}
                                                secondary={`${doc.category || 'General'} · ${formatDate(doc.createdAt)}`}
                                                right={
                                                    <span className="text-[11px] font-mono text-slate-600 tabular-nums">
                                                        {((doc.fileSize || 0) / 1024).toFixed(1)} KB
                                                    </span>
                                                }
                                            />
                                            <MobileCardFields>
                                                <MobileCardField
                                                    label="Category"
                                                    value={<span className="ent-badge ent-badge-neutral">{doc.category || 'General'}</span>}
                                                />
                                                <MobileCardField
                                                    label="Uploaded"
                                                    value={formatDate(doc.createdAt)}
                                                />
                                            </MobileCardFields>
                                            <MobileCardActions>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        setPreviewDoc({
                                                            id: doc.id,
                                                            name: doc.name,
                                                            mimeType: doc.mimeType,
                                                        })
                                                    }
                                                    aria-label={`Preview ${doc.name}`}
                                                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                                                >
                                                    <Eye size={11} aria-hidden="true" /> Preview
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDownload(doc)}
                                                    aria-label={`Download ${doc.name}`}
                                                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                                                >
                                                    <Download size={11} aria-hidden="true" /> Download
                                                </button>
                                                {canDelete && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDelete(doc.id)}
                                                        aria-label={`Delete ${doc.name}`}
                                                        className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-rose-700 hover:bg-rose-100 inline-flex items-center gap-1"
                                                    >
                                                        <Trash2 size={11} aria-hidden="true" /> Delete
                                                    </button>
                                                )}
                                            </MobileCardActions>
                                        </MobileCard>
                                    ))}
                                </MobileCardList>
                            </>
                        )}
                    </div>
                </>
            )}

            <MicrosoftFilePreviewDialog
                isOpen={Boolean(previewDoc)}
                onClose={() => setPreviewDoc(null)}
                file={previewDoc}
                source={{ kind: 'erp_document', projectId: params.id }}
            />

            <CreateMicrosoftFileDialog
                isOpen={showNewErpFile}
                onClose={() => setShowNewErpFile(false)}
                onSubmit={handleCreateErpFile}
                categories={categories}
                supportsOpenInM365={false}
                title="Create Project File"
                subtitle="Create a Word, Excel, PowerPoint, or Markdown/Text document directly in project files."
            />
        </div>
    );
}
