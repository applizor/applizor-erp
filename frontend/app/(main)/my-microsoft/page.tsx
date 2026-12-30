'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CalendarDays,
  ChevronRight,
  Cloud,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  Lock,
  Loader2,
  Mail,
  MessageSquare,
  MessagesSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  Unplug,
  UploadCloud,
  Video,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { MicrosoftLogo } from '@/components/ui/MicrosoftLogo';
import {
  MicrosoftFilePreviewDialog,
  type PreviewTargetFile,
} from '@/components/files/MicrosoftFilePreviewDialog';
import {
  CreateMicrosoftFileDialog,
  type CreateFilePayload,
} from '@/components/files/CreateMicrosoftFileDialog';
import {
  myMicrosoftApi,
  type AssignedSharePointProject,
  type MyMicrosoftStatus,
  type SharePointItemEntry,
} from '@/lib/api/microsoft-workspace';
import { useToast } from '@/hooks/useToast';
import { formatDate, formatDateTime } from '@/lib/format';

type TabId = 'drive' | 'outlook' | 'teams';

export default function MyMicrosoftPage() {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<TabId>('drive');
  const [statusLoading, setStatusLoading] = useState(true);
  const [status, setStatus] = useState<MyMicrosoftStatus | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  // OneDrive state
  const [driveLoading, setDriveLoading] = useState(false);
  const [folderId, setFolderId] = useState<string | undefined>(undefined);
  const [breadcrumbs, setBreadcrumbs] = useState<Array<{ id: string; name: string }>>([]);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [driveItems, setDriveItems] = useState<SharePointItemEntry[]>([]);
  const [driveNeedsConnect, setDriveNeedsConnect] = useState(false);
  const [driveNeedsReconsent, setDriveNeedsReconsent] = useState(false);
  const [driveFolderLockNotFound, setDriveFolderLockNotFound] = useState(false);
  const [assignedProjects, setAssignedProjects] = useState<AssignedSharePointProject[]>([]);
  const [personalFolderInput, setPersonalFolderInput] = useState('');
  const [savingFolderLock, setSavingFolderLock] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [showNewFile, setShowNewFile] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [previewTarget, setPreviewTarget] = useState<PreviewTargetFile | null>(null);

  // Outlook state
  const [outlookLoading, setOutlookLoading] = useState(false);
  const [outlookNeedsConnect, setOutlookNeedsConnect] = useState(false);
  const [outlookNeedsReconsent, setOutlookNeedsReconsent] = useState(false);
  const [events, setEvents] = useState<any[]>([]);
  const [syncingTasks, setSyncingTasks] = useState(false);
  const [taskSyncSummary, setTaskSyncSummary] = useState('');
  const [inboxAvailable, setInboxAvailable] = useState(false);
  const [inboxNeedsReconsent, setInboxNeedsReconsent] = useState(false);
  const [messages, setMessages] = useState<any[]>([]);
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);

  // Teams state
  const [teamsLoading, setTeamsLoading] = useState(false);
  const [teamsNeedsConnect, setTeamsNeedsConnect] = useState(false);
  const [teamsNeedsReconsent, setTeamsNeedsReconsent] = useState(false);
  const [teams, setTeams] = useState<any[]>([]);
  const [chats, setChats] = useState<any[]>([]);
  const [canReadChats, setCanReadChats] = useState(false);
  const [selectedChannelKey, setSelectedChannelKey] = useState('');
  const [channelMessages, setChannelMessages] = useState<any[]>([]);
  const [loadingChannelMsgs, setLoadingChannelMsgs] = useState(false);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const s = await myMicrosoftApi.getStatus();
      setStatus(s);
      setPersonalFolderInput(s.personalFolderPath || '');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to load Microsoft 365 status');
    } finally {
      setStatusLoading(false);
    }
  }, [toast]);

  const loadDrive = useCallback(async (targetFolderId?: string) => {
    setDriveLoading(true);
    try {
      const res = await myMicrosoftApi.getDriveItems(targetFolderId);
      setDriveNeedsConnect(Boolean(res.requiresPersonalConnect));
      setDriveNeedsReconsent(Boolean(res.needsReconsent));
      setDriveFolderLockNotFound(Boolean(res.folderLockNotFound));
      setBreadcrumbs(res.breadcrumbs || []);
      setCurrentFolderId(res.currentFolderId);
      setDriveItems(res.items || []);
      setAssignedProjects(res.assignedProjects || []);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to load OneDrive');
    } finally {
      setDriveLoading(false);
    }
  }, [toast]);

  const loadOutlook = useCallback(async () => {
    setOutlookLoading(true);
    try {
      const [evRes, msgRes] = await Promise.all([
        myMicrosoftApi.getOutlookEvents(),
        myMicrosoftApi.getOutlookMessages(),
      ]);
      setOutlookNeedsConnect(Boolean(evRes.requiresPersonalConnect));
      setOutlookNeedsReconsent(Boolean(evRes.needsReconsent));
      setEvents(evRes.events || []);
      setInboxAvailable(Boolean(msgRes.available));
      setInboxNeedsReconsent(Boolean(msgRes.needsReconsent));
      setMessages(msgRes.messages || []);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to load Outlook workspace');
    } finally {
      setOutlookLoading(false);
    }
  }, [toast]);

  const loadTeams = useCallback(async () => {
    setTeamsLoading(true);
    try {
      const res = await myMicrosoftApi.getTeams();
      setTeamsNeedsConnect(Boolean(res.requiresPersonalConnect));
      setTeamsNeedsReconsent(Boolean(res.needsReconsent));
      setTeams(res.teams || []);
      setChats(res.chats || []);
      setCanReadChats(Boolean(res.canReadChats));
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to load Microsoft Teams');
    } finally {
      setTeamsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    const msError = params.get('ms_error');
    if (connected === '1') {
      toast.success('Personal Microsoft 365 connected');
      window.history.replaceState({}, '', window.location.pathname);
    } else if (msError) {
      toast.error(msError);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [toast]);

  useEffect(() => {
    if (!status) return;
    if (activeTab === 'drive') void loadDrive(folderId);
    else if (activeTab === 'outlook' && status.connected) void loadOutlook();
    else if (activeTab === 'teams' && status.connected) void loadTeams();
  }, [status, activeTab, folderId, loadDrive, loadOutlook, loadTeams]);

  const handleConnect = async (reconsent = false) => {
    setConnecting(true);
    try {
      const res = await myMicrosoftApi.getConnectUrl(reconsent, '/my-microsoft');
      if (res.authUrl) window.location.href = res.authUrl;
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to initiate Microsoft connect');
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    try {
      await myMicrosoftApi.disconnect();
      toast.success('Personal Microsoft 365 connection removed');
      setFolderId(undefined);
      setDriveItems([]);
      setEvents([]);
      setMessages([]);
      setTeams([]);
      setChats([]);
      await loadStatus();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to disconnect Microsoft 365');
    } finally {
      setDisconnecting(false);
    }
  };

  const handleSavePersonalFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingFolderLock(true);
    try {
      await myMicrosoftApi.updatePreferences({ personalFolderPath: personalFolderInput.trim() });
      toast.success('Personal OneDrive folder filter updated');
      setFolderId(undefined);
      await loadStatus();
      await loadDrive(undefined);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to save folder filter');
    } finally {
      setSavingFolderLock(false);
    }
  };

  const handleClearPersonalFolder = async () => {
    setSavingFolderLock(true);
    try {
      await myMicrosoftApi.updatePreferences({ personalFolderPath: '' });
      setPersonalFolderInput('');
      setDriveFolderLockNotFound(false);
      setFolderId(undefined);
      toast.success('OneDrive folder lock cleared — showing your root OneDrive');
      await loadStatus();
      await loadDrive(undefined);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to clear folder lock');
    } finally {
      setSavingFolderLock(false);
    }
  };

  const handleUploadDrive = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      await myMicrosoftApi.uploadDriveFile(file, currentFolderId || undefined);
      toast.success(`Uploaded ${file.name} to OneDrive`);
      await loadDrive(folderId);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'OneDrive upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleCreateDriveFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      await myMicrosoftApi.createDriveFolder(newFolderName.trim(), currentFolderId || undefined);
      toast.success('Folder created in OneDrive');
      setNewFolderName('');
      setShowNewFolder(false);
      await loadDrive(folderId);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to create folder');
    }
  };

  const handleCreateDriveFile = async (payload: CreateFilePayload) => {
    const created = await myMicrosoftApi.createDriveFile({
      name: payload.name,
      fileType: payload.fileType,
      content: payload.content,
      folderId: currentFolderId || undefined,
    });
    toast.success(`Created ${created?.name || payload.name} in OneDrive`);
    await loadDrive(folderId);
    if (payload.openAfterCreate && created?.webUrl) {
      window.open(created.webUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleDownloadDrive = async (entry: SharePointItemEntry) => {
    try {
      const blob = await myMicrosoftApi.downloadDriveItemBlob(entry.itemId, false);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to download OneDrive file');
    }
  };

  const handleSyncTasks = async () => {
    setSyncingTasks(true);
    try {
      const res = await myMicrosoftApi.syncMyTasks();
      const summary = `${res.synced} created · ${res.updated} updated · ${res.failed} failed`;
      setTaskSyncSummary(summary);
      toast.success(`Assigned tasks synced: ${summary}`);
      await loadOutlook();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to sync tasks to Outlook');
    } finally {
      setSyncingTasks(false);
    }
  };

  const handleSendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingEmail(true);
    try {
      await myMicrosoftApi.sendMyEmail({
        to: composeTo.trim(),
        subject: composeSubject.trim(),
        bodyHtml: composeBody.replace(/\n/g, '<br/>'),
      });
      toast.success('Email sent from your Outlook account');
      setComposeOpen(false);
      setComposeTo('');
      setComposeSubject('');
      setComposeBody('');
      await loadOutlook();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to send email');
    } finally {
      setSendingEmail(false);
    }
  };

  const handleOpenChannel = async (teamId: string, channelId: string) => {
    const key = `${teamId}:${channelId}`;
    setSelectedChannelKey(key);
    setLoadingChannelMsgs(true);
    try {
      const msgs = await myMicrosoftApi.getChannelMessages(teamId, channelId);
      setChannelMessages(msgs);
    } catch {
      setChannelMessages([]);
    } finally {
      setLoadingChannelMsgs(false);
    }
  };

  if (statusLoading) {
    return (
      <div className="p-12 flex justify-center">
        <LoadingSpinner />
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-12">
      <PageHeader
        title="My Microsoft 365"
        subtitle="Your personal OneDrive folders, Outlook calendar & inbox, Teams, and assigned project SharePoint spaces"
        icon={Cloud}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`ent-badge ${
                status?.mode === 'delegated'
                  ? 'ent-badge-success'
                  : status?.mode === 'app_only'
                  ? 'ent-badge-info'
                  : 'ent-badge-neutral'
              }`}
            >
              {status?.mode === 'delegated'
                ? 'Personal M365 connected'
                : status?.mode === 'app_only'
                ? 'Auto-detected by ERP email'
                : 'Not connected'}
            </span>
            {status?.mode !== 'delegated' ? (
              <button
                type="button"
                onClick={() => handleConnect(false)}
                disabled={connecting}
                className="btn-primary gap-1.5 whitespace-nowrap"
              >
                {connecting ? <Loader2 size={13} className="animate-spin" /> : <MicrosoftLogo className="w-3.5 h-3.5" />}
                {status?.mode === 'app_only' ? 'Connect full personal M365' : 'Connect Microsoft 365'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => handleConnect(true)}
                  disabled={connecting}
                  className="btn-secondary !py-1.5 !px-3 text-xs gap-1.5 whitespace-nowrap"
                >
                  {connecting ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                  Update permissions
                </button>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  disabled={disconnecting}
                  className="btn-secondary !py-1.5 !px-3 text-xs gap-1.5 whitespace-nowrap text-rose-600 hover:text-rose-700"
                >
                  {disconnecting ? <Loader2 size={13} className="animate-spin" /> : <Unplug size={13} />}
                  Disconnect
                </button>
              </>
            )}
          </div>
        }
      />

      {status && !status.connected && (
        <div className="ent-card p-6 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-slate-900">Connect your Microsoft 365 account</h3>
              <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
                Sign in with your matching ERP work email (<strong className="font-mono text-slate-900">{status.microsoftEmail}</strong>) to sync your own OneDrive, Outlook Calendar &amp; Mail, Microsoft Teams, and SharePoint project access.
              </p>
            </div>
            <button type="button" onClick={() => handleConnect(false)} disabled={connecting} className="btn-primary gap-2 shrink-0">
              <MicrosoftLogo className="w-4 h-4" />
              Connect now
            </button>
          </div>
          <p className="text-[11.5px] text-amber-800 bg-amber-50/70 border border-amber-200/70 rounded-xl px-3.5 py-2 leading-relaxed">
            <strong>Seeing &ldquo;Need admin approval&rdquo;?</strong> Ask a Microsoft 365 / ERP Admin to click <strong>Grant Org Admin Consent</strong> once inside <em>Settings → Integrations → Microsoft 365</em> so all employees can connect without admin prompts.
          </p>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full bg-white border border-slate-900/[0.08] p-1">
          {[
            { id: 'drive' as TabId, label: 'OneDrive & SharePoint', icon: Folder },
            { id: 'outlook' as TabId, label: 'Outlook Calendar & Mail', icon: CalendarDays },
            { id: 'teams' as TabId, label: 'Microsoft Teams', icon: MessagesSquare },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
                activeTab === tab.id ? 'bg-[#111827] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <tab.icon size={13} />
              {tab.label}
            </button>
          ))}
        </div>

        {status?.microsoftEmail && (
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <ShieldCheck size={13} className="text-emerald-600" />
            Isolated to <span className="font-mono text-slate-800">{status.microsoftEmail}</span>
          </p>
        )}
      </div>

      {/* TAB 1: OneDrive & Assigned Project SharePoint */}
      {activeTab === 'drive' && (
        <div className="space-y-5">
          {assignedProjects.length > 0 && (
            <div className="ent-card p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">Your Project SharePoint Folders</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {assignedProjects.map((proj) => (
                  <Link
                    key={proj.projectId}
                    href={`/projects/${proj.projectId}/files`}
                    className="rounded-xl border border-slate-900/[0.08] bg-white/80 hover:bg-white p-3.5 flex items-start justify-between gap-2 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{proj.projectName}</p>
                      <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">{proj.rootFolderPath}</p>
                    </div>
                    <ExternalLink size={13} className="text-slate-400 shrink-0 mt-0.5" />
                  </Link>
                ))}
              </div>
            </div>
          )}

          {status?.connected && (
            driveNeedsConnect || driveNeedsReconsent ? (
              <div className="ent-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-slate-900">
                    {driveNeedsReconsent
                      ? 'Update Microsoft 365 permissions for Personal OneDrive'
                      : 'Connect your Microsoft 365 account for Personal OneDrive'}
                  </h3>
                  <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
                    {driveNeedsReconsent ? (
                      <>
                        Your stored Microsoft 365 session for <strong className="font-mono text-slate-900">{status.microsoftEmail}</strong> needs fresh OneDrive file permissions. Reconnect once to grant full file access.
                      </>
                    ) : (
                      <>
                        Your company app currently only uses email-sending permissions. Sign in once with <strong className="font-mono text-slate-900">{status.microsoftEmail}</strong> to browse, create, and upload files inside your own OneDrive.
                      </>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleConnect(driveNeedsReconsent)}
                  disabled={connecting}
                  className="btn-primary gap-1.5 shrink-0"
                >
                  <MicrosoftLogo className="w-4 h-4" />
                  {driveNeedsReconsent ? 'Update M365 Permissions' : 'Connect personal M365'}
                </button>
              </div>
            ) : (
            <>
              {status.mode === 'delegated' && (
                <form
                  onSubmit={handleSavePersonalFolder}
                  autoComplete="off"
                  className="ent-card p-4 flex flex-wrap items-end justify-between gap-3"
                >
                  <div className="ent-form-group flex-1 min-w-[240px]">
                    <label htmlFor="onedrive-folder-lock" className="ent-label flex items-center gap-1.5">
                      <Lock size={12} className="text-slate-500" />
                      Optional Personal OneDrive Folder Lock
                    </label>
                    <input
                      id="onedrive-folder-lock"
                      name="onedrive_folder_lock"
                      type="text"
                      autoComplete="off"
                      data-lpignore="true"
                      data-1p-ignore="true"
                      value={personalFolderInput}
                      onChange={(e) => setPersonalFolderInput(e.target.value)}
                      placeholder="e.g. Work/Applizor (leave blank for root OneDrive)"
                      className="ent-input font-mono text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="submit" disabled={savingFolderLock} className="btn-secondary gap-1.5 whitespace-nowrap">
                      {savingFolderLock && <Loader2 size={13} className="animate-spin" />}
                      Apply folder lock
                    </button>
                    {(Boolean(personalFolderInput.trim()) || Boolean(status.personalFolderPath)) && (
                      <button
                        type="button"
                        onClick={handleClearPersonalFolder}
                        disabled={savingFolderLock}
                        className="btn-secondary gap-1.5 whitespace-nowrap text-slate-600"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </form>
              )}

              {driveFolderLockNotFound ? (
                <div className="ent-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-amber-200/80 bg-amber-50/40">
                  <div className="flex items-start gap-3">
                    <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-slate-900">
                        Locked OneDrive folder &ldquo;{status.personalFolderPath || personalFolderInput}&rdquo; was not found
                      </h3>
                      <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
                        That folder path doesn&apos;t exist in your OneDrive root (or was saved accidentally by browser autofill). Clear the lock to load your full root OneDrive, or enter an existing folder path above.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleClearPersonalFolder}
                    disabled={savingFolderLock}
                    className="btn-primary !py-1.5 !px-3.5 text-xs gap-1.5 shrink-0"
                  >
                    {savingFolderLock && <Loader2 size={13} className="animate-spin" />}
                    Clear folder lock
                  </button>
                </div>
              ) : (
              <>

              <div className="ent-card p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 text-xs overflow-x-auto">
                  <span className="text-slate-400">OneDrive:</span>
                  {breadcrumbs.map((c, idx) => (
                    <span key={c.id || idx} className="inline-flex items-center gap-1 shrink-0">
                      {idx > 0 && <ChevronRight size={12} className="text-slate-400" />}
                      <button
                        type="button"
                        onClick={() => setFolderId(idx === 0 ? undefined : c.id)}
                        className="font-semibold text-slate-800 hover:text-slate-900"
                      >
                        {c.name}
                      </button>
                    </span>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewFolder((v) => !v)}
                    className="btn-secondary !py-1.5 !px-3 text-xs gap-1.5"
                  >
                    <FolderPlus size={13} />
                    New folder
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewFile(true)}
                    className="btn-secondary !py-1.5 !px-3 text-xs gap-1.5"
                  >
                    <FilePlus2 size={13} />
                    New file
                  </button>
                  <label className="btn-primary !py-1.5 !px-3 text-xs gap-1.5 cursor-pointer">
                    {uploading ? <Loader2 size={13} className="animate-spin" /> : <UploadCloud size={13} />}
                    Upload file
                    <input type="file" className="hidden" onChange={handleUploadDrive} disabled={uploading} />
                  </label>
                </div>
              </div>

              {showNewFolder && (
                <form onSubmit={handleCreateDriveFolder} className="ent-card p-3.5 flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="New folder name…"
                    className="ent-input flex-1 min-w-[200px]"
                    required
                  />
                  <button type="submit" className="btn-primary !py-1.5 !px-3 text-xs">Create</button>
                  <button type="button" onClick={() => setShowNewFolder(false)} className="btn-secondary !py-1.5 !px-3 text-xs">Cancel</button>
                </form>
              )}

              <div className="ent-card overflow-hidden">
                {driveLoading ? (
                  <div className="p-10 flex justify-center"><LoadingSpinner /></div>
                ) : driveItems.length === 0 ? (
                  <div className="p-10 text-center text-xs text-slate-500">No files in this folder.</div>
                ) : (
                  <div className="overflow-x-auto">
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
                        {driveItems.map((entry) => (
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
                                className="flex items-center gap-2.5 text-left hover:text-slate-900"
                              >
                                {entry.isFolder ? (
                                  <Folder size={15} className="text-amber-600 shrink-0" />
                                ) : (
                                  <FileText size={15} className="text-sky-600 shrink-0" />
                                )}
                                <span className="text-[13px] font-medium text-slate-900">{entry.name}</span>
                              </button>
                            </td>
                            <td className="text-xs font-mono text-slate-500 tabular-nums">
                              {entry.isFolder || entry.size == null ? '—' : `${(entry.size / 1024).toFixed(1)} KB`}
                            </td>
                            <td className="text-xs text-slate-500">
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
                                      aria-label={`Preview ${entry.name}`}
                                      className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-slate-100 text-slate-600"
                                    >
                                      <Eye size={14} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDownloadDrive(entry)}
                                      aria-label={`Download ${entry.name}`}
                                      className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-slate-100 text-slate-600"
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
                                    aria-label={`Open ${entry.name} online`}
                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center hover:bg-slate-100 text-slate-600"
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
                )}
              </div>
              </>
              )}
            </>
            )
          )}
        </div>
      )}

      {/* TAB 2: Outlook Calendar & Inbox */}
      {activeTab === 'outlook' && status?.connected && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="ent-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <CalendarDays size={15} className="text-sky-700" />
                My Outlook Calendar
              </h3>
              {!outlookNeedsConnect && !outlookNeedsReconsent && (
                <button
                  type="button"
                  onClick={handleSyncTasks}
                  disabled={syncingTasks}
                  className="btn-primary !py-1.5 !px-3 text-xs gap-1.5"
                >
                  <RefreshCw size={12} className={syncingTasks ? 'animate-spin' : ''} />
                  Sync my assigned tasks
                </button>
              )}
            </div>
            {taskSyncSummary && (
              <p className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                Synced to your calendar: {taskSyncSummary}
              </p>
            )}
            {outlookLoading ? (
              <LoadingSpinner />
            ) : outlookNeedsConnect || outlookNeedsReconsent ? (
              <div className="rounded-xl border border-slate-900/[0.08] bg-slate-50/70 p-5 text-center space-y-3">
                <Lock size={20} className="mx-auto text-slate-400" />
                <p className="text-xs font-semibold text-slate-800">
                  {outlookNeedsReconsent
                    ? 'Calendar Permission Update Required'
                    : 'Connect Personal M365 for Outlook Calendar'}
                </p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {outlookNeedsReconsent
                    ? `Your Microsoft 365 login (${status.microsoftEmail}) needs fresh Outlook Calendar consent. Reconnect once to grant access.`
                    : <>Calendar read/write access requires connecting your personal <span className="font-mono">{status.microsoftEmail}</span> Microsoft 365 session.</>}
                </p>
                <button
                  type="button"
                  onClick={() => handleConnect(outlookNeedsReconsent)}
                  disabled={connecting}
                  className="btn-primary !py-1.5 !px-3.5 text-xs gap-1.5"
                >
                  <MicrosoftLogo className="w-3.5 h-3.5" />
                  {outlookNeedsReconsent ? 'Update M365 Permissions' : 'Connect personal M365'}
                </button>
              </div>
            ) : events.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No calendar events in the next 30 days.</p>
            ) : (
              <ul className="divide-y divide-slate-900/[0.06]">
                {events.map((ev) => (
                  <li key={ev.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{ev.subject}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {ev.start?.dateTime ? formatDateTime(ev.start.dateTime) : ''}
                        {ev.location ? ` · ${ev.location}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {ev.joinUrl && (
                        <a
                          href={ev.joinUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-primary !py-1 !px-2.5 text-[11px] gap-1"
                        >
                          <Video size={11} /> Join Teams
                        </a>
                      )}
                      {ev.webLink && (
                        <a
                          href={ev.webLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${ev.subject} in Outlook`}
                          className="btn-secondary !py-1 !px-2 text-[11px]"
                        >
                          <ExternalLink size={11} />
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="ent-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Mail size={15} className="text-violet-700" />
                My Outlook Inbox
              </h3>
              {inboxAvailable && (
                <button
                  type="button"
                  onClick={() => setComposeOpen((v) => !v)}
                  className="btn-secondary !py-1.5 !px-3 text-xs gap-1.5"
                >
                  <Send size={12} /> Compose
                </button>
              )}
            </div>

            {!inboxAvailable ? (
              <div className="rounded-xl border border-slate-900/[0.08] bg-slate-50/70 p-5 text-center space-y-3">
                <Lock size={20} className="mx-auto text-slate-400" />
                <p className="text-xs font-semibold text-slate-800">
                  {inboxNeedsReconsent ? 'Mail Permission Update Required' : 'Protected by Personal Privacy Mode'}
                </p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {inboxNeedsReconsent
                    ? `Your current Microsoft 365 login (${status.microsoftEmail}) doesn't yet include Mail.Read permission. Reconnect once to accept updated permissions.`
                    : 'Your private Outlook Inbox is never scanned by company App-Only tokens. Connect your own Microsoft 365 login to read and send emails directly.'}
                </p>
                <button
                  type="button"
                  onClick={() => handleConnect(inboxNeedsReconsent)}
                  disabled={connecting}
                  className="btn-primary !py-1.5 !px-3.5 text-xs gap-1.5"
                >
                  <MicrosoftLogo className="w-3.5 h-3.5" />
                  {inboxNeedsReconsent ? 'Update M365 Permissions' : 'Connect personal Microsoft 365'}
                </button>
              </div>
            ) : (
              <>
                {composeOpen && (
                  <form onSubmit={handleSendEmail} className="p-3.5 rounded-xl border border-slate-900/[0.08] bg-slate-50/70 space-y-2.5">
                    <input
                      type="text"
                      value={composeTo}
                      onChange={(e) => setComposeTo(e.target.value)}
                      placeholder="To (comma-separated emails)…"
                      className="ent-input text-xs"
                      required
                    />
                    <input
                      type="text"
                      value={composeSubject}
                      onChange={(e) => setComposeSubject(e.target.value)}
                      placeholder="Subject…"
                      className="ent-input text-xs"
                      required
                    />
                    <textarea
                      value={composeBody}
                      onChange={(e) => setComposeBody(e.target.value)}
                      placeholder="Write message…"
                      className="ent-textarea text-xs h-24"
                      required
                    />
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setComposeOpen(false)} className="btn-secondary !py-1 !px-3 text-xs">Cancel</button>
                      <button type="submit" disabled={sendingEmail} className="btn-primary !py-1 !px-3 text-xs gap-1">
                        {sendingEmail ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Send via Outlook
                      </button>
                    </div>
                  </form>
                )}

                {outlookLoading ? (
                  <LoadingSpinner />
                ) : messages.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6 text-center">No recent emails found.</p>
                ) : (
                  <ul className="divide-y divide-slate-900/[0.06]">
                    {messages.map((msg) => (
                      <li key={msg.id} className="py-3 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-semibold text-slate-900 line-clamp-1">
                            {!msg.isRead && <span className="inline-block w-1.5 h-1.5 rounded-full bg-sky-600 mr-1.5 align-middle" />}
                            {msg.subject}
                          </p>
                          {msg.webLink && (
                            <a href={msg.webLink} target="_blank" rel="noopener noreferrer" className="text-slate-400 hover:text-slate-700 shrink-0">
                              <ExternalLink size={12} />
                            </a>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {msg.fromName || msg.fromEmail} · {msg.receivedDateTime ? formatDateTime(msg.receivedDateTime) : ''}
                        </p>
                        {msg.bodyPreview && (
                          <p className="text-xs text-slate-600 line-clamp-2">{msg.bodyPreview}</p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Microsoft Teams */}
      {activeTab === 'teams' && status?.connected && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 ent-card p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <MessagesSquare size={15} className="text-indigo-700" />
              Your Joined Teams &amp; Channels
            </h3>
            {teamsLoading ? (
              <LoadingSpinner />
            ) : teamsNeedsConnect || teamsNeedsReconsent ? (
              <div className="rounded-xl border border-slate-900/[0.08] bg-slate-50/70 p-6 text-center space-y-3">
                <Lock size={20} className="mx-auto text-slate-400" />
                <p className="text-xs font-semibold text-slate-800">
                  {teamsNeedsReconsent
                    ? 'Teams Permission Update Required'
                    : 'Connect Personal Microsoft 365 for Teams'}
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                  {teamsNeedsReconsent
                    ? <>Your Microsoft 365 login (<span className="font-mono text-slate-700">{status.microsoftEmail}</span>) needs fresh Teams permissions. Reconnect once to grant read access.</>
                    : <>Company app-only auto-detection doesn&apos;t include Teams read roles. Sign in once with your <span className="font-mono text-slate-700">{status.microsoftEmail}</span> account to access your Joined Teams, Channels, and Chats.</>}
                </p>
                <button
                  type="button"
                  onClick={() => handleConnect(teamsNeedsReconsent)}
                  disabled={connecting}
                  className="btn-primary !py-1.5 !px-3.5 text-xs gap-1.5"
                >
                  <MicrosoftLogo className="w-3.5 h-3.5" />
                  {teamsNeedsReconsent ? 'Update M365 Permissions' : 'Connect personal M365'}
                </button>
              </div>
            ) : teams.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No joined Teams found for your account.</p>
            ) : (
              <div className="space-y-3">
                {teams.map((team) => (
                  <div key={team.id} className="rounded-xl border border-slate-900/[0.08] p-3.5 space-y-2.5 bg-white/80">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900">{team.name}</p>
                        {team.description && <p className="text-[11px] text-slate-500 line-clamp-1">{team.description}</p>}
                      </div>
                      {team.webUrl && (
                        <a href={team.webUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary !py-1 !px-2.5 text-[11px] gap-1">
                          <ExternalLink size={11} /> Open
                        </a>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {team.channels.map((ch: any) => {
                        const isSelected = selectedChannelKey === `${team.id}:${ch.id}`;
                        return (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() => handleOpenChannel(team.id, ch.id)}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                              isSelected
                                ? 'bg-[#111827] text-white border-[#111827]'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            # {ch.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {selectedChannelKey && (
              <div className="border-t border-slate-900/[0.06] pt-4 space-y-2.5">
                <h4 className="text-xs font-semibold text-slate-900">Recent channel posts</h4>
                {loadingChannelMsgs ? (
                  <LoadingSpinner size="sm" />
                ) : channelMessages.length === 0 ? (
                  <p className="text-xs text-slate-500">No recent posts or channel read consent required.</p>
                ) : (
                  <ul className="space-y-2">
                    {channelMessages.map((m) => (
                      <li key={m.id} className="rounded-xl bg-slate-50 p-3 text-xs space-y-1">
                        <div className="flex justify-between gap-2">
                          <strong className="text-slate-900">{m.from}</strong>
                          <span className="text-[11px] text-slate-400">{m.createdDateTime ? formatDateTime(m.createdDateTime) : ''}</span>
                        </div>
                        <p className="text-slate-600">{m.summary}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="ent-card p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <MessageSquare size={15} className="text-emerald-700" />
              Direct &amp; Group Chats
            </h3>
            {!canReadChats ? (
              <div className="rounded-xl border border-slate-900/[0.08] bg-slate-50/70 p-4 text-center space-y-2.5">
                <Lock size={18} className="mx-auto text-slate-400" />
                <p className="text-xs font-semibold text-slate-800">Personal Connect Required</p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Private 1:1 Teams chats stay strictly private and require connecting your personal Microsoft account.
                </p>
                <button type="button" onClick={() => handleConnect(teamsNeedsReconsent)} className="btn-primary !py-1.5 !px-3 text-xs gap-1.5">
                  <MicrosoftLogo className="w-3.5 h-3.5" />
                  Connect personal M365
                </button>
              </div>
            ) : chats.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No recent chats.</p>
            ) : (
              <ul className="divide-y divide-slate-900/[0.06]">
                {chats.map((chat) => (
                  <li key={chat.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{chat.topic}</p>
                      <p className="text-[11px] text-slate-500 capitalize">{chat.chatType}</p>
                    </div>
                    {chat.webUrl && (
                      <a href={chat.webUrl} target="_blank" rel="noopener noreferrer" className="text-slate-400 hover:text-slate-800 shrink-0">
                        <ExternalLink size={13} />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <MicrosoftFilePreviewDialog
        isOpen={Boolean(previewTarget)}
        onClose={() => setPreviewTarget(null)}
        file={previewTarget}
        source={{ kind: 'onedrive' }}
      />

      <CreateMicrosoftFileDialog
        isOpen={showNewFile}
        onClose={() => setShowNewFile(false)}
        onSubmit={handleCreateDriveFile}
        title="New OneDrive File"
        subtitle="Create a Word, Excel, PowerPoint, or text file directly in this folder."
      />
    </div>
  );
}
