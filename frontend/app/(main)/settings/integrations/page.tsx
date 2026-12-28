'use client';

import { useCallback, useEffect, useState } from 'react';
import PageHeader from '@/components/ui/PageHeader';
import { PermissionGuard } from '@/components/PermissionGuard';
import { DirectoryImportDialog } from '@/components/settings/DirectoryImportDialog';
import { SlackAppCredentialsCard } from '@/components/settings/SlackAppCredentialsCard';
import { MicrosoftLogo } from '@/components/ui/MicrosoftLogo';
import { Skeleton } from '@/components/ui/Skeleton';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { getBaseUrl } from '@/lib/utils/url';
import { copyToClipboard } from '@/lib/utils/clipboard';
import {
  AlertTriangle,
  CalendarDays,
  Copy,
  FolderOpen,
  Hash,
  Loader2,
  MessagesSquare,
  Plug,
  RefreshCw,
  Unplug,
  Users,
} from 'lucide-react';
import { formatDateTime } from '@/lib/format';

// ── Contract types (frozen by the integration design spec) ──────────────────
// GET    /api/settings/integrations               → { microsoft: { connected, scopes, connectedAt? }, slack: { connected, teamName?, scopes?, installedAt? } }
// GET    /api/settings/integrations/microsoft/connect → { authUrl }
// DELETE /api/settings/integrations/microsoft      → disconnect
// GET    /api/settings/integrations/slack/connect  → { authUrl }
// DELETE /api/settings/integrations/slack          → disconnect

interface MicrosoftIntegration {
  connected: boolean;
  scopes: string[];
  connectedAt?: string;
}

interface SlackIntegration {
  connected: boolean;
  teamName?: string;
  scopes?: string[];
  installedAt?: string;
}

interface IntegrationsResponse {
  microsoft?: MicrosoftIntegration;
  slack?: SlackIntegration;
}

const NOT_CONNECTED: MicrosoftIntegration = { connected: false, scopes: [] };
const SLACK_NOT_CONNECTED: SlackIntegration = { connected: false };

// Graph scope → capability label. Unknown scopes fall back to their raw name
// so a scope the backend adds later is never silently hidden.
const SCOPE_LABELS: Record<string, string> = {
  'ChannelMessage.Send': 'Teams',
  'ChannelMessage.Read.All': 'Teams',
  'Chat.ReadWrite': 'Teams',
  'Calendars.ReadWrite': 'Calendar',
  'Files.ReadWrite.All': 'Files',
  'Sites.ReadWrite.All': 'Files',
  'User.Read.All': 'Directory',
  'Directory.Read.All': 'Directory',
  'Mail.Send': 'Mail',
  offline_access: 'Offline access',
};

// Slack bot scopes (backend SLACK_BOT_SCOPES) → capability label; unknown
// scopes fall back to their raw name so newly added scopes stay visible.
const SLACK_SCOPE_LABELS: Record<string, string> = {
  'chat:write': 'Post messages',
  'channels:read': 'Read channels',
  'channels:history': 'Channel history',
  'files:write': 'Upload files',
  'users:read': 'User lookup',
};

interface ScopeGroup {
  label: string;
  scopes: string[];
}

function groupScopes(scopes: string[], labels: Record<string, string> = SCOPE_LABELS): ScopeGroup[] {
  const grouped = new Map<string, string[]>();
  for (const scope of scopes) {
    const label = labels[scope] || scope;
    grouped.set(label, [...(grouped.get(label) || []), scope]);
  }
  return Array.from(grouped, ([label, raw]) => ({ label, scopes: raw }));
}

function errorMessage(err: any, fallback: string): string {
  return err?.response?.data?.error || fallback;
}

const CAPABILITIES = [
  { icon: MessagesSquare, label: 'Teams', desc: 'Task notifications and channel replies' },
  { icon: CalendarDays, label: 'Outlook Calendar', desc: 'Task due dates and milestones' },
  { icon: FolderOpen, label: 'OneDrive / SharePoint', desc: 'Project documents and attachments' },
  { icon: Users, label: 'Directory', desc: 'Import Microsoft 365 users as employees' },
];

export default function IntegrationsSettingsPage() {
  const toast = useToast();
  const { confirm } = useConfirm();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [microsoft, setMicrosoft] = useState<MicrosoftIntegration>(NOT_CONNECTED);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [slack, setSlack] = useState<SlackIntegration>(SLACK_NOT_CONNECTED);
  const [slackConnecting, setSlackConnecting] = useState(false);
  const [slackDisconnecting, setSlackDisconnecting] = useState(false);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');

  useEffect(() => {
    setBaseUrl(getBaseUrl());
  }, []);

  const handleCopy = async (label: string, value: string) => {
    const ok = await copyToClipboard(value);
    if (ok) toast.success(`${label} copied`);
    else toast.error(`Failed to copy ${label}`);
  };

  const loadIntegrations = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await api.get<IntegrationsResponse>('/settings/integrations');
      setMicrosoft(res.data?.microsoft ?? NOT_CONNECTED);
      setSlack(res.data?.slack ?? SLACK_NOT_CONNECTED);
    } catch (err: any) {
      setLoadError(errorMessage(err, 'Failed to load integrations'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadIntegrations();
  }, [loadIntegrations]);

  const handleConnect = async () => {
    setConnecting(true);
    try {
      const res = await api.get('/settings/integrations/microsoft/connect');
      const authUrl = res.data?.authUrl;
      if (typeof authUrl !== 'string' || !authUrl) {
        throw new Error('Microsoft authorization URL missing');
      }
      // Full-page redirect to Microsoft consent; the state round-trips back
      // to the backend callback, which stores the tenant tokens.
      window.location.href = authUrl;
    } catch (err: any) {
      toast.error(errorMessage(err, 'Failed to start Microsoft 365 connection'));
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    const ok = await confirm({
      title: 'Disconnect Microsoft 365',
      message:
        'Teams notifications, Outlook Calendar sync, OneDrive/SharePoint files and directory import will stop working until you reconnect.',
      type: 'danger',
      confirmText: 'Disconnect',
    });
    if (!ok) return;

    setDisconnecting(true);
    try {
      await api.delete('/settings/integrations/microsoft');
      toast.success('Microsoft 365 disconnected');
      await loadIntegrations();
    } catch (err: any) {
      toast.error(errorMessage(err, 'Failed to disconnect Microsoft 365'));
    } finally {
      setDisconnecting(false);
    }
  };

  const handleConnectSlack = async () => {
    setSlackConnecting(true);
    try {
      const res = await api.get('/settings/integrations/slack/connect');
      const authUrl = res.data?.authUrl;
      if (typeof authUrl !== 'string' || !authUrl) {
        throw new Error('Slack authorization URL missing');
      }
      // Full-page redirect to Slack consent; the signed state round-trips back
      // to the backend callback, which stores the tenant bot token.
      window.location.href = authUrl;
    } catch (err: any) {
      toast.error(errorMessage(err, 'Failed to start Slack connection'));
      setSlackConnecting(false);
    }
  };

  const handleDisconnectSlack = async () => {
    const ok = await confirm({
      title: 'Disconnect Slack',
      message:
        'Slack notifications for tasks, tickets and approvals will stop working until you reconnect the workspace.',
      type: 'danger',
      confirmText: 'Disconnect',
    });
    if (!ok) return;

    setSlackDisconnecting(true);
    try {
      await api.delete('/settings/integrations/slack');
      toast.success('Slack disconnected');
      await loadIntegrations();
    } catch (err: any) {
      toast.error(errorMessage(err, 'Failed to disconnect Slack'));
    } finally {
      setSlackDisconnecting(false);
    }
  };

  const connected = microsoft.connected;
  const scopeGroups = groupScopes(microsoft.scopes);
  const slackScopeGroups = groupScopes(slack.scopes || [], SLACK_SCOPE_LABELS);

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title="Integrations"
        subtitle="Connect Microsoft 365 and Slack to the ERP"
        icon={Plug}
      />

      {/* ── Microsoft 365 ─────────────────────────────────────────────────── */}
      <section className="ent-card p-6" aria-labelledby="ms365-heading" aria-busy={loading}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-2 mb-2">
          <h2
            id="ms365-heading"
            className="text-sm font-black text-gray-900 uppercase tracking-tight flex items-center gap-2"
          >
            <MicrosoftLogo className="w-4 h-4" />
            Microsoft 365
          </h2>
          {!loading && !loadError && (
            <span className={`ent-badge ${connected ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
              {connected ? 'Connected' : 'Not connected'}
            </span>
          )}
        </div>
        <p className="text-[10px] text-gray-500 mb-6 uppercase font-bold tracking-tight">
          One Microsoft 365 connection powers Teams, Outlook Calendar, OneDrive/SharePoint and directory
          sync. Permissions are granted once on the Microsoft consent screen.
        </p>

        {loading ? (
          <div role="status" aria-live="polite" className="space-y-4">
            <span className="sr-only">Loading Microsoft 365 connection…</span>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="rounded-md border border-slate-100 p-3 space-y-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-3 w-full" />
                </div>
              ))}
            </div>
            <Skeleton className="h-9 w-48" />
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-[11px] font-bold text-rose-700 flex flex-wrap items-center justify-between gap-3"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle size={14} aria-hidden="true" />
              {loadError}
            </span>
            <button
              type="button"
              onClick={loadIntegrations}
              className="btn-secondary px-3 py-1.5 text-[10px] flex items-center gap-1.5"
            >
              <RefreshCw size={12} aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Capabilities covered by the single connection */}
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {CAPABILITIES.map((cap) => (
                <li key={cap.label} className="rounded-md border border-slate-200 bg-slate-50/60 p-3">
                  <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-slate-700">
                    <cap.icon size={12} className="text-slate-500" aria-hidden="true" />
                    {cap.label}
                  </div>
                  <p className="text-[10px] text-slate-500 font-medium mt-1 leading-relaxed">{cap.desc}</p>
                </li>
              ))}
            </ul>

            {/* Azure Redirect URI for Microsoft 365 Integrations */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-700">
                  Azure Redirect URI (Microsoft 365 Integrations)
                </span>
                <span className="text-[11px] text-slate-500">
                  App registrations → Authentication → Web → Redirect URIs
                </span>
              </div>
              <div className="flex items-stretch gap-2">
                <code className="flex-1 min-w-0 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-800 break-all">
                  {baseUrl ? `${baseUrl}/api/settings/integrations/microsoft/callback` : 'Resolving…'}
                </code>
                <button
                  type="button"
                  disabled={!baseUrl}
                  onClick={() =>
                    handleCopy('Microsoft 365 Redirect URI', `${baseUrl}/api/settings/integrations/microsoft/callback`)
                  }
                  aria-label="Copy Microsoft 365 Redirect URI"
                  className="btn-secondary px-2.5 py-1.5 flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Copy size={13} aria-hidden="true" />
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Requires delegated Graph scopes: Mail.Send, ChannelMessage.Send, ChannelMessage.Read.All, Calendars.ReadWrite, Files.ReadWrite.All, User.Read.All, User.Read, offline_access.
              </p>
            </div>

            {connected ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
                  <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">
                    Connected
                  </span>
                  {microsoft.connectedAt && (
                    <span className="text-[9px] font-bold uppercase tracking-wide text-slate-500">
                      since{' '}
                      {formatDateTime(microsoft.connectedAt, { locale: 'en-IN', day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit', })}
                    </span>
                  )}
                </div>

                {scopeGroups.length > 0 && (
                  <div>
                    <h3 className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-2">
                      Granted permissions
                    </h3>
                    <ul className="flex flex-wrap gap-1.5" aria-label="Granted Microsoft 365 permissions">
                      {scopeGroups.map((group) => (
                        <li
                          key={group.label}
                          className="ent-badge ent-badge-info"
                          title={group.scopes.join(', ')}
                        >
                          {group.label}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <PermissionGuard
                    module="Company"
                    action="update"
                    fallback={
                      <p className="text-[9px] text-gray-500 font-bold uppercase tracking-widest">
                        Company update permission required to disconnect
                      </p>
                    }
                  >
                    <button
                      type="button"
                      onClick={handleDisconnect}
                      disabled={disconnecting}
                      className="ent-button-danger px-3 py-1.5 text-[10px] flex items-center gap-1.5"
                    >
                      {disconnecting ? (
                        <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Unplug size={12} aria-hidden="true" />
                      )}
                      Disconnect Microsoft 365
                    </button>
                  </PermissionGuard>
                </div>

                {/* Directory import: preview + confirm flow */}
                <div className="border-t border-gray-100 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-700">
                        Directory import
                      </h3>
                      <p className="text-[10px] text-slate-500 font-medium mt-1">
                        Import Microsoft 365 tenant users as employees. Existing emails are skipped.
                      </p>
                    </div>
                    <PermissionGuard
                      module="Company"
                      action="update"
                      fallback={
                        <p className="text-[9px] text-gray-500 font-bold uppercase tracking-widest">
                          Company update permission required to import users
                        </p>
                      }
                    >
                      <button
                        type="button"
                        onClick={() => setDirectoryOpen(true)}
                        className="btn-secondary px-4 py-2 text-[10px] flex items-center gap-2"
                      >
                        <Users size={12} aria-hidden="true" />
                        Import users from Microsoft 365
                      </button>
                    </PermissionGuard>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <PermissionGuard
                  module="Company"
                  action="update"
                  fallback={
                    <p className="text-[9px] text-gray-500 font-bold uppercase tracking-widest">
                      Company update permission required to connect
                    </p>
                  }
                >
                  <button
                    type="button"
                    onClick={handleConnect}
                    disabled={connecting}
                    className="btn-primary px-4 py-2 text-[10px] flex items-center gap-2"
                  >
                    {connecting ? (
                      <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <MicrosoftLogo className="w-3.5 h-3.5" />
                    )}
                    {connecting ? 'Redirecting…' : 'Connect Microsoft 365'}
                  </button>
                </PermissionGuard>
                <p className="text-[9px] text-gray-500 font-bold uppercase tracking-widest">
                  You will be redirected to Microsoft to sign in and grant access
                </p>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ── Slack ─────────────────────────────────────────────────────────── */}
      <section className="ent-card p-6" aria-labelledby="slack-heading" aria-busy={loading}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-2 mb-2">
          <h2
            id="slack-heading"
            className="text-sm font-black text-gray-900 uppercase tracking-tight flex items-center gap-2"
          >
            <Hash className="w-4 h-4 text-slate-500" aria-hidden="true" />
            Slack
          </h2>
          {!loading && !loadError && (
            <span className={`ent-badge ${slack.connected ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
              {slack.connected ? 'Connected' : 'Not connected'}
            </span>
          )}
        </div>
        <p className="text-[10px] text-gray-500 mb-6 uppercase font-bold tracking-tight">
          Slack notifications for tasks, tickets and approvals. The workspace is authorised once through
          Slack&apos;s install screen.
        </p>

        {loading ? (
          <div role="status" aria-live="polite" className="space-y-3">
            <span className="sr-only">Loading Slack connection…</span>
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-9 w-48" />
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-[11px] font-bold text-rose-700 flex flex-wrap items-center justify-between gap-3"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle size={14} aria-hidden="true" />
              {loadError}
            </span>
            <button
              type="button"
              onClick={loadIntegrations}
              className="btn-secondary px-3 py-1.5 text-[10px] flex items-center gap-1.5"
            >
              <RefreshCw size={12} aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : slack.connected ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">
                Connected
              </span>
              {slack.teamName && <span className="ent-badge ent-badge-info">{slack.teamName}</span>}
              {slack.installedAt && (
                <span className="text-[9px] font-bold uppercase tracking-wide text-slate-500">
                  installed{' '}
                  {formatDateTime(slack.installedAt, { locale: 'en-IN', day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit', })}
                </span>
              )}
            </div>

            {slackScopeGroups.length > 0 && (
              <div>
                <h3 className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-2">
                  Granted permissions
                </h3>
                <ul className="flex flex-wrap gap-1.5" aria-label="Granted Slack permissions">
                  {slackScopeGroups.map((group) => (
                    <li key={group.label} className="ent-badge ent-badge-info" title={group.scopes.join(', ')}>
                      {group.label}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <PermissionGuard
              module="Company"
              action="update"
              fallback={
                <p className="text-[9px] text-gray-500 font-bold uppercase tracking-widest">
                  Company update permission required to disconnect
                </p>
              }
            >
              <button
                type="button"
                onClick={handleDisconnectSlack}
                disabled={slackDisconnecting}
                className="ent-button-danger px-3 py-1.5 text-[10px] flex items-center gap-1.5"
              >
                {slackDisconnecting ? (
                  <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Unplug size={12} aria-hidden="true" />
                )}
                Disconnect Slack
              </button>
            </PermissionGuard>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <PermissionGuard
              module="Company"
              action="update"
              fallback={
                <p className="text-[9px] text-gray-500 font-bold uppercase tracking-widest">
                  Company update permission required to connect
                </p>
              }
            >
              <button
                type="button"
                onClick={handleConnectSlack}
                disabled={slackConnecting}
                className="btn-primary px-4 py-2 text-[10px] flex items-center gap-2"
              >
                {slackConnecting ? (
                  <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Hash size={12} aria-hidden="true" />
                )}
                {slackConnecting ? 'Redirecting…' : 'Connect Slack'}
              </button>
            </PermissionGuard>
            <p className="text-[9px] text-gray-500 font-bold uppercase tracking-widest">
              You will be redirected to Slack to install the app
            </p>
          </div>
        )}

        <SlackAppCredentialsCard />
      </section>

      <DirectoryImportDialog isOpen={directoryOpen} onClose={() => setDirectoryOpen(false)} />
    </div>
  );
}
