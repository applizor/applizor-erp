'use client';

import { useEffect, useState } from 'react';
import { Building2, KeyRound, Mail, ShieldCheck, User } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { useToast } from '@/hooks/useToast';
import { useTheme } from '@/context/ThemeContext';
import { getPortalActor, type PortalActor } from '@/lib/portal-access';
import { changePortalPassword } from '@/lib/api/portal-auth';
import {
  PASSWORD_HINT,
  validateNewPassword,
  validatePasswordConfirmation,
} from '@/lib/password-policy';

interface FieldErrors {
  currentPassword?: string;
  newPassword?: string;
  confirmPassword?: string;
}

/**
 * Portal profile: dono actors (main client + member) ke liye.
 * User info localStorage session se aati hai (wahi source jo portal layout use karta hai);
 * password change `PUT /portal/change-password` se hota hai.
 */
export default function PortalProfilePage() {
  const toast = useToast();
  const { theme } = useTheme();
  const isGlass = theme !== 'default';

  const [actor, setActor] = useState<PortalActor | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');

  useEffect(() => {
    setActor(getPortalActor());
  }, []);

  const typeLabel = actor
    ? actor.isMainClient
      ? 'Client Admin'
      : 'Client Team Member'
    : '';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    const nextErrors: FieldErrors = {
      currentPassword: currentPassword ? undefined : 'Current password is required.',
      newPassword: validateNewPassword(newPassword) || undefined,
      confirmPassword: validatePasswordConfirmation(newPassword, confirmPassword) || undefined,
    };
    if (!nextErrors.newPassword && newPassword === currentPassword) {
      nextErrors.newPassword = 'New password must be different from the current one.';
    }
    setFieldErrors(nextErrors);
    setFormError('');
    if (Object.values(nextErrors).some(Boolean)) return;

    setLoading(true);
    try {
      await changePortalPassword(currentPassword, newPassword);
      toast.success('Password changed. Please sign in again with your new password.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setFieldErrors({});
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      localStorage.removeItem('portalType');
      setTimeout(() => { window.location.href = '/portal/login'; }, 800);
    } catch (err: any) {
      setFormError(err.response?.data?.error || 'Could not change password. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={`animate-fade-in space-y-6${isGlass ? ' portal-page' : ''}`}>
      <PageHeader
        title="Profile"
        subtitle="Your portal account details and password."
        icon={User}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Account info */}
        <section className="ent-card p-5 md:p-6" aria-labelledby="profile-account-heading">
          <h2
            id="profile-account-heading"
            className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-4"
          >
            Account
          </h2>

          <div className="flex items-center gap-4">
            <div
              className="w-12 h-12 rounded-md bg-gradient-to-br from-primary-500 to-indigo-600 flex items-center justify-center text-white font-bold text-lg shadow-inner flex-shrink-0"
              aria-hidden="true"
            >
              {actor?.name?.charAt(0)?.toUpperCase() || 'C'}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-gray-900 truncate">
                {actor?.name || 'Portal user'}
              </p>
              <p className="text-[11px] text-slate-500 truncate flex items-center gap-1">
                <Mail size={11} aria-hidden="true" />
                {actor?.email || '—'}
              </p>
            </div>
          </div>

          <dl className="mt-5 space-y-3 text-sm">
            <div className="flex items-center justify-between gap-3 py-2 border-t border-slate-100">
              <dt className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                Account type
              </dt>
              <dd>
                {actor ? (
                  <span className="ent-badge ent-badge-info inline-flex items-center gap-1">
                    <ShieldCheck size={10} aria-hidden="true" />
                    {typeLabel}
                  </span>
                ) : (
                  <span className="text-slate-400 text-xs">Loading...</span>
                )}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-2 border-t border-slate-100">
              <dt className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                Portal
              </dt>
              <dd className="text-xs font-bold text-slate-600 inline-flex items-center gap-1">
                <Building2 size={12} aria-hidden="true" />
                Client Portal
              </dd>
            </div>
          </dl>
        </section>

        {/* Change password */}
        <section className="ent-card p-5 md:p-6" aria-labelledby="profile-password-heading">
          <h2
            id="profile-password-heading"
            className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-4"
          >
            Change password
          </h2>

          <form className="space-y-5" onSubmit={handleSubmit} noValidate>
            {formError && (
              <div
                role="alert"
                className="p-4 rounded-md text-sm bg-rose-50 text-rose-700 border border-rose-100"
              >
                {formError}
              </div>
            )}

            <div className="ent-form-group">
              <label htmlFor="currentPassword" className="ent-label">
                Current password
              </label>
              <input
                id="currentPassword"
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className={`ent-input${fieldErrors.currentPassword ? ' ent-input-error' : ''}`}
                aria-invalid={fieldErrors.currentPassword ? true : undefined}
                aria-describedby={
                  fieldErrors.currentPassword ? 'current-password-error' : undefined
                }
              />
              {fieldErrors.currentPassword && (
                <p
                  id="current-password-error"
                  className="text-[11px] font-medium text-rose-600 mt-1"
                >
                  {fieldErrors.currentPassword}
                </p>
              )}
            </div>

            <div className="ent-form-group">
              <label htmlFor="newPassword" className="ent-label">
                New password
              </label>
              <input
                id="newPassword"
                name="newPassword"
                type="password"
                autoComplete="new-password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className={`ent-input${fieldErrors.newPassword ? ' ent-input-error' : ''}`}
                aria-invalid={fieldErrors.newPassword ? true : undefined}
                aria-describedby={`new-password-hint${
                  fieldErrors.newPassword ? ' new-password-error' : ''
                }`}
              />
              <p id="new-password-hint" className="text-[10px] text-slate-500 mt-1 ml-0.5">
                {PASSWORD_HINT}
              </p>
              {fieldErrors.newPassword && (
                <p
                  id="new-password-error"
                  className="text-[11px] font-medium text-rose-600 mt-1"
                >
                  {fieldErrors.newPassword}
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
                className={`ent-input${fieldErrors.confirmPassword ? ' ent-input-error' : ''}`}
                aria-invalid={fieldErrors.confirmPassword ? true : undefined}
                aria-describedby={
                  fieldErrors.confirmPassword ? 'confirm-password-error' : undefined
                }
              />
              {fieldErrors.confirmPassword && (
                <p
                  id="confirm-password-error"
                  className="text-[11px] font-medium text-rose-600 mt-1"
                >
                  {fieldErrors.confirmPassword}
                </p>
              )}
            </div>

            <button type="submit" disabled={loading} aria-busy={loading} className="ent-button-primary w-full">
              <KeyRound size={12} className="mr-1.5" aria-hidden="true" />
              {loading ? 'Updating...' : 'Update password'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
