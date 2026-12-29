'use client';

import { useEffect, useRef, useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/hooks/useToast';

function SsoCallbackInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();
  const { refresh } = useAuth();
  const [status] = useState('Authenticating and synchronizing user profile...');
  const startedRef = useRef(false);

  useEffect(() => {
    // Run once even if searchParams identity changes / StrictMode re-runs effects.
    if (startedRef.current) return;
    startedRef.current = true;

    const token = searchParams.get('token');
    const error = searchParams.get('error');

    if (error) {
      toast.error(error);
      router.push(`/login?error=${encodeURIComponent(error)}`);
      return;
    }

    if (!token) {
      toast.error('Authentication token not received.');
      router.push('/login');
      return;
    }

    // Persist the SSO token, then let AuthProvider fetch the profile exactly once
    // (refresh() joins the provider's in-flight request instead of duplicating it).
    localStorage.removeItem('portalType');
    localStorage.setItem('token', token);

    refresh()
      .then((user) => {
        if (!user) throw new Error('User profile response empty.');
        toast.success('Successfully signed in via SSO.');
        router.push('/dashboard');
      })
      .catch((err) => {
        console.error('SSO profile sync failed:', err);
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('portalType');
        toast.error('SSO Profile synchronization failed.');
        router.push('/login');
      });
  }, [searchParams, router, toast, refresh]);

  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="ent-card max-w-md w-full space-y-4 p-8 text-center">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-slate-200 border-t-[#111827] mx-auto" />
        <p className="text-[13px] font-medium text-[#64748b]">{status}</p>
      </div>
    </div>
  );
}

export default function SsoCallbackPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="ent-card max-w-md w-full space-y-4 p-8 text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-2 border-slate-200 border-t-[#111827] mx-auto" />
          <p className="text-[13px] font-medium text-[#64748b]">Signing you in with SSO…</p>
        </div>
      </div>
    }>
      <SsoCallbackInner />
    </Suspense>
  );
}
