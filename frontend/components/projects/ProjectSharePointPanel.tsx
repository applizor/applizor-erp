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
  FolderPlus,
  Image as ImageIcon,
  Loader2,
  Presentation,
  RefreshCw,
  Settings,
  Trash2,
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
  projectSharePointApi,
  type SharePointItemEntry,
  type SharePointListResponse,
} from '@/lib/api/microsoft-workspace';
import { useToast } from '@/hooks/useToast';
import { formatDate } from '@/lib/format';

interface ProjectSharePointPanelProps {
  projectId: string;
  canUpload: boolean;
  canDelete: boolean;
}

function itemIcon(entry: SharePointItemEntry) {
  if (entry.isFolder) {
    return (
      <span className="w-8 h-8 rounded-full bg-amber-50 text-amber-600 inline-flex items-center justify-center shrink-0">
        <Folder size={14} />
      </span>
    );
  }
  const ext = entry.name.split('.').pop()?.toLowerCase() || '';
  if (['ppt', 'pptx', 'pps', 'ppsx'].includes(ext)) {
    return (
      <span className="w-8 h-8 rounded-full bg-orange-50 text-orange-600 inline-flex items-center justify-center shrink-0">
        <Presentation size={14} />
      </span>
    );
  }
  if (['xls', 'xlsx', 'xlsm', 'ods', 'csv'].includes(ext)) {
    return (
      <span className="w-8 h-8 rounded-full bg-emerald-50 text-emerald-700 inline-flex items-center justify-center shrink-0">
        <FileSpreadsheet size={14} />
      </span>
    );
  }
  if (entry.previewKind === 'image') {
    return (
      <span className="w-8 h-8 rounded-full bg-violet-50 text-violet-700 inline-flex items-center justify-center shrink-0">
        <ImageIcon size={14} />
      </span>
    );
  }
  return (
    <span className="w-8 h-8 rounded-full bg-sky-50 text-sky-700 inline-flex items-center justify-center shrink-0">
      <FileText size={14} />
    </span>
  );
}

export function ProjectSharePointPanel({
  projectId,
  canUpload,
  canDelete,
}: ProjectSharePointPanelProps) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<SharePointListResponse>({
    configured: false,
    breadcrumbs: [],
    items: [],
  });
  const [folderId, setFolderId] = useState<string | undefined>(undefined);
  const [syncing, setSyncing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [showNewFile, setShowNewFile] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [previewTarget, setPreviewTarget] = useState<PreviewTargetFile | null>(null);
  const [error, setError] = useState('');

  const loadFolder = useCallback(
    async (targetFolderId?: string) => {
      setLoading(true);
      setError('');
      try {
        const res = await projectSharePointApi.listItems(projectId, targetFolderId);
        setData(res);
      } catch (err: any) {
        setError(err?.response?.data?.error || 'Failed to load SharePoint folder');
      } finally {
        setLoading(false);
      }
    },
    [projectId]
  );

  useEffect(() => {
    void loadFolder(folderId);
  }, [loadFolder, folderId]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await projectSharePointApi.syncDelta(projectId);
      toast.success(`Synced ${res.synced} changes (${res.removed} removed)`);
      await loadFolder(folderId);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'SharePoint sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canUpload) return;
    setUploading(true);
    try {
      await projectSharePointApi.uploadFile(projectId, file, data.currentFolderId);
      toast.success(`Uploaded ${file.name} to SharePoint`);
      await loadFolder(folderId);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to upload to SharePoint');
    } finally {
      setUploading(false);
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setCreatingFolder(true);
    try {
      await projectSharePointApi.createFolder(projectId, newFolderName.trim(), data.currentFolderId);
      toast.success('Folder created in SharePoint');
      setNewFolderName('');
      setShowNewFolder(false);
      await loadFolder(folderId);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to create SharePoint folder');
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleCreateFile = async (payload: CreateFilePayload) => {
    const created = await projectSharePointApi.createFile(projectId, {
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
      const blob = await projectSharePointApi.downloadItemBlob(projectId, entry.itemId, false);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to download file');
    }
  };

  const handleDelete = async (entry: SharePointItemEntry) => {
    if (!confirm(`Delete "${entry.name}" from SharePoint?`)) return;
    try {
      await projectSharePointApi.deleteItem(projectId, entry.itemId);
      toast.success('Deleted from SharePoint');
      await loadFolder(folderId);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to delete item');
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
      <div className="ent-card p-8 text-center space-y-3">
        <div className="w-11 h-11 rounded-full bg-slate-100 text-slate-600 inline-flex items-center justify-center">
          <MicrosoftLogo className="w-5 h-5" />
        </div>
        <h3 className="text-sm font-semibold text-slate-900">No SharePoint folder linked</h3>
        <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
          For data isolation, SharePoint files are hidden until a specific project folder path is configured in Project Settings.
        </p>
        <div className="pt-1">
          <Link href={`/projects/${projectId}/settings`} className="btn-secondary gap-1.5 inline-flex">
            <Settings size={13} />
            Configure SharePoint folder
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
              <span key={crumb.id} className="inline-flex items-center gap-1 shrink-0">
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
          {data.config?.lastSyncedAt && (
            <p className="text-[11px] text-slate-500">
              Synced {formatDate(data.config.lastSyncedAt)}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSync}
            disabled={syncing}
            className="btn-secondary !py-1.5 !px-3 text-xs gap-1.5 whitespace-nowrap"
          >
            <RefreshCw size={13} className={syncing ? 'animate-spin' : ''} />
            Sync
          </button>
          {canUpload && (
            <>
              <button
                type="button"
                onClick={() => setShowNewFolder((v) => !v)}
                className="btn-secondary !py-1.5 !px-3 text-xs gap-1.5 whitespace-nowrap"
              >
                <FolderPlus size={13} />
                New folder
              </button>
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
                Upload to SharePoint
                <input type="file" className="hidden" onChange={handleUpload} disabled={uploading} />
              </label>
            </>
          )}
        </div>
      </div>

      {showNewFolder && (
        <form onSubmit={handleCreateFolder} className="ent-card p-3.5 flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="Subfolder name…"
            className="ent-input flex-1 min-w-[200px]"
            required
          />
          <button type="submit" disabled={creatingFolder} className="btn-primary !py-1.5 !px-3 text-xs">
            {creatingFolder ? 'Creating…' : 'Create folder'}
          </button>
          <button type="button" onClick={() => setShowNewFolder(false)} className="btn-secondary !py-1.5 !px-3 text-xs">
            Cancel
          </button>
        </form>
      )}

      {error && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {error}
        </p>
      )}

      <div className="ent-card overflow-hidden">
        {data.items.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            This SharePoint folder is empty.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto hidden md:block">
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
                                title="Preview Word / PPT / PDF"
                                aria-label={`Preview ${entry.name}`}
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
                              title="Open in SharePoint"
                              aria-label={`Open ${entry.name} in SharePoint`}
                              className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-slate-100 text-slate-500 hover:text-slate-900"
                            >
                              <ExternalLink size={14} />
                            </a>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDelete(entry)}
                              title="Delete"
                              aria-label={`Delete ${entry.name}`}
                              className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-rose-50 text-slate-400 hover:text-rose-600"
                            >
                              <Trash2 size={14} />
                            </button>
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
                        aria-label={`Preview ${entry.name}`}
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
        source={{ kind: 'sharepoint', projectId }}
      />

      <CreateMicrosoftFileDialog
        isOpen={showNewFile}
        onClose={() => setShowNewFile(false)}
        onSubmit={handleCreateFile}
        title="New SharePoint File"
        subtitle="Create a Word, Excel, PowerPoint, or text file directly in this SharePoint folder."
      />
    </div>
  );
}
