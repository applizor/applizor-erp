'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, MailCheck } from 'lucide-react';
import PortalAuthScreen from '@/components/portal/PortalAuthScreen';
import { requestPortalPasswordReset } from '@/lib/api/portal-auth';

/**
 * Hamesha same message — chahe email registered ho ya na ho (email enumeration
 * se bachne ke liye). Backend ka message bhi ho to bhi yahi constant dikhta hai.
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

    setLoading(true);
    setError('');

    try {
      await requestPortalPasswordReset(email.trim());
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
      subtitle="Enter your portal email address and we will send you a reset link."
    >
      {sent ? (
        <div role="status" aria-live="polite" className="space-y-5">
          <div className="flex items-start gap-3 p-4 rounded-md text-sm bg-emerald-50 text-emerald-700 border border-emerald-100">
            <MailCheck size={18} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
            <span>{GENERIC_SUCCESS_MESSAGE}</span>
          </div>
          <Link href="/portal/login" className="ent-button-secondary w-full">
            Back to login
          </Link>
        </div>
      ) : (
        <form className="space-y-5" onSubmit={handleSubmit} noValidate>
          <div className="ent-form-group">
            <label htmlFor="email" className="ent-label">
              Email address
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={`ent-input${error ? ' ent-input-error' : ''}`}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'forgot-password-error' : undefined}
            />
          </div>

          {error && (
            <p
              id="forgot-password-error"
              role="alert"
              className="p-3 rounded-md text-sm bg-rose-50 text-rose-700 border border-rose-100"
            >
              {error}
            </p>
          )}

          <button type="submit" disabled={loading} aria-busy={loading} className="ent-button-primary w-full">
            {loading ? 'Sending link...' : 'Send reset link'}
          </button>
        </form>
      )}

      {!sent && (
        <div className="mt-6 text-center">
          <Link
            href="/portal/login"
            className="inline-flex items-center gap-1 text-sm font-medium text-primary-600 hover:text-primary-500"
          >
            <ArrowLeft size={14} aria-hidden="true" /> Back to login
          </Link>
        </div>
      )}
    </PortalAuthScreen>
  );
}
