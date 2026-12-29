'use client';

import { useState } from 'react';
import Link from 'next/link';
import api from '@/lib/api';

export default function ForgotPasswordPage() {
    const [email, setEmail] = useState('');
    const [loading, setLoading] = useState(false);
    const [message, setMessage] = useState('');

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setMessage('');

        try {
            const res = await api.post('/auth/forgot-password', { email });
            const data = res.data;
            setMessage(data.message || 'If an account exists, an email has been sent.');
        } catch (error) {
            setMessage('An error occurred. Please try again.');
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
                            Reset your password
                        </h2>
                        <p className="mt-1.5 text-[13px] text-[#64748b]">
                            Enter your email address and we&apos;ll send you a reset link.
                        </p>
                    </div>

                    <form className="space-y-4" onSubmit={handleSubmit}>
                        <div>
                            <label htmlFor="email" className="ent-label mb-1.5">
                                Email address
                            </label>
                            <input
                                id="email"
                                name="email"
                                type="email"
                                autoComplete="email"
                                required
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                className="ent-input h-10"
                            />
                        </div>

                        {message && (
                            <div className={`p-3.5 rounded-xl text-[12.5px] font-medium ${message.includes('error') ? 'bg-[#fdecec] text-[#be123c]' : 'bg-[#e6f7ee] text-[#15803d]'}`}>
                                {message}
                            </div>
                        )}

                        <button
                            type="submit"
                            disabled={loading}
                            className="btn-primary w-full h-10"
                        >
                            {loading ? 'Sending link...' : 'Send reset link'}
                        </button>
                    </form>

                    <div className="text-center pt-1">
                        <Link href="/login" className="text-[12.5px] font-medium text-[#475569] hover:text-[#0f172a]">
                            Back to sign in
                        </Link>
                    </div>
                </div>
            </div>
        </div>
    );
}
