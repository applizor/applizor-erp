'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, KeyRound, Mail } from 'lucide-react';
import PortalAuthScreen from '@/components/portal/PortalAuthScreen';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useToast } from '@/hooks/useToast';
import {
  setPortalPassword,
  validatePortalSetPasswordToken,
} from '@/lib/api/portal-auth';
import {
  PASSWORD_HINT,
  validateNewPassword,
  validatePasswordConfirmation,
} from '@/lib/password-policy';

interface FieldErrors {
  password?: string;
  confirm?: string;
}

/**
 * Invite landing: welcome email ka link yahan aata hai. Company/staff login ki
 * zaroorat nahi — portal layout ise public auth path maanta hai aur token hi
 * identity prove karta hai.
 */
export default function PortalSetPasswordPage({
  searchParams,
}: {
  searchParams: { token?: string };
}) {
  const router = useRouter();
  const toast = useToast();
  const token = searchParams?.token || '';

  const [checking, setChecking] = useState(true);
  const [valid, setValid] = useState(false);
  const [email, setEmail] = useState<string | undefined>(undefined);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!token) {
      setChecking(false);
      setValid(false);
      return;
    }

    let cancelled = false;
    validatePortalSetPasswordToken(token)
      .then((res) => {
        if (cancelled) return;
        setValid(!!res?.valid);
        setEmail(res?.email);
      })
      .catch(() => {
        if (!cancelled) setValid(false);
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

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
      await setPortalPassword(token, password);
      toast.success('Password set successfully. Please sign in.');
      router.push('/portal/login');
    } catch (err: any) {
      setFormError(
        err.response?.data?.error ||
          'This invite link is invalid or has expired. Please ask for a new invite.'
      );
    } finally {
      setLoading(false);
    }
  };

  if (checking) {
    return (
      <PortalAuthScreen title="Set your password" subtitle="Verifying your invite link...">
        <div className="flex justify-center py-6">
          <LoadingSpinner size="md" />
        </div>
      </PortalAuthScreen>
    );
  }

  if (!valid) {
    return (
      <PortalAuthScreen title="Set your password">
        <div className="space-y-5">
          <div
            role="alert"
            className="flex items-start gap-3 p-4 rounded-md text-sm bg-rose-50 text-rose-700 border border-rose-100"
          >
            <AlertCircle size={18} className="flex-shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              This invite link is invalid or has expired. Please ask your account
              administrator for a new invite, or reset your password instead.
            </span>
          </div>
          <Link href="/portal/forgot-password" className="ent-button-primary w-full">
            Reset password instead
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
    <PortalAuthScreen
      title="Set your password"
      subtitle="Welcome to the client portal. Choose a password to activate your account."
    >
      <form className="space-y-5" onSubmit={handleSubmit} noValidate>
        {email && (
          <div className="flex items-center gap-2 p-3 rounded-md text-sm bg-sky-50 text-sky-700 border border-sky-100">
            <Mail size={16} className="flex-shrink-0" aria-hidden="true" />
            <span className="truncate">{email}</span>
          </div>
        )}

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
                Reset password instead
              </Link>
            </div>
          </div>
        )}

        <div className="ent-form-group">
          <label htmlFor="password" className="ent-label">
            Password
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
            Confirm password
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
          {loading ? 'Saving...' : 'Set password & continue'}
        </button>
      </form>
    </PortalAuthScreen>
  );
}
