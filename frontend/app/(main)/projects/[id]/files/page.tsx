'use client';

import { useState, useEffect } from 'react';
import { FileText, Folder, UploadCloud, Download, Trash2, Search } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { formatDate } from '@/lib/format';

export default function ProjectFiles({ params }: { params: { id: string } }) {
    const toast = useToast();
    const [documents, setDocuments] = useState<any[]>([]);
    const [project, setProject] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [uploading, setUploading] = useState(false);

    // Mutating file UI is gated by the shared project permission source
    // (module: files) instead of a page-local role check.
    const { can } = useProjectPermissions(project);
    const canUpload = can('files', 'create');
    const canDelete = can('files', 'delete');

    // Upload State
    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [category, setCategory] = useState('General');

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
            // toast.error('Failed to load documents');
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

    const handleDelete = async (docId: string) => {
        if (!canDelete) return;
        if (!confirm('Convert to trash?')) return;
        try {
            await api.delete(`/projects/documents/${docId}`);
            toast.success('Document removed');
            fetchDocuments();
        } catch (error: any) {
            toast.error('Failed to delete');
        }
    };

    const handleDownload = (doc: any) => {
        if (doc.fileUrl) {
            window.open(doc.fileUrl, '_blank');
        } else {
            toast.error('No file URL available');
        }
    };

    if (loading) return <div className="p-12"><LoadingSpinner /></div>;

    const categories = ['Contracts', 'Design Assets', 'Specifications', 'Invoices', 'General'];

    return (
        <div className="space-y-5 max-w-6xl mx-auto pb-12">
            <div className="flex flex-wrap justify-between items-center gap-4">
                <div>
                    <h2 className="text-lg font-semibold text-slate-900 tracking-tight">Project files</h2>
                    <p className="text-xs text-slate-500 mt-0.5">Contracts, specifications, and shared project assets</p>
                </div>

                {canUpload && (
                    <div className="ent-card p-2.5 flex flex-wrap items-center gap-2.5">
                        <CustomSelect
                            searchable={false}
                            ariaLabel="File category"
                            className="w-40"
                            value={category}
                            onChange={setCategory}
                            options={categories.map(c => ({ label: c, value: c }))}
                        />
                        <label className="cursor-pointer btn-secondary gap-2 whitespace-nowrap">
                            <input type="file" className="hidden" onChange={handleFileSelect} />
                            <span className="truncate max-w-[130px]">{selectedFile ? selectedFile.name : 'Select file'}</span>
                        </label>
                        <button
                            type="button"
                            onClick={handleUpload}
                            disabled={!selectedFile || uploading}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            {uploading ? <LoadingSpinner size="sm" /> : <UploadCloud size={14} aria-hidden="true" />}
                            Upload
                        </button>
                    </div>
                )}
            </div>

            {/* Folder Structure Visualization */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
                {categories.map(cat => {
                    const count = documents.filter(d => d.category === cat).length;
                    return (
                        <div key={cat} className={`ent-card ent-card-interactive p-4 cursor-pointer group ${count > 0 ? '' : 'opacity-75'}`}>
                            <div className={`w-9 h-9 rounded-full flex items-center justify-center mb-3 transition-transform group-hover:scale-105 ${count > 0 ? 'bg-amber-50 text-amber-600' : 'bg-slate-100 text-slate-400'}`}>
                                <Folder className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <h4 className="text-xs font-semibold text-slate-900 truncate">{cat}</h4>
                            <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">{count} {count === 1 ? 'file' : 'files'}</p>
                        </div>
                    );
                })}
            </div>

            {/* File List */}
            <div className="ent-card overflow-hidden min-h-[280px]">
                {documents.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-64 text-center px-6">
                        <div className="w-11 h-11 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mb-3">
                            <Search className="w-5 h-5" aria-hidden="true" />
                        </div>
                        <p className="text-sm font-semibold text-slate-700">No files uploaded yet</p>
                        <p className="text-xs text-slate-500 mt-1">Upload contracts, specs, or design assets above.</p>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="ent-table">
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
                                {documents.map(doc => (
                                    <tr key={doc.id}>
                                        <td>
                                            <div className="flex items-center gap-3 min-w-0">
                                                <span className="w-8 h-8 rounded-full bg-sky-50 text-sky-700 inline-flex items-center justify-center shrink-0">
                                                    <FileText size={14} aria-hidden="true" />
                                                </span>
                                                <span className="text-[13px] font-medium text-slate-900 truncate">{doc.name}</span>
                                            </div>
                                        </td>
                                        <td><span className="ent-badge ent-badge-neutral">{doc.category}</span></td>
                                        <td className="text-xs font-mono text-slate-600 tabular-nums">{(doc.fileSize / 1024).toFixed(1)} KB</td>
                                        <td className="text-xs text-slate-500 tabular-nums">{formatDate(doc.createdAt)}</td>
                                        <td className="text-right">
                                            <div className="flex justify-end gap-1">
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
                )}
            </div>
        </div>
    )
}
