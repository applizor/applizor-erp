'use client';

import { useEffect, useState } from 'react';
import { Download, ExternalLink, Eye, FileText, Loader2, AlertTriangle } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/hooks/useToast';
import {
  myMicrosoftApi,
  projectSharePointApi,
  type FilePreviewMeta,
  type PreviewKind,
} from '@/lib/api/microsoft-workspace';
import { portalMicrosoftApi } from '@/lib/api/portal-microsoft';
import api from '@/lib/api';

export type FilePreviewSource =
  | { kind: 'sharepoint'; projectId: string }
  | { kind: 'portal_sharepoint'; projectId: string }
  | { kind: 'onedrive' }
  | { kind: 'erp_document'; projectId: string; mimeType?: string | null };

export interface PreviewTargetFile {
  id: string;
  name: string;
  mimeType?: string | null;
  webUrl?: string | null;
  previewKind?: PreviewKind | null;
}

interface MicrosoftFilePreviewDialogProps {
  isOpen: boolean;
  onClose: () => void;
  file: PreviewTargetFile | null;
  source: FilePreviewSource;
}

const OFFICE_EXTS = new Set([
  'doc', 'docx', 'dot', 'dotx', 'dotm', 'rtf', 'odt',
  'xls', 'xlsx', 'xlsm', 'ods',
  'ppt', 'pptx', 'pps', 'ppsx', 'pot', 'potx',
]);
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']);
const TEXT_EXTS = new Set(['txt', 'md', 'csv', 'json', 'xml', 'log', 'yaml', 'yml']);

function inferKind(file: PreviewTargetFile): PreviewKind {
  if (file.previewKind) return file.previewKind;
  const dot = file.name.lastIndexOf('.');
  const ext = dot >= 0 ? file.name.slice(dot + 1).toLowerCase() : '';
  if (ext === 'pdf' || file.mimeType === 'application/pdf') return 'pdf';
  if (OFFICE_EXTS.has(ext)) return 'office';
  if (IMAGE_EXTS.has(ext) || file.mimeType?.startsWith('image/')) return 'image';
  if (TEXT_EXTS.has(ext) || file.mimeType?.startsWith('text/')) return 'text';
  return 'download';
}

export function MicrosoftFilePreviewDialog({
  isOpen,
  onClose,
  file,
  source,
}: MicrosoftFilePreviewDialogProps) {
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [meta, setMeta] = useState<FilePreviewMeta | null>(null);
  const [activeMode, setActiveMode] = useState<'pdf' | 'interactive'>('pdf');
  const [blobUrl, setBlobUrl] = useState('');
  const [textContent, setTextContent] = useState('');
  const [downloading, setDownloading] = useState(false);

  const fileId = file?.id || '';
  const fileName = file?.name || '';
  const fileMimeType = file?.mimeType ?? null;
  const filePreviewKind = file?.previewKind ?? null;
  const sourceKind = source.kind;
  const sourceProjectId = source.kind !== 'onedrive' ? source.projectId : '';

  useEffect(() => {
    let cancelled = false;
    let createdUrl = '';

    const loadPreview = async () => {
      if (!isOpen || !fileId) return;
      setLoading(true);
      setError('');
      setMeta(null);
      setBlobUrl('');
      setTextContent('');
      setActiveMode('pdf');

      try {
        const kind = inferKind({
          id: fileId,
          name: fileName,
          mimeType: fileMimeType,
          previewKind: filePreviewKind,
        });

        if (sourceKind === 'erp_document') {
          const res = await api.get(
            `/projects/${sourceProjectId}/documents/${encodeURIComponent(fileId)}/download`,
            { params: { inline: 1 }, responseType: 'blob' }
          );
          if (cancelled) return;
          const blob = res.data as Blob;
          if (kind === 'text') {
            setTextContent((await blob.text()).slice(0, 150_000));
          } else if (kind === 'pdf' || kind === 'image') {
            createdUrl = URL.createObjectURL(blob);
            setBlobUrl(createdUrl);
          } else {
            setError('Inline preview for uploaded Office documents is available when synced via SharePoint or downloaded locally.');
          }
          return;
        }

        const fetchedMeta =
          sourceKind === 'sharepoint'
            ? await projectSharePointApi.getPreview(sourceProjectId, fileId)
            : sourceKind === 'portal_sharepoint'
              ? await portalMicrosoftApi.getProjectSharePointPreview(sourceProjectId, fileId)
              : await myMicrosoftApi.getDrivePreview(fileId);

        if (cancelled) return;
        setMeta(fetchedMeta);

        if (fetchedMeta.previewKind === 'office' && fetchedMeta.supportsPdfConversion) {
          try {
            const pdfBlob =
              sourceKind === 'sharepoint'
                ? await projectSharePointApi.fetchPreviewPdfBlob(sourceProjectId, fileId)
                : sourceKind === 'portal_sharepoint'
                  ? await portalMicrosoftApi.fetchProjectSharePointPreviewPdfBlob(sourceProjectId, fileId)
                  : await myMicrosoftApi.fetchDrivePreviewPdfBlob(fileId);
            if (cancelled) return;
            createdUrl = URL.createObjectURL(new Blob([pdfBlob], { type: 'application/pdf' }));
            setBlobUrl(createdUrl);
            setActiveMode('pdf');
          } catch {
            if (fetchedMeta.embedUrl) {
              setActiveMode('interactive');
            } else {
              setError('Could not generate Office preview stream. Try Open in Microsoft 365 or Download.');
            }
          }
        } else if (fetchedMeta.previewKind === 'office' && fetchedMeta.embedUrl) {
          setActiveMode('interactive');
        } else if (
          fetchedMeta.previewKind === 'pdf' ||
          fetchedMeta.previewKind === 'image' ||
          fetchedMeta.previewKind === 'text'
        ) {
          const blob =
            sourceKind === 'sharepoint'
              ? await projectSharePointApi.downloadItemBlob(sourceProjectId, fileId, true)
              : sourceKind === 'portal_sharepoint'
                ? await portalMicrosoftApi.downloadProjectSharePointBlob(sourceProjectId, fileId, true)
                : await myMicrosoftApi.downloadDriveItemBlob(fileId, true);
          if (cancelled) return;
          if (fetchedMeta.previewKind === 'text') {
            setTextContent((await blob.text()).slice(0, 150_000));
          } else {
            const mime =
              fetchedMeta.previewKind === 'pdf'
                ? 'application/pdf'
                : fetchedMeta.mimeType || 'image/png';
            createdUrl = URL.createObjectURL(new Blob([blob], { type: mime }));
            setBlobUrl(createdUrl);
          }
        } else {
          setError('Preview is not supported for this binary file format. Use Download to open locally.');
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(err?.response?.data?.error || 'Failed to load file preview');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadPreview();
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [isOpen, fileId, fileName, fileMimeType, filePreviewKind, sourceKind, sourceProjectId]);

  const handleDownload = async () => {
    if (!file) return;
    setDownloading(true);
    try {
      let blob: Blob;
      if (source.kind === 'sharepoint') {
        blob = await projectSharePointApi.downloadItemBlob(source.projectId, file.id, false);
      } else if (source.kind === 'portal_sharepoint') {
        blob = await portalMicrosoftApi.downloadProjectSharePointBlob(source.projectId, file.id, false);
      } else if (source.kind === 'onedrive') {
        blob = await myMicrosoftApi.downloadDriveItemBlob(file.id, false);
      } else {
        const res = await api.get(
          `/projects/${source.projectId}/documents/${encodeURIComponent(file.id)}/download`,
          { responseType: 'blob' }
        );
        blob = res.data as Blob;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to download file');
    } finally {
      setDownloading(false);
    }
  };

  if (!file) return null;
  const resolvedKind = meta?.previewKind || inferKind(file);
  const externalUrl = meta?.webUrl || file.webUrl;

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={file.name}
      subtitle="Document & Office 365 preview"
      icon={<Eye className="w-4 h-4 text-[#0f172a]" />}
      maxWidth="7xl"
    >
      <div className="space-y-3">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-900/[0.06]">
          <div className="flex flex-wrap items-center gap-2">
            {resolvedKind === 'office' && blobUrl && meta?.embedUrl && (
              <div className="inline-flex rounded-full bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setActiveMode('pdf')}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                    activeMode === 'pdf'
                      ? 'bg-[#111827] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Document view (PDF)
                </button>
                <button
                  type="button"
                  onClick={() => setActiveMode('interactive')}
                  className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                    activeMode === 'interactive'
                      ? 'bg-[#111827] text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Office Online viewer
                </button>
              </div>
            )}
            <span className="ent-badge ent-badge-neutral uppercase">
              {meta?.extension || file.name.split('.').pop() || 'file'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {externalUrl && (
              <a
                href={externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary !py-1.5 !px-3 gap-1.5 text-xs whitespace-nowrap"
              >
                <ExternalLink size={13} aria-hidden="true" />
                Open in Microsoft 365
              </a>
            )}
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloading}
              className="btn-primary !py-1.5 !px-3 gap-1.5 text-xs whitespace-nowrap"
            >
              {downloading ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
              Download
            </button>
          </div>
        </div>

        {/* Viewer viewport */}
        <div className="rounded-xl border border-slate-900/[0.08] bg-slate-50/70 min-h-[68vh] flex flex-col overflow-hidden">
          {loading ? (
            <div className="flex-1 flex flex-col items-center justify-center py-16 gap-2.5 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-slate-700" />
              <p className="text-xs font-medium">Rendering preview via Microsoft 365…</p>
            </div>
          ) : error ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
              <div className="w-11 h-11 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center">
                <AlertTriangle size={20} />
              </div>
              <p className="text-sm font-semibold text-slate-900">Preview unavailable</p>
              <p className="text-xs text-slate-600 max-w-md leading-relaxed">{error}</p>
            </div>
          ) : activeMode === 'interactive' && meta?.embedUrl ? (
            <iframe
              src={meta.embedUrl}
              title={`Interactive preview for ${file.name}`}
              className="w-full h-[70vh] border-0 bg-white"
              allowFullScreen
            />
          ) : (resolvedKind === 'pdf' || resolvedKind === 'office') && blobUrl ? (
            <iframe
              src={blobUrl}
              title={`Document preview for ${file.name}`}
              className="w-full h-[70vh] border-0 bg-white"
            />
          ) : resolvedKind === 'image' && blobUrl ? (
            <div className="flex-1 flex items-center justify-center p-6 bg-slate-100/70">
              <img
                src={blobUrl}
                alt={file.name}
                className="max-h-[66vh] max-w-full rounded-lg object-contain border border-slate-900/[0.06] bg-white"
              />
            </div>
          ) : resolvedKind === 'text' ? (
            <pre className="p-5 text-xs font-mono text-slate-800 whitespace-pre-wrap break-words overflow-auto max-h-[70vh] bg-white">
              {textContent || '(Empty file)'}
            </pre>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-slate-500 gap-2">
              <FileText size={24} />
              <p className="text-xs">Use Download above to view this file.</p>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
