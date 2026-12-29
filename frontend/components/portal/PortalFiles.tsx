'use client';

import React, { useState, useEffect, useCallback } from 'react';
import api from '@/lib/api';
import {
    FileText, Download, Upload,
    File, FileCode, ImageIcon, Search
} from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { usePortalPermission } from '@/lib/portal-access';
import { formatDate } from '@/lib/format';

interface ProjectDocument {
    id: string;
    name: string;
    type: string;
    status: string;
    fileSize: number | null;
    mimeType: string | null;
    createdAt: string;
    uploadedById: string | null;
}

const statusBadge = (status: string) => {
    const s = (status || '').toLowerCase();
    if (s === 'approved' || s === 'final' || s === 'issued') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (s === 'rejected') return 'bg-rose-50 text-rose-700 border-rose-200';
    return 'bg-amber-50 text-amber-700 border-amber-200';
};

export default function PortalFiles({ projectId }: { projectId: string }) {
    const [documents, setDocuments] = useState<ProjectDocument[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [uploading, setUploading] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const toast = useToast();
    const canUpload = usePortalPermission('uploadDocuments', projectId);

    const fetchDocuments = useCallback(async () => {
        setLoadError('');
        try {
            const res = await api.get(`/portal/projects/${projectId}/documents`);
            setDocuments(Array.isArray(res.data) ? res.data : []);
        } catch (error: any) {
            setLoadError(error?.response?.data?.error || 'Failed to load project files');
        } finally {
            setLoading(false);
        }
    }, [projectId]);

    useEffect(() => {
        fetchDocuments();
    }, [fetchDocuments]);

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        e.target.value = '';

        const formData = new FormData();
        formData.append('file', file);
        formData.append('name', file.name);
        formData.append('type', 'Project Shared');
        formData.append('projectId', projectId);

        setUploading(true);
        try {
            await api.post('/portal/documents', formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });
            toast.success('File uploaded successfully');
            fetchDocuments();
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to upload file');
        } finally {
            setUploading(false);
        }
    };

    const formatFileSize = (bytes: number | null) => {
        if (!bytes) return 'N/A';
        const k = 1024;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    };

    const getFileIcon = (mimeType: string | null) => {
        if (!mimeType) return <File size={18} className="text-slate-400" />;
        if (mimeType.includes('image')) return <ImageIcon size={18} className="text-blue-500" />;
        if (mimeType.includes('pdf')) return <FileText size={18} className="text-rose-500" />;
        if (mimeType.includes('javascript') || mimeType.includes('json')) return <FileCode size={18} className="text-amber-500" />;
        return <File size={18} className="text-slate-400" />;
    };

    const filteredDocs = documents.filter(doc =>
        (doc.name || '').toLowerCase().includes(searchQuery.toLowerCase())
    );

    if (loading) return <div className="p-12 flex justify-center"><LoadingSpinner /></div>;
    if (loadError) return <ErrorState message={loadError} onRetry={fetchDocuments} />;

    return (
        <div className="space-y-5 animate-fade-in">
            <div className="ent-card p-3 sm:p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
                <div className="relative flex-1 max-w-md">
                    <label htmlFor="portal-files-search" className="sr-only">Search project files</label>
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                    <input
                        id="portal-files-search"
                        type="text"
                        placeholder="Search project files..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="ent-input pl-9 w-full"
                    />
                </div>

                {canUpload && (
                    <label className="w-full sm:w-auto">
                        <input
                            type="file"
                            className="sr-only"
                            onChange={handleFileUpload}
                            disabled={uploading}
                            aria-label="Upload project file"
                        />
                        <span className={`btn-primary w-full sm:w-auto px-4 py-2 text-xs flex items-center justify-center gap-2 cursor-pointer ${uploading ? 'opacity-60 pointer-events-none' : ''}`}>
                            {uploading ? <LoadingSpinner size="sm" /> : <Upload size={14} />}
                            {uploading ? 'Uploading...' : 'Upload File'}
                        </span>
                    </label>
                )}
            </div>

            {filteredDocs.length === 0 ? (
                <EmptyState
                    icon={File}
                    title={searchQuery ? 'No matching files' : 'No project files yet'}
                    description={searchQuery ? 'Try adjusting your search query.' : 'Shared deliverables and uploads will appear here.'}
                />
            ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {filteredDocs.map(doc => (
                        <div key={doc.id} className="ent-card p-4 hover:border-slate-900/20 transition-all group">
                            <div className="flex items-start gap-3">
                                <div className="p-2.5 bg-white border border-slate-900/[0.08] rounded-lg shrink-0">
                                    {getFileIcon(doc.mimeType)}
                                </div>
                                <div className="flex-1 min-w-0">
                                    <h4 className="text-[13px] font-semibold text-slate-900 truncate" title={doc.name}>
                                        {doc.name}
                                    </h4>
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[11px] text-slate-500">
                                        <span>{formatFileSize(doc.fileSize)}</span>
                                        <span aria-hidden="true">·</span>
                                        <span>{formatDate(doc.createdAt)}</span>
                                    </div>
                                    <div className="mt-3 flex items-center justify-between gap-2">
                                        <span className={`text-[11px] font-medium capitalize px-2 py-0.5 rounded-[6px] border ${statusBadge(doc.status)}`}>
                                            {doc.status || 'pending'}
                                        </span>

                                        <button
                                            type="button"
                                            onClick={async () => {
                                                try {
                                                    const res = await api.get(`/portal/documents/${doc.id}/download`, {
                                                        responseType: 'blob'
                                                    });
                                                    const url = window.URL.createObjectURL(new Blob([res.data]));
                                                    const link = document.createElement('a');
                                                    link.href = url;
                                                    link.setAttribute('download', doc.name);
                                                    document.body.appendChild(link);
                                                    link.click();
                                                    link.parentNode?.removeChild(link);
                                                    window.URL.revokeObjectURL(url);
                                                } catch {
                                                    toast.error('Failed to download file');
                                                }
                                            }}
                                            className="p-1.5 text-slate-500 hover:text-primary-600 hover:bg-primary-50 rounded-lg transition-colors"
                                            aria-label={`Download ${doc.name}`}
                                            title="Download"
                                        >
                                            <Download size={15} />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
