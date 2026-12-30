'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowRight, Eye, EyeOff, Info } from 'lucide-react';
import api from '@/lib/api';
import { PORTAL_SESSION_EVENT } from '@/lib/portal-access';
import PortalAuthScreen from '@/components/portal/PortalAuthScreen';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';

const getSafePortalRedirect = (raw: string | null): string => {
    if (!raw) return '/portal/dashboard';
    const trimmed = raw.trim();
    if (!trimmed.startsWith('/portal/') && trimmed !== '/portal') return '/portal/dashboard';
    if (trimmed.startsWith('//')) return '/portal/dashboard';
    if (
        trimmed.startsWith('/portal/login') ||
        trimmed.startsWith('/portal/forgot-password') ||
        trimmed.startsWith('/portal/reset-password') ||
        trimmed.startsWith('/portal/set-password')
    ) {
        return '/portal/dashboard';
    }
    return trimmed;
};

function ClientLoginContent() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const redirectTo = getSafePortalRedirect(searchParams.get('redirect'));

    const [formData, setFormData] = useState({ email: '', password: '' });
    const [showPassword, setShowPassword] = useState(false);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [sessionChecked, setSessionChecked] = useState(false);

    useEffect(() => {
        const token = localStorage.getItem('token');
        const userRaw = localStorage.getItem('user');
        const portalType = localStorage.getItem('portalType');

        if (token && portalType === 'client' && userRaw && userRaw !== 'undefined') {
            try {
                const parsed = JSON.parse(userRaw);
                if (parsed && typeof parsed === 'object') {
                    router.replace(redirectTo);
                    return;
                }
            } catch {
                // Invalid JSON — clear stale data and show login form.
                localStorage.removeItem('token');
                localStorage.removeItem('user');
                localStorage.removeItem('portalType');
            }
        }
        setSessionChecked(true);
    }, [router, redirectTo]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (loading) return;

        const cleanEmail = formData.email.trim();
        if (!cleanEmail || !formData.password) {
            setError('Please enter your email address and password.');
            return;
        }

        setLoading(true);
        setError('');

        try {
            const res = await api.post('/portal/login', {
                email: cleanEmail,
                password: formData.password,
            });
            localStorage.setItem('token', res.data.token);
            if (res.data.user) {
                localStorage.setItem('user', JSON.stringify(res.data.user));
            }
            localStorage.setItem('portalType', 'client');
            window.dispatchEvent(new Event(PORTAL_SESSION_EVENT));
            router.replace(redirectTo);
        } catch (err: any) {
            const status = err?.response?.status;
            const serverMsg = err?.response?.data?.error;
            if (!err?.response) {
                setError('Unable to reach the server. Please check your connection and try again.');
            } else if (status === 429) {
                setError(serverMsg || 'Too many login attempts. Please wait a few minutes and try again.');
            } else if (status === 403) {
                setError(serverMsg || 'Your portal access is currently unavailable. Contact your provider.');
            } else {
                setError(serverMsg || 'Invalid email or password. Please check your credentials.');
            }
        } finally {
            setLoading(false);
        }
    };

    if (!sessionChecked) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    return (
        <PortalAuthScreen
            layout="split"
            title="Sign in"
            subtitle="Access your projects, milestones, invoices, documents, and support tickets."
        >
            <form className="space-y-4" onSubmit={handleSubmit}>
                {error && (
                    <div
                        role="alert"
                        className="flex items-start gap-2 rounded-xl bg-[#fdecec] border border-white px-3.5 py-2.5 text-[12.5px] font-medium text-[#be123c]"
                    >
                        <AlertCircle size={15} className="shrink-0 mt-0.5 text-[#e11d48]" aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                )}

                <div>
                    <label htmlFor="portal-email" className="ent-label mb-1.5">
                        Email address
                    </label>
                    <input
                        id="portal-email"
                        name="email"
                        type="email"
                        autoComplete="email"
                        required
                        value={formData.email}
                        onChange={(e) => setFormData((prev) => ({ ...prev, email: e.target.value }))}
                        placeholder="you@company.com"
                        className="ent-input h-10 text-[13.5px]"
                    />
                </div>

                <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label htmlFor="portal-password" className="ent-label">
                            Password
                        </label>
                        <Link
                            href="/portal/forgot-password"
                            className="text-[12px] font-medium text-[#475569] hover:text-[#0f172a] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20 rounded"
                        >
                            Forgot password?
                        </Link>
                    </div>
                    <div className="relative">
                        <input
                            id="portal-password"
                            name="password"
                            type={showPassword ? 'text' : 'password'}
                            autoComplete="current-password"
                            required
                            value={formData.password}
                            onChange={(e) => setFormData((prev) => ({ ...prev, password: e.target.value }))}
                            placeholder="Enter your password"
                            className="ent-input h-10 pr-10 text-[13.5px]"
                        />
                        <button
                            type="button"
                            onClick={() => setShowPassword((prev) => !prev)}
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-[#64748b] hover:text-[#0f172a] hover:bg-slate-900/[0.05] inline-flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20"
                        >
                            {showPassword ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                        </button>
                    </div>
                </div>

                <button
                    type="submit"
                    disabled={loading}
                    aria-busy={loading}
                    className="btn-primary w-full h-10 gap-2 text-[13px]"
                >
                    {loading ? (
                        <>
                            <LoadingSpinner size="sm" />
                            <span>Signing in...</span>
                        </>
                    ) : (
                        'Sign in to portal'
                    )}
                </button>

                <div className="rounded-xl border border-slate-900/[0.08] bg-white/70 px-3.5 py-2.5 flex items-start gap-2.5 text-[12px] text-[#475569]">
                    <Info size={14} className="shrink-0 mt-0.5 text-[#1d4ed8]" aria-hidden="true" />
                    <span>
                        Invited to a project? Use the setup link in your welcome email, or click{' '}
                        <Link href="/portal/forgot-password" className="font-medium text-[#0f172a] underline underline-offset-2">
                            Forgot password
                        </Link>{' '}
                        to set one.
                    </span>
                </div>

                <div className="pt-2 border-t border-slate-900/[0.06] flex items-center justify-between text-[12px]">
                    <span className="text-[#64748b]">Workspace staff or admin?</span>
                    <Link
                        href="/login"
                        className="inline-flex items-center gap-1 font-medium text-[#0f172a] hover:underline"
                    >
                        Workspace sign in <ArrowRight size={13} aria-hidden="true" />
                    </Link>
                </div>
            </form>
        </PortalAuthScreen>
    );
}

export default function ClientLoginPage() {
    return (
        <Suspense
            fallback={
                <div className="min-h-screen flex items-center justify-center">
                    <LoadingSpinner size="lg" />
                </div>
            }
        >
            <ClientLoginContent />
        </Suspense>
    );
}
