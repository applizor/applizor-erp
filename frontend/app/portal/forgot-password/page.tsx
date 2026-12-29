'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowLeft, MailCheck } from 'lucide-react';
import PortalAuthScreen from '@/components/portal/PortalAuthScreen';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { requestPortalPasswordReset } from '@/lib/api/portal-auth';

/**
 * Always shows the same generic message to prevent email enumeration.
 */
const GENERIC_SUCCESS_MESSAGE =
  'If an account exists for this email, we have sent password reset instructions.';

export default function PortalForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    const cleanEmail = email.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      await requestPortalPasswordReset(cleanEmail);
      setSent(true);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <PortalAuthScreen
      title="Reset your password"
      subtitle="Enter your portal email address and we will send you a password reset link."
    >
      {sent ? (
        <div role="status" aria-live="polite" className="space-y-5">
          <div className="flex items-start gap-3 p-4 rounded-xl text-[13px] font-medium bg-[#e6f7ee] text-[#15803d] border border-white">
            <MailCheck size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>{GENERIC_SUCCESS_MESSAGE}</span>
          </div>
          <Link href="/portal/login" className="btn-secondary w-full h-10 gap-1.5">
            <ArrowLeft size={14} aria-hidden="true" /> Back to login
          </Link>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={handleSubmit} noValidate>
          <div className="ent-form-group">
            <label htmlFor="email" className="ent-label mb-1.5">
              Email address
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@company.com"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={`ent-input h-10 text-[13.5px]${error ? ' ent-input-error' : ''}`}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'forgot-password-error' : undefined}
            />
          </div>

          {error && (
            <div
              id="forgot-password-error"
              role="alert"
              className="flex items-start gap-2 rounded-xl bg-[#fdecec] border border-white px-3.5 py-2.5 text-[12.5px] font-medium text-[#be123c]"
            >
              <AlertCircle size={15} className="shrink-0 mt-0.5 text-[#e11d48]" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <button type="submit" disabled={loading} aria-busy={loading} className="btn-primary w-full h-10 gap-2 text-[13px]">
            {loading ? (
              <>
                <LoadingSpinner size="sm" />
                <span>Sending link...</span>
              </>
            ) : (
              'Send reset link'
            )}
          </button>
        </form>
      )}

      {!sent && (
        <div className="mt-6 pt-4 border-t border-slate-900/[0.06] text-center">
          <Link
            href="/portal/login"
            className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#475569] hover:text-[#0f172a]"
          >
            <ArrowLeft size={14} aria-hidden="true" /> Back to login
          </Link>
        </div>
      )}
    </PortalAuthScreen>
  );
}
