'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { Building2, Eye, EyeOff, KeyRound, Loader2, Mail, ShieldCheck, Unplug, User, ExternalLink } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { useTheme } from '@/context/ThemeContext';
import { getPortalActor, type PortalActor } from '@/lib/portal-access';
import { changePortalPassword } from '@/lib/api/portal-auth';
import { portalMicrosoftApi, type PortalMicrosoftStatus } from '@/lib/api/portal-microsoft';
import { MicrosoftLogo } from '@/components/ui/MicrosoftLogo';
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
  const { confirm } = useConfirm();

  const [actor, setActor] = useState<PortalActor | null>(null);
  const [msStatus, setMsStatus] = useState<PortalMicrosoftStatus | null>(null);
  const [msBusy, setMsBusy] = useState(false);

  const loadMsStatus = useCallback(async () => {
    try {
      setMsStatus(await portalMicrosoftApi.getStatus());
    } catch {
      setMsStatus(null);
    }
  }, []);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');

  useEffect(() => {
    const sync = () => setActor(getPortalActor());
    sync();
    void loadMsStatus();
    window.addEventListener('portal-session-updated', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('portal-session-updated', sync);
      window.removeEventListener('storage', sync);
    };
  }, [loadMsStatus]);

  const handleConnectMicrosoft = async () => {
    setMsBusy(true);
    try {
      const { authUrl } = await portalMicrosoftApi.getConnectUrl(false);
      const popup = window.open(authUrl, 'portal_ms_connect', 'width=560,height=700');
      if (!popup) {
        window.location.href = authUrl;
        return;
      }
      const timer = setInterval(() => {
        if (popup.closed) {
          clearInterval(timer);
          setMsBusy(false);
          void loadMsStatus();
        }
      }, 600);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Could not start Microsoft sign-in');
      setMsBusy(false);
    }
  };

  const handleDisconnectMicrosoft = async () => {
    const ok = await confirm({
      title: 'Disconnect Microsoft account',
      message: 'Your linked Microsoft 365 & Teams connection will be removed from this profile.',
      type: 'danger',
      confirmText: 'Disconnect',
    });
    if (!ok) return;
    setMsBusy(true);
    try {
      await portalMicrosoftApi.disconnect();
      toast.success('Microsoft 365 disconnected');
      await loadMsStatus();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to disconnect');
    } finally {
      setMsBusy(false);
    }
  };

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
            className="text-[11.5px] font-medium text-slate-400 mb-4"
          >
            Account
          </h2>

          <div className="flex items-center gap-4">
            <div
              className="w-12 h-12 rounded-full bg-[#111827] flex items-center justify-center text-white font-semibold text-[16px] shrink-0"
              aria-hidden="true"
            >
              {actor?.name?.charAt(0)?.toUpperCase() || 'C'}
            </div>
            <div className="min-w-0">
              <p className="text-[14px] font-semibold text-[#0f172a] truncate">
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
              <dt className="text-[11.5px] font-medium text-slate-400">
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
            <div className="flex items-center justify-between gap-3 py-2 border-t border-slate-900/[0.06]">
              <dt className="text-[12px] font-medium text-[#64748b]">
                Portal
              </dt>
              <dd className="text-[12.5px] font-semibold text-[#0f172a] inline-flex items-center gap-1.5">
                <Building2 size={13} aria-hidden="true" />
                Client Portal
              </dd>
            </div>
          </dl>

          {/* Microsoft 365 & Teams Connection */}
          <div className="mt-5 pt-4 border-t border-slate-900/[0.06] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MicrosoftLogo className="w-4 h-4 shrink-0" />
                <span className="text-[12.5px] font-semibold text-[#0f172a]">
                  Microsoft 365 &amp; Teams
                </span>
              </div>
              <span className={`ent-badge ${msStatus?.connected ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                {msStatus?.connected ? 'Connected' : 'Not Connected'}
              </span>
            </div>
            <p className="text-[11.5px] text-slate-600 leading-relaxed">
              {msStatus?.connected
                ? `Connected as ${msStatus.microsoftEmail}. Only SharePoint files and Teams channels shared with your account are visible.`
                : 'Connect the external Microsoft / Teams account invited to your projects to view your shared SharePoint folders & Teams.'}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {msStatus?.connected ? (
                <>
                  <Link href="/portal/microsoft" className="btn-secondary !py-1.5 !px-3 text-xs gap-1.5">
                    Open Microsoft &amp; Teams
                    <ExternalLink size={11} aria-hidden="true" />
                  </Link>
                  <button
                    type="button"
                    onClick={handleDisconnectMicrosoft}
                    disabled={msBusy}
                    className="ent-button-danger !py-1.5 !px-3 text-xs gap-1.5"
                  >
                    {msBusy ? <Loader2 size={12} className="animate-spin" /> : <Unplug size={12} />}
                    Disconnect
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleConnectMicrosoft}
                  disabled={msBusy}
                  className="btn-primary !py-1.5 !px-3 text-xs gap-1.5"
                >
                  {msBusy ? <Loader2 size={12} className="animate-spin" /> : <MicrosoftLogo className="w-3.5 h-3.5" />}
                  Connect Microsoft Account
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Change password */}
        <section className="ent-card p-5 md:p-6" aria-labelledby="profile-password-heading">
          <h2
            id="profile-password-heading"
            className="text-[12px] font-medium text-[#64748b] mb-4"
          >
            Change password
          </h2>

          <form className="space-y-4" onSubmit={handleSubmit} noValidate>
            {formError && (
              <div
                role="alert"
                className="p-3.5 rounded-xl text-[12.5px] font-medium bg-[#fdecec] text-[#be123c] border border-white"
              >
                {formError}
              </div>
            )}

            <div className="ent-form-group">
              <label htmlFor="currentPassword" className="ent-label mb-1.5">
                Current password
              </label>
              <div className="relative">
                <input
                  id="currentPassword"
                  name="currentPassword"
                  type={showCurrent ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className={`ent-input h-10 pr-10${fieldErrors.currentPassword ? ' ent-input-error' : ''}`}
                  aria-invalid={fieldErrors.currentPassword ? true : undefined}
                  aria-describedby={
                    fieldErrors.currentPassword ? 'current-password-error' : undefined
                  }
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent((prev) => !prev)}
                  aria-label={showCurrent ? 'Hide current password' : 'Show current password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-[#64748b] hover:text-[#0f172a] hover:bg-slate-900/[0.05] inline-flex items-center justify-center transition-colors"
                >
                  {showCurrent ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                </button>
              </div>
              {fieldErrors.currentPassword && (
                <p
                  id="current-password-error"
                  className="text-[12px] font-medium text-[#be123c] mt-1"
                >
                  {fieldErrors.currentPassword}
                </p>
              )}
            </div>

            <div className="ent-form-group">
              <label htmlFor="newPassword" className="ent-label mb-1.5">
                New password
              </label>
              <div className="relative">
                <input
                  id="newPassword"
                  name="newPassword"
                  type={showNew ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className={`ent-input h-10 pr-10${fieldErrors.newPassword ? ' ent-input-error' : ''}`}
                  aria-invalid={fieldErrors.newPassword ? true : undefined}
                  aria-describedby={`new-password-hint${
                    fieldErrors.newPassword ? ' new-password-error' : ''
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowNew((prev) => !prev)}
                  aria-label={showNew ? 'Hide new password' : 'Show new password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-[#64748b] hover:text-[#0f172a] hover:bg-slate-900/[0.05] inline-flex items-center justify-center transition-colors"
                >
                  {showNew ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                </button>
              </div>
              <p id="new-password-hint" className="text-[11.5px] text-[#64748b] mt-1.5">
                {PASSWORD_HINT}
              </p>
              {fieldErrors.newPassword && (
                <p
                  id="new-password-error"
                  className="text-[12px] font-medium text-[#be123c] mt-1"
                >
                  {fieldErrors.newPassword}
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
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className={`ent-input h-10 pr-10${fieldErrors.confirmPassword ? ' ent-input-error' : ''}`}
                  aria-invalid={fieldErrors.confirmPassword ? true : undefined}
                  aria-describedby={
                    fieldErrors.confirmPassword ? 'confirm-password-error' : undefined
                  }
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
              {fieldErrors.confirmPassword && (
                <p
                  id="confirm-password-error"
                  className="text-[12px] font-medium text-[#be123c] mt-1"
                >
                  {fieldErrors.confirmPassword}
                </p>
              )}
            </div>

            <button type="submit" disabled={loading} aria-busy={loading} className="btn-primary w-full h-10 gap-2 text-[13px]">
              <KeyRound size={14} aria-hidden="true" />
              {loading ? 'Updating...' : 'Update password'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
