'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Briefcase,
  Cloud,
  ExternalLink,
  FolderOpen,
  Loader2,
  MessageSquare,
  MessagesSquare,
  RefreshCw,
  ShieldCheck,
  Unplug,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { MicrosoftLogo } from '@/components/ui/MicrosoftLogo';
import { useTheme } from '@/context/ThemeContext';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import api from '@/lib/api';
import {
  portalMicrosoftApi,
  type PortalMicrosoftStatus,
  type PortalTeamsOverview,
} from '@/lib/api/portal-microsoft';

export default function PortalMicrosoftPage() {
  const { theme } = useTheme();
  const isGlass = theme !== 'default';
  const toast = useToast();
  const { confirm } = useConfirm();

  const [statusLoading, setStatusLoading] = useState(true);
  const [status, setStatus] = useState<PortalMicrosoftStatus | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const [teamsLoading, setTeamsLoading] = useState(false);
  const [teamsData, setTeamsData] = useState<PortalTeamsOverview | null>(null);
  const [selectedChannel, setSelectedChannel] = useState<{
    teamId: string;
    channelId: string;
    label: string;
  } | null>(null);
  const [channelMsgs, setChannelMsgs] = useState<
    Array<{
      id: string;
      createdDateTime: string | null;
      fromName: string;
      subject: string;
      bodyText: string;
      webUrl: string;
    }>
  >([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);

  const loadAll = useCallback(async () => {
    setStatusLoading(true);
    try {
      const [st, projRes] = await Promise.all([
        portalMicrosoftApi.getStatus(),
        api.get('/portal/projects').catch(() => ({ data: [] })),
      ]);
      setStatus(st);
      setProjects(Array.isArray(projRes.data) ? projRes.data : []);
      if (st.connected) {
        setTeamsLoading(true);
        portalMicrosoftApi
          .getTeams()
          .then(setTeamsData)
          .catch(() => setTeamsData(null))
          .finally(() => setTeamsLoading(false));
      } else {
        setTeamsData(null);
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to load Microsoft workspace');
    } finally {
      setStatusLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleConnect = async () => {
    setConnecting(true);
    try {
      const { authUrl } = await portalMicrosoftApi.getConnectUrl(false);
      const popup = window.open(authUrl, 'portal_ms_connect', 'width=560,height=700');
      if (!popup) {
        window.location.href = authUrl;
        return;
      }
      const timer = setInterval(() => {
        if (popup.closed) {
          clearInterval(timer);
          setConnecting(false);
          void loadAll();
        }
      }, 600);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Could not start Microsoft sign-in');
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    const ok = await confirm({
      title: 'Disconnect Microsoft account',
      message: 'Your linked Microsoft 365 & Teams access will be removed from this portal profile.',
      type: 'danger',
      confirmText: 'Disconnect',
    });
    if (!ok) return;

    setDisconnecting(true);
    try {
      await portalMicrosoftApi.disconnect();
      toast.success('Microsoft 365 disconnected');
      setSelectedChannel(null);
      setChannelMsgs([]);
      await loadAll();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to disconnect');
    } finally {
      setDisconnecting(false);
    }
  };

  const openChannel = async (teamId: string, channelId: string, label: string) => {
    setSelectedChannel({ teamId, channelId, label });
    setLoadingMsgs(true);
    try {
      const msgs = await portalMicrosoftApi.getChannelMessages(teamId, channelId);
      setChannelMsgs(msgs);
    } catch {
      setChannelMsgs([]);
    } finally {
      setLoadingMsgs(false);
    }
  };

  if (statusLoading) {
    return (
      <div className="h-[60vh] flex items-center justify-center">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  return (
    <div className={`animate-fade-in space-y-6${isGlass ? ' portal-page' : ''}`}>
      <PageHeader
        title="Microsoft & Teams"
        subtitle="Connect your Microsoft account to access shared project SharePoint files and Microsoft Teams channels."
        icon={Cloud}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className={`ent-badge ${status?.connected ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
              {status?.connected ? 'Connected' : 'Not Connected'}
            </span>
            {status?.connected ? (
              <button
                type="button"
                onClick={handleDisconnect}
                disabled={disconnecting}
                className="ent-button-danger gap-1.5 text-xs"
              >
                {disconnecting ? <Loader2 size={13} className="animate-spin" /> : <Unplug size={13} />}
                Disconnect
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConnect}
                disabled={connecting}
                className="btn-primary gap-1.5 text-xs"
              >
                {connecting ? <Loader2 size={13} className="animate-spin" /> : <MicrosoftLogo className="w-3.5 h-3.5" />}
                Connect Microsoft &amp; Teams
              </button>
            )}
          </div>
        }
      />

      {!status?.connected ? (
        <div className="ent-card p-6 sm:p-8 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <h2 className="text-sm font-semibold text-slate-900">
                Link your external Microsoft / Teams account
              </h2>
              <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
                Sign in with your invited portal email (
                <strong className="font-mono text-slate-900">{status?.microsoftEmail || 'your email'}</strong>
                ). Microsoft automatically restricts visibility so you only see the SharePoint folders and Teams channels shared with your account.
              </p>
            </div>
            <button
              type="button"
              onClick={handleConnect}
              disabled={connecting}
              className="btn-primary gap-2 shrink-0"
            >
              <MicrosoftLogo className="w-4 h-4" />
              Connect Microsoft 365
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="ent-card p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-slate-600">
              <ShieldCheck size={16} className="text-emerald-600 shrink-0" />
              <span>
                Connected as <strong className="font-mono text-slate-900">{status.microsoftEmail}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={loadAll}
              className="btn-secondary !py-1.5 !px-3 text-xs gap-1.5"
            >
              <RefreshCw size={12} />
              Refresh
            </button>
          </div>

          {projects.length > 0 && (
            <div className="ent-card p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <FolderOpen size={15} className="text-primary-600" />
                Project SharePoint Workspaces
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {projects.map((p) => (
                  <Link
                    key={p.id}
                    href={`/portal/projects/${p.id}?tab=files`}
                    className="rounded-xl border border-slate-200 bg-white hover:border-primary-300 p-3.5 flex items-center justify-between gap-2 transition-colors"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Briefcase size={14} className="text-slate-400 shrink-0" />
                      <span className="text-xs font-semibold text-slate-900 truncate">{p.name}</span>
                    </span>
                    <ExternalLink size={13} className="text-slate-400 shrink-0" />
                  </Link>
                ))}
              </div>
            </div>
          )}

          {teamsLoading ? (
            <div className="ent-card p-10 flex justify-center">
              <LoadingSpinner />
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Joined Teams & Channels */}
              <div className="ent-card p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <MessagesSquare size={15} className="text-primary-600" />
                  Teams &amp; Channels ({teamsData?.teams.length || 0})
                </h3>
                {!teamsData || teamsData.teams.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6 text-center">
                    No Microsoft Teams memberships visible for this account.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {teamsData.teams.map((team) => (
                      <div key={team.id} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 truncate">{team.name}</span>
                          {team.webUrl && (
                            <a
                              href={team.webUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[11px] text-primary-600 hover:underline inline-flex items-center gap-1 shrink-0"
                            >
                              Open <ExternalLink size={11} />
                            </a>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {team.channels.map((ch) => {
                            const active = selectedChannel?.channelId === ch.id;
                            return (
                              <button
                                key={ch.id}
                                type="button"
                                onClick={() => openChannel(team.id, ch.id, `${team.name} / #${ch.name}`)}
                                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                  active
                                    ? 'border-primary-500 bg-primary-50 text-primary-700'
                                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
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
              </div>

              {/* Channel Messages or Recent Chats */}
              <div className="ent-card p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <MessageSquare size={15} className="text-primary-600" />
                  {selectedChannel ? selectedChannel.label : `Teams Chats (${teamsData?.chats.length || 0})`}
                </h3>

                {selectedChannel ? (
                  loadingMsgs ? (
                    <div className="py-8 flex justify-center"><LoadingSpinner /></div>
                  ) : channelMsgs.length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center">No recent channel messages.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {channelMsgs.map((m) => (
                        <li key={m.id} className="py-2.5 space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-semibold text-slate-800">{m.fromName}</span>
                            {m.webUrl && (
                              <a
                                href={m.webUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-primary-600 hover:underline inline-flex items-center gap-0.5"
                              >
                                Open <ExternalLink size={10} />
                              </a>
                            )}
                          </div>
                          {m.subject && <p className="text-xs font-medium text-slate-900">{m.subject}</p>}
                          <p className="text-xs text-slate-600 line-clamp-3">{m.bodyText || '—'}</p>
                        </li>
                      ))}
                    </ul>
                  )
                ) : !teamsData || teamsData.chats.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6 text-center">
                    No Teams chats visible for this account. Select a channel on the left to read posts.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {teamsData.chats.map((chat) => (
                      <li key={chat.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 truncate">{chat.topic}</p>
                          <p className="text-[11px] text-slate-500 capitalize">{chat.chatType}</p>
                        </div>
                        {chat.webUrl && (
                          <a
                            href={chat.webUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-slate-400 hover:text-slate-800 shrink-0"
                          >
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
        </div>
      )}
    </div>
  );
}
