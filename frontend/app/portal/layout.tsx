'use client';

import { useEffect, useMemo, useState } from 'react';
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
    Menu,
    X,
    Building2,
    ChevronRight,
    Sun,
    Moon,
    Sparkles,
} from 'lucide-react';
import PortalNotificationCenter from '@/components/portal/PortalNotificationCenter';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useTheme, type AppTheme } from '@/context/ThemeContext';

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
    default: { label: 'Light theme', Icon: Sun },
    'liquid-glass': { label: 'Glass theme', Icon: Sparkles },
    'liquid-glass-dark': { label: 'Dark glass theme', Icon: Moon },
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
    const { theme, setTheme } = useTheme();
    const isGlass = theme !== 'default';
    const [user, setUser] = useState<any>(null);
    const [authChecked, setAuthChecked] = useState(false);
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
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
            setAuthChecked(false);
            router.replace('/portal/login');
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
            clearPortalSession();
            setUser(null);
            setAuthChecked(false);
            router.replace('/portal/login');
        }
    }, [isPublicAuthPath, pathname, router]);

    const mainClient = useMemo(() => checkIsMainClient(user), [user]);
    const breadcrumbs = useMemo(() => getBreadcrumbs(pathname), [pathname]);

    if (isPublicAuthPath) {
        return <>{children}</>;
    }

    if (!authChecked || !user) {
        return (
            <div className={`min-h-screen flex items-center justify-center${isGlass ? '' : ' bg-slate-50'}`}>
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    const handleLogout = () => {
        clearPortalSession();
        setUser(null);
        setAuthChecked(false);
        router.push('/portal/login');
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
        { name: 'Support Tickets', href: '/portal/tickets', icon: LifeBuoy },
        { name: 'Help Center', href: '/portal/help', icon: BookOpen },
        { name: 'Profile', href: '/portal/profile', icon: User },
        ...(mainClient
            ? [{ name: 'Team', href: '/portal/team', icon: Users }]
            : []),
    ];

    const avatarInitial = (user?.name?.trim()?.charAt(0) || user?.email?.trim()?.charAt(0) || 'C').toUpperCase();
    const roleLabel = mainClient ? 'Client Admin' : 'Team Member';

    return (
        <div className={`min-h-screen flex${isGlass ? '' : ' bg-slate-50/80'}`}>
            {/* Mobile Sidebar Backdrop */}
            {isSidebarOpen && (
                <div
                    className="fixed inset-0 bg-slate-900/50 z-30 md:hidden animate-fade-in"
                    onClick={() => setIsSidebarOpen(false)}
                    aria-hidden="true"
                />
            )}

            {/* Sidebar */}
            <aside
                className={`
                    fixed inset-y-0 left-0 w-64 max-w-[85vw] text-white z-40 flex flex-col transition-transform duration-300 ease-in-out
                    md:translate-x-0 ${isSidebarOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'}
                    ${isGlass ? 'glass-sidebar border-r border-white/15' : 'bg-slate-900 border-r border-slate-800/70'}
                `}
                aria-label="Client portal navigation"
            >
                {/* Brand Section */}
                <div className="h-16 flex items-center justify-between px-5 gap-3 border-b border-white/10 bg-brand-gradient shrink-0">
                    <Link
                        href="/portal/dashboard"
                        onClick={() => setIsSidebarOpen(false)}
                        className="flex items-center gap-3 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded-md"
                    >
                        <div className="w-8 h-8 bg-white/15 rounded-lg flex items-center justify-center border border-white/15 shrink-0">
                            <Building2 size={17} className="text-white" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                            <h1 className="sidebar-logo-text text-[14px] font-semibold tracking-tight leading-tight truncate">Applizor</h1>
                            <p className="text-[11px] font-medium text-primary-100/90 leading-tight truncate">Client Portal</p>
                        </div>
                    </Link>
                    <button
                        type="button"
                        onClick={() => setIsSidebarOpen(false)}
                        aria-label="Close navigation menu"
                        className="md:hidden p-1.5 rounded-md text-white/80 hover:text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                    >
                        <X size={18} aria-hidden="true" />
                    </button>
                </div>

                <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto no-scrollbar">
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
                                    group flex items-center px-3.5 py-2.5 text-[13px] font-medium rounded-lg transition-colors duration-150 relative min-h-[40px]
                                    focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400
                                    ${isActive
                                        ? 'bg-primary-600 text-white shadow-sm'
                                        : 'text-slate-300 hover:text-white hover:bg-white/10'}
                                `}
                            >
                                <Icon
                                    className={`mr-3 h-4 w-4 shrink-0 ${isActive ? 'text-white' : 'text-slate-400 group-hover:text-white'}`}
                                    aria-hidden="true"
                                />
                                <span className="truncate">{item.name}</span>
                                {isActive && (
                                    <span className="ml-auto w-1.5 h-1.5 rounded-full bg-white/80 shrink-0" aria-hidden="true" />
                                )}
                            </Link>
                        );
                    })}
                </nav>

                <div className="p-3.5 border-t border-white/10 bg-slate-950/25 shrink-0">
                    <div className="flex items-center gap-3 px-2.5 py-2.5 mb-2.5 bg-white/5 rounded-lg border border-white/10">
                        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary-500 to-indigo-600 flex items-center justify-center text-white font-semibold text-xs shrink-0">
                            {avatarInitial}
                        </div>
                        <div className="flex-1 min-w-0">
                            <p className="text-[13px] font-semibold text-white truncate leading-tight">{user?.name || 'Client'}</p>
                            <p className="text-[11px] text-slate-300/80 truncate leading-tight mt-0.5">{user?.email}</p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={handleLogout}
                        className="w-full flex items-center justify-center px-3.5 py-2.5 text-[12px] font-semibold text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 rounded-lg transition-colors border border-rose-500/20 hover:border-rose-400/40 min-h-[40px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                    >
                        <LogOut size={15} className="mr-2" aria-hidden="true" />
                        Sign Out
                    </button>
                </div>
            </aside>

            {/* Main Content */}
            <div className="flex-1 md:ml-64 min-h-screen flex flex-col min-w-0">
                <header
                    className={`h-16 sticky top-0 z-20 flex items-center justify-between gap-2 px-3 sm:px-5 md:px-8 border-b ${
                        isGlass
                            ? 'glass-header border-white/20'
                            : 'bg-white border-slate-200/80'
                    }`}
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <button
                            type="button"
                            className="md:hidden p-2 -ml-1 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                            onClick={() => setIsSidebarOpen(true)}
                            aria-label="Open navigation menu"
                        >
                            <Menu size={20} aria-hidden="true" />
                        </button>

                        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 min-w-0 text-[13px]">
                            <span className="hidden sm:inline text-slate-400 font-medium shrink-0">Client Portal</span>
                            <ChevronRight size={14} className="hidden sm:inline text-slate-300 shrink-0" aria-hidden="true" />
                            {breadcrumbs.map((crumb, idx) => {
                                const isLast = idx === breadcrumbs.length - 1;
                                return (
                                    <span key={`${crumb.label}-${idx}`} className="flex items-center gap-1.5 min-w-0">
                                        {idx > 0 && <ChevronRight size={14} className="text-slate-300 shrink-0" aria-hidden="true" />}
                                        {crumb.href && !isLast ? (
                                            <Link
                                                href={crumb.href}
                                                className="text-slate-500 hover:text-primary-600 font-medium truncate transition-colors"
                                            >
                                                {crumb.label}
                                            </Link>
                                        ) : (
                                            <span className="text-slate-900 font-semibold truncate">{crumb.label}</span>
                                        )}
                                    </span>
                                );
                            })}
                        </nav>
                    </div>

                    <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                        <button
                            type="button"
                            onClick={handleCycleTheme}
                            title={`${themeLabel} — click to switch`}
                            aria-label={`Switch theme (current: ${themeLabel})`}
                            className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors min-h-[36px] min-w-[36px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                        >
                            <ThemeIcon size={17} aria-hidden="true" />
                        </button>

                        <PortalNotificationCenter />

                        <div className="hidden sm:flex items-center gap-2.5 pl-2.5 border-l border-slate-200/80">
                            <div className="w-8 h-8 rounded-full bg-primary-600/10 text-primary-700 border border-primary-200/60 flex items-center justify-center text-xs font-semibold shrink-0">
                                {avatarInitial}
                            </div>
                            <div className="hidden lg:block leading-tight min-w-0 max-w-[160px]">
                                <p className="text-[12px] font-semibold text-slate-900 truncate">{user?.name || 'Client'}</p>
                                <p className="text-[11px] font-medium text-slate-500 truncate">{roleLabel}</p>
                            </div>
                        </div>
                    </div>
                </header>

                <main className="flex-1 p-3 sm:p-5 md:p-8 max-w-7xl mx-auto w-full min-w-0">
                    {children}
                </main>
            </div>
        </div>
    );
}
