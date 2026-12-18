'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, KeyRound } from 'lucide-react';
import PortalAuthScreen from '@/components/portal/PortalAuthScreen';
import { useToast } from '@/hooks/useToast';
import { resetPortalPassword } from '@/lib/api/portal-auth';
import {
  PASSWORD_HINT,
  validateNewPassword,
  validatePasswordConfirmation,
} from '@/lib/password-policy';

interface FieldErrors {
  password?: string;
  confirm?: string;
}

export default function PortalResetPasswordPage({
  searchParams,
}: {
  searchParams: { token?: string };
}) {
  const router = useRouter();
  const toast = useToast();
  const token = searchParams?.token || '';

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    const nextErrors: FieldErrors = {
      password: validateNewPassword(password) || undefined,
      confirm: validatePasswordConfirmation(password, confirmPassword) || undefined,
    };
    setFieldErrors(nextErrors);
    setFormError('');
    if (nextErrors.password || nextErrors.confirm) return;

    setLoading(true);
    try {
      await resetPortalPassword(token, password);
      toast.success('Password reset successfully. Please sign in with your new password.');
      router.push('/portal/login');
    } catch (err: any) {
      setFormError(
        err.response?.data?.error ||
          'This reset link is invalid or has expired. Please request a new one.'
      );
    } finally {
      setLoading(false);
    }
  };

  // Token hi nahi aaya — form dikhane ka koi matlab nahi, seedha error + naya link.
  if (!token) {
    return (
      <PortalAuthScreen title="Reset your password">
        <div className="space-y-5">
          <div
            role="alert"
            className="flex items-start gap-3 p-4 rounded-md text-sm bg-rose-50 text-rose-700 border border-rose-100"
          >
            <AlertCircle size={18} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              This reset link is invalid or has expired. Request a new link to continue.
            </span>
          </div>
          <Link href="/portal/forgot-password" className="ent-button-primary w-full">
            Request a new link
          </Link>
          <Link
            href="/portal/login"
            className="inline-flex items-center justify-center gap-1 w-full text-sm font-medium text-primary-600 hover:text-primary-500"
          >
            <ArrowLeft size={14} aria-hidden="true" /> Back to login
          </Link>
        </div>
      </PortalAuthScreen>
    );
  }

  return (
    <PortalAuthScreen title="Set new password" subtitle="Choose a new password for your portal account.">
      <form className="space-y-5" onSubmit={handleSubmit} noValidate>
        {formError && (
          <div
            role="alert"
            className="flex items-start gap-3 p-4 rounded-md text-sm bg-rose-50 text-rose-700 border border-rose-100"
          >
            <AlertCircle size={18} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <p>{formError}</p>
              <Link
                href="/portal/forgot-password"
                className="font-medium underline underline-offset-2 hover:no-underline"
              >
                Request a new reset link
              </Link>
            </div>
          </div>
        )}

        <div className="ent-form-group">
          <label htmlFor="password" className="ent-label">
            New password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={`ent-input${fieldErrors.password ? ' ent-input-error' : ''}`}
            aria-invalid={fieldErrors.password ? true : undefined}
            aria-describedby={`password-hint${fieldErrors.password ? ' password-error' : ''}`}
          />
          <p id="password-hint" className="text-[10px] text-slate-500 mt-1 ml-0.5">
            {PASSWORD_HINT}
          </p>
          {fieldErrors.password && (
            <p id="password-error" className="text-[11px] font-medium text-rose-600 mt-1">
              {fieldErrors.password}
            </p>
          )}
        </div>

        <div className="ent-form-group">
          <label htmlFor="confirmPassword" className="ent-label">
            Confirm new password
          </label>
          <input
            id="confirmPassword"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className={`ent-input${fieldErrors.confirm ? ' ent-input-error' : ''}`}
            aria-invalid={fieldErrors.confirm ? true : undefined}
            aria-describedby={fieldErrors.confirm ? 'confirm-error' : undefined}
          />
          {fieldErrors.confirm && (
            <p id="confirm-error" className="text-[11px] font-medium text-rose-600 mt-1">
              {fieldErrors.confirm}
            </p>
          )}
        </div>

        <button type="submit" disabled={loading} aria-busy={loading} className="ent-button-primary w-full">
          <KeyRound size={12} className="mr-1.5" aria-hidden="true" />
          {loading ? 'Resetting...' : 'Reset password'}
        </button>
      </form>
    </PortalAuthScreen>
  );
}
