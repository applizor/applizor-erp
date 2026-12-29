'use client';

import React, { useState, useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { CurrencyProvider } from '@/context/CurrencyContext';
import { auth } from '@/lib/auth';
import Sidebar from '@/components/Sidebar';
import TopHeader from '@/components/TopHeader';
import { RouteTransition } from '@/components/ui/RouteTransition';

export default function MainLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const router = useRouter();
    const pathname = usePathname();
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        if (typeof window !== 'undefined' && localStorage.getItem('portalType') === 'client') {
            router.replace('/portal/dashboard');
            return;
        }
        if (!auth.isAuthenticated()) {
            router.replace('/login');
            return;
        }
        setMounted(true);
    }, [router]);

    if (!mounted) return null;

    // Keep persistent nested tab headers steady across sibling tab clicks
    const topRouteKey = (pathname ?? '')
        .replace(/^(\/projects\/[^/]+)\/.*$/, '$1')
        .replace(/^(\/payroll)\/.*$/, '$1')
        .replace(/^(\/recruitment)\/.*$/, '$1');

    return (
        <CurrencyProvider>
            <div className="flex min-h-screen text-[#0f172a]">
                <Sidebar />
                <div className="flex-1 flex flex-col min-w-0">
                    <TopHeader />
                    <main className="app-main flex-1 px-3 pt-4 pb-6 md:px-6 md:pt-4 md:pb-8 max-w-[1640px] mx-auto w-full">
                        <RouteTransition routeKey={topRouteKey}>
                            {children}
                        </RouteTransition>
                    </main>
                </div>
            </div>
        </CurrencyProvider>
    );
}
