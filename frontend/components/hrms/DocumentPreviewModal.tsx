'use client';

import { useState, useEffect } from 'react';
import { CheckCircle, Download, FileText, ZoomIn, ZoomOut, Maximize, Minimize } from 'lucide-react';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { getBaseUrl } from '@/lib/utils/url';
import { Switch } from '@/components/ui/Switch';
import { Dialog } from '@/components/ui/Dialog';

import { useToast } from '@/hooks/useToast';
import api from '@/lib/api';

import dynamic from 'next/dynamic';

// Heavy component — lazy-loaded client-side (bundle + first paint).
const PagedRichTextEditor = dynamic(() => import('@/components/ui/PagedRichTextEditor'), {
  ssr: false,
  loading: () => <div className="h-64 w-full animate-pulse rounded-xl bg-slate-100" />,
});

interface DocumentPreviewModalProps {
    templateId: string;
    employeeId: string;
    onClose: () => void;
    onPublished: () => void;
}

export default function DocumentPreviewModal({ templateId, employeeId, onClose, onPublished }: DocumentPreviewModalProps) {
    const toast = useToast();
    const [html, setHtml] = useState<string>('');
    const [loading, setLoading] = useState(true);
    const [publishing, setPublishing] = useState(false);

    // UI State
    const [useLetterhead, setUseLetterhead] = useState(true);
    const [zoom, setZoom] = useState(0.85); // Start at reasonable view scale for A4 on standard screens

    // Data State
    const [companyData, setCompanyData] = useState<any>(null);

    useEffect(() => {
        const init = async () => {
            await Promise.all([
                loadPreview(),
                fetchCompanyData()
            ]);
        };
        init();
    }, [templateId, employeeId]);

    const fetchCompanyData = async () => {
        try {
            const res = await api.get('/company');
            setCompanyData(res.data.company);
        } catch (error) {
            console.error('Failed to fetch company settings', error);
            // Don't show toast for this background task to avoid clutter, 
            // modal will just gracefully degrade to plain paper if failed.
        }
    };

    const loadPreview = async () => {
        try {
            setLoading(true);
            const res = await api.post('/documents/preview', {
                templateId,
                employeeId,
                useLetterhead // Pass just in case backend logic needs it
            });
            setHtml(res.data.html);
        } catch (error: any) {
            console.error(error);
            toast.error('Failed to load preview');
            onClose();
        } finally {
            setLoading(false);
        }
    };

    const handlePublish = async (isDraft: boolean = false) => {
        try {
            setPublishing(true);
            const res = await api.post('/documents/publish', {
                templateId,
                employeeId,
                useLetterhead,
                saveAsDraft: isDraft
            });

            toast.success(isDraft ? 'Document saved as draft' : 'Document published successfully');
            onPublished();
            onClose();
        } catch (error: any) {
            console.error(error);
            toast.error('Failed to save document');
        } finally {
            setPublishing(false);
        }
    };

    // Helper to constructing full Image URL
    const getImageUrl = (path: string | null | undefined) => {
        if (!path) return null; // Or return a verified default if we had one
        if (path.startsWith('http')) return path;
        if (path.startsWith('/uploads')) {
            const baseUrl = getBaseUrl();
            return `${baseUrl}${path.startsWith('/') ? path : '/' + path}`;
        }
        return path;
    };

    // Determine letterhead images based on Company data
    // Note: We don't use the hardcoded '/images/letterhead-page1.png' fallback anymore 
    // because those files don't exist in the project, leading to broken images.
    const pageOneBg = getImageUrl(companyData?.letterhead);
    const continuationBg = getImageUrl(companyData?.continuationSheet);

    return (
        <Dialog isOpen={true} onClose={onClose} title="Document preview" maxWidth="7xl">
            <div className="-mx-6 -mb-5 -mt-5 flex flex-col h-[80vh]">

                    {/* Toolbar */}
                    <div className="px-6 py-3 border-b border-slate-900/[0.06] flex items-center justify-between gap-6 bg-white/60 flex-shrink-0">
                        <p className="text-[12px] text-[#64748b] font-medium truncate">Review content and layout</p>
                        <div className="flex items-center gap-4 flex-shrink-0">
                            {/* Zoom Controls */}
                            <div className="hidden md:flex items-center bg-white/90 border border-white rounded-lg p-1 shadow-[var(--shadow-pill)]">
                                <button
                                    type="button"
                                    onClick={() => setZoom(Math.max(0.5, zoom - 0.1))}
                                    className="p-1.5 text-[#64748b] hover:text-[#0f172a] hover:bg-slate-100 rounded-lg transition-colors"
                                    title="Zoom out"
                                    aria-label="Zoom out"
                                >
                                    <ZoomOut size={15} />
                                </button>
                                <span className="text-[11.5px] font-medium text-[#334155] w-12 text-center select-none tabular-nums">
                                    {Math.round(zoom * 100)}%
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setZoom(Math.min(1.5, zoom + 0.1))}
                                    className="p-1.5 text-[#64748b] hover:text-[#0f172a] hover:bg-slate-100 rounded-lg transition-colors"
                                    title="Zoom in"
                                    aria-label="Zoom in"
                                >
                                    <ZoomIn size={15} />
                                </button>
                            </div>

                            {/* Letterhead Toggle */}
                            <div className="flex items-center gap-3 bg-white/90 border border-white pl-3.5 pr-2.5 py-1.5 rounded-lg shadow-[var(--shadow-pill)]">
                                <span className={`text-[12px] font-medium ${useLetterhead ? 'text-[#0f172a]' : 'text-[#64748b]'}`}>
                                    Letterhead
                                </span>
                                <Switch
                                    checked={useLetterhead}
                                    onCheckedChange={setUseLetterhead}
                                    size="sm"
                                />
                            </div>

                        </div>
                    </div>

                    {/* Content Area */}
                    <div className="flex-1 overflow-auto bg-[#f3f6fb] relative flex justify-center p-8 no-scrollbar">
                        {loading ? (
                            <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/90 z-10">
                                <LoadingSpinner size="lg" className="mb-3" />
                                <p className="text-[12.5px] font-medium text-[#64748b]">Generating preview…</p>
                            </div>
                        ) : (
                            <div
                                className="transition-transform duration-200 ease-out origin-top shadow-[var(--shadow-lg)]"
                                style={{ transform: `scale(${zoom})` }}
                            >
                                <PagedRichTextEditor
                                    value={html}
                                    onChange={() => { }} // Read only
                                    readOnly={true}
                                    showLetterhead={useLetterhead}
                                    pageOneBg={pageOneBg ?? undefined}
                                    continuationBg={continuationBg ?? undefined}

                                    // Dynamic Margins
                                    marginTop={companyData?.pdfMarginTop ?? 180}
                                    marginBottom={companyData?.pdfMarginBottom ?? 80}
                                    marginLeft={companyData?.pdfMarginLeft ?? 40}
                                    marginRight={companyData?.pdfMarginRight ?? 40}

                                    className="min-h-[297mm] pointer-events-none select-text"
                                />
                            </div>
                        )}
                    </div>

                    {/* Footer */}
                    <div className="ent-modal-footer px-6 py-4 flex flex-wrap justify-between items-center gap-3 z-50">
                        <span className="ent-badge ent-badge-success">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#16a34a]" aria-hidden="true" />
                            Ready to publish
                        </span>
                        <div className="flex flex-wrap items-center gap-2.5">
                            <button type="button" onClick={onClose} className="btn-secondary whitespace-nowrap">
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={() => handlePublish(true)}
                                disabled={publishing || loading}
                                className="btn-secondary gap-1.5 whitespace-nowrap"
                            >
                                <FileText size={14} aria-hidden="true" /> Save as draft
                            </button>
                            <button
                                type="button"
                                onClick={() => handlePublish(false)}
                                disabled={publishing || loading}
                                className="btn-primary gap-1.5 px-6 whitespace-nowrap"
                            >
                                {publishing ? <LoadingSpinner size="sm" className="text-white" /> : <CheckCircle size={15} aria-hidden="true" />}
                                {publishing ? 'Publishing…' : 'Publish'}
                            </button>
                        </div>
                    </div>
            </div>
        </Dialog>
    );
}
