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
        <div className="max-w-4xl mx-auto space-y-6 pb-16">
            <PageHeader
                title="Security"
                subtitle="Account access, password and sessions"
                icon={Shield}
            />

            {/* Identity */}
            <section className="ent-card p-6" aria-labelledby="security-identity-heading">
                <h2 id="security-identity-heading" className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] mb-4">
                    Signed-in account
                </h2>
                <div className="flex flex-wrap items-center gap-4">
                    <div className="h-11 w-11 rounded-md bg-primary-50 border border-primary-100 flex items-center justify-center text-primary-700 font-black text-sm uppercase" aria-hidden="true">
                        {(user?.firstName?.[0] || user?.email?.[0] || '?')}{(user?.lastName?.[0] || '')}
                    </div>
                    <div className="min-w-0">
                        <p className="text-sm font-black text-slate-900 tracking-tight truncate">
                            {[user?.firstName, user?.lastName].filter(Boolean).join(' ') || 'Account'}
                        </p>
                        <p className="text-[11px] font-bold text-slate-500 truncate">{user?.email || 'No email on file'}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
                        {roles.length > 0 ? (
                            roles.map((role) => (
                                <span key={role} className="ent-badge bg-primary-50 text-primary-700 border-primary-100">
                                    {role}
                                </span>
                            ))
                        ) : (
                            <span className="ent-badge bg-slate-50 text-slate-600 border-slate-200">No role assigned</span>
                        )}
                    </div>
                </div>
            </section>

            {/* Change password */}
            <section className="ent-card p-6" aria-labelledby="security-change-password-heading">
                <div className="flex items-center gap-2 mb-2">
                    <KeyRound size={16} className="text-primary-600" aria-hidden="true" />
                    <h2 id="security-change-password-heading" className="text-sm font-black text-slate-900 uppercase tracking-tight">
                        Change password
                    </h2>
                </div>
                <p className="text-[11px] font-medium text-slate-500 leading-relaxed mb-5">
                    At least 8 characters, with one letter and one number. You will be signed out and
                    need to sign in again with the new password.
                </p>

                <form onSubmit={handleChangePassword} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                        <label htmlFor="current-password" className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-1.5 block">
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
                            className="ent-input w-full"
                        />
                        {passwordErrors.currentPassword && (
                            <p id="current-password-error" className="text-[10px] text-rose-600 font-bold mt-1">
                                {passwordErrors.currentPassword}
                            </p>
                        )}
                    </div>
                    <div>
                        <label htmlFor="new-password" className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-1.5 block">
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
                            className="ent-input w-full"
                        />
                        {passwordErrors.newPassword ? (
                            <p id="new-password-error" className="text-[10px] text-rose-600 font-bold mt-1">
                                {passwordErrors.newPassword}
                            </p>
                        ) : (
                            <p id="new-password-help" className="text-[10px] text-slate-400 font-bold mt-1">
                                8+ characters, one letter, one number.
                            </p>
                        )}
                    </div>
                    <div>
                        <label htmlFor="confirm-password" className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-1.5 block">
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
                            className="ent-input w-full"
                        />
                        {passwordErrors.confirmPassword && (
                            <p id="confirm-password-error" className="text-[10px] text-rose-600 font-bold mt-1">
                                {passwordErrors.confirmPassword}
                            </p>
                        )}
                    </div>
                    <div className="sm:col-span-3">
                        <button
                            type="submit"
                            disabled={changingPassword}
                            className="ent-button-primary px-4 py-2.5 text-[10px] flex items-center gap-2 disabled:opacity-50 disabled:pointer-events-none"
                        >
                            {changingPassword ? (
                                <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                            ) : (
                                <KeyRound size={13} aria-hidden="true" />
                            )}
                            {changingPassword ? 'Updating…' : 'Update password'}
                        </button>
                    </div>
                </form>

                <div aria-live="polite" className="mt-4 min-h-[20px]">
                    {passwordMessage && (
                        <p className="flex items-center gap-2 text-[11px] font-bold text-emerald-700">
                            <CheckCircle2 size={13} aria-hidden="true" />
                            {passwordMessage}
                        </p>
                    )}
                    {passwordError && (
                        <p role="alert" className="flex items-center gap-2 text-[11px] font-bold text-rose-700">
                            <AlertTriangle size={13} aria-hidden="true" />
                            {passwordError}
                        </p>
                    )}
                </div>
            </section>

            {/* Forgot password */}
            <section className="ent-card p-6" aria-labelledby="security-reset-heading">
                <div className="flex items-center gap-2 mb-2">
                    <Send size={16} className="text-primary-600" aria-hidden="true" />
                    <h2 id="security-reset-heading" className="text-sm font-black text-slate-900 uppercase tracking-tight">
                        Forgot password
                    </h2>
                </div>
                <p className="text-[11px] font-medium text-slate-500 leading-relaxed mb-5">
                    Do not remember your current password? We can email a one-time reset link to
                    {user?.email ? <> <span className="font-bold text-slate-700">{user.email}</span></> : ' your account email'}.
                    The link expires after one hour.
                </p>

                <div className="flex flex-wrap items-center gap-3">
                    <button
                        type="button"
                        onClick={handleSendResetLink}
                        disabled={sending}
                        className="ent-button-secondary px-4 py-2.5 text-[10px] flex items-center gap-2 disabled:opacity-50 disabled:pointer-events-none"
                    >
                        {sending ? (
                            <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                        ) : (
                            <Send size={13} aria-hidden="true" />
                        )}
                        {sending ? 'Sending…' : 'Email me a reset link'}
                    </button>
                    <a href="/forgot-password" className="text-[10px] font-black uppercase tracking-widest text-primary-600 hover:underline">
                        Use a different email
                    </a>
                </div>

                <div aria-live="polite" className="mt-4 min-h-[20px]">
                    {sent && (
                        <p className="flex items-center gap-2 text-[11px] font-bold text-emerald-700">
                            <CheckCircle2 size={13} aria-hidden="true" />
                            {sent}
                        </p>
                    )}
                    {sendError && (
                        <p role="alert" className="flex items-center gap-2 text-[11px] font-bold text-rose-700">
                            <AlertTriangle size={13} aria-hidden="true" />
                            {sendError}
                        </p>
                    )}
                </div>
            </section>

            {/* Sessions */}
            <section className="ent-card p-6" aria-labelledby="security-sessions-heading">
                <div className="flex items-center gap-2 mb-2">
                    <MonitorSmartphone size={16} className="text-primary-600" aria-hidden="true" />
                    <h2 id="security-sessions-heading" className="text-sm font-black text-slate-900 uppercase tracking-tight">
                        Sessions
                    </h2>
                </div>
                <p className="text-[11px] font-medium text-slate-500 leading-relaxed mb-5">
                    Sign-in tokens are stateless and stored only in this browser, so there is no server-side
                    session list to review or revoke remotely. Signing out below ends the session on this device.
                </p>
                <button
                    type="button"
                    onClick={handleSignOut}
                    className="ent-button-secondary px-4 py-2.5 text-[10px] flex items-center gap-2"
                >
                    <LogOut size={13} aria-hidden="true" />
                    Sign out of this browser
                </button>
            </section>

            {/* Two-factor */}
            <section className="ent-card p-6" aria-labelledby="security-2fa-heading">
                <div className="flex items-center gap-2 mb-2">
                    <Shield size={16} className="text-primary-600" aria-hidden="true" />
                    <h2 id="security-2fa-heading" className="text-sm font-black text-slate-900 uppercase tracking-tight">
                        Two-factor authentication
                    </h2>
                </div>
                <div className="flex items-start gap-3 rounded-md border border-slate-200 bg-slate-50 p-4">
                    <Shield size={14} className="text-slate-400 mt-0.5 shrink-0" aria-hidden="true" />
                    <p className="text-[11px] font-medium text-slate-500 leading-relaxed">
                        Two-factor authentication is not offered by this deployment.
                    </p>
                </div>
            </section>
        </div>
    );
}
