'use client';

import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { auth, useAuth } from '@/lib/auth';
import { getBaseUrl } from '@/lib/utils/url';
import { Chrome, ShieldAlert, KeyRound, Building2 } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { MicrosoftLogo } from '@/components/ui/MicrosoftLogo';

// Backend redirects here with ?error=<code>. Known Microsoft SSO codes get a
// friendly message; unknown snake_case codes are humanized instead of being
// shown raw. Google/SAML flows already pass human-readable messages.
const SSO_ERROR_MESSAGES: Record<string, string> = {
  microsoft_sso_not_configured:
    'Microsoft sign-in is not configured for this workspace. Contact your administrator.',
  invalid_state: 'Your Microsoft sign-in session expired. Please try again.',
  microsoft_sso_failed: 'Microsoft sign-in failed. Please try again.',
  microsoft_sso_user_not_registered:
    'No Applizor account matches your Microsoft email. Contact your administrator.',
  microsoft_sso_user_inactive: 'Your account is inactive. Contact your administrator.',
  microsoft_sso_domain_not_allowed:
    'Your Microsoft account domain is not allowed to sign in to this workspace.',
  access_denied: 'Microsoft sign-in was cancelled.',
};

function formatSsoError(raw: string): string {
  const message = SSO_ERROR_MESSAGES[raw];
  if (message) return message;
  if (/^[a-z0-9]+(_[a-z0-9]+)+$/.test(raw)) {
    const text = raw.replace(/_/g, ' ');
    return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
  }
  return raw;
}

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { setUser } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // SAML State
  const [showSamlModal, setShowSamlModal] = useState(false);
  const [samlDomain, setSamlDomain] = useState('');

  useEffect(() => {
    const errParam = searchParams.get('error');
    if (errParam) {
      setError(formatSsoError(decodeURIComponent(errParam)));
    }
  }, [searchParams]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await auth.login(email, password);
      // Publish the session to AuthProvider so the client-side navigation to
      // /dashboard already has the user + permissions (no refetch needed).
      setUser(res.user);
      router.push('/dashboard');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = () => {
    const backendUrl = getBaseUrl();
    window.location.href = `${backendUrl}/api/auth/sso/google`;
  };

  const handleMicrosoftLogin = () => {
    const backendUrl = getBaseUrl();
    window.location.href = `${backendUrl}/api/auth/sso/microsoft`;
  };

  const handleSamlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!samlDomain) return;

    let domain = samlDomain.trim();
    if (domain.includes('@')) {
      domain = domain.split('@')[1];
    }

    const backendUrl = getBaseUrl();
    window.location.href = `${backendUrl}/api/auth/sso/saml/login?domain=${encodeURIComponent(domain)}`;
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 md:p-6">
      <div className="max-w-5xl w-full grid grid-cols-1 md:grid-cols-12 rounded-[14px] overflow-hidden border border-white bg-white/[0.82] shadow-[0_28px_64px_-20px_rgba(15,23,42,0.18),0_4px_16px_-4px_rgba(15,23,42,0.06)]">
        {/* Left Form Panel */}
        <div className="md:col-span-6 p-7 sm:p-10 space-y-6 bg-white/[0.78]">
          <div className="flex items-center gap-2.5 mb-2">
            <div className="w-8 h-8 bg-[#111827] rounded-full flex items-center justify-center shadow-[0_6px_14px_-4px_rgba(17,24,39,0.42)]">
              <span className="text-[14px] font-bold text-white leading-none">A</span>
            </div>
            <div>
              <p className="text-[14px] font-semibold tracking-[-0.02em] text-[#0f172a] leading-tight">Applizor</p>
              <p className="text-[11px] text-[#64748b] leading-tight">Softech ERP</p>
            </div>
          </div>

          <div className="flex flex-col items-start gap-1">
            <h2 className="text-[24px] font-semibold text-[#0f172a] tracking-[-0.03em] leading-tight">
              Sign in
            </h2>
            <p className="text-[13px] text-[#64748b]">Enter your work credentials or continue with SSO</p>
          </div>
          <form className="space-y-4" onSubmit={handleSubmit}>
            {error && (
              <div className="bg-[#fdecec] border border-white text-[#be123c] px-3.5 py-2.5 rounded-xl text-[12.5px] font-medium flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[#e11d48] shrink-0" />
                {error}
              </div>
            )}
            <div className="space-y-3.5">
              <div>
                <label htmlFor="email" className="ent-label mb-1.5">
                  Email address
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="ent-input h-10"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="password" className="ent-label">
                    Password
                  </label>
                  <a
                    href="/forgot-password"
                    className="text-[12px] font-medium text-[#475569] hover:text-[#0f172a]"
                  >
                    Forgot password?
                  </a>
                </div>
                <input
                  id="password"
                  name="password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="ent-input h-10"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="btn-primary w-full h-10 text-[13px]"
            >
              {loading ? 'Signing in...' : 'Sign in'}
            </button>

            <div className="relative my-4">
              <div className="absolute inset-0 flex items-center" aria-hidden="true">
                <div className="w-full border-t border-slate-900/[0.08]" />
              </div>
              <div className="relative flex justify-center">
                <span className="bg-white px-3 text-[#64748b] font-medium text-[11.5px]">Or continue with</span>
              </div>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={handleMicrosoftLogin}
                className="btn-secondary w-full h-10 gap-2"
              >
                <MicrosoftLogo className="w-4 h-4" />
                Sign in with Microsoft
              </button>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  className="btn-secondary h-10 gap-2"
                >
                  <Chrome className="w-4 h-4 text-rose-500" />
                  Google
                </button>
                <button
                  type="button"
                  onClick={() => setShowSamlModal(true)}
                  className="btn-secondary h-10 gap-2"
                >
                  <Building2 className="w-4 h-4 text-[#111827]" />
                  SAML SSO
                </button>
              </div>
            </div>

            <div className="text-center pt-1">
              <a
                href="/register"
                className="text-[12.5px] font-medium text-[#475569] hover:text-[#0f172a]"
              >
                Don&apos;t have an account? <span className="text-[#0f172a] font-semibold">Register</span>
              </a>
            </div>
          </form>
        </div>

        {/* Right Slide 02 Pastel Aurora Showcase */}
        <div
          className="hidden md:flex md:col-span-6 p-9 flex-col justify-between relative overflow-hidden"
          style={{
            backgroundImage:
              'radial-gradient(ellipse 70% 60% at 15% 15%, rgba(196,224,255,0.85) 0%, transparent 65%), radial-gradient(ellipse 65% 55% at 85% 20%, rgba(232,214,255,0.8) 0%, transparent 65%), radial-gradient(ellipse 70% 60% at 75% 88%, rgba(255,222,202,0.88) 0%, transparent 65%), linear-gradient(135deg, #eef4ff 0%, #fff2eb 50%, #f3ecff 100%)',
          }}
        >
          <div className="space-y-3">
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-white/80 border border-white text-[11px] font-medium text-[#0f172a] shadow-[0_4px_12px_-4px_rgba(15,23,42,0.08)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#16a34a] live-pulse-dot" />
              One workspace · Real-time sync
            </span>
            <h1 className="text-[26px] font-semibold tracking-[-0.03em] leading-[1.2] text-[#0f172a]">
              Finance, people &amp; delivery in one calm workspace.
            </h1>
            <p className="text-[13px] text-[#475569] leading-relaxed max-w-sm">
              Multi-tenant ERP engineered for GST billing, payroll compliance, CRM pipelines, and collaborative execution.
            </p>
          </div>

          {/* Floating mini preview card */}
          <div className="ent-card p-5 space-y-3 my-6">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-[#64748b]">Monthly overview</span>
              <span className="ent-badge ent-badge-success">Live</span>
            </div>
            <div className="flex items-end gap-2 h-14">
              {[36, 52, 44, 68, 58, 86, 72].map((h, i) => (
                <div
                  key={i}
                  className={`flex-1 rounded-full ${i === 5 ? 'bg-[#111827]' : 'bg-slate-900/15'}`}
                  style={{ height: `${h}%` }}
                />
              ))}
            </div>
            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-900/[0.06] text-[11.5px]">
              <div>
                <p className="text-[#64748b]">GST Billing</p>
                <p className="font-semibold text-[#0f172a] mt-0.5">INR-first</p>
              </div>
              <div>
                <p className="text-[#64748b]">Projects</p>
                <p className="font-semibold text-[#0f172a] mt-0.5">Live Kanban</p>
              </div>
              <div>
                <p className="text-[#64748b]">Portal</p>
                <p className="font-semibold text-[#0f172a] mt-0.5">Client sync</p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11.5px] text-[#475569]">
            <span>Built for speed &amp; clarity</span>
            <span>·</span>
            <span>Applizor Softech ERP</span>
          </div>
        </div>
      </div>

      {/* SAML Initiation Modal */}
      <Dialog
        isOpen={showSamlModal}
        onClose={() => setShowSamlModal(false)}
        title="Enterprise SAML authentication"
        subtitle="Redirect to your organization Identity Provider"
        icon={<Building2 size={16} />}
        maxWidth="sm"
      >
        <form onSubmit={handleSamlSubmit} className="space-y-4">
          <p className="text-[12.5px] text-[#475569] leading-relaxed">
            Enter your work email or company domain name (e.g. <code>acme.com</code>) to initiate single sign-on with your Identity Provider.
          </p>
          <div className="ent-form-group">
            <label className="ent-label mb-1.5">
              Domain or work email
            </label>
            <input
              type="text"
              required
              placeholder="e.g. acme.com or john@company.com"
              value={samlDomain}
              onChange={(e) => setSamlDomain(e.target.value)}
              className="ent-input"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-900/[0.06]">
            <button
              type="button"
              onClick={() => setShowSamlModal(false)}
              className="btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary gap-1.5"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Continue to IdP
            </button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-slate-900/15 border-t-[#111827]"></div>
      </div>
    }>
      <LoginContent />
    </Suspense>
  );
}
