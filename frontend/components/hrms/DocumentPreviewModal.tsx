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
  loading: () => <div className="h-64 w-full animate-pulse rounded-md bg-slate-100" />,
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
        <Dialog isOpen={true} onClose={onClose} title="Document Preview" maxWidth="7xl">
            <div className="-m-6 flex flex-col h-[80vh]">

                    {/* Toolbar */}
                    <div className="px-6 py-3 border-b border-slate-200 flex items-center justify-between gap-6 bg-slate-50/80 flex-shrink-0">
                        <p className="text-[10px] text-slate-500 font-bold uppercase tracking-widest truncate">Review Content & Layout</p>
                        <div className="flex items-center gap-6 flex-shrink-0">
                            {/* Zoom Controls */}
                            <div className="hidden md:flex items-center bg-white border border-slate-200 rounded-lg p-1 shadow-sm">
                                <button
                                    onClick={() => setZoom(Math.max(0.5, zoom - 0.1))}
                                    className="p-1.5 text-slate-400 hover:text-primary-600 hover:bg-primary-50 rounded transition-colors"
                                    title="Zoom Out"
                                >
                                    <ZoomOut size={16} />
                                </button>
                                <span className="text-[10px] font-bold text-slate-500 w-12 text-center select-none">
                                    {Math.round(zoom * 100)}%
                                </span>
                                <button
                                    onClick={() => setZoom(Math.min(1.5, zoom + 0.1))}
                                    className="p-1.5 text-slate-400 hover:text-primary-600 hover:bg-primary-50 rounded transition-colors"
                                    title="Zoom In"
                                >
                                    <ZoomIn size={16} />
                                </button>
                            </div>

                            {/* Letterhead Toggle */}
                            <div className="flex items-center gap-3 bg-white pl-4 pr-3 py-1.5 rounded-full border border-slate-200 shadow-sm">
                                <span className={`text-[10px] font-black uppercase tracking-wider ${useLetterhead ? 'text-slate-800' : 'text-slate-400'}`}>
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
                    <div className="flex-1 overflow-auto bg-slate-100/50 relative flex justify-center p-8 no-scrollbar">
                        {loading ? (
                            <div className="absolute inset-0 flex flex-col items-center justify-center bg-white/50 backdrop-blur-sm z-10">
                                <LoadingSpinner size="lg" className="mb-4 text-primary-600" />
                                <p className="text-xs font-black text-slate-400 uppercase tracking-widest animate-pulse">Generating Preview...</p>
                            </div>
                        ) : (
                            <div
                                className="transition-transform duration-200 ease-out origin-top shadow-2xl shadow-slate-300/50"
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
                    <div className="px-6 py-4 border-t border-slate-200 bg-white flex justify-between items-center z-50">
                        <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                            Ready to Publish
                        </div>
                        <div className="flex gap-4">
                            <button onClick={onClose} className="btn-secondary text-xs uppercase tracking-wide">
                                Cancel
                            </button>
                            <button
                                onClick={() => handlePublish(true)}
                                disabled={publishing || loading}
                                className="px-6 py-2 bg-slate-50 text-slate-600 font-bold uppercase text-[10px] rounded-md border border-slate-200 hover:bg-slate-100 hover:text-slate-800 transition-colors tracking-wide flex items-center gap-2"
                            >
                                <FileText size={14} /> Save as Draft
                            </button>
                            <button
                                onClick={() => handlePublish(false)}
                                disabled={publishing || loading}
                                className="btn-primary flex items-center gap-2 px-6 shadow-xl shadow-primary-900/20"
                            >
                                {publishing ? <LoadingSpinner size="sm" className="text-white" /> : <CheckCircle size={16} />}
                                {publishing ? 'Publishing...' : 'Publish'}
                            </button>
                        </div>
                    </div>
            </div>
        </Dialog>
    );
}
