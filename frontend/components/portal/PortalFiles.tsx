'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import api from '@/lib/api';
import {
    FileText,
    Download,
    Upload,
    File,
    FileCode,
    ImageIcon,
    Search,
    Eye,
    LayoutGrid,
    List,
} from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { CustomSelect } from '@/components/ui/CustomSelect';
import {
    MobileCard,
    MobileCardActions,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
} from '@/components/ui/MobileCardList';
import { usePortalPermission } from '@/lib/portal-access';
import { useSocket } from '@/context/SocketContext';
import { formatDate } from '@/lib/format';
import {
    PortalDocumentPreviewDialog,
    type PortalPreviewDocument,
} from '@/components/portal/PortalDocumentPreviewDialog';
import { PortalSharePointPanel } from '@/components/portal/PortalSharePointPanel';
import { MicrosoftLogo } from '@/components/ui/MicrosoftLogo';
import { portalMicrosoftApi } from '@/lib/api/portal-microsoft';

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
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const [documents, setDocuments] = useState<ProjectDocument[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [uploading, setUploading] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
    const [fileSource, setFileSource] = useState<'erp' | 'sharepoint'>(() => {
        const paramSource = searchParams.get('source');
        if (paramSource === 'sharepoint' || paramSource === 'erp') return paramSource;
        if (typeof window !== 'undefined') {
            const saved =
                localStorage.getItem(`applizor_portal_files_source:${projectId}`) ||
                localStorage.getItem('applizor_portal_files_source');
            if (saved === 'sharepoint' || saved === 'erp') return saved;
        }
        return 'erp';
    });
    const [sharePointConfigured, setSharePointConfigured] = useState(false);
    const [previewDoc, setPreviewDoc] = useState<PortalPreviewDocument | null>(null);
    const toast = useToast();
    const { socket } = useSocket();
    const canUpload = usePortalPermission('uploadDocuments', projectId);

    const fetchDocuments = useCallback(async (silent = false) => {
        if (!silent) setLoadError('');
        try {
            const res = await api.get(`/portal/projects/${projectId}/documents`);
            setDocuments(Array.isArray(res.data) ? res.data : []);
        } catch (error: any) {
            if (!silent) setLoadError(error?.response?.data?.error || 'Failed to load project files');
        } finally {
            if (!silent) setLoading(false);
        }
    }, [projectId]);

    useEffect(() => {
        void fetchDocuments(false);
        portalMicrosoftApi
            .listProjectSharePointItems(projectId)
            .then((res) => setSharePointConfigured(Boolean(res?.configured)))
            .catch(() => setSharePointConfigured(false));
    }, [fetchDocuments, projectId]);

    useEffect(() => {
        const paramSource = searchParams.get('source');
        if (paramSource === 'sharepoint' || paramSource === 'erp') {
            setFileSource(paramSource);
        }
    }, [searchParams]);

    const handleSelectFileSource = (source: 'erp' | 'sharepoint') => {
        setFileSource(source);
        if (typeof window !== 'undefined') {
            localStorage.setItem(`applizor_portal_files_source:${projectId}`, source);
            localStorage.setItem('applizor_portal_files_source', source);
        }
        const next = new URLSearchParams(searchParams.toString());
        if (source === 'erp') {
            next.delete('source');
        } else {
            next.set('source', source);
        }
        const qs = next.toString();
        router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    };

    useEffect(() => {
        if (!socket || !projectId) return;
        const onDocChanged = (data: any) => {
            if (!data?.projectId || data.projectId === projectId) {
                void fetchDocuments(true);
            }
        };
        socket.on('PORTAL_DOCUMENT_UPDATED', onDocChanged);
        socket.on('TASK_UPDATED', onDocChanged);
        return () => {
            socket.off('PORTAL_DOCUMENT_UPDATED', onDocChanged);
            socket.off('TASK_UPDATED', onDocChanged);
        };
    }, [socket, projectId, fetchDocuments]);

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
            void fetchDocuments(true);
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to upload file');
        } finally {
            setUploading(false);
        }
    };

    const handleDownload = async (doc: ProjectDocument) => {
        try {
            const res = await api.get(`/portal/documents/${doc.id}/download`, {
                responseType: 'blob'
            });
            const contentType = res.headers?.['content-type'];
            const url = window.URL.createObjectURL(
                new Blob([res.data], { type: typeof contentType === 'string' ? contentType : doc.mimeType || 'application/octet-stream' })
            );
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', doc.name);
            document.body.appendChild(link);
            link.click();
            link.parentNode?.removeChild(link);
            setTimeout(() => window.URL.revokeObjectURL(url), 1000);
        } catch {
            toast.error('Failed to download file');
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

    const filteredDocs = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return documents.filter((doc) => {
            if (q && !(doc.name || '').toLowerCase().includes(q) && !(doc.type || '').toLowerCase().includes(q)) {
                return false;
            }
            if (statusFilter !== 'all' && (doc.status || 'pending').toLowerCase() !== statusFilter) {
                return false;
            }
            return true;
        });
    }, [documents, searchQuery, statusFilter]);

    if (loading) return <div className="p-12 flex justify-center"><LoadingSpinner /></div>;
    if (loadError) return <ErrorState message={loadError} onRetry={() => void fetchDocuments(false)} />;

    return (
        <div className="space-y-4 animate-fade-in">
            {sharePointConfigured && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="ent-seg-tabs" role="group" aria-label="File workspace source">
                        <button
                            type="button"
                            data-active={fileSource === 'erp'}
                            onClick={() => handleSelectFileSource('erp')}
                            className="ent-seg-tab inline-flex items-center gap-1.5"
                        >
                            Project Files
                        </button>
                        <button
                            type="button"
                            data-active={fileSource === 'sharepoint'}
                            onClick={() => handleSelectFileSource('sharepoint')}
                            className="ent-seg-tab inline-flex items-center gap-1.5"
                        >
                            <MicrosoftLogo className="w-3.5 h-3.5" />
                            SharePoint (Microsoft)
                        </button>
                    </div>
                </div>
            )}

            {sharePointConfigured && fileSource === 'sharepoint' ? (
                <PortalSharePointPanel projectId={projectId} canUpload={canUpload} />
            ) : (
                <>
            <div className="ent-card p-3 sm:p-4 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
                <div className="flex flex-col sm:flex-row gap-2.5 flex-1 min-w-0">
                    <div className="relative flex-1 min-w-0 max-w-md">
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
                    <div className="w-full sm:w-44 shrink-0">
                        <CustomSelect
                            searchable={false}
                            ariaLabel="Filter files by status"
                            value={statusFilter}
                            onChange={setStatusFilter}
                            options={[
                                { label: 'All statuses', value: 'all' },
                                { label: 'Approved / Final', value: 'approved' },
                                { label: 'Submitted', value: 'submitted' },
                                { label: 'Pending', value: 'pending' },
                            ]}
                        />
                    </div>
                </div>

                <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5">
                    <div className="ent-seg-tabs" role="group" aria-label="File view mode">
                        <button
                            type="button"
                            data-active={viewMode === 'grid'}
                            onClick={() => setViewMode('grid')}
                            className="ent-seg-tab inline-flex items-center gap-1.5"
                            aria-label="Grid view"
                        >
                            <LayoutGrid size={13} /> Grid
                        </button>
                        <button
                            type="button"
                            data-active={viewMode === 'table'}
                            onClick={() => setViewMode('table')}
                            className="ent-seg-tab inline-flex items-center gap-1.5"
                            aria-label="Table view"
                        >
                            <List size={13} /> Table
                        </button>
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
            </div>

            {filteredDocs.length === 0 ? (
                <EmptyState
                    icon={File}
                    title={searchQuery || statusFilter !== 'all' ? 'No matching files' : 'No project files yet'}
                    description={searchQuery || statusFilter !== 'all' ? 'Try adjusting your search or filter.' : 'Shared deliverables and uploads will appear here.'}
                />
            ) : viewMode === 'grid' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {filteredDocs.map(doc => (
                        <div
                            key={doc.id}
                            onClick={() => setPreviewDoc(doc)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    setPreviewDoc(doc);
                                }
                            }}
                            className="ent-card ent-card-interactive p-4 cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20"
                        >
                            <div className="flex items-start gap-3">
                                <div className="p-2.5 bg-white border border-slate-900/[0.08] rounded-lg shrink-0">
                                    {getFileIcon(doc.mimeType)}
                                </div>
                                <div className="flex-1 min-w-0">
                                    <h4 className="text-[13px] font-semibold text-slate-900 truncate group-hover:text-primary-700" title={doc.name}>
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

                                        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                            <button
                                                type="button"
                                                onClick={() => setPreviewDoc(doc)}
                                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                                                aria-label={`Open ${doc.name}`}
                                                title="Open preview"
                                            >
                                                <Eye size={14} /> Open
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleDownload(doc)}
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
                        </div>
                    ))}
                </div>
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container hidden md:block">
                        <table className="ent-table w-full">
                            <caption className="sr-only">Project files</caption>
                            <thead>
                                <tr>
                                    <th scope="col" className="text-left">File Name</th>
                                    <th scope="col" className="text-left">Category</th>
                                    <th scope="col" className="text-left">Size</th>
                                    <th scope="col" className="text-left">Date</th>
                                    <th scope="col" className="text-left">Status</th>
                                    <th scope="col" className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredDocs.map((doc) => (
                                    <tr key={doc.id} className="cursor-pointer" onClick={() => setPreviewDoc(doc)}>
                                        <td>
                                            <div className="flex items-center gap-2.5 min-w-0">
                                                <span className="p-1.5 bg-white border border-slate-900/[0.08] rounded-lg shrink-0">
                                                    {getFileIcon(doc.mimeType)}
                                                </span>
                                                <span className="font-semibold text-slate-900 truncate max-w-[320px]" title={doc.name}>
                                                    {doc.name}
                                                </span>
                                            </div>
                                        </td>
                                        <td className="text-xs text-slate-600">{doc.type || 'Project Shared'}</td>
                                        <td className="text-xs text-slate-600 tabular-nums">{formatFileSize(doc.fileSize)}</td>
                                        <td className="text-xs text-slate-600 whitespace-nowrap">{formatDate(doc.createdAt)}</td>
                                        <td>
                                            <span className={`text-[11px] font-medium capitalize px-2 py-0.5 rounded-[6px] border ${statusBadge(doc.status)}`}>
                                                {doc.status || 'pending'}
                                            </span>
                                        </td>
                                        <td className="text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                            <div className="inline-flex items-center justify-end gap-1">
                                                <button
                                                    type="button"
                                                    onClick={() => setPreviewDoc(doc)}
                                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                                                    aria-label={`Open ${doc.name}`}
                                                >
                                                    <Eye size={14} /> Open
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDownload(doc)}
                                                    className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:text-primary-700 hover:bg-slate-100 transition-colors"
                                                    aria-label={`Download ${doc.name}`}
                                                    title="Download"
                                                >
                                                    <Download size={15} />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    <MobileCardList label="Project files">
                        {filteredDocs.map((doc) => (
                            <MobileCard key={doc.id} onClick={() => setPreviewDoc(doc)} className="cursor-pointer">
                                <MobileCardHeader
                                    primary={doc.name}
                                    secondary={`${formatFileSize(doc.fileSize)} · ${formatDate(doc.createdAt)}`}
                                    right={
                                        <span className={`text-[11px] font-medium capitalize px-2 py-0.5 rounded-[6px] border ${statusBadge(doc.status)}`}>
                                            {doc.status || 'pending'}
                                        </span>
                                    }
                                />
                                <MobileCardFields>
                                    <MobileCardField label="Category" value={doc.type || 'Project Shared'} />
                                </MobileCardFields>
                                <MobileCardActions onClick={(e) => e.stopPropagation()}>
                                    <button
                                        type="button"
                                        onClick={() => setPreviewDoc(doc)}
                                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
                                        aria-label={`Open ${doc.name}`}
                                    >
                                        <Eye size={13} /> Open
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleDownload(doc)}
                                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
                                        aria-label={`Download ${doc.name}`}
                                    >
                                        <Download size={13} /> Download
                                    </button>
                                </MobileCardActions>
                            </MobileCard>
                        ))}
                    </MobileCardList>
                </div>
            )}

            <PortalDocumentPreviewDialog
                doc={previewDoc}
                isOpen={Boolean(previewDoc)}
                onClose={() => setPreviewDoc(null)}
            />
                </>
            )}
        </div>
    );
}
