'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Copy, Eye, EyeOff, Loader2, Save, Shield } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { getBaseUrl } from '@/lib/utils/url';
import { copyToClipboard } from '@/lib/utils/clipboard';
import { PermissionGuard } from '@/components/PermissionGuard';

const SECRET_MASK = '************';

// Contract (in-progress backend):
// GET  /api/settings/integrations/slack/config → { clientId, clientSecret: mask|'', signingSecret: mask|'' }
// POST /api/settings/integrations/slack/config { clientId?, clientSecret?, signingSecret? } (empty/masked = preserve)
interface SlackAppConfigResponse {
  clientId?: string;
  clientSecret?: string;
  signingSecret?: string;
}

function errorMessage(err: any, fallback: string): string {
  return err?.response?.data?.error || fallback;
}

/**
 * Slack app (OAuth + signing) credentials, rendered inside the Slack card on
 * Settings → Integrations. Secrets are write-only: the API returns them masked
 * and we only track whether one exists, never rendering its value.
 */
export function SlackAppCredentialsCard() {
  const toast = useToast();
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [signingSecret, setSigningSecret] = useState('');
  const [hasClientSecret, setHasClientSecret] = useState(false);
  const [hasSigningSecret, setHasSigningSecret] = useState(false);
  const [showClientSecret, setShowClientSecret] = useState(false);
  const [showSigningSecret, setShowSigningSecret] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [baseUrl, setBaseUrl] = useState('');

  // Resolve after mount so the SSR fallback and the browser origin never mismatch.
  useEffect(() => {
    setBaseUrl(getBaseUrl());
  }, []);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await api.get<SlackAppConfigResponse>('/settings/integrations/slack/config');
      const cfg = res.data ?? {};
      setClientId(typeof cfg.clientId === 'string' ? cfg.clientId : '');
      setHasClientSecret(typeof cfg.clientSecret === 'string' && cfg.clientSecret.length > 0);
      setHasSigningSecret(typeof cfg.signingSecret === 'string' && cfg.signingSecret.length > 0);
      setClientSecret('');
      setSigningSecret('');
    } catch (err: any) {
      setLoadError(errorMessage(err, 'Failed to load Slack app credentials'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const payload: { clientId?: string; clientSecret?: string; signingSecret?: string } = {};
    if (clientId.trim()) payload.clientId = clientId.trim();
    // Empty field or the mask itself = preserve the stored secret (backend contract).
    if (clientSecret.trim() && clientSecret.trim() !== SECRET_MASK) {
      payload.clientSecret = clientSecret.trim();
    }
    if (signingSecret.trim() && signingSecret.trim() !== SECRET_MASK) {
      payload.signingSecret = signingSecret.trim();
    }

    if (Object.keys(payload).length === 0) {
      toast.info('Nothing to save');
      return;
    }

    setSaving(true);
    setSaveError('');
    try {
      await api.post('/settings/integrations/slack/config', payload);
      toast.success('Slack app credentials saved');
      await loadConfig();
    } catch (err: any) {
      const message = errorMessage(err, 'Failed to save Slack app credentials');
      setSaveError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async (label: string, value: string) => {
    const ok = await copyToClipboard(value);
    if (ok) toast.success(`${label} copied`);
    else toast.error(`Failed to copy ${label}`);
  };

  const error = loadError || saveError;
  const errorId = 'slack-app-error';
  const configured = Boolean(clientId) && hasClientSecret && hasSigningSecret;
  const redirectUrl = baseUrl ? `${baseUrl}/api/settings/integrations/slack/callback` : '';
  const eventsUrl = baseUrl ? `${baseUrl}/api/integrations/slack/webhook` : '';
  const urls = [
    {
      label: 'Redirect URL',
      value: redirectUrl,
      hint: 'OAuth & Permissions → Redirect URLs',
    },
    {
      label: 'Events URL',
      value: eventsUrl,
      hint: 'Event Subscriptions → Request URL',
    },
  ];

  return (
    <div className="border-t border-gray-100 pt-6 mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
        <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-700">
          Slack app credentials
        </h3>
        {!loading && !loadError && (
          <span className={`ent-badge ${configured ? 'ent-badge-success' : 'ent-badge-warning'}`}>
            {configured ? 'Configured' : 'Not configured'}
          </span>
        )}
      </div>
      <p className="text-[10px] text-gray-500 mb-6 uppercase font-bold tracking-tight">
        OAuth credentials from your Slack app (api.slack.com → Your Apps → Basic Information). Secrets are
        stored encrypted and always shown masked.
      </p>

      {loading ? (
        <div
          role="status"
          aria-live="polite"
          className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 animate-pulse"
        >
          <span className="sr-only">Loading Slack app credentials…</span>
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-2">
              <div className="h-3 w-24 bg-slate-100 rounded" />
              <div className="h-9 w-full bg-slate-100 rounded-md" />
            </div>
          ))}
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          <div className="ent-form-group">
            <label
              htmlFor="slack-client-id"
              className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block"
            >
              Client ID
            </label>
            <input
              id="slack-client-id"
              type="text"
              autoComplete="off"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className="ent-input w-full font-mono"
              placeholder="Slack app Client ID"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `slack-client-id-help ${errorId}` : 'slack-client-id-help'}
            />
            <span id="slack-client-id-help" className="text-[9px] text-gray-500 mt-1 block">
              Basic Information → App Credentials
            </span>
          </div>

          <div className="ent-form-group">
            <label
              htmlFor="slack-client-secret"
              className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block"
            >
              Client Secret
            </label>
            <div className="relative">
              <input
                id="slack-client-secret"
                type={showClientSecret ? 'text' : 'password'}
                autoComplete="new-password"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                className="ent-input w-full pr-10 font-mono"
                placeholder={hasClientSecret ? SECRET_MASK : 'Client secret value'}
                aria-invalid={error ? true : undefined}
                aria-describedby={
                  error ? `slack-client-secret-help ${errorId}` : 'slack-client-secret-help'
                }
              />
              <button
                type="button"
                onClick={() => setShowClientSecret((v) => !v)}
                aria-label={showClientSecret ? 'Hide client secret' : 'Show client secret'}
                className="absolute right-2 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded text-slate-500 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
              >
                {showClientSecret ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
              </button>
            </div>
            <span id="slack-client-secret-help" className="text-[9px] text-gray-500 mt-1 block">
              {hasClientSecret
                ? 'A secret is already saved (masked). Leave blank to keep it.'
                : 'Stored encrypted; it is never returned in plain text.'}
            </span>
          </div>

          <div className="ent-form-group">
            <label
              htmlFor="slack-signing-secret"
              className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block"
            >
              Signing Secret
            </label>
            <div className="relative">
              <input
                id="slack-signing-secret"
                type={showSigningSecret ? 'text' : 'password'}
                autoComplete="new-password"
                value={signingSecret}
                onChange={(e) => setSigningSecret(e.target.value)}
                className="ent-input w-full pr-10 font-mono"
                placeholder={hasSigningSecret ? SECRET_MASK : 'Signing secret value'}
                aria-invalid={error ? true : undefined}
                aria-describedby={
                  error ? `slack-signing-secret-help ${errorId}` : 'slack-signing-secret-help'
                }
              />
              <button
                type="button"
                onClick={() => setShowSigningSecret((v) => !v)}
                aria-label={showSigningSecret ? 'Hide signing secret' : 'Show signing secret'}
                className="absolute right-2 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded text-slate-500 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
              >
                {showSigningSecret ? (
                  <EyeOff size={14} aria-hidden="true" />
                ) : (
                  <Eye size={14} aria-hidden="true" />
                )}
              </button>
            </div>
            <span id="slack-signing-secret-help" className="text-[9px] text-gray-500 mt-1 block">
              {hasSigningSecret
                ? 'A secret is already saved (masked). Leave blank to keep it.'
                : 'Verifies events sent to the Events URL below.'}
            </span>
          </div>

          {/* URLs to paste into the Slack app dashboard */}
          <div className="sm:col-span-2 lg:col-span-3 space-y-3 rounded-md border border-slate-200 bg-slate-50/60 p-4">
            <h4 className="text-[9px] font-black uppercase tracking-widest text-slate-500">
              URLs for the Slack app
            </h4>
            {urls.map(({ label, value, hint }) => (
              <div key={label} className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">
                    {label}
                  </span>
                  <span className="text-[9px] text-slate-400 font-medium">{hint}</span>
                </div>
                <div className="flex items-stretch gap-2">
                  <code className="flex-1 min-w-0 rounded border border-slate-200 bg-white px-3 py-2 font-mono text-[10px] font-bold text-slate-700 break-all">
                    {value || 'Resolving…'}
                  </code>
                  <button
                    type="button"
                    disabled={!value}
                    onClick={() => handleCopy(label, value)}
                    aria-label={`Copy ${label}`}
                    className="btn-secondary px-2.5 py-1.5 flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Copy size={12} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {error && (
            <div
              id={errorId}
              role="alert"
              className="sm:col-span-2 lg:col-span-3 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-[11px] font-bold text-rose-700"
            >
              {error}
            </div>
          )}

          <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center gap-4">
            <PermissionGuard
              module="Company"
              action="update"
              fallback={
                <p className="text-[9px] text-gray-500 font-bold uppercase tracking-widest">
                  Company update permission required to save credentials
                </p>
              }
            >
              <button
                type="submit"
                disabled={saving}
                className="btn-primary px-4 py-2 text-[10px] flex items-center gap-2"
              >
                {saving ? (
                  <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                ) : (
                  <Save size={12} aria-hidden="true" />
                )}
                {saving ? 'Saving…' : 'Save credentials'}
              </button>
            </PermissionGuard>
            <p className="text-[9px] text-gray-500 font-bold uppercase tracking-widest flex items-center gap-1.5">
              <Shield className="w-3 h-3" aria-hidden="true" />
              Secrets encrypted at rest · always masked
            </p>
          </div>
        </form>
      )}
    </div>
  );
}
