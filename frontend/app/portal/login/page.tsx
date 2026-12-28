'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle } from 'lucide-react';
import api from '@/lib/api';
import PortalAuthScreen from '@/components/portal/PortalAuthScreen';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';

export default function ClientLoginPage() {
    const router = useRouter();
    const [formData, setFormData] = useState({ email: '', password: '' });
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError('');

        try {
            const res = await api.post('/portal/login', {
                email: formData.email.trim(),
                password: formData.password,
            });
            localStorage.setItem('token', res.data.token);
            if (res.data.user) {
                localStorage.setItem('user', JSON.stringify(res.data.user));
            }
            localStorage.setItem('portalType', 'client');
            router.push('/portal/dashboard');
        } catch (err: any) {
            setError(err.response?.data?.error || 'Unable to sign in. Please check your credentials.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <PortalAuthScreen
            title="Sign in to Client Portal"
            subtitle="Access your projects, milestones, documents, and support tickets."
        >
            <form className="space-y-4" onSubmit={handleSubmit}>
                <div>
                    <label htmlFor="portal-email" className="block text-[13px] font-medium text-slate-700 mb-1.5">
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
                        className="ent-input w-full text-[14px] min-h-[40px]"
                    />
                </div>

                <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label htmlFor="portal-password" className="block text-[13px] font-medium text-slate-700">
                            Password
                        </label>
                        <Link
                            href="/portal/forgot-password"
                            className="text-[12px] font-medium text-primary-600 hover:text-primary-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 rounded"
                        >
                            Forgot password?
                        </Link>
                    </div>
                    <input
                        id="portal-password"
                        name="password"
                        type="password"
                        autoComplete="current-password"
                        required
                        value={formData.password}
                        onChange={(e) => setFormData((prev) => ({ ...prev, password: e.target.value }))}
                        placeholder="Enter your password"
                        className="ent-input w-full text-[14px] min-h-[40px]"
                    />
                </div>

                {error && (
                    <div
                        role="alert"
                        className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-[13px] font-medium text-rose-700"
                    >
                        <AlertCircle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                )}

                <button
                    type="submit"
                    disabled={loading}
                    className="btn-primary w-full min-h-[42px] flex items-center justify-center gap-2 text-[14px] font-semibold disabled:opacity-60"
                >
                    {loading ? (
                        <>
                            <LoadingSpinner size="sm" />
                            <span>Signing in...</span>
                        </>
                    ) : (
                        'Sign in'
                    )}
                </button>
            </form>
        </PortalAuthScreen>
    );
}
