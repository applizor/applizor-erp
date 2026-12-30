'use client';

import { useEffect, useState } from 'react';
import {
    AlertCircle,
    Download,
    ExternalLink,
    File,
    FileCode,
    FileText,
    Image as ImageIcon,
    Loader2,
    ZoomIn,
    ZoomOut,
} from 'lucide-react';
import api from '@/lib/api';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/hooks/useToast';
import { formatDate } from '@/lib/format';

export interface PortalPreviewDocument {
    id: string;
    name: string;
    mimeType?: string | null;
    fileSize?: number | null;
    status?: string | null;
    createdAt?: string | null;
    filePath?: string | null;
}

type PreviewKind = 'pdf' | 'image' | 'text' | 'unsupported';

const TEXT_EXTS = new Set(['txt', 'md', 'csv', 'json', 'log', 'yaml', 'yml', 'xml', 'ini', 'env']);
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']);

function resolvePreviewKind(doc: PortalPreviewDocument | null): PreviewKind {
    if (!doc) return 'unsupported';
    const name = (doc.name || '').toLowerCase();
    const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
    const mime = (doc.mimeType || '').toLowerCase();

    if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
    if ((mime.startsWith('image/') && !mime.includes('svg')) || IMAGE_EXTS.has(ext)) return 'image';
    if (
        mime === 'application/json' ||
        mime === 'text/plain' ||
        mime === 'text/csv' ||
        mime === 'text/markdown' ||
        TEXT_EXTS.has(ext)
    ) {
        return 'text';
    }
    return 'unsupported';
}

function formatBytes(bytes?: number | null): string {
    if (!bytes) return '—';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${parseFloat((bytes / Math.pow(1024, i)).toFixed(2))} ${units[i]}`;
}

export function PortalDocumentPreviewDialog({
    doc,
    isOpen,
    onClose,
}: {
    doc: PortalPreviewDocument | null;
    isOpen: boolean;
    onClose: () => void;
}) {
    const toast = useToast();
    const [loading, setLoading] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const [error, setError] = useState('');
    const [blobUrl, setBlobUrl] = useState('');
    const [textContent, setTextContent] = useState('');
    const [zoom, setZoom] = useState(1);

    const kind = resolvePreviewKind(doc);
    const docId = doc?.id || '';
    const docName = doc?.name || 'Document';

    useEffect(() => {
        if (!isOpen || !docId) {
            setBlobUrl('');
            setTextContent('');
            setError('');
            setZoom(1);
            return;
        }
        if (kind === 'unsupported') {
            setLoading(false);
            setError('');
            return;
        }

        let cancelled = false;
        let objectUrl = '';

        const load = async () => {
            setLoading(true);
            setError('');
            setBlobUrl('');
            setTextContent('');
            try {
                const res = await api.get(`/portal/documents/${encodeURIComponent(docId)}/download`, {
                    params: { inline: '1' },
                    responseType: 'blob',
                });
                if (cancelled) return;
                const rawHeaderType = res.headers?.['content-type'];
                const serverType =
                    (typeof rawHeaderType === 'string' && rawHeaderType) ||
                    doc?.mimeType ||
                    undefined;
                const rawBlob = res.data as Blob;

                if (kind === 'text') {
                    const txt = await rawBlob.text();
                    if (cancelled) return;
                    setTextContent(txt.slice(0, 200_000));
                } else {
                    const typedBlob = serverType
                        ? new Blob([rawBlob], { type: serverType })
                        : kind === 'pdf'
                            ? new Blob([rawBlob], { type: 'application/pdf' })
                            : rawBlob;
                    objectUrl = URL.createObjectURL(typedBlob);
                    setBlobUrl(objectUrl);
                }
            } catch (err: any) {
                if (!cancelled) {
                    setError(err?.response?.data?.error || 'Could not load inline preview. You can still download the file.');
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        void load();

        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [isOpen, docId, doc?.mimeType, kind]);

    const handleDownload = async () => {
        if (!doc) return;
        setDownloading(true);
        try {
            const res = await api.get(`/portal/documents/${encodeURIComponent(doc.id)}/download`, {
                responseType: 'blob',
            });
            const contentType = res.headers?.['content-type'];
            const blob = new Blob([res.data], {
                type: typeof contentType === 'string' ? contentType : doc.mimeType || 'application/octet-stream',
            });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', doc.name || 'document');
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch {
            toast.error('Failed to download file');
        } finally {
            setDownloading(false);
        }
    };

    const IconComponent =
        kind === 'image' ? ImageIcon : kind === 'text' ? FileCode : kind === 'pdf' ? FileText : File;

    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title={docName}
            subtitle={
                doc
                    ? `${formatBytes(doc.fileSize)}${doc.createdAt ? ` · ${formatDate(doc.createdAt)}` : ''}${doc.status ? ` · ${doc.status}` : ''}`
                    : undefined
            }
            icon={<IconComponent size={16} />}
            maxWidth="6xl"
        >
            <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-900/[0.06]">
                    <div className="flex items-center gap-1.5">
                        {kind === 'image' && blobUrl && (
                            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-1">
                                <button
                                    type="button"
                                    onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(2))))}
                                    className="p-1 rounded text-slate-600 hover:bg-slate-100"
                                    aria-label="Zoom out"
                                    title="Zoom out"
                                >
                                    <ZoomOut size={14} />
                                </button>
                                <span className="text-[11.5px] font-medium text-slate-700 w-11 text-center tabular-nums">
                                    {Math.round(zoom * 100)}%
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.2).toFixed(2))))}
                                    className="p-1 rounded text-slate-600 hover:bg-slate-100"
                                    aria-label="Zoom in"
                                    title="Zoom in"
                                >
                                    <ZoomIn size={14} />
                                </button>
                            </div>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 ml-auto">
                        {blobUrl && (
                            <a
                                href={blobUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn-secondary !py-1.5 !px-3 text-xs inline-flex items-center gap-1.5"
                            >
                                <ExternalLink size={13} aria-hidden="true" /> Open in tab
                            </a>
                        )}
                        <button
                            type="button"
                            onClick={handleDownload}
                            disabled={downloading}
                            className="btn-primary !py-1.5 !px-3.5 text-xs inline-flex items-center gap-1.5"
                        >
                            {downloading ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                            Download
                        </button>
                    </div>
                </div>

                <div className="min-h-[340px] max-h-[68vh] rounded-xl border border-slate-900/[0.08] bg-slate-50/80 overflow-auto flex items-center justify-center">
                    {loading ? (
                        <div className="flex flex-col items-center justify-center py-16 gap-2.5 text-slate-500">
                            <Loader2 size={24} className="animate-spin text-[#111827]" />
                            <p className="text-xs font-medium">Loading file preview…</p>
                        </div>
                    ) : error ? (
                        <div className="p-8 text-center space-y-3 max-w-md">
                            <AlertCircle size={28} className="mx-auto text-amber-600" />
                            <p className="text-sm font-medium text-slate-800">{error}</p>
                            <button
                                type="button"
                                onClick={handleDownload}
                                className="btn-primary !py-1.5 !px-4 text-xs inline-flex items-center gap-1.5"
                            >
                                <Download size={13} /> Download file
                            </button>
                        </div>
                    ) : kind === 'pdf' && blobUrl ? (
                        <iframe
                            src={blobUrl}
                            title={docName}
                            className="w-full h-[64vh] border-0 bg-white rounded-xl"
                        />
                    ) : kind === 'image' && blobUrl ? (
                        <div className="p-4 flex items-center justify-center w-full h-full overflow-auto">
                            <img
                                src={blobUrl}
                                alt={docName}
                                className="max-w-full max-h-[62vh] object-contain rounded-lg shadow-sm transition-transform duration-150"
                                style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
                            />
                        </div>
                    ) : kind === 'text' ? (
                        <pre className="w-full h-full min-h-[340px] max-h-[65vh] p-4 sm:p-5 text-xs font-mono text-slate-800 bg-white overflow-auto whitespace-pre-wrap break-words leading-relaxed self-start">
                            {textContent || '(Empty file)'}
                        </pre>
                    ) : (
                        <div className="p-8 text-center space-y-3 max-w-md">
                            <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center mx-auto text-slate-500">
                                <File size={22} />
                            </div>
                            <h4 className="text-sm font-semibold text-slate-900">Preview not supported for this file format</h4>
                            <p className="text-xs text-slate-500">
                                Download &ldquo;{docName}&rdquo; to open it with its native viewer on your device.
                            </p>
                            <button
                                type="button"
                                onClick={handleDownload}
                                disabled={downloading}
                                className="btn-primary !py-2 !px-4 text-xs inline-flex items-center gap-1.5"
                            >
                                {downloading ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                                Download file
                            </button>
                        </div>
                    )}
                </div>
            </div>
        </Dialog>
    );
}
