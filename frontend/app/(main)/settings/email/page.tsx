'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { MicrosoftLogo } from '@/components/ui/MicrosoftLogo';
import { PermissionGuard } from '@/components/PermissionGuard';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Switch } from '@/components/ui/Switch';
import { EmptyState } from '@/components/ui/EmptyState';
import {
  Mail, Send, Loader2, CheckCircle, XCircle, RefreshCw,
  MailCheck, MailX, Clock, Search, Eye, EyeOff, FileText,
  Building2, Shield, Zap, Server, Globe, Copy, Unplug, Info
} from 'lucide-react';
import { getBaseUrl } from '@/lib/utils/url';
import { copyToClipboard } from '@/lib/utils/clipboard';
import { formatDateTime } from '@/lib/format';
import { Pagination } from '@/components/ui/Pagination';

// ── Types ────────────────────────────────────────────────────────────────────

type Provider = 'smtp' | 'microsoft' | 'google' | 'ses' | 'sendgrid' | 'mailgun';

interface ProviderConfig {
  provider: Provider;
  defaultFrom: string;
  fromName: string;
  // SMTP
  smtpHost: string;
  smtpPort: string;
  smtpUser: string;
  smtpPass: string;
  smtpSecure: boolean;
  // Microsoft
  microsoftTenantId: string;
  microsoftClientId: string;
  microsoftClientSecret: string;
  microsoftRefreshToken: string;
  useUnifiedMicrosoftIntegration?: boolean;
  // Google
  googleClientId: string;
  googleClientSecret: string;
  googleRefreshToken: string;
  // SES
  sesSmtpHost: string;
  sesSmtpPort: string;
  sesSmtpUser: string;
  sesSmtpPass: string;
  sesRegion: string;
  // SendGrid
  sendgridApiKey: string;
  // Mailgun
  mailgunApiKey: string;
  mailgunDomain: string;
  mailgunHost: string;
}

interface DepartmentConfig extends ProviderConfig {
  enabled: boolean;
}

interface EmailLog {
  id: string;
  recipient: string;
  sender: string;
  subject: string;
  department: string;
  status: string;
  errorMessage: string | null;
  sentAt: string;
  attempts: number;
  lastAttempt: string | null;
}

// ── Constants ────────────────────────────────────────────────────────────────

const PROVIDERS: { value: Provider; label: string; icon: any }[] = [
  { value: 'smtp', label: 'SMTP', icon: Server },
  { value: 'microsoft', label: 'Microsoft Graph', icon: Globe },
  { value: 'google', label: 'Google Workspace', icon: Mail },
  { value: 'ses', label: 'Amazon SES', icon: Zap },
  { value: 'sendgrid', label: 'SendGrid', icon: Send },
  { value: 'mailgun', label: 'Mailgun', icon: Mail },
];

const DEPARTMENTS = [
  { key: 'accounts', label: 'Accounts Department', icon: '💼', desc: 'General finance, GST, tax compliance, and bookkeeping' },
  { key: 'billing', label: 'Billing Desk', icon: '🧾', desc: 'Invoice delivery, client billing inquiries, and payment reminders' },
  { key: 'connect', label: 'Business Connect', icon: '🤝', desc: 'Business enquiries and partnerships' },
  { key: 'dl', label: 'DL - Direct Link', icon: '🔗', desc: 'Internal operations, project updates, and automated reports' },
  { key: 'info', label: 'Information Desk', icon: '📢', desc: 'General company enquiries' },
  { key: 'careers', label: 'Careers Team', icon: '🎓', desc: 'Job applications & internships' },
  { key: 'hr', label: 'Human Resources', icon: '👤', desc: 'Recruitment, onboarding, and HR' },
  { key: 'sales', label: 'Sales Team', icon: '🎯', desc: 'Sales, quotations, and follow-ups' },
  { key: 'support', label: 'Customer Support', icon: '🎫', desc: 'Technical support & maintenance' },
  { key: 'marketing', label: 'Marketing Team', icon: '📈', desc: 'Social media, branding, and campaigns' },
  { key: 'projects', label: 'Project Management Office', icon: '📁', desc: 'Client projects & delivery' },
  { key: 'legal', label: 'Legal Department', icon: '⚖️', desc: 'Contracts & compliance' },
];

const EMPTY_CONFIG: ProviderConfig = {
  provider: 'smtp',
  defaultFrom: '', fromName: '',
  smtpHost: '', smtpPort: '587', smtpUser: '', smtpPass: '', smtpSecure: false,
  microsoftTenantId: '', microsoftClientId: '', microsoftClientSecret: '', microsoftRefreshToken: '', useUnifiedMicrosoftIntegration: false,
  googleClientId: '', googleClientSecret: '', googleRefreshToken: '',
  sesSmtpHost: '', sesSmtpPort: '587', sesSmtpUser: '', sesSmtpPass: '', sesRegion: '',
  sendgridApiKey: '',
  mailgunApiKey: '', mailgunDomain: '', mailgunHost: '',
};

type TabKey = 'config' | 'logs';

// ── Component ────────────────────────────────────────────────────────────────

export default function EmailSettingsPage() {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<TabKey>('config');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string; dept: string } | null>(null);
  const [connectingMicrosoft, setConnectingMicrosoft] = useState(false);
  const [clearingMsToken, setClearingMsToken] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');

  useEffect(() => {
    setBaseUrl(getBaseUrl());
  }, []);

  // Config state
  const [defaultConfig, setDefaultConfig] = useState<ProviderConfig>({ ...EMPTY_CONFIG });
  const [departments, setDepartments] = useState<Record<string, DepartmentConfig>>({});
  const [expandedDept, setExpandedDept] = useState<string | null>(null);
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});

  // Logs state
  const [logs, setLogs] = useState<EmailLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsPagination, setLogsPagination] = useState({ page: 1, limit: 15, total: 0, totalPages: 0 });
  const [logsFilter, setLogsFilter] = useState({ status: 'all', department: 'all', search: '' });
  const [logsStats, setLogsStats] = useState({ totalSent: 0, totalFailed: 0, totalPending: 0, total: 0 });

  // ── Load config ──
  const loadConfig = useCallback(async () => {
    try {
      setLoading(true);
      const res = await api.get('/settings/email');
      const data = res.data;
      if (data?.default) {
        setDefaultConfig({ ...EMPTY_CONFIG, ...data.default });
      }
      if (data?.departments) {
        const depts: Record<string, DepartmentConfig> = {};
        for (const [key, val] of Object.entries(data.departments)) {
          depts[key] = { ...EMPTY_CONFIG, enabled: true, ...(val as any) };
        }
        setDepartments(depts);
      }
    } catch { /* use defaults */ }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { loadConfig(); }, [loadConfig]);

  // ── Save config ──
  const handleSave = async () => {
    try {
      setSaving(true);
      const payload: any = { default: defaultConfig, departments: {} };
      for (const [key, val] of Object.entries(departments)) {
        if (val.enabled) {
          const { enabled, ...rest } = val;
          payload.departments[key] = rest;
        }
      }
      await api.post('/settings/email', payload);
      toast.success('Email configuration saved');
      loadConfig();
    } catch { toast.error('Failed to save email config'); }
    finally { setSaving(false); }
  };

  // ── Test email ──
  const handleTest = async (dept: string) => {
    try {
      setTesting(dept);
      setTestResult(null);
      const config = dept === 'default' ? defaultConfig : departments[dept];
      const to = config?.defaultFrom || defaultConfig.defaultFrom || defaultConfig.smtpUser;
      if (!to) { toast.error('No sender email configured to send test'); setTesting(null); return; }
      const res = await api.post('/settings/email/test', { to, department: dept === 'default' ? undefined : dept });
      setTestResult({ success: true, message: res.data.message || 'Test email sent!', dept });
      toast.success('Test email sent!');
    } catch (err: any) {
      setTestResult({ success: false, message: err?.response?.data?.details || err?.response?.data?.error || 'Failed', dept });
      toast.error('Test email failed');
    }
    finally { setTesting(null); }
  };

  // ── Connect Microsoft 365 (OAuth) ──
  const handleConnectMicrosoft = async () => {
    try {
      setConnectingMicrosoft(true);
      const res = await api.get('/automation/microsoft/auth-url');
      const authUrl = res.data?.authUrl;
      if (typeof authUrl !== 'string' || !authUrl) {
        throw new Error('Microsoft authorization URL missing');
      }
      window.location.href = authUrl;
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to start Microsoft 365 connection');
      setConnectingMicrosoft(false);
    }
  };

  // ── Clear stored Microsoft refresh token ──
  const handleClearMicrosoftToken = async () => {
    try {
      setClearingMsToken(true);
      await api.post('/settings/email', { default: { microsoftRefreshToken: '' } });
      setDefaultConfig(c => ({ ...c, microsoftRefreshToken: '' }));
      setTestResult(null);
      toast.success('Stored Microsoft refresh token cleared. Click Connect Microsoft 365 to authorize again.');
      loadConfig();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to clear Microsoft token');
    } finally {
      setClearingMsToken(false);
    }
  };

  const handleCopyUrl = async (label: string, value: string) => {
    const ok = await copyToClipboard(value);
    if (ok) toast.success(`${label} copied`);
    else toast.error(`Failed to copy ${label}`);
  };

  // ── Load logs ──
  const loadLogs = useCallback(async (page = 1) => {
    try {
      setLogsLoading(true);
      const params: any = { page, limit: logsPagination.limit };
      if (logsFilter.status !== 'all') params.status = logsFilter.status;
      if (logsFilter.department !== 'all') params.department = logsFilter.department;
      if (logsFilter.search) params.search = logsFilter.search;
      const res = await api.get('/settings/email/logs', { params });
      setLogs(res.data.logs);
      setLogsPagination(res.data.pagination);
      setLogsStats(res.data.stats);
    } catch { toast.error('Failed to load email logs'); }
    finally { setLogsLoading(false); }
  }, [logsFilter, logsPagination.limit]);

  useEffect(() => {
    if (activeTab === 'logs') loadLogs();
  }, [activeTab, logsFilter]);

  // ── Retry email ──
  const handleRetry = async (logId: string) => {
    try {
      await api.post(`/settings/email/logs/${logId}/retry`);
      toast.success('Email queued for retry');
      loadLogs(logsPagination.page);
    } catch { toast.error('Failed to retry email'); }
  };

  // ── Toggle department ──
  const toggleDept = (key: string) => {
    setDepartments(prev => {
      const existing = prev[key];
      if (existing) {
        return { ...prev, [key]: { ...existing, enabled: !existing.enabled } };
      }
      return { ...prev, [key]: { ...EMPTY_CONFIG, enabled: true } };
    });
  };

  // ── Update department field ──
  const updateDeptField = (dept: string, field: string, value: any) => {
    setDepartments(prev => ({
      ...prev,
      [dept]: { ...(prev[dept] || { ...EMPTY_CONFIG, enabled: true }), [field]: value }
    }));
  };

  // ── Render provider fields ──
  const renderProviderFields = (
    config: ProviderConfig,
    onChange: (field: string, value: any) => void,
    prefix: string
  ) => {
    const p = config.provider;
    const toggleSecret = (key: string) => setShowSecrets(s => ({ ...s, [key]: !s[key] }));
    const isDept = prefix.startsWith('dept-');
    const microsoftConnected = Boolean(defaultConfig.microsoftRefreshToken);

    return (
      <div className="space-y-4 mt-4">
        {/* Common: from email & name */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="ent-form-group">
            <label className="ent-label">From email</label>
            <input type="email" className="ent-input" placeholder={isDept ? (defaultConfig.defaultFrom || "noreply@yourcompany.com") : "noreply@yourcompany.com"}
              value={config.defaultFrom} onChange={e => onChange('defaultFrom', e.target.value)} />
          </div>
          <div className="ent-form-group">
            <label className="ent-label">From name</label>
            <input type="text" className="ent-input" placeholder={isDept ? (defaultConfig.fromName || "Applizor ERP") : "Applizor ERP"}
              value={config.fromName} onChange={e => onChange('fromName', e.target.value)} />
          </div>
        </div>

        {/* SMTP fields */}
        {p === 'smtp' && (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">SMTP host</label>
                <input className="ent-input" placeholder={isDept ? (defaultConfig.smtpHost || "smtp.gmail.com") : "smtp.gmail.com"}
                  value={config.smtpHost} onChange={e => onChange('smtpHost', e.target.value)} />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">SMTP port</label>
                <input className="ent-input" placeholder={isDept ? (defaultConfig.smtpPort || "587") : "587"}
                  value={config.smtpPort} onChange={e => onChange('smtpPort', e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">SMTP username</label>
                <input className="ent-input" placeholder={isDept ? (defaultConfig.smtpUser || "user@gmail.com") : "user@gmail.com"}
                  value={config.smtpUser} onChange={e => onChange('smtpUser', e.target.value)} />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">SMTP password</label>
                <div className="relative">
                  <input type={showSecrets[`${prefix}-smtpPass`] ? 'text' : 'password'} className="ent-input pr-10"
                    placeholder={isDept ? (defaultConfig.smtpPass ? "•••••••• (Inherited)" : "App password") : "App password"}
                    value={config.smtpPass} onChange={e => onChange('smtpPass', e.target.value)} />
                  <button type="button" onClick={() => toggleSecret(`${prefix}-smtpPass`)} aria-label="Toggle SMTP password visibility" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#0f172a]">
                    {showSecrets[`${prefix}-smtpPass`] ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}

        {/* Microsoft Graph fields */}
        {p === 'microsoft' && (
          <div className="space-y-4">
            {!isDept && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-900/[0.07] bg-white/60 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${microsoftConnected ? 'bg-[#16a34a]' : 'bg-slate-300'}`}
                    aria-hidden="true"
                  />
                  <span className="text-[12.5px] font-semibold text-[#0f172a]">
                    {microsoftConnected ? 'Refresh token saved' : 'Microsoft 365 not connected'}
                  </span>
                  <span className="text-[12px] text-[#64748b]">
                    {microsoftConnected ? '(masked — use Test to verify it is still valid)' : 'OAuth consent required to send email'}
                  </span>
                </div>
                <PermissionGuard module="Company" action="update">
                  <div className="flex flex-wrap items-center gap-2">
                    {microsoftConnected && (
                      <button
                        type="button"
                        onClick={handleClearMicrosoftToken}
                        disabled={clearingMsToken}
                        className="ent-button-danger h-8 px-3 text-[12px] gap-1.5"
                      >
                        {clearingMsToken ? <Loader2 size={12} className="animate-spin" /> : <Unplug size={12} />}
                        Clear token
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleConnectMicrosoft}
                      disabled={connectingMicrosoft}
                      className="btn-secondary h-8 px-3 text-[12px] gap-1.5"
                    >
                      {connectingMicrosoft ? <Loader2 size={12} className="animate-spin" /> : <MicrosoftLogo className="w-3.5 h-3.5" />}
                      {microsoftConnected ? 'Reconnect Microsoft 365' : 'Connect Microsoft 365'}
                    </button>
                  </div>
                </PermissionGuard>
              </div>
            )}
            {!isDept && (
              <div className="rounded-xl border border-slate-900/[0.07] bg-[#e8f2ff]/60 p-4 space-y-3">
                <div className="flex items-start gap-2.5">
                  <Info size={15} className="text-[#1d4ed8] mt-0.5 shrink-0" aria-hidden="true" />
                  <div className="space-y-1 text-[12px] text-[#334155]">
                    <p className="font-semibold text-[#0f172a]">Azure Entra ID setup (no inbound webhook needed for sending email)</p>
                    <p className="text-[#475569]">
                      Add the Redirect URI below in <strong>Azure Portal → App registrations → Authentication → Web → Redirect URIs</strong>.
                      Grant delegated permissions <code className="font-mono text-[11px] bg-white px-1 py-0.5 rounded border border-slate-900/[0.08]">Mail.Send</code>,{' '}
                      <code className="font-mono text-[11px] bg-white px-1 py-0.5 rounded border border-slate-900/[0.08]">User.Read</code>, and{' '}
                      <code className="font-mono text-[11px] bg-white px-1 py-0.5 rounded border border-slate-900/[0.08]">offline_access</code>.
                      Save any Tenant / Client ID / Secret changes with <strong>Save all</strong> first, then click <strong>Connect Microsoft 365</strong>.
                    </p>
                  </div>
                </div>
                {[
                  {
                    label: 'Email OAuth Redirect URI (required for this page)',
                    value: baseUrl ? `${baseUrl}/api/automation/microsoft/callback` : '',
                  },
                  {
                    label: 'Integrations Redirect URI (for Settings → Integrations)',
                    value: baseUrl ? `${baseUrl}/api/settings/integrations/microsoft/callback` : '',
                  },
                  {
                    label: 'SSO Redirect URI (for Sign in with Microsoft)',
                    value: baseUrl ? `${baseUrl}/api/auth/sso/microsoft/callback` : '',
                  },
                ].map((item) => (
                  <div key={item.label} className="space-y-1">
                    <span className="text-[11.5px] font-medium text-[#475569] block">{item.label}</span>
                    <div className="flex items-stretch gap-2">
                      <code className="flex-1 min-w-0 rounded-lg border border-slate-900/[0.08] bg-white/90 px-3 py-1.5 font-mono text-[12px] text-[#0f172a] break-all">
                        {item.value || 'Resolving…'}
                      </code>
                      <button
                        type="button"
                        disabled={!item.value}
                        onClick={() => handleCopyUrl(item.label, item.value)}
                        aria-label={`Copy ${item.label}`}
                        className="btn-secondary px-2.5 py-1.5 flex items-center gap-1.5"
                      >
                        <Copy size={13} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {isDept && (
              <p className="text-[12px] text-[#64748b]">
                Microsoft 365 OAuth is managed from the default provider above; this department inherits it when credentials are blank.
              </p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">Tenant ID</label>
                <input className="ent-input font-mono" placeholder={isDept ? (defaultConfig.microsoftTenantId || "your-tenant-id or common") : "your-tenant-id or common"}
                  value={config.microsoftTenantId} onChange={e => onChange('microsoftTenantId', e.target.value)} />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Client ID</label>
                <input className="ent-input font-mono" placeholder={isDept ? (defaultConfig.microsoftClientId || "Application (client) ID") : "Application (client) ID"}
                  value={config.microsoftClientId} onChange={e => onChange('microsoftClientId', e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">Client secret</label>
                <div className="relative">
                  <input type={showSecrets[`${prefix}-msSecret`] ? 'text' : 'password'} className="ent-input pr-10 font-mono"
                    placeholder={isDept ? (defaultConfig.microsoftClientSecret ? "•••••••• (Inherited)" : "Client Secret Value") : "Client Secret Value"}
                    value={config.microsoftClientSecret} onChange={e => onChange('microsoftClientSecret', e.target.value)} />
                  <button type="button" onClick={() => toggleSecret(`${prefix}-msSecret`)} aria-label="Toggle client secret visibility" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#0f172a]">
                    {showSecrets[`${prefix}-msSecret`] ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Refresh token</label>
                <div className="relative">
                  <input type={showSecrets[`${prefix}-msRefresh`] ? 'text' : 'password'} className="ent-input pr-10 font-mono"
                    placeholder={isDept ? (defaultConfig.microsoftRefreshToken ? "•••••••• (Inherited)" : "OAuth2 Refresh Token") : "Populated via Connect Microsoft 365"}
                    value={config.microsoftRefreshToken} onChange={e => onChange('microsoftRefreshToken', e.target.value)} />
                  <button type="button" onClick={() => toggleSecret(`${prefix}-msRefresh`)} aria-label="Toggle refresh token visibility" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#0f172a]">
                    {showSecrets[`${prefix}-msRefresh`] ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            </div>
            {!isDept && (
              <label className="flex items-center gap-2.5 rounded-xl border border-slate-900/[0.08] bg-white/75 px-3.5 py-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(config.useUnifiedMicrosoftIntegration)}
                  onChange={(e) => onChange('useUnifiedMicrosoftIntegration', e.target.checked)}
                  className="rounded border-slate-300 text-[#111827] w-4 h-4"
                />
                <span>
                  Reuse <strong className="text-slate-900">Settings → Integrations</strong> Microsoft 365 connection (<code className="font-mono text-[11px]">Mail.Send</code>) when no separate Email OAuth token is saved
                </span>
              </label>
            )}
          </div>
        )}

        {/* Google Workspace fields */}
        {p === 'google' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">Client ID</label>
                <input className="ent-input font-mono" placeholder={isDept ? (defaultConfig.googleClientId || "Google Client ID") : "Google Client ID"}
                  value={config.googleClientId} onChange={e => onChange('googleClientId', e.target.value)} />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Client secret</label>
                <div className="relative">
                  <input type={showSecrets[`${prefix}-gSecret`] ? 'text' : 'password'} className="ent-input pr-10 font-mono"
                    placeholder={isDept ? (defaultConfig.googleClientSecret ? "•••••••• (Inherited)" : "Google Client Secret") : "Google Client Secret"}
                    value={config.googleClientSecret} onChange={e => onChange('googleClientSecret', e.target.value)} />
                  <button type="button" onClick={() => toggleSecret(`${prefix}-gSecret`)} aria-label="Toggle Google client secret visibility" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#0f172a]">
                    {showSecrets[`${prefix}-gSecret`] ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            </div>
            <div className="ent-form-group">
              <label className="ent-label">Refresh token</label>
              <div className="relative">
                <input type={showSecrets[`${prefix}-gRefresh`] ? 'text' : 'password'} className="ent-input pr-10 font-mono"
                  placeholder={isDept ? (defaultConfig.googleRefreshToken ? "•••••••• (Inherited)" : "Google Refresh Token") : "Google Refresh Token"}
                  value={config.googleRefreshToken} onChange={e => onChange('googleRefreshToken', e.target.value)} />
                <button type="button" onClick={() => toggleSecret(`${prefix}-gRefresh`)} aria-label="Toggle Google refresh token visibility" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#0f172a]">
                  {showSecrets[`${prefix}-gRefresh`] ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Amazon SES fields */}
        {p === 'ses' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">SES region</label>
                <input className="ent-input" placeholder={isDept ? (defaultConfig.sesRegion || "us-east-1") : "us-east-1"}
                  value={config.sesRegion} onChange={e => onChange('sesRegion', e.target.value)} />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">SMTP host</label>
                <input className="ent-input" placeholder={isDept ? (defaultConfig.sesSmtpHost || "email-smtp.us-east-1.amazonaws.com") : "email-smtp.us-east-1.amazonaws.com"}
                  value={config.sesSmtpHost} onChange={e => onChange('sesSmtpHost', e.target.value)} />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">SMTP port</label>
                <input className="ent-input" placeholder={isDept ? (defaultConfig.sesSmtpPort || "587") : "587"}
                  value={config.sesSmtpPort} onChange={e => onChange('sesSmtpPort', e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">SMTP username</label>
                <input className="ent-input" placeholder={isDept ? (defaultConfig.sesSmtpUser || "SES SMTP Username") : "SES SMTP Username"}
                  value={config.sesSmtpUser} onChange={e => onChange('sesSmtpUser', e.target.value)} />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">SMTP password</label>
                <div className="relative">
                  <input type={showSecrets[`${prefix}-sesPass`] ? 'text' : 'password'} className="ent-input pr-10"
                    placeholder={isDept ? (defaultConfig.sesSmtpPass ? "•••••••• (Inherited)" : "SES SMTP Password") : "SES SMTP Password"}
                    value={config.sesSmtpPass} onChange={e => onChange('sesSmtpPass', e.target.value)} />
                  <button type="button" onClick={() => toggleSecret(`${prefix}-sesPass`)} aria-label="Toggle SES password visibility" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#0f172a]">
                    {showSecrets[`${prefix}-sesPass`] ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* SendGrid fields */}
        {p === 'sendgrid' && (
          <div className="ent-form-group">
            <label className="ent-label">SendGrid API key</label>
            <div className="relative">
              <input type={showSecrets[`${prefix}-sgKey`] ? 'text' : 'password'} className="ent-input pr-10 font-mono"
                placeholder={isDept ? (defaultConfig.sendgridApiKey ? "•••••••• (Inherited)" : "SG.xxxxxxx") : "SG.xxxxxxx"}
                value={config.sendgridApiKey} onChange={e => onChange('sendgridApiKey', e.target.value)} />
              <button type="button" onClick={() => toggleSecret(`${prefix}-sgKey`)} aria-label="Toggle SendGrid API key visibility" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#0f172a]">
                {showSecrets[`${prefix}-sgKey`] ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </div>
        )}

        {/* Mailgun fields */}
        {p === 'mailgun' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">API key</label>
                <div className="relative">
                  <input type={showSecrets[`${prefix}-mgKey`] ? 'text' : 'password'} className="ent-input pr-10 font-mono"
                    placeholder={isDept ? (defaultConfig.mailgunApiKey ? "•••••••• (Inherited)" : "key-xxxxxxx") : "key-xxxxxxx"}
                    value={config.mailgunApiKey} onChange={e => onChange('mailgunApiKey', e.target.value)} />
                  <button type="button" onClick={() => toggleSecret(`${prefix}-mgKey`)} aria-label="Toggle Mailgun API key visibility" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#0f172a]">
                    {showSecrets[`${prefix}-mgKey`] ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Domain</label>
                <input className="ent-input" placeholder={isDept ? (defaultConfig.mailgunDomain || "mg.yourcompany.com") : "mg.yourcompany.com"}
                  value={config.mailgunDomain} onChange={e => onChange('mailgunDomain', e.target.value)} />
              </div>
            </div>
            <div className="ent-form-group">
              <label className="ent-label">API host (optional)</label>
              <input className="ent-input" placeholder={isDept ? (defaultConfig.mailgunHost || "api.mailgun.net (default)") : "api.mailgun.net (default) or api.eu.mailgun.net"}
                value={config.mailgunHost} onChange={e => onChange('mailgunHost', e.target.value)} />
            </div>
          </div>
        )}
      </div>
    );
  };

  if (loading) return (
    <div className="flex justify-center items-center min-h-[400px]"><LoadingSpinner /></div>
  );

  return (
    <div className="space-y-5 pb-12 animate-fade-in">
      <PageHeader
        title="Email configuration"
        subtitle="Multi-department routing, multi-provider support, and audit logs"
        icon={Mail}
        actions={
          <>
            <Link
              href="/settings/email-templates"
              className="btn-secondary gap-1.5 whitespace-nowrap"
            >
              <FileText size={14} aria-hidden="true" />
              Manage templates
            </Link>
            {activeTab === 'config' && (
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="btn-primary gap-1.5 whitespace-nowrap"
              >
                {saving ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
                Save all
              </button>
            )}
          </>
        }
      />

      {/* Segmented Tab Switcher */}
      <div className="ent-seg-tabs" role="tablist" aria-label="Email settings sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'config'}
          data-active={activeTab === 'config'}
          onClick={() => setActiveTab('config')}
          className="ent-seg-tab"
        >
          Configuration
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'logs'}
          data-active={activeTab === 'logs'}
          onClick={() => setActiveTab('logs')}
          className="ent-seg-tab inline-flex items-center gap-1.5"
        >
          Audit logs
          {logsStats.total > 0 && (
            <span className="ent-badge ent-badge-neutral px-1.5 py-0 text-[10.5px] tabular-nums">{logsStats.total}</span>
          )}
        </button>
      </div>

      {/* ─── CONFIG TAB ─── */}
      {activeTab === 'config' && (
        <div className="space-y-5">

          {/* Default Global Config */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>Default global email provider</CardTitle>
                  <CardDescription>Fallback email config used when no department-specific override is set</CardDescription>
                </div>
                <button
                  type="button"
                  onClick={() => handleTest('default')}
                  disabled={testing !== null}
                  className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                >
                  {testing === 'default' ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                  Send test
                </button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="space-y-2 mb-4">
                <label className="ent-label">Email provider</label>
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2">
                  {PROVIDERS.map(p => {
                    const active = defaultConfig.provider === p.value;
                    return (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => setDefaultConfig(c => ({ ...c, provider: p.value }))}
                        className={`px-3 py-2.5 rounded-lg text-[12px] font-medium border transition-all flex items-center gap-1.5 justify-center whitespace-nowrap ${
                          active
                            ? 'border-[#111827] bg-[#111827] text-white shadow-[0_6px_14px_-4px_rgba(17,24,39,0.35)]'
                            : 'border-slate-900/[0.08] bg-white/75 text-[#475569] hover:border-slate-900/[0.16] hover:text-[#0f172a]'
                        }`}
                      >
                        <p.icon size={13} aria-hidden="true" /> {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {renderProviderFields(defaultConfig, (f, v) => setDefaultConfig(c => ({ ...c, [f]: v })), 'default')}

              {testResult && testResult.dept === 'default' && (
                <div className={`mt-4 p-3.5 rounded-xl text-[12.5px] flex flex-wrap items-center justify-between gap-2 font-medium border ${
                  testResult.success
                    ? 'bg-[#e6f7ee] text-[#15803d] border-[#bbf7d0]'
                    : 'bg-[#fdecec] text-[#be123c] border-[#fecdd3]'
                }`}>
                  <div className="flex items-start gap-2">
                    {testResult.success ? <CheckCircle size={15} className="mt-0.5 shrink-0" /> : <XCircle size={15} className="mt-0.5 shrink-0" />}
                    <div>
                      <p>{testResult.message}</p>
                      {!testResult.success && testResult.message.includes('invalid_grant') && (
                        <p className="text-[11.5px] opacity-85 mt-1 font-normal">
                          The stored refresh token expired or was revoked. Confirm the Redirect URI above is registered in Azure (without double slash), click Save all if credentials changed, then reconnect.
                        </p>
                      )}
                    </div>
                  </div>
                  {!testResult.success && testResult.message.includes('invalid_grant') && defaultConfig.provider === 'microsoft' && (
                    <button
                      type="button"
                      onClick={handleConnectMicrosoft}
                      disabled={connectingMicrosoft}
                      className="btn-secondary h-8 px-3 text-[12px] gap-1.5"
                    >
                      {connectingMicrosoft ? <Loader2 size={12} className="animate-spin" /> : <MicrosoftLogo className="w-3.5 h-3.5" />}
                      Reconnect Microsoft 365
                    </button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Department Overrides */}
          <Card>
            <CardHeader>
              <CardTitle>Department email routing</CardTitle>
              <CardDescription>Override the default config per department. Disabled departments inherit the global default.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {DEPARTMENTS.map(dept => {
                const deptConfig = departments[dept.key];
                const isEnabled = deptConfig?.enabled || false;
                const isExpanded = expandedDept === dept.key;
                return (
                  <div
                    key={dept.key}
                    className={`rounded-xl border transition-all ${
                      isEnabled
                        ? 'border-slate-900/[0.12] bg-white/85 shadow-[var(--shadow-sm)]'
                        : 'border-slate-900/[0.06] bg-white/50'
                    }`}
                  >
                    <div
                      className="flex items-center justify-between gap-3 p-4 cursor-pointer"
                      onClick={() => isEnabled && setExpandedDept(isExpanded ? null : dept.key)}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-9 h-9 rounded-full bg-[#eef2f6] flex items-center justify-center text-base shrink-0">
                          {dept.icon}
                        </span>
                        <div className="min-w-0">
                          <p className="text-[13.5px] font-semibold text-[#0f172a] truncate">{dept.label}</p>
                          <p className="text-[12px] text-[#64748b] truncate">{dept.desc}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        {isEnabled && (
                          <span className="ent-badge ent-badge-info uppercase">
                            {deptConfig?.provider || 'SMTP'}
                          </span>
                        )}
                        <div onClick={(e) => e.stopPropagation()}>
                          <Switch
                            checked={isEnabled}
                            onCheckedChange={() => toggleDept(dept.key)}
                            ariaLabel={`Enable custom email config for ${dept.label}`}
                          />
                        </div>
                      </div>
                    </div>

                    {isEnabled && isExpanded && deptConfig && (
                      <div className="px-4 pb-4 border-t border-slate-900/[0.06]">
                        <div className="mt-3 p-3 rounded-lg bg-[#e8f2ff]/70 border border-slate-900/[0.06] text-[12px] text-[#1e3a8a] flex items-center gap-2">
                          <Info size={14} className="shrink-0 text-[#1d4ed8]" aria-hidden="true" />
                          <span>Credentials (Tenant ID, Client ID, secrets, tokens, passwords) inherit the global default config if left blank.</span>
                        </div>

                        <div className="space-y-1.5 mt-4">
                          <label className="ent-label">Provider for {dept.label}</label>
                          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2">
                            {PROVIDERS.map(p => {
                              const active = deptConfig.provider === p.value;
                              return (
                                <button
                                  key={p.value}
                                  type="button"
                                  onClick={() => updateDeptField(dept.key, 'provider', p.value)}
                                  className={`px-2.5 py-2 rounded-lg text-[11.5px] font-medium border transition-all flex items-center gap-1.5 justify-center whitespace-nowrap ${
                                    active
                                      ? 'border-[#111827] bg-[#111827] text-white'
                                      : 'border-slate-900/[0.08] bg-white/75 text-[#475569] hover:border-slate-900/[0.16] hover:text-[#0f172a]'
                                  }`}
                                >
                                  <p.icon size={12} aria-hidden="true" /> {p.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        {renderProviderFields(deptConfig, (f, v) => updateDeptField(dept.key, f, v), `dept-${dept.key}`)}

                        <div className="mt-4 flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            onClick={() => handleTest(dept.key)}
                            disabled={testing !== null}
                            className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                          >
                            {testing === dept.key ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
                            Test {dept.label}
                          </button>
                          {testResult && testResult.dept === dept.key && (
                            <span className={`text-[12px] font-medium flex items-center gap-1.5 ${testResult.success ? 'text-[#15803d]' : 'text-[#be123c]'}`}>
                              {testResult.success ? <CheckCircle size={13} /> : <XCircle size={13} />} {testResult.message}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </CardContent>
          </Card>

          {/* Info panel */}
          <Card>
            <CardHeader><CardTitle>Email routing logic</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4 text-[12.5px] leading-relaxed text-[#475569]">
              <div className="flex gap-3 items-start">
                <span className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0 mt-0.5">
                  <Shield size={15} aria-hidden="true" />
                </span>
                <div>
                  <h4 className="font-semibold text-[#0f172a] mb-0.5">Automatic department detection</h4>
                  <p>Invoice emails route to <strong>Accounts</strong>, payslips to <strong>HR</strong>, ticket replies to <strong>Support</strong>, and quotations to <strong>Sales</strong>.</p>
                </div>
              </div>
              <div className="flex gap-3 items-start">
                <span className="w-8 h-8 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0 mt-0.5">
                  <Building2 size={15} aria-hidden="true" />
                </span>
                <div>
                  <h4 className="font-semibold text-[#0f172a] mb-0.5">Inherit or override</h4>
                  <p>If a department has no custom config, it inherits the <strong>Default global</strong> provider settings. Enable a department toggle to customize credentials.</p>
                </div>
              </div>
              <div className="flex gap-3 items-start">
                <span className="w-8 h-8 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0 mt-0.5">
                  <Zap size={15} aria-hidden="true" />
                </span>
                <div>
                  <h4 className="font-semibold text-[#0f172a] mb-0.5">Asynchronous queue</h4>
                  <p>All emails go through a background queue with automatic retry (up to 5 attempts). Failed emails can be retried from the Audit logs tab.</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* ─── LOGS TAB ─── */}
      {activeTab === 'logs' && (
        <div className="space-y-4">

          {/* Stats Strip */}
          <div className="ent-kpi-strip grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-slate-900/[0.06]">
            <div className="ent-kpi-cell flex items-center justify-between gap-3">
              <div>
                <p className="text-[12px] font-medium text-[#64748b]">Total emails</p>
                <p className="text-[22px] font-semibold text-[#0f172a] tabular-nums mt-0.5">{logsStats.total}</p>
              </div>
              <span className="w-9 h-9 rounded-full bg-[#eef2f6] text-[#334155] flex items-center justify-center shrink-0">
                <Mail size={16} aria-hidden="true" />
              </span>
            </div>
            <div className="ent-kpi-cell flex items-center justify-between gap-3">
              <div>
                <p className="text-[12px] font-medium text-[#64748b]">Sent</p>
                <p className="text-[22px] font-semibold text-[#15803d] tabular-nums mt-0.5">{logsStats.totalSent}</p>
              </div>
              <span className="w-9 h-9 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
                <MailCheck size={16} aria-hidden="true" />
              </span>
            </div>
            <div className="ent-kpi-cell flex items-center justify-between gap-3">
              <div>
                <p className="text-[12px] font-medium text-[#64748b]">Failed</p>
                <p className="text-[22px] font-semibold text-[#be123c] tabular-nums mt-0.5">{logsStats.totalFailed}</p>
              </div>
              <span className="w-9 h-9 rounded-full bg-[#fdecec] text-[#be123c] flex items-center justify-center shrink-0">
                <MailX size={16} aria-hidden="true" />
              </span>
            </div>
            <div className="ent-kpi-cell flex items-center justify-between gap-3">
              <div>
                <p className="text-[12px] font-medium text-[#64748b]">Pending</p>
                <p className="text-[22px] font-semibold text-[#c2410c] tabular-nums mt-0.5">{logsStats.totalPending}</p>
              </div>
              <span className="w-9 h-9 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                <Clock size={16} aria-hidden="true" />
              </span>
            </div>
          </div>

          {/* Filters */}
          <div className="ent-card p-3 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" aria-hidden="true" />
              <input
                className="ent-input pl-9 h-9"
                placeholder="Search recipient, subject, sender…"
                value={logsFilter.search}
                onChange={e => setLogsFilter(f => ({ ...f, search: e.target.value }))}
              />
            </div>
            <div className="w-44">
              <CustomSelect
                searchable={false}
                ariaLabel="Filter by email status"
                value={logsFilter.status}
                onChange={val => setLogsFilter(f => ({ ...f, status: val }))}
                options={[
                  { label: 'All statuses', value: 'all' },
                  { label: 'Sent', value: 'sent' },
                  { label: 'Failed', value: 'failed' },
                  { label: 'Pending', value: 'pending' },
                ]}
              />
            </div>
            <div className="w-56">
              <CustomSelect
                ariaLabel="Filter by department"
                value={logsFilter.department}
                onChange={val => setLogsFilter(f => ({ ...f, department: val }))}
                options={[
                  { label: 'All departments', value: 'all' },
                  ...DEPARTMENTS.map(d => ({ label: d.label, value: d.key })),
                  { label: 'Default', value: 'default' },
                ]}
              />
            </div>
            <button
              type="button"
              onClick={() => loadLogs(logsPagination.page)}
              className="btn-secondary h-9 px-3.5 text-[12px] gap-1.5 whitespace-nowrap"
            >
              <RefreshCw size={13} aria-hidden="true" /> Refresh
            </button>
          </div>

          {/* Logs Table */}
          {logsLoading ? (
            <div className="ent-card flex justify-center items-center py-16"><LoadingSpinner /></div>
          ) : logs.length === 0 ? (
            <EmptyState
              icon={Mail}
              title="No email logs found"
              description="Emails will appear here as they are queued and sent."
            />
          ) : (
            <div className="ent-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="ent-table">
                  <thead>
                    <tr>
                      <th className="text-left">Recipient</th>
                      <th className="text-left">Subject</th>
                      <th className="text-left">Department</th>
                      <th className="text-left">Status</th>
                      <th className="text-left">Sent at</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map(log => (
                      <tr key={log.id}>
                        <td>
                          <p className="text-[13px] font-medium text-[#0f172a] truncate max-w-[200px]">{log.recipient}</p>
                          <p className="text-[11.5px] text-[#64748b] truncate max-w-[200px]">{log.sender}</p>
                        </td>
                        <td>
                          <p className="text-[13px] text-[#334155] truncate max-w-[260px]">{log.subject}</p>
                        </td>
                        <td>
                          <span className="ent-badge ent-badge-info capitalize">
                            {log.department}
                          </span>
                        </td>
                        <td>
                          <span className={`ent-badge capitalize ${
                            log.status === 'sent' ? 'ent-badge-success'
                              : log.status === 'failed' ? 'ent-badge-danger'
                                : 'ent-badge-warning'
                          }`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${
                              log.status === 'sent' ? 'bg-[#16a34a]'
                                : log.status === 'failed' ? 'bg-[#e11d48]'
                                  : 'bg-[#ea580c]'
                            }`} aria-hidden="true" />
                            {log.status}
                          </span>
                          {log.errorMessage && (
                            <p className="text-[11px] text-[#be123c] mt-1 truncate max-w-[180px]" title={log.errorMessage}>
                              {log.errorMessage}
                            </p>
                          )}
                        </td>
                        <td>
                          <p className="text-[12px] text-[#475569] tabular-nums">{formatDateTime(log.sentAt, { locale: 'en-IN', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
                          {log.attempts > 1 && <p className="text-[11px] text-[#64748b]">{log.attempts} attempts</p>}
                        </td>
                        <td className="text-right">
                          {(log.status === 'failed' || log.status === 'pending') && (
                            <button
                              type="button"
                              onClick={() => handleRetry(log.id)}
                              className="btn-secondary h-7 px-2.5 text-[11.5px] gap-1 whitespace-nowrap"
                            >
                              <RefreshCw size={11} aria-hidden="true" /> Retry
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {logsPagination.totalPages > 1 && (
                <Pagination
                  page={logsPagination.page}
                  pageSize={logsPagination.limit}
                  total={logsPagination.total}
                  onPageChange={loadLogs}
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
