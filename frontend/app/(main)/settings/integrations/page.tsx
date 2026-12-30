'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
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
  ChevronDown,
  ChevronUp,
  Copy,
  FolderOpen,
  Hash,
  KeyRound,
  Loader2,
  MessagesSquare,
  Plug,
  RefreshCw,
  ShieldCheck,
  Unplug,
  Users,
} from 'lucide-react';
import { formatDateTime } from '@/lib/format';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { discoveryApi } from '@/lib/api/microsoft-workspace';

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
  appSource?: 'custom' | 'platform' | 'none';
  clientId?: string;
  connectedTenantId?: string;
  appOnlyEnabled?: boolean;
  captureSsoTokens?: boolean;
  defaultSharePointSiteId?: string;
  defaultSharePointDriveId?: string;
  defaultSharePointDriveName?: string;
  defaultSharePointBaseFolder?: string;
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
  'Team.ReadBasic.All': 'Teams',
  'Channel.ReadBasic.All': 'Teams',
  'Chat.Read': 'Chats',
  'Chat.ReadWrite': 'Chats',
  'Calendars.ReadWrite': 'Calendar',
  'Files.ReadWrite.All': 'Files',
  'Sites.ReadWrite.All': 'Files',
  'User.Read': 'Profile',
  'User.Read.All': 'Directory',
  'Directory.Read.All': 'Directory',
  'Mail.Read': 'Mail',
  'Mail.Send': 'Mail',
  openid: 'Tenant Identity',
  offline_access: 'Offline access',
};

const AZURE_DELEGATED_PERMISSIONS = [
  'User.Read',
  'User.Read.All',
  'Files.ReadWrite.All',
  'Sites.ReadWrite.All',
  'Calendars.ReadWrite',
  'Mail.Read',
  'Mail.Send',
  'Team.ReadBasic.All',
  'Channel.ReadBasic.All',
  'ChannelMessage.Read.All',
  'ChannelMessage.Send',
  'Chat.Read',
  'offline_access',
];

const AZURE_APPLICATION_PERMISSIONS = [
  'User.Read.All',
  'Files.ReadWrite.All',
  'Sites.ReadWrite.All',
  'Calendars.ReadWrite',
  'Team.ReadBasic.All',
  'Channel.ReadBasic.All',
  'ChannelMessage.Read.All',
];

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
  const [grantingConsent, setGrantingConsent] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [slack, setSlack] = useState<SlackIntegration>(SLACK_NOT_CONNECTED);
  const [slackConnecting, setSlackConnecting] = useState(false);
  const [slackDisconnecting, setSlackDisconnecting] = useState(false);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [appOnlyEnabled, setAppOnlyEnabled] = useState(false);
  const [captureSsoTokens, setCaptureSsoTokens] = useState(false);
  const [defaultSiteId, setDefaultSiteId] = useState('');
  const [defaultDriveId, setDefaultDriveId] = useState('');
  const [defaultDriveName, setDefaultDriveName] = useState('');
  const [defaultBaseFolder, setDefaultBaseFolder] = useState('Projects');
  const [spSites, setSpSites] = useState<Array<{ id: string; name: string }>>([]);
  const [spDrives, setSpDrives] = useState<Array<{ id: string; name: string }>>([]);
  const [savingAdvanced, setSavingAdvanced] = useState(false);
  const [testingAppOnly, setTestingAppOnly] = useState(false);
  const [appOnlyTestResult, setAppOnlyTestResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [setupGuideOpen, setSetupGuideOpen] = useState(false);
  const [guideAutoToggled, setGuideAutoToggled] = useState(false);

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
      const ms = res.data?.microsoft ?? NOT_CONNECTED;
      setMicrosoft(ms);
      if (!guideAutoToggled) {
        setSetupGuideOpen(!ms.connected);
        setGuideAutoToggled(true);
      }
      setAppOnlyEnabled(Boolean(ms.appOnlyEnabled));
      setCaptureSsoTokens(Boolean(ms.captureSsoTokens));
      setDefaultSiteId(ms.defaultSharePointSiteId || '');
      setDefaultDriveId(ms.defaultSharePointDriveId || '');
      setDefaultDriveName(ms.defaultSharePointDriveName || '');
      setDefaultBaseFolder(ms.defaultSharePointBaseFolder || 'Projects');
      if (ms.connected) {
        discoveryApi.listSites().then(setSpSites).catch(() => {});
        if (ms.defaultSharePointSiteId) {
          discoveryApi.listSiteDrives(ms.defaultSharePointSiteId).then(setSpDrives).catch(() => {});
        }
      }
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

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    const adminConsent = params.get('admin_consent');
    const msError = params.get('ms_error');
    if (connected === 'microsoft' || adminConsent === '1' || msError) {
      if (connected === 'microsoft') toast.success('Microsoft 365 organization connection verified');
      else if (adminConsent === '1') toast.success('Microsoft 365 Organization Admin Consent granted');
      else if (msError) toast.error(msError);
      params.delete('connected');
      params.delete('admin_consent');
      params.delete('ms_error');
      const qs = params.toString();
      window.history.replaceState({}, '', qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
    }
  }, [toast]);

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

  const handleGrantAdminConsent = async () => {
    setGrantingConsent(true);
    try {
      const res = await api.get('/settings/integrations/microsoft/admin-consent');
      const url = res.data?.adminConsentUrl;
      if (typeof url !== 'string' || !url) {
        throw new Error('Admin consent URL missing');
      }
      window.location.href = url;
    } catch (err: any) {
      toast.error(errorMessage(err, 'Failed to start Microsoft Admin Consent'));
      setGrantingConsent(false);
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
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/[0.06] pb-3 mb-2">
          <h2
            id="ms365-heading"
            className="text-[15px] font-semibold text-[#0f172a] flex items-center gap-2.5"
          >
            <span className="w-8 h-8 rounded-full bg-[#eef2f6] flex items-center justify-center shrink-0">
              <MicrosoftLogo className="w-4 h-4" />
            </span>
            Microsoft 365
          </h2>
          {!loading && !loadError && (
            <span className={`ent-badge ${connected ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
              {connected ? 'Connected' : 'Not connected'}
            </span>
          )}
        </div>
        <p className="text-[12px] text-[#64748b] mb-6 leading-relaxed">
          One Microsoft 365 connection powers Teams, Outlook Calendar, OneDrive/SharePoint and directory
          sync. Permissions are granted once on the Microsoft consent screen.
        </p>

        {loading ? (
          <div role="status" aria-live="polite" className="space-y-4">
            <span className="sr-only">Loading Microsoft 365 connection…</span>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="rounded-xl border border-slate-900/[0.08] bg-white/75 p-3.5 space-y-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-3 w-full" />
                </div>
              ))}
            </div>
            <Skeleton className="h-9 w-48 rounded-lg" />
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200/70 bg-[#fdecec] px-4 py-3 text-[12.5px] font-medium text-[#be123c] flex flex-wrap items-center justify-between gap-3"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle size={15} aria-hidden="true" />
              {loadError}
            </span>
            <button
              type="button"
              onClick={loadIntegrations}
              className="btn-secondary !py-1.5 !px-3 gap-1.5 whitespace-nowrap"
            >
              <RefreshCw size={13} aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Capabilities covered by the single connection */}
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {CAPABILITIES.map((cap) => (
                <li key={cap.label} className="rounded-xl border border-slate-900/[0.08] bg-white/75 p-3.5">
                  <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[#0f172a]">
                    <cap.icon size={14} className="text-[#475569]" aria-hidden="true" />
                    {cap.label}
                  </div>
                  <p className="text-[11.5px] text-[#64748b] mt-1 leading-relaxed">{cap.desc}</p>
                </li>
              ))}
            </ul>

            {/* Azure Entra ID Setup Guide (for multi-tenant / new organization onboarding) */}
            <div className="rounded-xl border border-slate-900/[0.08] bg-white/80 overflow-hidden">
              <button
                type="button"
                onClick={() => setSetupGuideOpen((v) => !v)}
                aria-expanded={setupGuideOpen}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/70 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-7 h-7 rounded-lg bg-sky-50 text-sky-700 inline-flex items-center justify-center shrink-0">
                    <KeyRound size={14} aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <span className="text-[12.5px] font-semibold text-[#0f172a] block">
                      Azure Entra ID setup guide &amp; required permissions
                    </span>
                    <span className="text-[11.5px] text-[#64748b] block truncate">
                      Redirect URIs, Microsoft Graph Delegated &amp; Application permissions for your tenant
                    </span>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-slate-600 shrink-0">
                  {setupGuideOpen ? 'Hide guide' : 'Show setup guide'}
                  {setupGuideOpen ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
                </span>
              </button>

              {setupGuideOpen && (
                <div className="px-4 pb-4 pt-2 border-t border-slate-900/[0.06] space-y-4">
                  {/* Step 1: Credentials note */}
                  <div className="rounded-lg bg-slate-50/80 border border-slate-900/[0.06] px-3.5 py-2.5 text-[11.5px] text-slate-700 leading-relaxed space-y-1">
                    <p>
                      <strong className="text-slate-900">Step 1 — Azure App Mode:</strong>{' '}
                      {microsoft.appSource === 'platform' ? (
                        <>
                          Currently using the <strong>Platform Multi-Tenant App</strong>. You do not need to create an Azure App manually — just click <strong>Connect Microsoft 365</strong> (which auto-captures your verified Tenant ID) and <strong>Grant Org Admin Consent</strong>.
                        </>
                      ) : (
                        <>
                          For <strong>Zero-Setup SaaS</strong>, deploy one Multi-Tenant Master Azure App in server env (<code className="font-mono text-[11px]">MICROSOFT_CLIENT_ID</code> / <code className="font-mono text-[11px]">MICROSOFT_CLIENT_SECRET</code>, <code className="font-mono text-[11px]">MICROSOFT_TENANT_ID=common</code>) so every tenant only clicks Allow in OAuth. Or configure a custom app in{' '}
                          <Link href="/settings/company" className="font-semibold text-[#0f172a] underline underline-offset-2 hover:text-sky-700">
                            Settings → Company Settings → Microsoft SSO
                          </Link>
                          .
                        </>
                      )}
                    </p>
                  </div>

                  {/* Step 2: All 4 Web Redirect URIs */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-[#334155]">
                        Step 2 — Azure Portal → Authentication → Add Redirect URI (Platform: Web)
                      </span>
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                      {[
                        {
                          label: 'Company Integrations (SharePoint, Teams, Calendar, Directory)',
                          path: '/api/settings/integrations/microsoft/callback',
                        },
                        {
                          label: 'Employee Personal Hub (/profile & /my-microsoft)',
                          path: '/api/my-microsoft/callback',
                        },
                        {
                          label: 'Microsoft SSO Login (Sign in with Microsoft)',
                          path: '/api/auth/sso/microsoft/callback',
                        },
                        {
                          label: 'Email Sending / SMTP Graph (/settings/email)',
                          path: '/api/automation/microsoft/callback',
                        },
                        {
                          label: 'Client Portal External Microsoft & Teams Connect',
                          path: '/api/portal/microsoft/callback',
                        },
                      ].map((item) => {
                        const fullUri = baseUrl ? `${baseUrl}${item.path}` : '';
                        return (
                          <div key={item.path} className="rounded-xl border border-slate-900/[0.08] bg-white p-2.5 space-y-1.5">
                            <span className="text-[11px] font-medium text-[#64748b] block truncate" title={item.label}>
                              {item.label}
                            </span>
                            <div className="flex items-stretch gap-1.5">
                              <code className="flex-1 min-w-0 rounded-lg border border-slate-900/[0.06] bg-slate-50/70 px-2.5 py-1.5 font-mono text-[11px] text-[#0f172a] break-all">
                                {fullUri || 'Resolving…'}
                              </code>
                              <button
                                type="button"
                                disabled={!fullUri}
                                onClick={() => handleCopy(item.label, fullUri)}
                                aria-label={`Copy ${item.label} URI`}
                                className="btn-secondary !px-2.5 shrink-0"
                              >
                                <Copy size={12} aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Step 3: Microsoft Graph API Permissions */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    <div className="rounded-xl border border-slate-900/[0.08] bg-white p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="text-[12px] font-semibold text-[#0f172a] block">
                            Step 3A — Delegated Permissions (Microsoft Graph)
                          </span>
                          <span className="text-[11px] text-[#64748b]">
                            Required for Company Integrations, Personal OAuth, SSO &amp; Mail
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy('Delegated permissions', AZURE_DELEGATED_PERMISSIONS.join(' '))}
                          className="btn-secondary !py-1 !px-2.5 text-[11px] gap-1 shrink-0"
                        >
                          <Copy size={11} aria-hidden="true" />
                          Copy all
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {AZURE_DELEGATED_PERMISSIONS.map((perm) => (
                          <button
                            key={perm}
                            type="button"
                            onClick={() => handleCopy(perm, perm)}
                            title="Click to copy permission name"
                            className="ent-badge ent-badge-info font-mono text-[11px] hover:brightness-95 cursor-pointer"
                          >
                            {perm}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-900/[0.08] bg-white p-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <span className="text-[12px] font-semibold text-[#0f172a] block">
                            Step 3B — Application Permissions (App-Only)
                          </span>
                          <span className="text-[11px] text-[#64748b]">
                            Optional: needed only for zero-click email auto-detection below
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy('Application permissions', AZURE_APPLICATION_PERMISSIONS.join(' '))}
                          className="btn-secondary !py-1 !px-2.5 text-[11px] gap-1 shrink-0"
                        >
                          <Copy size={11} aria-hidden="true" />
                          Copy all
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {AZURE_APPLICATION_PERMISSIONS.map((perm) => (
                          <button
                            key={perm}
                            type="button"
                            onClick={() => handleCopy(perm, perm)}
                            title="Click to copy permission name"
                            className="ent-badge ent-badge-lavender font-mono text-[11px] hover:brightness-95 cursor-pointer"
                          >
                            {perm}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Step 3C: 1-Command Auto-Setup via Azure Cloud Shell */}
                  <div className="rounded-xl border border-slate-900/[0.08] bg-slate-50/80 p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-[12px] font-semibold text-[#0f172a] block">
                          1-Command Auto-Provision All Permissions (Azure Cloud Shell — Zero Portal Clicking)
                        </span>
                        <span className="text-[11px] text-[#64748b]">
                          Open{' '}
                          <a
                            href="https://shell.azure.com"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-sky-700 underline underline-offset-2"
                          >
                            shell.azure.com (Bash)
                          </a>{' '}
                          and paste once to add every Application &amp; Delegated permission and grant admin consent automatically.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const appId = microsoft.clientId || '<YOUR_AZURE_CLIENT_ID>';
                          const script = [
                            `APP_ID="${appId}"`,
                            'GRAPH_SP=$(az ad sp show --id 00000003-0000-0000-c000-000000000000 --output json)',
                            'for R in User.Read.All Files.ReadWrite.All Sites.ReadWrite.All Calendars.ReadWrite Mail.Send Team.ReadBasic.All Channel.ReadBasic.All ChannelMessage.Read.All; do',
                            '  RID=$(echo "$GRAPH_SP" | jq -r --arg r "$R" \'.appRoles[] | select(.value==$r) | .id\' | head -n1)',
                            '  [ -n "$RID" ] && az ad app permission add --id "$APP_ID" --api 00000003-0000-0000-c000-000000000000 --api-permissions "${RID}=Role"',
                            'done',
                            'for S in User.Read User.Read.All Files.ReadWrite.All Sites.ReadWrite.All Calendars.ReadWrite Mail.Read Mail.Send Team.ReadBasic.All Channel.ReadBasic.All ChannelMessage.Read.All ChannelMessage.Send Chat.Read; do',
                            '  SID=$(echo "$GRAPH_SP" | jq -r --arg s "$S" \'.oauth2PermissionScopes[] | select(.value==$s) | .id\' | head -n1)',
                            '  [ -n "$SID" ] && az ad app permission add --id "$APP_ID" --api 00000003-0000-0000-c000-000000000000 --api-permissions "${SID}=Scope"',
                            'done',
                            'az ad app permission admin-consent --id "$APP_ID"',
                          ].join('\n');
                          handleCopy('Azure CLI auto-setup script', script);
                        }}
                        className="btn-secondary !py-1 !px-2.5 text-[11px] gap-1 shrink-0"
                      >
                        <Copy size={11} aria-hidden="true" />
                        Copy auto-setup script
                      </button>
                    </div>
                  </div>

                  {/* Step 4: Consent & Reconnect */}
                  <div className="rounded-lg bg-emerald-50/70 border border-emerald-200/70 px-3.5 py-2.5 text-[11.5px] text-emerald-900 leading-relaxed flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div>
                      <strong>Step 4 — Grant Org Admin Consent (Fixes &ldquo;Need admin approval&rdquo;):</strong> Click{' '}
                      <strong>Grant Org Admin Consent</strong> once as an M365 Global/App Admin so employees and invited external portal clients don&apos;t see admin-approval blocks. Also ensure Azure Portal → Authentication uses{' '}
                      <strong>Multitenant</strong> if external client accounts will connect.
                    </div>
                    <PermissionGuard module="Company" action="update">
                      <button
                        type="button"
                        onClick={handleGrantAdminConsent}
                        disabled={grantingConsent}
                        className="btn-secondary !bg-white !border-emerald-300 !text-emerald-900 hover:!bg-emerald-50 text-xs gap-1.5 shrink-0 whitespace-nowrap"
                      >
                        {grantingConsent ? (
                          <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                        ) : (
                          <ShieldCheck size={13} aria-hidden="true" />
                        )}
                        Grant Org Admin Consent
                      </button>
                    </PermissionGuard>
                  </div>
                </div>
              )}
            </div>

            {connected ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-[#16a34a]" aria-hidden="true" />
                  <span className="text-[12.5px] font-semibold text-[#0f172a]">
                    Connected
                  </span>
                  {microsoft.appSource === 'platform' && (
                    <span className="ent-badge ent-badge-success text-[10.5px]">Platform Multi-Tenant App</span>
                  )}
                  {microsoft.connectedTenantId && (
                    <span className="ent-badge ent-badge-neutral font-mono text-[10.5px]">
                      Tenant: {microsoft.connectedTenantId}
                    </span>
                  )}
                  {microsoft.connectedAt && (
                    <span className="text-[11.5px] text-[#64748b]">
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
                    <h3 className="text-[12px] font-medium text-[#64748b] mb-2">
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
                      <p className="text-[11.5px] text-[#64748b] font-medium">
                        Company update permission required to disconnect
                      </p>
                    }
                  >
                    <button
                      type="button"
                      onClick={handleGrantAdminConsent}
                      disabled={grantingConsent}
                      className="btn-secondary gap-2 whitespace-nowrap"
                    >
                      {grantingConsent ? (
                        <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <ShieldCheck size={13} aria-hidden="true" />
                      )}
                      Grant Org Admin Consent
                    </button>
                    <button
                      type="button"
                      onClick={handleDisconnect}
                      disabled={disconnecting}
                      className="ent-button-danger gap-2 whitespace-nowrap"
                    >
                      {disconnecting ? (
                        <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Unplug size={13} aria-hidden="true" />
                      )}
                      Disconnect Microsoft 365
                    </button>
                  </PermissionGuard>
                </div>

                {/* Directory import: preview + confirm flow */}
                <div className="border-t border-slate-900/[0.06] pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-[13.5px] font-semibold text-[#0f172a]">
                        Directory import
                      </h3>
                      <p className="text-[12px] text-[#64748b] mt-0.5">
                        Import Microsoft 365 tenant users as employees. Existing emails are skipped.
                      </p>
                    </div>
                    <PermissionGuard
                      module="Company"
                      action="update"
                      fallback={
                        <p className="text-[11.5px] text-[#64748b] font-medium">
                          Company update permission required to import users
                        </p>
                      }
                    >
                      <button
                        type="button"
                        onClick={() => setDirectoryOpen(true)}
                        className="btn-secondary gap-2 whitespace-nowrap"
                      >
                        <Users size={13} aria-hidden="true" />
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
                    <p className="text-[11.5px] text-[#64748b] font-medium">
                      Company update permission required to connect
                    </p>
                  }
                >
                  <button
                    type="button"
                    onClick={handleConnect}
                    disabled={connecting}
                    className="btn-primary gap-2 whitespace-nowrap"
                  >
                    {connecting ? (
                      <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <MicrosoftLogo className="w-3.5 h-3.5" />
                    )}
                    {connecting ? 'Redirecting…' : 'Connect Microsoft 365'}
                  </button>
                </PermissionGuard>
                <p className="text-[11.5px] text-[#64748b] font-medium">
                  You will be redirected to Microsoft to sign in and grant access
                </p>
              </div>
            )}
          </div>
        )}

        {/* Hybrid Employee Detection, SSO Token Sync & Default SharePoint Library */}
        <div className="border-t border-slate-900/[0.06] mt-6 pt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[13.5px] font-semibold text-[#0f172a] flex items-center gap-2">
                <ShieldCheck size={15} className="text-emerald-600" />
                Employee Auto-Detection &amp; SharePoint Defaults
              </h3>
              <p className="text-[12px] text-[#64748b] mt-0.5">
                Configure zero-click email detection, SSO token capture, and the base SharePoint library for 1-click project folder creation.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-900/[0.08] bg-white/75 p-4 space-y-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={appOnlyEnabled}
                onChange={(e) => setAppOnlyEnabled(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-[#111827] w-4 h-4"
              />
              <span className="text-xs text-slate-700 leading-relaxed">
                <strong className="text-slate-900 block">Enable Email-Based Auto-Detection (Azure App-Only)</strong>
                Automatically sync each logged-in employee&apos;s Outlook Calendar, Teams Channels, and OneDrive by their ERP email (<code className="font-mono text-[11px]">/users/&#123;email&#125;/...</code>). Private Inbox &amp; 1:1 Chats stay protected until the employee connects personally. Requires Azure Application permissions (<code className="font-mono text-[11px]">User.Read.All, Calendars.ReadWrite, Files.ReadWrite.All, Sites.ReadWrite.All, Team.ReadBasic.All, Channel.ReadBasic.All, ChannelMessage.Read.All</code>) + Admin Consent + specific Tenant ID.
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={captureSsoTokens}
                onChange={(e) => setCaptureSsoTokens(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-[#111827] w-4 h-4"
              />
              <span className="text-xs text-slate-700 leading-relaxed">
                <strong className="text-slate-900 block">Capture Personal Microsoft 365 on SSO Login</strong>
                When employees click <em>Sign in with Microsoft</em>, automatically store their personal delegated token (unlocks Inbox &amp; 1:1 Chats with zero second popup).
              </span>
            </label>

            <div className="pt-2 border-t border-slate-900/[0.06] space-y-1.5">
              <span className="text-[11.5px] font-medium text-[#475569] block">
                Azure Redirect URI for Personal Employee Connections (<code className="font-mono text-[11px]">/profile</code> &amp; <code className="font-mono text-[11px]">/my-microsoft</code>)
              </span>
              <div className="flex items-stretch gap-2">
                <code className="flex-1 min-w-0 rounded-xl border border-slate-900/[0.08] bg-white px-3 py-2 font-mono text-[12px] text-[#0f172a] break-all">
                  {baseUrl ? `${baseUrl}/api/my-microsoft/callback` : 'Resolving…'}
                </code>
                <button
                  type="button"
                  disabled={!baseUrl}
                  onClick={() => handleCopy('Employee Microsoft Redirect URI', `${baseUrl}/api/my-microsoft/callback`)}
                  className="btn-secondary !px-3"
                  aria-label="Copy Employee Microsoft Redirect URI"
                >
                  <Copy size={13} />
                </button>
              </div>
            </div>

            {spSites.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-900/[0.06]">
                <div className="ent-form-group">
                  <label className="ent-label">Default SharePoint site</label>
                  <CustomSelect
                    searchable
                    ariaLabel="Default SharePoint site"
                    value={defaultSiteId}
                    onChange={(val) => {
                      setDefaultSiteId(val);
                      setDefaultDriveId('');
                      if (val) discoveryApi.listSiteDrives(val).then(setSpDrives).catch(() => setSpDrives([]));
                    }}
                    options={[
                      { label: 'Select site…', value: '' },
                      ...spSites.map((s) => ({ label: s.name, value: s.id })),
                    ]}
                  />
                </div>
                <div className="ent-form-group">
                  <label className="ent-label">Default library (drive)</label>
                  <CustomSelect
                    searchable={false}
                    ariaLabel="Default document library"
                    value={defaultDriveId}
                    onChange={(val) => {
                      setDefaultDriveId(val);
                      const d = spDrives.find((item) => item.id === val);
                      setDefaultDriveName(d?.name || '');
                    }}
                    options={[
                      { label: 'Select library…', value: '' },
                      ...spDrives.map((d) => ({ label: d.name, value: d.id })),
                    ]}
                  />
                </div>
                <div className="ent-form-group">
                  <label className="ent-label">Default projects folder</label>
                  <input
                    type="text"
                    value={defaultBaseFolder}
                    onChange={(e) => setDefaultBaseFolder(e.target.value)}
                    placeholder="Projects"
                    className="ent-input font-mono text-xs"
                  />
                </div>
              </div>
            )}

            {appOnlyTestResult && (
              <p
                role="status"
                className={`rounded-xl px-3.5 py-2 text-xs font-medium border ${
                  appOnlyTestResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {appOnlyTestResult.msg}
              </p>
            )}

            <PermissionGuard module="Company" action="update">
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={savingAdvanced}
                  onClick={async () => {
                    setSavingAdvanced(true);
                    try {
                      await api.put('/settings/integrations/microsoft/app-only', {
                        appOnlyEnabled,
                        captureSsoTokens,
                        defaultSharePointSiteId: defaultSiteId,
                        defaultSharePointDriveId: defaultDriveId,
                        defaultSharePointDriveName: defaultDriveName,
                        defaultSharePointBaseFolder: defaultBaseFolder,
                      });
                      toast.success('Microsoft 365 workspace defaults saved');
                    } catch (err: any) {
                      toast.error(err?.response?.data?.error || 'Failed to save Microsoft defaults');
                    } finally {
                      setSavingAdvanced(false);
                    }
                  }}
                  className="btn-primary !py-1.5 !px-3.5 text-xs gap-1.5"
                >
                  {savingAdvanced && <Loader2 size={12} className="animate-spin" />}
                  Save M365 workspace settings
                </button>
                <button
                  type="button"
                  disabled={testingAppOnly}
                  onClick={async () => {
                    setTestingAppOnly(true);
                    setAppOnlyTestResult(null);
                    try {
                      const res = await api.post('/settings/integrations/microsoft/app-only/test');
                      setAppOnlyTestResult({ ok: true, msg: res.data?.message || 'App-Only verified' });
                    } catch (err: any) {
                      setAppOnlyTestResult({ ok: false, msg: err?.response?.data?.error || 'App-Only test failed' });
                    } finally {
                      setTestingAppOnly(false);
                    }
                  }}
                  className="btn-secondary !py-1.5 !px-3.5 text-xs gap-1.5"
                >
                  {testingAppOnly && <Loader2 size={12} className="animate-spin" />}
                  Test App-Only access
                </button>
              </div>
            </PermissionGuard>
          </div>
        </div>
      </section>

      {/* ── Slack ─────────────────────────────────────────────────────────── */}
      <section className="ent-card p-6" aria-labelledby="slack-heading" aria-busy={loading}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/[0.06] pb-3 mb-2">
          <h2
            id="slack-heading"
            className="text-[15px] font-semibold text-[#0f172a] flex items-center gap-2.5"
          >
            <span className="w-8 h-8 rounded-full bg-[#f1ebff] text-[#6d28d9] flex items-center justify-center shrink-0">
              <Hash className="w-4 h-4" aria-hidden="true" />
            </span>
            Slack
          </h2>
          {!loading && !loadError && (
            <span className={`ent-badge ${slack.connected ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
              {slack.connected ? 'Connected' : 'Not connected'}
            </span>
          )}
        </div>
        <p className="text-[12px] text-[#64748b] mb-6 leading-relaxed">
          Slack notifications for tasks, tickets and approvals. The workspace is authorised once through
          Slack&apos;s install screen.
        </p>

        {loading ? (
          <div role="status" aria-live="polite" className="space-y-3">
            <span className="sr-only">Loading Slack connection…</span>
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-9 w-48 rounded-full" />
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200/70 bg-[#fdecec] px-4 py-3 text-[12.5px] font-medium text-[#be123c] flex flex-wrap items-center justify-between gap-3"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle size={15} aria-hidden="true" />
              {loadError}
            </span>
            <button
              type="button"
              onClick={loadIntegrations}
              className="btn-secondary !py-1.5 !px-3 gap-1.5 whitespace-nowrap"
            >
              <RefreshCw size={13} aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : slack.connected ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#16a34a]" aria-hidden="true" />
              <span className="text-[12.5px] font-semibold text-[#0f172a]">
                Connected
              </span>
              {slack.teamName && <span className="ent-badge ent-badge-info">{slack.teamName}</span>}
              {slack.installedAt && (
                <span className="text-[11.5px] text-[#64748b]">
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
                <h3 className="text-[12px] font-medium text-[#64748b] mb-2">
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
                <p className="text-[11.5px] text-[#64748b] font-medium">
                  Company update permission required to disconnect
                </p>
              }
            >
              <button
                type="button"
                onClick={handleDisconnectSlack}
                disabled={slackDisconnecting}
                className="ent-button-danger gap-2 whitespace-nowrap"
              >
                {slackDisconnecting ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Unplug size={13} aria-hidden="true" />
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
                <p className="text-[11.5px] text-[#64748b] font-medium">
                  Company update permission required to connect
                </p>
              }
            >
              <button
                type="button"
                onClick={handleConnectSlack}
                disabled={slackConnecting}
                className="btn-primary gap-2 whitespace-nowrap"
              >
                {slackConnecting ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Hash size={13} aria-hidden="true" />
                )}
                {slackConnecting ? 'Redirecting…' : 'Connect Slack'}
              </button>
            </PermissionGuard>
            <p className="text-[11.5px] text-[#64748b] font-medium">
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
