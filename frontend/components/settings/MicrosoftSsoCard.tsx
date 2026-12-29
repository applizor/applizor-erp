'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy, Eye, EyeOff, Loader2, Save, Shield } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { MicrosoftLogo } from '@/components/ui/MicrosoftLogo';
import { getBaseUrl } from '@/lib/utils/url';
import { copyToClipboard } from '@/lib/utils/clipboard';

const SECRET_MASK_PLACEHOLDER = '************';

interface NormalizedConfig {
  clientId: string;
  tenantId: string;
  hasSecret: boolean;
}

/**
 * The GET contract is documented only as "current config, secret masked"
 * (docs/superpowers/specs/2026-12-15-microsoft365-slack-integration-design.md),
 * so tolerate the plausible envelopes instead of assuming one shape:
 * flat { clientId, tenantId, clientSecret }, { config: {...} },
 * { microsoft: {...} } or { config: { microsoft: {...} } }.
 */
function normalizeConfig(payload: any): NormalizedConfig {
  const root = payload?.config ?? payload?.microsoft ?? payload ?? {};
  const cfg = root?.microsoft ?? root;
  const secret = typeof cfg?.clientSecret === 'string' ? cfg.clientSecret : '';
  return {
    clientId: typeof cfg?.clientId === 'string' ? cfg.clientId : '',
    tenantId: typeof cfg?.tenantId === 'string' ? cfg.tenantId : '',
    hasSecret: secret.length > 0,
  };
}

function errorMessage(err: any, fallback: string): string {
  return err?.response?.data?.error || fallback;
}

/**
 * Microsoft Entra ID SSO configuration for the login page.
 * Secrets are write-only: the API returns them masked and we only track
 * whether one exists, never rendering its value.
 */
export function MicrosoftSsoCard() {
  const toast = useToast();
  const [clientId, setClientId] = useState('');
  const [tenantId, setTenantId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [hasSecret, setHasSecret] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [baseUrl, setBaseUrl] = useState('');

  useEffect(() => {
    setBaseUrl(getBaseUrl());
  }, []);

  const handleCopyRedirectUri = async () => {
    if (!baseUrl) return;
    const ok = await copyToClipboard(`${baseUrl}/api/auth/sso/microsoft/callback`);
    if (ok) toast.success('SSO Redirect URI copied');
    else toast.error('Failed to copy SSO Redirect URI');
  };

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/auth/sso/microsoft/config');
      const cfg = normalizeConfig(res.data);
      setClientId(cfg.clientId);
      setTenantId(cfg.tenantId);
      setHasSecret(cfg.hasSecret);
      setClientSecret('');
    } catch (err: any) {
      setError(errorMessage(err, 'Failed to load Microsoft SSO configuration'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload: Record<string, string> = {
        clientId: clientId.trim(),
        tenantId: tenantId.trim(),
      };
      // Empty secret = preserve the existing one (backend contract).
      if (clientSecret.trim()) payload.clientSecret = clientSecret.trim();

      await api.post('/auth/sso/microsoft/config', payload);
      toast.success('Microsoft SSO configuration saved');
      await loadConfig();
    } catch (err: any) {
      const message = errorMessage(err, 'Failed to save Microsoft SSO configuration');
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ent-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/[0.06] pb-3 mb-2">
        <h2 className="text-[15px] font-semibold text-[#0f172a] flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-full bg-[#eef2f6] flex items-center justify-center shrink-0">
            <MicrosoftLogo className="w-4 h-4" />
          </span>
          Microsoft 365 / SSO
        </h2>
        <span className={`ent-badge ${hasSecret ? 'ent-badge-success' : 'ent-badge-warning'}`}>
          {hasSecret ? 'Configured' : 'Not configured'}
        </span>
      </div>
      <p className="text-[12px] text-[#64748b] mb-6 leading-relaxed">
        Enables &quot;Sign in with Microsoft&quot; on the login page. Use the Application (client) ID,
        Directory (tenant) ID and client secret from your Microsoft Entra ID app registration.
        The secret is stored encrypted and is always shown masked.
      </p>

      {loading ? (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 animate-pulse">
          {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-2">
              <div className="h-3 w-24 bg-slate-100 rounded" />
              <div className="h-9 w-full bg-slate-100 rounded-xl" />
            </div>
          ))}
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div className="ent-form-group">
            <label
              htmlFor="ms-client-id"
              className="ent-label"
            >
              Client ID
            </label>
            <input
              id="ms-client-id"
              type="text"
              required
              autoComplete="off"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className="ent-input font-mono"
              placeholder="Application (client) ID"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'ms-client-id-help ms-sso-error' : 'ms-client-id-help'}
            />
            <span id="ms-client-id-help" className="text-[11px] text-[#64748b] mt-1 block">
              Entra ID → App registrations → Overview
            </span>
          </div>

          <div className="ent-form-group">
            <label
              htmlFor="ms-tenant-id"
              className="ent-label"
            >
              Tenant ID
            </label>
            <input
              id="ms-tenant-id"
              type="text"
              autoComplete="off"
              value={tenantId}
              onChange={(e) => setTenantId(e.target.value)}
              className="ent-input font-mono"
              placeholder="Directory (tenant) ID"
              aria-describedby="ms-tenant-id-help"
            />
            <span id="ms-tenant-id-help" className="text-[11px] text-[#64748b] mt-1 block">
              Leave blank for multitenant (&quot;common&quot;)
            </span>
          </div>

          <div className="ent-form-group">
            <label
              htmlFor="ms-client-secret"
              className="ent-label"
            >
              Client secret
            </label>
            <div className="relative">
              <input
                id="ms-client-secret"
                type={showSecret ? 'text' : 'password'}
                autoComplete="new-password"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                className="ent-input pr-10 font-mono"
                placeholder={hasSecret ? SECRET_MASK_PLACEHOLDER : 'Client secret value'}
                aria-describedby="ms-client-secret-help"
              />
              <button
                type="button"
                onClick={() => setShowSecret((v) => !v)}
                aria-label={showSecret ? 'Hide client secret' : 'Show client secret'}
                className="absolute right-2 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full text-[#64748b] hover:bg-slate-100 hover:text-[#0f172a]"
              >
                {showSecret ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
            <span id="ms-client-secret-help" className="text-[11px] text-[#64748b] mt-1 block">
              {hasSecret
                ? 'A secret is already saved (masked). Leave blank to keep it.'
                : 'Stored encrypted; it is never returned in plain text.'}
            </span>
          </div>

          <div className="sm:col-span-2 lg:col-span-3 rounded-xl border border-slate-900/[0.08] bg-white/75 p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[#334155]">
                Azure redirect URI (Sign in with Microsoft)
              </span>
              <span className="text-[11.5px] text-[#64748b]">
                Entra ID → Authentication → Web → Redirect URIs
              </span>
            </div>
            <div className="flex items-stretch gap-2">
              <code className="flex-1 min-w-0 rounded-xl border border-slate-900/[0.08] bg-white px-3 py-2 font-mono text-[12px] text-[#0f172a] break-all">
                {baseUrl ? `${baseUrl}/api/auth/sso/microsoft/callback` : 'Resolving…'}
              </code>
              <button
                type="button"
                disabled={!baseUrl}
                onClick={handleCopyRedirectUri}
                aria-label="Copy SSO Redirect URI"
                className="btn-secondary !px-3 gap-1.5 whitespace-nowrap"
              >
                <Copy size={13} aria-hidden="true" />
              </button>
            </div>
          </div>

          {error && (
            <div
              id="ms-sso-error"
              role="alert"
              className="sm:col-span-2 lg:col-span-3 rounded-xl border border-rose-200/80 bg-[#fdecec] px-4 py-3 text-[12.5px] font-medium text-[#be123c]"
            >
              {error}
            </div>
          )}

          <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center gap-4">
            <button
              type="submit"
              disabled={saving}
              className="btn-primary gap-2 whitespace-nowrap"
            >
              {saving ? <Loader2 className="animate-spin w-4 h-4" /> : <Save className="w-4 h-4" />}
              {saving ? 'Saving…' : 'Save Microsoft SSO'}
            </button>
            <p className="text-[11.5px] text-[#64748b] font-medium flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5" />
              Secret encrypted at rest · always masked
            </p>
          </div>
        </form>
      )}
    </div>
  );
}
