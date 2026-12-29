'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { auth, useAuth } from '@/lib/auth';

export default function RegisterPage() {
  const router = useRouter();
  const { refresh } = useAuth();
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    firstName: '',
    lastName: '',
    phone: '',
    companyName: '',
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await auth.register(formData);
      // Register response has no roles/permissions — hydrate the shared session
      // once so the dashboard renders with the real permission set.
      await refresh();
      router.push('/dashboard');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-6">
      <div className="ent-card max-w-md w-full space-y-6 p-7 sm:p-9">
        <div className="text-center">
          <div className="w-9 h-9 bg-[#111827] rounded-[10px] flex items-center justify-center mx-auto mb-4 shadow-[0_6px_14px_-4px_rgba(17,24,39,0.42)]">
            <span className="text-[15px] font-bold text-white leading-none">A</span>
          </div>
          <h2 className="text-[22px] font-semibold tracking-[-0.025em] text-[#0f172a]">
            Create your account
          </h2>
          <p className="mt-1 text-[13px] text-[#64748b]">Get started with Applizor Softech ERP</p>
        </div>
        <form className="space-y-4" onSubmit={handleSubmit}>
          {error && (
            <div className="bg-[#fdecec] text-[#be123c] px-3.5 py-2.5 rounded-xl text-[12.5px] font-medium">
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="firstName" className="ent-label mb-1.5">
                First name
              </label>
              <input
                id="firstName"
                name="firstName"
                type="text"
                required
                value={formData.firstName}
                onChange={handleChange}
                className="ent-input h-10"
              />
            </div>
            <div>
              <label htmlFor="lastName" className="ent-label mb-1.5">
                Last name
              </label>
              <input
                id="lastName"
                name="lastName"
                type="text"
                required
                value={formData.lastName}
                onChange={handleChange}
                className="ent-input h-10"
              />
            </div>
          </div>
          <div>
            <label htmlFor="email" className="ent-label mb-1.5">
              Email address
            </label>
            <input
              id="email"
              name="email"
              type="email"
              required
              value={formData.email}
              onChange={handleChange}
              className="ent-input h-10"
            />
          </div>
          <div>
            <label htmlFor="password" className="ent-label mb-1.5">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              value={formData.password}
              onChange={handleChange}
              className="ent-input h-10"
            />
          </div>
          <div>
            <label htmlFor="phone" className="ent-label mb-1.5">
              Phone (optional)
            </label>
            <input
              id="phone"
              name="phone"
              type="tel"
              value={formData.phone}
              onChange={handleChange}
              className="ent-input h-10"
            />
          </div>
          <div>
            <label htmlFor="companyName" className="ent-label mb-1.5">
              Company name (optional)
            </label>
            <input
              id="companyName"
              name="companyName"
              type="text"
              value={formData.companyName}
              onChange={handleChange}
              className="ent-input h-10"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="btn-primary w-full h-10"
          >
            {loading ? 'Creating account...' : 'Create account'}
          </button>

          <div className="text-center pt-1">
            <a href="/login" className="text-[12.5px] font-medium text-[#475569] hover:text-[#0f172a]">
              Already have an account? <span className="text-[#0f172a] font-semibold">Sign in</span>
            </a>
          </div>
        </form>
      </div>
    </div>
  );
}
