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
                    <input
                        id="portal-password"
                        name="password"
                        type="password"
                        autoComplete="current-password"
                        required
                        value={formData.password}
                        onChange={(e) => setFormData((prev) => ({ ...prev, password: e.target.value }))}
                        placeholder="Enter your password"
                        className="ent-input h-10 text-[13.5px]"
                    />
                </div>

                {error && (
                    <div
                        role="alert"
                        className="flex items-start gap-2 rounded-xl bg-[#fdecec] px-3.5 py-2.5 text-[12.5px] font-medium text-[#be123c]"
                    >
                        <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                )}

                <button
                    type="submit"
                    disabled={loading}
                    className="btn-primary w-full h-10 gap-2 text-[13px]"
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
