'use client';

import { useEffect, useState } from 'react';
import { ChevronRight, Folder, Loader2, Search, Check } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { CustomSelect } from '@/components/ui/CustomSelect';
import {
  discoveryApi,
  type SharePointDriveOption,
  type SharePointFolderNode,
  type SharePointSiteOption,
} from '@/lib/api/microsoft-workspace';

export interface SelectedSharePointFolder {
  siteId: string;
  siteName: string;
  driveId: string;
  driveName: string;
  itemId: string;
  folderPath: string;
}

interface SharePointFolderPickerDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (selection: SelectedSharePointFolder) => void;
}

export function SharePointFolderPickerDialog({
  isOpen,
  onClose,
  onSelect,
}: SharePointFolderPickerDialogProps) {
  const [siteQuery, setSiteQuery] = useState('');
  const [sites, setSites] = useState<SharePointSiteOption[]>([]);
  const [siteId, setSiteId] = useState('');
  const [drives, setDrives] = useState<SharePointDriveOption[]>([]);
  const [driveId, setDriveId] = useState('');
  const [breadcrumbs, setBreadcrumbs] = useState<Array<{ id: string; name: string; path: string }>>([]);
  const [folders, setFolders] = useState<SharePointFolderNode[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<SharePointFolderNode | null>(null);
  const [loadingSites, setLoadingSites] = useState(false);
  const [loadingDrives, setLoadingDrives] = useState(false);
  const [loadingFolders, setLoadingFolders] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const load = async () => {
      setLoadingSites(true);
      setError('');
      try {
        const list = await discoveryApi.listSites(siteQuery);
        if (cancelled) return;
        setSites(list);
        if (list.length > 0 && !siteId) {
          setSiteId(list[0].id);
        }
      } catch (err: any) {
        if (!cancelled) setError(err?.response?.data?.error || 'Failed to load SharePoint sites');
      } finally {
        if (!cancelled) setLoadingSites(false);
      }
    };
    const timer = setTimeout(load, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, siteQuery]);

  useEffect(() => {
    if (!isOpen || !siteId) return;
    let cancelled = false;
    const loadDrives = async () => {
      setLoadingDrives(true);
      setError('');
      setDrives([]);
      setDriveId('');
      setFolders([]);
      setBreadcrumbs([]);
      setSelectedFolder(null);
      try {
        const list = await discoveryApi.listSiteDrives(siteId);
        if (cancelled) return;
        setDrives(list);
        if (list.length > 0) setDriveId(list[0].id);
      } catch (err: any) {
        if (!cancelled) setError(err?.response?.data?.error || 'Failed to load document libraries');
      } finally {
        if (!cancelled) setLoadingDrives(false);
      }
    };
    void loadDrives();
    return () => {
      cancelled = true;
    };
  }, [isOpen, siteId]);

  const loadFolderChildren = async (targetDriveId: string, itemId?: string) => {
    setLoadingFolders(true);
    setError('');
    try {
      const list = await discoveryApi.browseFolders(targetDriveId, itemId);
      setFolders(list);
      setSelectedFolder(null);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Failed to browse folders');
    } finally {
      setLoadingFolders(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !driveId) return;
    setBreadcrumbs([]);
    void loadFolderChildren(driveId);
  }, [isOpen, driveId]);

  const handleOpenFolder = (folder: SharePointFolderNode) => {
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name, path: folder.folderPath }]);
    void loadFolderChildren(driveId, folder.id);
  };

  const handleBreadcrumb = (index: number) => {
    if (index < 0) {
      setBreadcrumbs([]);
      void loadFolderChildren(driveId);
      return;
    }
    const target = breadcrumbs[index];
    setBreadcrumbs((prev) => prev.slice(0, index + 1));
    void loadFolderChildren(driveId, target.id);
  };

  const currentSite = sites.find((s) => s.id === siteId);
  const currentDrive = drives.find((d) => d.id === driveId);
  const activeCrumb = breadcrumbs[breadcrumbs.length - 1];
  const candidate = selectedFolder || (activeCrumb ? { id: activeCrumb.id, folderPath: activeCrumb.path } : null);

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Select SharePoint project folder"
      subtitle="Choose the exact SharePoint folder locked to this project"
      icon={<Folder className="w-4 h-4 text-[#0f172a]" />}
      maxWidth="2xl"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="ent-form-group">
            <label className="ent-label">Search SharePoint site</label>
            <div className="relative">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={siteQuery}
                onChange={(e) => setSiteQuery(e.target.value)}
                placeholder="Type site name…"
                className="ent-input pl-8"
              />
            </div>
          </div>

          <div className="ent-form-group">
            <label className="ent-label">SharePoint site</label>
            <CustomSelect
              searchable
              ariaLabel="SharePoint site"
              value={siteId}
              onChange={setSiteId}
              disabled={loadingSites}
              options={sites.map((s) => ({ label: s.name, value: s.id }))}
            />
          </div>
        </div>

        <div className="ent-form-group">
          <label className="ent-label">Document library (drive)</label>
          <CustomSelect
            searchable={false}
            ariaLabel="Document library"
            value={driveId}
            onChange={setDriveId}
            disabled={loadingDrives || drives.length === 0}
            options={drives.map((d) => ({ label: d.name, value: d.id }))}
          />
        </div>

        {error && (
          <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700">
            {error}
          </p>
        )}

        {/* Breadcrumbs */}
        <div className="rounded-xl border border-slate-900/[0.08] bg-white overflow-hidden">
          <div className="px-3.5 py-2 border-b border-slate-900/[0.06] bg-slate-50/70 flex items-center gap-1 overflow-x-auto text-xs">
            <button
              type="button"
              onClick={() => handleBreadcrumb(-1)}
              className="font-semibold text-slate-700 hover:text-slate-900 whitespace-nowrap"
            >
              {currentDrive?.name || 'Library root'}
            </button>
            {breadcrumbs.map((crumb, idx) => (
              <span key={crumb.id} className="flex items-center gap-1 shrink-0">
                <ChevronRight size={12} className="text-slate-400" />
                <button
                  type="button"
                  onClick={() => handleBreadcrumb(idx)}
                  className="font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap"
                >
                  {crumb.name}
                </button>
              </span>
            ))}
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-slate-900/[0.05]">
            {loadingFolders ? (
              <div className="flex items-center justify-center py-10 text-slate-500 text-xs gap-2">
                <Loader2 size={15} className="animate-spin" /> Loading folders…
              </div>
            ) : folders.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No subfolders inside this location.
              </div>
            ) : (
              folders.map((folder) => {
                const isSelected = selectedFolder?.id === folder.id;
                return (
                  <div
                    key={folder.id}
                    className={`flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs transition-colors ${
                      isSelected ? 'bg-slate-100/90' : 'hover:bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedFolder(folder)}
                      onDoubleClick={() => handleOpenFolder(folder)}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                    >
                      <Folder size={15} className="text-amber-600 shrink-0" />
                      <span className="font-medium text-slate-900 truncate">{folder.name}</span>
                      <span className="text-[11px] text-slate-400 shrink-0">({folder.childCount})</span>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSelectedFolder(folder)}
                        className={`btn-secondary !py-1 !px-2.5 text-[11px] ${
                          isSelected ? 'border-slate-900 text-slate-900' : ''
                        }`}
                      >
                        {isSelected ? <Check size={12} /> : 'Select'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenFolder(folder)}
                        className="btn-secondary !py-1 !px-2.5 text-[11px]"
                      >
                        Open
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-900/[0.06]">
          <p className="text-xs text-slate-600 truncate max-w-sm">
            {candidate ? (
              <>
                Selected: <strong className="text-slate-900 font-mono">{candidate.folderPath}</strong>
              </>
            ) : (
              'Select a subfolder (drive root cannot be linked directly)'
            )}
          </p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              disabled={!candidate || !driveId}
              onClick={() => {
                if (!candidate || !driveId) return;
                onSelect({
                  siteId,
                  siteName: currentSite?.name || '',
                  driveId,
                  driveName: currentDrive?.name || '',
                  itemId: candidate.id,
                  folderPath: candidate.folderPath,
                });
                onClose();
              }}
              className="btn-primary"
            >
              Use this folder
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
