'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import PageHeader from '@/components/ui/PageHeader';
import { useAuth } from '@/lib/auth';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import {
    AlertTriangle,
    CheckCircle2,
    KeyRound,
    Loader2,
    LogOut,
    MonitorSmartphone,
    Send,
    Shield,
} from 'lucide-react';

/**
 * Security page (current user).
 *
 * Contract-backed scope only:
 *   - GET  /api/auth/profile          → identity + roles (shared AuthProvider)
 *   - POST /api/auth/change-password  → { currentPassword, newPassword }
 *   - POST /api/auth/forgot-password  → emails a reset link
 *   - Sign out is client-side (stateless JWT in localStorage, no session table).
 *
 * Sessions list and two-factor state do not exist in the backend yet, so this
 * page states that plainly instead of faking them.
 */
export default function SecuritySettingsPage() {
    const { user, logout } = useAuth();
    const toast = useToast();
    const router = useRouter();

    const [sending, setSending] = useState(false);
    const [sent, setSent] = useState('');
    const [sendError, setSendError] = useState('');

    const [passwordForm, setPasswordForm] = useState({
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
    });
    const [passwordErrors, setPasswordErrors] = useState<Record<string, string>>({});
    const [changingPassword, setChangingPassword] = useState(false);
    const [passwordMessage, setPasswordMessage] = useState('');
    const [passwordError, setPasswordError] = useState('');
    const redirectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(
        () => () => {
            if (redirectTimer.current) clearTimeout(redirectTimer.current);
        },
        []
    );

    const handleChangePassword = async (e: React.FormEvent) => {
        e.preventDefault();
        const nextErrors: Record<string, string> = {};
        if (!passwordForm.currentPassword) {
            nextErrors.currentPassword = 'Enter your current password.';
        }
        if (!passwordForm.newPassword) {
            nextErrors.newPassword = 'Enter a new password.';
        } else if (
            passwordForm.newPassword.length < 8 ||
            !/[A-Za-z]/.test(passwordForm.newPassword) ||
            !/[0-9]/.test(passwordForm.newPassword)
        ) {
            nextErrors.newPassword = 'Use at least 8 characters with one letter and one number.';
        }
        if (passwordForm.confirmPassword !== passwordForm.newPassword) {
            nextErrors.confirmPassword = 'Passwords do not match.';
        }
        setPasswordErrors(nextErrors);
        setPasswordMessage('');
        setPasswordError('');
        if (Object.keys(nextErrors).length > 0) return;

        setChangingPassword(true);
        try {
            const res = await api.post('/auth/change-password', {
                currentPassword: passwordForm.currentPassword,
                newPassword: passwordForm.newPassword,
            });
            setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
            setPasswordMessage(`${res.data?.message || 'Password updated'} Signing you out…`);
            // A password change revokes the current token, so leave cleanly.
            redirectTimer.current = setTimeout(() => {
                logout();
                router.push('/login');
            }, 1800);
        } catch (err: any) {
            setPasswordError(err?.response?.data?.error || 'Could not change the password. Try again.');
        } finally {
            setChangingPassword(false);
        }
    };

    const handleSendResetLink = async () => {
        if (!user?.email) {
            setSendError('Your account has no email address on file.');
            return;
        }
        setSending(true);
        setSent('');
        setSendError('');
        try {
            const res = await api.post('/auth/forgot-password', { email: user.email });
            setSent(res.data?.message || 'If your account exists, a reset link has been emailed.');
        } catch (err: any) {
            setSendError(err?.response?.data?.error || 'Could not send the reset link. Try again.');
        } finally {
            setSending(false);
        }
    };

    const handleSignOut = () => {
        logout();
        toast.success('Signed out of this browser');
        router.push('/login');
    };

    const roles = user?.roles ?? [];

    return (
        <div className="max-w-4xl mx-auto space-y-5 pb-12">
            <PageHeader
                title="Security"
                subtitle="Account access, password and sessions"
                icon={Shield}
            />

            {/* Identity */}
            <section className="ent-card p-6" aria-labelledby="security-identity-heading">
                <h2 id="security-identity-heading" className="text-[12px] font-medium text-[#64748b] mb-4">
                    Signed-in account
                </h2>
                <div className="flex flex-wrap items-center gap-4">
                    <div className="h-11 w-11 rounded-full bg-[#111827] text-white flex items-center justify-center font-semibold text-[13.5px] shrink-0" aria-hidden="true">
                        {((user?.firstName?.[0] || user?.email?.[0] || '?') + (user?.lastName?.[0] || '')).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                        <p className="text-[15px] font-semibold text-[#0f172a] truncate">
                            {[user?.firstName, user?.lastName].filter(Boolean).join(' ') || 'Account'}
                        </p>
                        <p className="text-[12.5px] text-[#64748b] truncate">{user?.email || 'No email on file'}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
                        {roles.length > 0 ? (
                            roles.map((role) => (
                                <span key={role} className="ent-badge ent-badge-info">
                                    {role}
                                </span>
                            ))
                        ) : (
                            <span className="ent-badge ent-badge-neutral">No role assigned</span>
                        )}
                    </div>
                </div>
            </section>

            {/* Change password */}
            <section className="ent-card p-6" aria-labelledby="security-change-password-heading">
                <div className="flex items-center gap-2.5 mb-2">
                    <span className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                        <KeyRound size={15} aria-hidden="true" />
                    </span>
                    <h2 id="security-change-password-heading" className="text-[15px] font-semibold text-[#0f172a]">
                        Change password
                    </h2>
                </div>
                <p className="text-[12.5px] text-[#64748b] leading-relaxed mb-5">
                    At least 8 characters, with one letter and one number. You will be signed out and
                    need to sign in again with the new password.
                </p>

                <form onSubmit={handleChangePassword} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                        <label htmlFor="current-password" className="ent-label mb-1.5">
                            Current password
                        </label>
                        <input
                            id="current-password"
                            type="password"
                            autoComplete="current-password"
                            value={passwordForm.currentPassword}
                            onChange={(e) => setPasswordForm({ ...passwordForm, currentPassword: e.target.value })}
                            aria-invalid={!!passwordErrors.currentPassword}
                            aria-describedby={passwordErrors.currentPassword ? 'current-password-error' : undefined}
                            className="ent-input"
                        />
                        {passwordErrors.currentPassword && (
                            <p id="current-password-error" className="text-[11.5px] text-[#be123c] font-medium mt-1">
                                {passwordErrors.currentPassword}
                            </p>
                        )}
                    </div>
                    <div>
                        <label htmlFor="new-password" className="ent-label mb-1.5">
                            New password
                        </label>
                        <input
                            id="new-password"
                            type="password"
                            autoComplete="new-password"
                            value={passwordForm.newPassword}
                            onChange={(e) => setPasswordForm({ ...passwordForm, newPassword: e.target.value })}
                            aria-invalid={!!passwordErrors.newPassword}
                            aria-describedby={passwordErrors.newPassword ? 'new-password-error' : 'new-password-help'}
                            className="ent-input"
                        />
                        {passwordErrors.newPassword ? (
                            <p id="new-password-error" className="text-[11.5px] text-[#be123c] font-medium mt-1">
                                {passwordErrors.newPassword}
                            </p>
                        ) : (
                            <p id="new-password-help" className="text-[11px] text-[#64748b] mt-1">
                                8+ characters, one letter, one number.
                            </p>
                        )}
                    </div>
                    <div>
                        <label htmlFor="confirm-password" className="ent-label mb-1.5">
                            Confirm new password
                        </label>
                        <input
                            id="confirm-password"
                            type="password"
                            autoComplete="new-password"
                            value={passwordForm.confirmPassword}
                            onChange={(e) => setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })}
                            aria-invalid={!!passwordErrors.confirmPassword}
                            aria-describedby={passwordErrors.confirmPassword ? 'confirm-password-error' : undefined}
                            className="ent-input"
                        />
                        {passwordErrors.confirmPassword && (
                            <p id="confirm-password-error" className="text-[11.5px] text-[#be123c] font-medium mt-1">
                                {passwordErrors.confirmPassword}
                            </p>
                        )}
                    </div>
                    <div className="sm:col-span-3 pt-1">
                        <button
                            type="submit"
                            disabled={changingPassword}
                            className="btn-primary gap-2 whitespace-nowrap"
                        >
                            {changingPassword ? (
                                <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                            ) : (
                                <KeyRound size={14} aria-hidden="true" />
                            )}
                            {changingPassword ? 'Updating…' : 'Update password'}
                        </button>
                    </div>
                </form>

                <div aria-live="polite" className="mt-4 min-h-[20px]">
                    {passwordMessage && (
                        <p className="flex items-center gap-2 text-[12.5px] font-medium text-[#15803d]">
                            <CheckCircle2 size={14} aria-hidden="true" />
                            {passwordMessage}
                        </p>
                    )}
                    {passwordError && (
                        <p role="alert" className="flex items-center gap-2 text-[12.5px] font-medium text-[#be123c]">
                            <AlertTriangle size={14} aria-hidden="true" />
                            {passwordError}
                        </p>
                    )}
                </div>
            </section>

            {/* Forgot password */}
            <section className="ent-card p-6" aria-labelledby="security-reset-heading">
                <div className="flex items-center gap-2.5 mb-2">
                    <span className="w-8 h-8 rounded-full bg-[#eef2f6] text-[#475569] flex items-center justify-center shrink-0">
                        <Send size={15} aria-hidden="true" />
                    </span>
                    <h2 id="security-reset-heading" className="text-[15px] font-semibold text-[#0f172a]">
                        Forgot password
                    </h2>
                </div>
                <p className="text-[12.5px] text-[#64748b] leading-relaxed mb-5">
                    Do not remember your current password? We can email a one-time reset link to
                    {user?.email ? <> <span className="font-semibold text-[#334155]">{user.email}</span></> : ' your account email'}.
                    The link expires after one hour.
                </p>

                <div className="flex flex-wrap items-center gap-3">
                    <button
                        type="button"
                        onClick={handleSendResetLink}
                        disabled={sending}
                        className="btn-secondary gap-2 whitespace-nowrap"
                    >
                        {sending ? (
                            <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                        ) : (
                            <Send size={14} aria-hidden="true" />
                        )}
                        {sending ? 'Sending…' : 'Email me a reset link'}
                    </button>
                    <a href="/forgot-password" className="text-[12.5px] font-medium text-[#111827] hover:underline">
                        Use a different email
                    </a>
                </div>

                <div aria-live="polite" className="mt-4 min-h-[20px]">
                    {sent && (
                        <p className="flex items-center gap-2 text-[12.5px] font-medium text-[#15803d]">
                            <CheckCircle2 size={14} aria-hidden="true" />
                            {sent}
                        </p>
                    )}
                    {sendError && (
                        <p role="alert" className="flex items-center gap-2 text-[12.5px] font-medium text-[#be123c]">
                            <AlertTriangle size={14} aria-hidden="true" />
                            {sendError}
                        </p>
                    )}
                </div>
            </section>

            {/* Sessions */}
            <section className="ent-card p-6" aria-labelledby="security-sessions-heading">
                <div className="flex items-center gap-2.5 mb-2">
                    <span className="w-8 h-8 rounded-full bg-[#f1ebff] text-[#6d28d9] flex items-center justify-center shrink-0">
                        <MonitorSmartphone size={15} aria-hidden="true" />
                    </span>
                    <h2 id="security-sessions-heading" className="text-[15px] font-semibold text-[#0f172a]">
                        Sessions
                    </h2>
                </div>
                <p className="text-[12.5px] text-[#64748b] leading-relaxed mb-5">
                    Sign-in tokens are stateless and stored only in this browser, so there is no server-side
                    session list to review or revoke remotely. Signing out below ends the session on this device.
                </p>
                <button
                    type="button"
                    onClick={handleSignOut}
                    className="btn-secondary gap-2 whitespace-nowrap"
                >
                    <LogOut size={14} aria-hidden="true" />
                    Sign out of this browser
                </button>
            </section>

            {/* Two-factor */}
            <section className="ent-card p-6" aria-labelledby="security-2fa-heading">
                <div className="flex items-center gap-2.5 mb-3">
                    <span className="w-8 h-8 rounded-lg bg-[#eef2f6] text-[#475569] flex items-center justify-center shrink-0">
                        <Shield size={15} aria-hidden="true" />
                    </span>
                    <h2 id="security-2fa-heading" className="text-[15px] font-semibold text-[#0f172a]">
                        Two-factor authentication
                    </h2>
                </div>
                <div className="flex items-start gap-3 rounded-xl border border-slate-900/[0.08] bg-white/70 p-4">
                    <Shield size={15} className="text-[#64748b] mt-0.5 shrink-0" aria-hidden="true" />
                    <p className="text-[12.5px] text-[#64748b] leading-relaxed">
                        Two-factor authentication is not offered by this deployment.
                    </p>
                </div>
            </section>
        </div>
    );
}
