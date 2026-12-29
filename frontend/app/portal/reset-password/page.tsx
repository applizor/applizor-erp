'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, Eye, EyeOff, KeyRound } from 'lucide-react';
import PortalAuthScreen from '@/components/portal/PortalAuthScreen';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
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

function ResetPasswordContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();
  const token = searchParams.get('token') || '';

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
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
      router.replace('/portal/login');
    } catch (err: any) {
      setFormError(
        err.response?.data?.error ||
          'This reset link is invalid or has expired. Please request a new one.'
      );
    } finally {
      setLoading(false);
    }
  };

  if (!token) {
    return (
      <PortalAuthScreen title="Reset your password">
        <div className="space-y-4">
          <div
            role="alert"
            className="flex items-start gap-2.5 p-4 rounded-xl text-[13px] font-medium bg-[#fdecec] text-[#be123c] border border-white"
          >
            <AlertCircle size={17} className="shrink-0 mt-0.5 text-[#e11d48]" aria-hidden="true" />
            <span>
              This reset link is invalid or has expired. Request a new link to continue.
            </span>
          </div>
          <Link href="/portal/forgot-password" className="btn-primary w-full h-10 text-[13px]">
            Request a new link
          </Link>
          <div className="pt-2 border-t border-slate-900/[0.06] text-center">
            <Link
              href="/portal/login"
              className="inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium text-[#475569] hover:text-[#0f172a]"
            >
              <ArrowLeft size={14} aria-hidden="true" /> Back to login
            </Link>
          </div>
        </div>
      </PortalAuthScreen>
    );
  }

  return (
    <PortalAuthScreen title="Set new password" subtitle="Choose a new password for your portal account.">
      <form className="space-y-4" onSubmit={handleSubmit} noValidate>
        {formError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-xl text-[12.5px] font-medium bg-[#fdecec] text-[#be123c] border border-white"
          >
            <AlertCircle size={16} className="shrink-0 mt-0.5 text-[#e11d48]" aria-hidden="true" />
            <div className="space-y-1">
              <p>{formError}</p>
              <Link
                href="/portal/forgot-password"
                className="font-semibold underline underline-offset-2 hover:no-underline inline-block"
              >
                Request a new reset link
              </Link>
            </div>
          </div>
        )}

        <div className="ent-form-group">
          <label htmlFor="password" className="ent-label mb-1.5">
            New password
          </label>
          <div className="relative">
            <input
              id="password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Enter a strong password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`ent-input h-10 pr-10 text-[13.5px]${fieldErrors.password ? ' ent-input-error' : ''}`}
              aria-invalid={fieldErrors.password ? true : undefined}
              aria-describedby={`password-hint${fieldErrors.password ? ' password-error' : ''}`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-[#64748b] hover:text-[#0f172a] hover:bg-slate-900/[0.05] inline-flex items-center justify-center transition-colors"
            >
              {showPassword ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
            </button>
          </div>
          <p id="password-hint" className="text-[11.5px] text-[#64748b] mt-1.5">
            {PASSWORD_HINT}
          </p>
          {fieldErrors.password && (
            <p id="password-error" className="text-[12px] font-medium text-[#be123c] mt-1">
              {fieldErrors.password}
            </p>
          )}
        </div>

        <div className="ent-form-group">
          <label htmlFor="confirmPassword" className="ent-label mb-1.5">
            Confirm new password
          </label>
          <div className="relative">
            <input
              id="confirmPassword"
              name="confirmPassword"
              type={showConfirm ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Re-enter your new password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className={`ent-input h-10 pr-10 text-[13.5px]${fieldErrors.confirm ? ' ent-input-error' : ''}`}
              aria-invalid={fieldErrors.confirm ? true : undefined}
              aria-describedby={fieldErrors.confirm ? 'confirm-error' : undefined}
            />
            <button
              type="button"
              onClick={() => setShowConfirm((prev) => !prev)}
              aria-label={showConfirm ? 'Hide confirmation password' : 'Show confirmation password'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-[#64748b] hover:text-[#0f172a] hover:bg-slate-900/[0.05] inline-flex items-center justify-center transition-colors"
            >
              {showConfirm ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
            </button>
          </div>
          {fieldErrors.confirm && (
            <p id="confirm-error" className="text-[12px] font-medium text-[#be123c] mt-1">
              {fieldErrors.confirm}
            </p>
          )}
        </div>

        <button type="submit" disabled={loading} aria-busy={loading} className="btn-primary w-full h-10 gap-2 text-[13px]">
          <KeyRound size={14} aria-hidden="true" />
          {loading ? 'Resetting...' : 'Reset password'}
        </button>
      </form>
    </PortalAuthScreen>
  );
}

export default function PortalResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center">
          <LoadingSpinner size="lg" />
        </div>
      }
    >
      <ResetPasswordContent />
    </Suspense>
  );
}
