'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
    LayoutDashboard,
    FileCheck,
    Receipt,
    FileSignature,
    Briefcase,
    FolderOpen,
    LifeBuoy,
    BookOpen,
    User,
    Users,
    LogOut,
    Cloud,
    Menu,
    X,
    ChevronRight,
    Sun,
    Moon,
    Sparkles,
} from 'lucide-react';
import PortalNotificationCenter from '@/components/portal/PortalNotificationCenter';
import { ApplizorMark } from '@/components/ui/ApplizorLogo';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { RouteTransition } from '@/components/ui/RouteTransition';
import { useTheme, type AppTheme } from '@/context/ThemeContext';
import { useSocket } from '@/context/SocketContext';
import { useToast } from '@/hooks/useToast';
import api from '@/lib/api';
import { PORTAL_SESSION_EVENT } from '@/lib/portal-access';

/**
 * Portal auth screens run outside the authenticated portal gate because invite
 * and password-reset links authenticate via token rather than a stored session.
 */
const PUBLIC_AUTH_PATHS = [
    '/portal/login',
    '/portal/forgot-password',
    '/portal/reset-password',
    '/portal/set-password',
];

const THEME_CYCLE: AppTheme[] = ['default', 'liquid-glass', 'liquid-glass-dark'];

const THEME_META: Record<AppTheme, { label: string; Icon: typeof Sun }> = {
    default: { label: 'Light Glass', Icon: Sun },
    'liquid-glass': { label: 'Frosted Glass', Icon: Sparkles },
    'liquid-glass-dark': { label: 'Dark Glass', Icon: Moon },
};

const ROUTE_LABELS: Record<string, string> = {
    dashboard: 'Dashboard',
    quotations: 'My Quotations',
    invoices: 'My Invoices',
    contracts: 'My Contracts',
    projects: 'My Projects',
    documents: 'Documents',
    tickets: 'Support Tickets',
    help: 'Help Center',
    microsoft: 'Microsoft & Teams',
    profile: 'Profile',
    team: 'Team',
    api: 'API Console',
};

function clearPortalSession() {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('portalType');
}

/** Matches `lib/portal-access.ts` (legacy sessions without `type`/`isMainClient` stay main client). */
function checkIsMainClient(user: any): boolean {
    if (!user || typeof user !== 'object') return false;
    const actorType = user.type === 'client_member' ? 'client_member' : 'client';
    return actorType === 'client' && user.isMainClient !== false;
}

function getBreadcrumbs(pathname: string): { label: string; href?: string }[] {
    const segments = pathname.split('/').filter(Boolean);
    if (segments[0] !== 'portal') return [{ label: 'Client Portal' }];

    const rest = segments.slice(1);
    if (rest.length === 0) return [{ label: 'Dashboard' }];

    const crumbs: { label: string; href?: string }[] = [];
    const section = rest[0];
    const sectionLabel = ROUTE_LABELS[section] || section.replace(/-/g, ' ');
    crumbs.push({
        label: sectionLabel,
        href: rest.length > 1 ? `/portal/${section}` : undefined,
    });

    if (rest.length >= 2) {
        if (rest[2] === 'api') {
            crumbs.push({
                label: 'Project',
                href: `/portal/${section}/${rest[1]}`,
            });
            crumbs.push({ label: ROUTE_LABELS.api });
        } else {
            crumbs.push({ label: ROUTE_LABELS[rest[1]] || 'Details' });
        }
    }

    return crumbs;
}

export default function PortalLayout({ children }: { children: React.ReactNode }) {
    const router = useRouter();
    const pathname = usePathname();
    const toast = useToast();
    const { socket } = useSocket();
    const { theme, setTheme } = useTheme();
    const isGlass = theme !== 'default';
    const isDarkGlass = theme === 'liquid-glass-dark';
    const [user, setUser] = useState<any>(null);
    const [authChecked, setAuthChecked] = useState(false);
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
    const syncedTokenRef = useRef<string | null>(null);
    const isPublicAuthPath = PUBLIC_AUTH_PATHS.includes(pathname);

    useEffect(() => {
        if (isPublicAuthPath) {
            setAuthChecked(true);
            return;
        }

        const token = localStorage.getItem('token');
        const userData = localStorage.getItem('user');
        const portalType = localStorage.getItem('portalType');

        if (!token || !userData || userData === 'undefined' || portalType !== 'client') {
            syncedTokenRef.current = null;
            setUser(null);
            setAuthChecked(false);
            const target = `${pathname}${window.location.search || ''}`;
            const loginUrl =
                pathname && pathname !== '/portal' && pathname !== '/portal/dashboard'
                    ? `/portal/login?redirect=${encodeURIComponent(target)}`
                    : '/portal/login';
            router.replace(loginUrl);
            return;
        }

        try {
            const parsed = JSON.parse(userData);
            if (!parsed || typeof parsed !== 'object') {
                throw new Error('Invalid portal session payload');
            }
            setUser(parsed);
            setAuthChecked(true);
        } catch (error) {
            console.error('Failed to parse user data', error);
            syncedTokenRef.current = null;
            clearPortalSession();
            setUser(null);
            setAuthChecked(false);
            router.replace('/portal/login');
            return;
        }

        if (syncedTokenRef.current === token) return;
        syncedTokenRef.current = token;
        let cancelled = false;

        api.get('/portal/me')
            .then((res) => {
                if (cancelled) return;
                const freshUser = res.data?.user;
                if (freshUser && localStorage.getItem('token') === token && localStorage.getItem('portalType') === 'client') {
                    localStorage.setItem('user', JSON.stringify(freshUser));
                    setUser(freshUser);
                    window.dispatchEvent(new Event(PORTAL_SESSION_EVENT));
                }
            })
            .catch((err) => {
                if (cancelled) return;
                const status = err?.response?.status;
                if (status === 401 || status === 403) {
                    syncedTokenRef.current = null;
                    clearPortalSession();
                    setUser(null);
                    setAuthChecked(false);
                    router.replace('/portal/login');
                }
            });

        return () => {
            cancelled = true;
        };
    }, [isPublicAuthPath, pathname, router]);

    useEffect(() => {
        if (isPublicAuthPath) return;

        const onStorage = (event: StorageEvent) => {
            if (event.key && !['token', 'user', 'portalType'].includes(event.key)) return;
            const nextToken = localStorage.getItem('token');
            const nextType = localStorage.getItem('portalType');
            if (!nextToken || nextType !== 'client') {
                syncedTokenRef.current = null;
                setUser(null);
                setAuthChecked(false);
                router.replace('/portal/login');
            }
        };

        window.addEventListener('storage', onStorage);
        return () => window.removeEventListener('storage', onStorage);
    }, [isPublicAuthPath, router]);

    // Real-time permission sync & access revocation for logged-in client team members
    useEffect(() => {
        if (isPublicAuthPath || !socket) return;

        const syncProfile = async () => {
            const token = localStorage.getItem('token');
            if (!token || localStorage.getItem('portalType') !== 'client') return;
            try {
                const res = await api.get('/portal/me');
                const freshUser = res.data?.user;
                if (freshUser && localStorage.getItem('token') === token && localStorage.getItem('portalType') === 'client') {
                    localStorage.setItem('user', JSON.stringify(freshUser));
                    setUser(freshUser);
                    window.dispatchEvent(new Event(PORTAL_SESSION_EVENT));
                }
            } catch (err: any) {
                const status = err?.response?.status;
                if (status === 401 || status === 403) {
                    syncedTokenRef.current = null;
                    clearPortalSession();
                    setUser(null);
                    setAuthChecked(false);
                    router.replace('/portal/login');
                }
            }
        };

        const onPermissionsUpdated = () => {
            void syncProfile();
        };

        const onAccessRevoked = () => {
            toast.error('Your portal access was disabled or removed.');
            syncedTokenRef.current = null;
            clearPortalSession();
            setUser(null);
            setAuthChecked(false);
            router.replace('/portal/login');
        };

        socket.on('PORTAL_PERMISSIONS_UPDATED', onPermissionsUpdated);
        socket.on('PORTAL_ACCESS_REVOKED', onAccessRevoked);
        return () => {
            socket.off('PORTAL_PERMISSIONS_UPDATED', onPermissionsUpdated);
            socket.off('PORTAL_ACCESS_REVOKED', onAccessRevoked);
        };
    }, [isPublicAuthPath, socket, router, toast]);

    const mainClient = useMemo(() => checkIsMainClient(user), [user]);
    const breadcrumbs = useMemo(() => getBreadcrumbs(pathname), [pathname]);

    if (isPublicAuthPath) {
        return <>{children}</>;
    }

    if (!authChecked || !user) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    const handleLogout = () => {
        syncedTokenRef.current = null;
        clearPortalSession();
        setUser(null);
        router.replace('/portal/login');
    };

    const handleCycleTheme = () => {
        const currentIndex = THEME_CYCLE.indexOf(theme);
        const nextTheme = THEME_CYCLE[(currentIndex + 1) % THEME_CYCLE.length];
        setTheme(nextTheme);
    };

    const { label: themeLabel, Icon: ThemeIcon } = THEME_META[theme];

    const menuItems = [
        { name: 'Dashboard', href: '/portal/dashboard', icon: LayoutDashboard },
        ...(mainClient
            ? [
                { name: 'My Quotations', href: '/portal/quotations', icon: FileCheck },
                { name: 'My Invoices', href: '/portal/invoices', icon: Receipt },
                { name: 'My Contracts', href: '/portal/contracts', icon: FileSignature },
            ]
            : []),
        { name: 'My Projects', href: '/portal/projects', icon: Briefcase },
        { name: 'Documents', href: '/portal/documents', icon: FolderOpen },
        { name: 'Microsoft & Teams', href: '/portal/microsoft', icon: Cloud },
        { name: 'Support Tickets', href: '/portal/tickets', icon: LifeBuoy },
        { name: 'Help Center', href: '/portal/help', icon: BookOpen },
        { name: 'Profile', href: '/portal/profile', icon: User },
        ...(mainClient
            ? [{ name: 'Team', href: '/portal/team', icon: Users }]
            : []),
    ];

    const avatarInitial = (user?.name?.trim()?.charAt(0) || user?.email?.trim()?.charAt(0) || 'C').toUpperCase();

    return (
        <div className="min-h-screen flex">
            {/* Mobile Sidebar Backdrop */}
            {isSidebarOpen && (
                <div
                    className="fixed inset-0 bg-slate-900/35 z-30 md:hidden animate-fade-in"
                    onClick={() => setIsSidebarOpen(false)}
                    aria-hidden="true"
                />
            )}

            {/* Integrated Light-Glass Sidebar */}
            <aside
                className={`
                    fixed inset-y-0 left-0 w-[244px] max-w-[85vw] z-40 flex flex-col transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]
                    md:translate-x-0
                    ${isSidebarOpen ? `translate-x-0 shadow-2xl ${isDarkGlass ? 'bg-[#0b1324]/[0.98]' : 'bg-white/[0.96]'}` : '-translate-x-full'}
                    ${isGlass
                        ? `glass-sidebar border-r ${isDarkGlass ? 'border-white/10' : 'border-white/75'}`
                        : 'md:bg-white/[0.58] border-r border-white/75 text-[#334155]'}
                `}
                aria-label="Workspace portal navigation"
            >
                {/* Brand Header */}
                <div className="h-14 flex items-center justify-between px-4 gap-2.5 shrink-0">
                    <Link
                        href="/portal/dashboard"
                        onClick={() => setIsSidebarOpen(false)}
                        className="flex items-center gap-2.5 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20 rounded-lg"
                    >
                        {user?.companyName ? (
                            <div
                                className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 border ${
                                    isDarkGlass
                                        ? 'bg-sky-500/15 text-sky-300 border-sky-400/30'
                                        : 'bg-[#111827] text-white border-white/80'
                                }`}
                                aria-hidden="true"
                            >
                                {user.companyName.trim().charAt(0).toUpperCase()}
                            </div>
                        ) : (
                            <ApplizorMark size="sm" dark={isDarkGlass} />
                        )}
                        <div className="min-w-0">
                            <h1 className={`text-[14px] font-semibold tracking-[-0.02em] leading-tight truncate ${isDarkGlass ? 'text-white' : 'text-[#0f172a]'}`}>
                                {user?.companyName || 'Workspace'}
                            </h1>
                            <p className={`text-[11px] font-normal leading-tight truncate ${isDarkGlass ? 'text-slate-400' : 'text-[#64748b]'}`}>Project Portal</p>
                        </div>
                    </Link>
                    <button
                        type="button"
                        onClick={() => setIsSidebarOpen(false)}
                        aria-label="Close navigation menu"
                        className="md:hidden p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-white/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20"
                    >
                        <X size={18} aria-hidden="true" />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto px-3 py-2 no-scrollbar">
                    <p className={`px-2.5 pb-1.5 text-[11px] font-medium ${isDarkGlass ? 'text-slate-400' : 'text-[#64748b]'}`}>Workspace</p>
                    <nav className="space-y-0.5">
                        {menuItems.map((item) => {
                            const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
                            const Icon = item.icon;
                            return (
                                <Link
                                    key={item.name}
                                    href={item.href}
                                    onClick={() => setIsSidebarOpen(false)}
                                    aria-current={isActive ? 'page' : undefined}
                                    className={`
                                        group flex items-center px-2.5 py-2 text-[13px] rounded-lg transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] relative min-h-[36px]
                                        focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20
                                        ${isActive
                                            ? isDarkGlass
                                                ? 'bg-white/15 text-white font-medium shadow-sm'
                                                : 'bg-white text-[#0f172a] font-medium shadow-[0_1px_0_rgba(255,255,255,0.95)_inset,0_4px_12px_-4px_rgba(15,23,42,0.12),0_1px_2px_rgba(15,23,42,0.04)]'
                                            : isDarkGlass
                                                ? 'text-slate-300 hover:text-white hover:bg-white/10 font-normal'
                                                : 'text-[#475569] hover:text-[#0f172a] hover:bg-white/60 font-normal'}
                                    `}
                                >
                                    <Icon
                                        className={`mr-2.5 h-[15px] w-[15px] shrink-0 ${
                                            isActive
                                                ? isDarkGlass ? 'text-white' : 'text-[#111827]'
                                                : isDarkGlass ? 'text-slate-400 group-hover:text-white' : 'text-[#64748b] group-hover:text-[#0f172a]'
                                        }`}
                                        aria-hidden="true"
                                    />
                                    <span className="truncate flex-1">{item.name}</span>
                                    {isActive && !isDarkGlass && (
                                        <span className="w-1.5 h-1.5 rounded-full bg-[#111827] shrink-0 ml-1.5" aria-hidden="true" />
                                    )}
                                </Link>
                            );
                        })}
                    </nav>
                </div>

                <div className="p-3 shrink-0 space-y-2 border-t border-slate-900/[0.06]">
                    <div className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl border ${
                        isDarkGlass
                            ? 'bg-white/[0.08] border-white/10'
                            : 'bg-white/80 border-white/95 shadow-[0_4px_12px_-4px_rgba(15,23,42,0.07)]'
                    }`}>
                        <div className="w-8 h-8 rounded-full bg-[#111827] flex items-center justify-center text-white font-semibold text-xs shrink-0">
                            {avatarInitial}
                        </div>
                        <div className="flex-1 min-w-0">
                            <p className={`text-[12.5px] font-medium truncate leading-tight ${isDarkGlass ? 'text-white' : 'text-[#0f172a]'}`}>{user?.name || 'Client'}</p>
                            <p className={`text-[11px] truncate leading-tight mt-0.5 ${isDarkGlass ? 'text-slate-400' : 'text-[#64748b]'}`}>{user?.email}</p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={handleLogout}
                        className={`w-full flex items-center justify-center px-3 py-1.5 text-[12px] font-medium rounded-lg transition-colors border min-h-[34px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/35 ${
                            isDarkGlass
                                ? 'text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 border-rose-500/25'
                                : 'text-[#be123c] bg-[#fdecec]/90 hover:bg-[#fbdada] border-white'
                        }`}
                    >
                        <LogOut size={13} className="mr-1.5" aria-hidden="true" />
                        Sign out
                    </button>
                </div>
            </aside>

            {/* Main Content */}
            <div className="flex-1 md:ml-[244px] min-h-screen flex flex-col min-w-0">
                <header
                    className={`h-14 sticky top-0 z-40 flex items-center justify-between gap-2 px-4 sm:px-6 ${
                        isGlass ? 'glass-header' : 'app-header'
                    }`}
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <button
                            type="button"
                            className="md:hidden p-2 -ml-1 text-[#475569] hover:bg-white/70 rounded-lg transition-colors min-h-[38px] min-w-[38px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20"
                            onClick={() => setIsSidebarOpen(true)}
                            aria-label="Open navigation menu"
                        >
                            <Menu size={19} aria-hidden="true" />
                        </button>

                        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 min-w-0 text-[12.5px]">
                            <span className="hidden sm:inline text-[#64748b] font-normal shrink-0">Project Portal</span>
                            <ChevronRight size={13} className="hidden sm:inline text-[#94a3b8] shrink-0" aria-hidden="true" />
                            {breadcrumbs.map((crumb, idx) => {
                                const isLast = idx === breadcrumbs.length - 1;
                                return (
                                    <span key={`${crumb.label}-${idx}`} className="flex items-center gap-1.5 min-w-0">
                                        {idx > 0 && <ChevronRight size={13} className="text-[#94a3b8] shrink-0" aria-hidden="true" />}
                                        {crumb.href && !isLast ? (
                                            <Link
                                                href={crumb.href}
                                                className="text-[#64748b] hover:text-[#0f172a] font-normal truncate transition-colors"
                                            >
                                                {crumb.label}
                                            </Link>
                                        ) : (
                                            <span className="text-[#0f172a] font-medium truncate">{crumb.label}</span>
                                        )}
                                    </span>
                                );
                            })}
                        </nav>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                        <button
                            type="button"
                            onClick={handleCycleTheme}
                            title={`${themeLabel} — click to switch`}
                            aria-label={`Switch theme (current: ${themeLabel})`}
                            className="w-8 h-8 rounded-lg text-[#475569] bg-white/88 border border-white shadow-[0_4px_12px_-4px_rgba(15,23,42,0.08)] hover:bg-white hover:text-[#0f172a] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20"
                        >
                            <ThemeIcon size={15} aria-hidden="true" />
                        </button>

                        <PortalNotificationCenter />

                        <div className="hidden sm:flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-lg bg-white/88 border border-white shadow-[0_4px_12px_-4px_rgba(15,23,42,0.08)]">
                            <div className="w-6 h-6 rounded-full bg-[#111827] text-white flex items-center justify-center text-[10.5px] font-semibold shrink-0">
                                {avatarInitial}
                            </div>
                            <div className="hidden lg:block leading-tight min-w-0 max-w-[140px]">
                                <p className="text-[12px] font-medium text-[#0f172a] truncate">{user?.name || 'Member'}</p>
                            </div>
                        </div>
                    </div>
                </header>

                <main className="app-main flex-1 px-3 pt-4 pb-6 md:px-6 md:pt-4 md:pb-8 max-w-[1640px] mx-auto w-full min-w-0">
                    <RouteTransition>{children}</RouteTransition>
                </main>
            </div>
        </div>
    );
}
