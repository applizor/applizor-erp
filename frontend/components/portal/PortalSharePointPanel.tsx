'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Folder,
  Image as ImageIcon,
  Loader2,
  Presentation,
  RefreshCw,
  ShieldCheck,
  UploadCloud,
} from 'lucide-react';
import { MicrosoftLogo } from '@/components/ui/MicrosoftLogo';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import {
  MicrosoftFilePreviewDialog,
  type PreviewTargetFile,
} from '@/components/files/MicrosoftFilePreviewDialog';
import {
  CreateMicrosoftFileDialog,
  type CreateFilePayload,
} from '@/components/files/CreateMicrosoftFileDialog';
import {
  portalMicrosoftApi,
  type PortalSharePointListResponse,
} from '@/lib/api/portal-microsoft';
import type { SharePointItemEntry } from '@/lib/api/microsoft-workspace';
import { useToast } from '@/hooks/useToast';
import { formatDate } from '@/lib/format';

interface PortalSharePointPanelProps {
  projectId: string;
  canUpload: boolean;
}

function itemIcon(entry: SharePointItemEntry) {
  if (entry.isFolder) {
    return (
      <span className="w-8 h-8 rounded-full bg-amber-50 text-amber-600 inline-flex items-center justify-center shrink-0">
        <Folder size={14} aria-hidden="true" />
      </span>
    );
  }
  const ext = entry.name.split('.').pop()?.toLowerCase() || '';
  if (['ppt', 'pptx', 'pps', 'ppsx'].includes(ext)) {
    return (
      <span className="w-8 h-8 rounded-full bg-orange-50 text-orange-600 inline-flex items-center justify-center shrink-0">
        <Presentation size={14} aria-hidden="true" />
      </span>
    );
  }
  if (['xls', 'xlsx', 'xlsm', 'ods', 'csv'].includes(ext)) {
    return (
      <span className="w-8 h-8 rounded-full bg-emerald-50 text-emerald-700 inline-flex items-center justify-center shrink-0">
        <FileSpreadsheet size={14} aria-hidden="true" />
      </span>
    );
  }
  if (entry.previewKind === 'image') {
    return (
      <span className="w-8 h-8 rounded-full bg-violet-50 text-violet-700 inline-flex items-center justify-center shrink-0">
        <ImageIcon size={14} aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className="w-8 h-8 rounded-full bg-sky-50 text-sky-700 inline-flex items-center justify-center shrink-0">
      <FileText size={14} aria-hidden="true" />
    </span>
  );
}

export function PortalSharePointPanel({ projectId, canUpload }: PortalSharePointPanelProps) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [showNewFile, setShowNewFile] = useState(false);
  const [folderId, setFolderId] = useState<string | undefined>(undefined);
  const [data, setData] = useState<PortalSharePointListResponse>({
    configured: false,
    connected: false,
    breadcrumbs: [],
    items: [],
  });
  const [error, setError] = useState('');
  const [previewTarget, setPreviewTarget] = useState<PreviewTargetFile | null>(null);

  const loadFolder = useCallback(
    async (targetFolderId?: string) => {
      setLoading(true);
      setError('');
      try {
        const res = await portalMicrosoftApi.listProjectSharePointItems(projectId, targetFolderId);
        setData(res);
      } catch (err: any) {
        setError(err?.response?.data?.error || 'Could not load SharePoint files for your account');
      } finally {
        setLoading(false);
      }
    },
    [projectId]
  );

  useEffect(() => {
    void loadFolder(folderId);
  }, [loadFolder, folderId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    const msError = params.get('ms_error');
    if (connected === '1' || msError) {
      if (connected === '1') toast.success('Microsoft 365 & SharePoint connected');
      else if (msError) toast.error(msError);
      params.delete('connected');
      params.delete('ms_error');
      const qs = params.toString();
      window.history.replaceState({}, '', qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
    }
  }, [toast]);

  const handleConnectMicrosoft = async (reconsent = false) => {
    setConnecting(true);
    try {
      const returnTo = `/portal/projects/${projectId}?tab=files`;
      const { authUrl } = await portalMicrosoftApi.getConnectUrl(reconsent, returnTo);
      if (authUrl) window.location.href = authUrl;
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to launch Microsoft connect');
      setConnecting(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canUpload) return;
    setUploading(true);
    try {
      await portalMicrosoftApi.uploadProjectSharePointFile(projectId, file, data.currentFolderId);
      toast.success(`Uploaded ${file.name} to SharePoint`);
      await loadFolder(folderId);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'SharePoint upload failed (check folder write access)');
    } finally {
      setUploading(false);
    }
  };

  const handleCreateFile = async (payload: CreateFilePayload) => {
    const created = await portalMicrosoftApi.createProjectSharePointFile(projectId, {
      name: payload.name,
      fileType: payload.fileType,
      content: payload.content,
      folderId: data.currentFolderId,
    });
    toast.success(`Created ${created?.name || payload.name} in SharePoint`);
    await loadFolder(folderId);
    if (payload.openAfterCreate && created?.webUrl) {
      window.open(created.webUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleDownload = async (entry: SharePointItemEntry) => {
    try {
      const blob = await portalMicrosoftApi.downloadProjectSharePointBlob(projectId, entry.itemId, false);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to download SharePoint file');
    }
  };

  if (loading) {
    return (
      <div className="ent-card p-12 flex justify-center">
        <LoadingSpinner />
      </div>
    );
  }

  if (!data.configured) {
    return (
      <div className="ent-card p-8 text-center space-y-2">
        <MicrosoftLogo className="w-6 h-6 mx-auto" />
        <h3 className="text-sm font-semibold text-slate-900">SharePoint not configured</h3>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          Your delivery team has not linked a SharePoint workspace to this project yet.
        </p>
      </div>
    );
  }

  if (!data.connected) {
    return (
      <div className="ent-card p-6 sm:p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-slate-100 inline-flex items-center justify-center mx-auto">
          <MicrosoftLogo className="w-6 h-6" />
        </div>
        <div className="space-y-1.5 max-w-lg mx-auto">
          <h3 className="text-sm sm:text-base font-semibold text-slate-900">
            Connect your Microsoft 365 account
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            Sign in with the same email invited to Microsoft Teams &amp; SharePoint. You will only see the folders and files your Microsoft permissions allow.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => handleConnectMicrosoft(false)}
            disabled={connecting}
            className="btn-primary gap-2"
          >
            {connecting ? <Loader2 size={14} className="animate-spin" /> : <MicrosoftLogo className="w-4 h-4" />}
            {connecting ? 'Connecting...' : 'Connect Microsoft & Teams'}
          </button>
          <Link href="/portal/microsoft" className="btn-secondary text-xs">
            Manage M365 &amp; Teams
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="ent-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-1.5 text-xs overflow-x-auto">
            <MicrosoftLogo className="w-3.5 h-3.5 shrink-0" />
            <span className="text-slate-400">SharePoint:</span>
            {data.breadcrumbs.map((crumb, idx) => (
              <span key={crumb.id || idx} className="inline-flex items-center gap-1 shrink-0">
                {idx > 0 && <ChevronRight size={12} className="text-slate-400" />}
                <button
                  type="button"
                  onClick={() => setFolderId(idx === 0 ? undefined : crumb.id)}
                  className={`font-semibold hover:text-slate-900 ${
                    idx === data.breadcrumbs.length - 1 ? 'text-slate-900' : 'text-slate-600'
                  }`}
                >
                  {crumb.name}
                </button>
              </span>
            ))}
          </div>
          <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <ShieldCheck size={12} className="text-emerald-600 shrink-0" />
            Showing items shared with <span className="font-mono text-slate-700">{data.microsoftEmail}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => loadFolder(folderId)}
            className="btn-secondary !py-1.5 !px-3 text-xs gap-1.5 whitespace-nowrap"
          >
            <RefreshCw size={13} />
            Refresh
          </button>
          {canUpload && data.accessScope !== 'shared_subitems' && (
            <>
              <button
                type="button"
                onClick={() => setShowNewFile(true)}
                className="btn-secondary !py-1.5 !px-3 text-xs gap-1.5 whitespace-nowrap"
              >
                <FilePlus2 size={13} />
                New file
              </button>
              <label className="btn-primary !py-1.5 !px-3 text-xs gap-1.5 whitespace-nowrap cursor-pointer">
                {uploading ? <Loader2 size={13} className="animate-spin" /> : <UploadCloud size={13} />}
                Upload
                <input type="file" className="hidden" onChange={handleUpload} disabled={uploading} />
              </label>
            </>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 flex flex-wrap items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => handleConnectMicrosoft(false)}
            className="btn-secondary !py-1 !px-2.5 text-[11px]"
          >
            Reconnect Microsoft
          </button>
        </div>
      )}

      <div className="ent-card overflow-hidden">
        {data.items.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No SharePoint files or folders are shared with your Microsoft account here yet.
          </div>
        ) : (
          <>
            <div className="ent-table-container hidden md:block">
              <table className="ent-table">
                <thead>
                  <tr>
                    <th className="text-left">Name</th>
                    <th className="text-left">Size</th>
                    <th className="text-left">Modified</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((entry) => (
                    <tr key={entry.itemId}>
                      <td>
                        <button
                          type="button"
                          onClick={() =>
                            entry.isFolder
                              ? setFolderId(entry.itemId)
                              : setPreviewTarget({
                                  id: entry.itemId,
                                  name: entry.name,
                                  mimeType: entry.mimeType,
                                  webUrl: entry.webUrl,
                                  previewKind: entry.previewKind,
                                })
                          }
                          className="flex items-center gap-3 text-left min-w-0 hover:text-slate-900"
                        >
                          {itemIcon(entry)}
                          <span className="text-[13px] font-medium text-slate-900 truncate">
                            {entry.name}
                          </span>
                        </button>
                      </td>
                      <td className="text-xs font-mono text-slate-500 tabular-nums">
                        {entry.isFolder || entry.size == null ? '—' : `${(entry.size / 1024).toFixed(1)} KB`}
                      </td>
                      <td className="text-xs text-slate-500 tabular-nums">
                        {entry.lastModifiedAt ? formatDate(entry.lastModifiedAt) : '—'}
                      </td>
                      <td className="text-right">
                        <div className="flex justify-end gap-1">
                          {!entry.isFolder && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewTarget({
                                    id: entry.itemId,
                                    name: entry.name,
                                    mimeType: entry.mimeType,
                                    webUrl: entry.webUrl,
                                    previewKind: entry.previewKind,
                                  })
                                }
                                title="Open preview"
                                aria-label={`Open ${entry.name}`}
                                className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-slate-100 text-slate-500 hover:text-slate-900"
                              >
                                <Eye size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownload(entry)}
                                title="Download"
                                aria-label={`Download ${entry.name}`}
                                className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-slate-100 text-slate-500 hover:text-slate-900"
                              >
                                <Download size={14} />
                              </button>
                            </>
                          )}
                          {entry.webUrl && (
                            <a
                              href={entry.webUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open in Microsoft 365"
                              aria-label={`Open ${entry.name} in Microsoft 365`}
                              className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-slate-100 text-slate-500 hover:text-slate-900"
                            >
                              <ExternalLink size={14} />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="md:hidden divide-y divide-slate-900/[0.06]">
              {data.items.map((entry) => (
                <li key={entry.itemId} className="p-3.5 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      entry.isFolder
                        ? setFolderId(entry.itemId)
                        : setPreviewTarget({
                            id: entry.itemId,
                            name: entry.name,
                            mimeType: entry.mimeType,
                            webUrl: entry.webUrl,
                            previewKind: entry.previewKind,
                          })
                    }
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                  >
                    {itemIcon(entry)}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{entry.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {entry.isFolder ? 'Folder' : `${((entry.size || 0) / 1024).toFixed(1)} KB`}
                      </p>
                    </div>
                  </button>
                  {!entry.isFolder && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewTarget({
                            id: entry.itemId,
                            name: entry.name,
                            mimeType: entry.mimeType,
                            webUrl: entry.webUrl,
                            previewKind: entry.previewKind,
                          })
                        }
                        aria-label={`Open ${entry.name}`}
                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-slate-100 text-slate-600"
                      >
                        <Eye size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownload(entry)}
                        aria-label={`Download ${entry.name}`}
                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-slate-100 text-slate-600"
                      >
                        <Download size={14} />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <MicrosoftFilePreviewDialog
        isOpen={Boolean(previewTarget)}
        onClose={() => setPreviewTarget(null)}
        file={previewTarget}
        source={{ kind: 'portal_sharepoint', projectId }}
      />

      <CreateMicrosoftFileDialog
        isOpen={showNewFile}
        onClose={() => setShowNewFile(false)}
        onSubmit={handleCreateFile}
        title="New SharePoint File"
        subtitle="Create a Word, Excel, PowerPoint, or text file directly in this shared folder."
      />
    </div>
  );
}
