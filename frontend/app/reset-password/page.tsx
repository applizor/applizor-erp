'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import api from '@/lib/api';

export default function ResetPasswordPage({ searchParams }: { searchParams: { token?: string } }) {
    const router = useRouter();
    const token = searchParams?.token || '';
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [loading, setLoading] = useState(false);
    const [message, setMessage] = useState('');

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (password !== confirmPassword) {
            setMessage('Passwords do not match');
            return;
        }

        setLoading(true);
        setMessage('');

        try {
            await api.post('/auth/reset-password', { token, newPassword: password });
            setMessage('Password reset successful! Redirecting to login...');
            setTimeout(() => router.push('/login'), 2000);
        } catch (error: any) {
            setMessage(error.response?.data?.error || 'An error occurred. Please try again.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
            <div className="sm:mx-auto sm:w-full sm:max-w-md">
                <div className="ent-card py-8 px-6 sm:px-9 space-y-6">
                    <div className="text-center">
                        <div className="w-9 h-9 bg-[#111827] rounded-[10px] flex items-center justify-center mx-auto mb-4 shadow-[0_6px_14px_-4px_rgba(17,24,39,0.42)]">
                            <span className="text-[15px] font-bold text-white leading-none">A</span>
                        </div>
                        <h2 className="text-[22px] font-semibold tracking-[-0.025em] text-[#0f172a]">
                            Set new password
                        </h2>
                        <p className="mt-1 text-[13px] text-[#64748b]">Choose a strong password for your account</p>
                    </div>

                    <form className="space-y-4" onSubmit={handleSubmit}>
                        <div>
                            <label htmlFor="password" className="ent-label mb-1.5">
                                New password
                            </label>
                            <input
                                id="password"
                                name="password"
                                type="password"
                                required
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                className="ent-input h-10"
                            />
                        </div>

                        <div>
                            <label htmlFor="confirmPassword" className="ent-label mb-1.5">
                                Confirm password
                            </label>
                            <input
                                id="confirmPassword"
                                name="confirmPassword"
                                type="password"
                                required
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                className="ent-input h-10"
                            />
                        </div>

                        {message && (
                            <div className={`p-3.5 rounded-xl text-[12.5px] font-medium ${message.includes('successful') ? 'bg-[#e6f7ee] text-[#15803d]' : 'bg-[#fdecec] text-[#be123c]'}`}>
                                {message}
                            </div>
                        )}

                        <button
                            type="submit"
                            disabled={loading}
                            className="btn-primary w-full h-10"
                        >
                            {loading ? 'Resetting...' : 'Reset password'}
                        </button>
                    </form>
                </div>
            </div>
        </div>
    );
}
