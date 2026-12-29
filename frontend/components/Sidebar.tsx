
'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
    LayoutDashboard,
    Cpu,
    LineChart,
    FileText,
    CreditCard,
    Briefcase,
    CalendarCheck,
    UserCircle,
    Users,
    Activity,
    LogOut,
    Menu,
    Edit,
    MapPin,
    Layers,
    FileSpreadsheet,
    PieChart,
    Mail,
    ShieldCheck,
    Banknote,
    Copy,
    Building2,
    Receipt,
    ChevronDown,
    ChevronRight,
    ChevronLeft,
    BookOpen,
    LifeBuoy,
    CalendarDays,
    Scale,
    Newspaper,
    CheckSquare,
    Award,
    Database,
    Clock,
    Palette,
    Plug,
    Bell,
    Lock,
    FileMinus,
    Landmark,
    ClipboardCheck,
    Target,
    Filter,
    Cloud
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useState, useEffect, useMemo, useRef } from 'react';
import { usePermission } from '@/hooks/usePermission';
import { useTheme } from '@/context/ThemeContext';
import { usePlan } from '@/hooks/usePlan';

interface NavItem {
    name: string;
    href: string;
    icon: typeof LayoutDashboard;
    category: string;
    module?: string;
    action?: string;
    role?: string;
    /** Key in the tenant plan's enabledModules (see hooks/usePlan.ts). */
    planModule?: string;
    permissions?: { module: string; action: string }[];
}

export default function Sidebar() {
    const pathname = usePathname();
    const { user, logout } = useAuth();
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const isLightGlass = theme === 'liquid-glass';
    const isDarkGlass = theme === 'liquid-glass-dark';
    const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
    const [isCollapsed, setIsCollapsed] = useState(false);
    const [menuFilter, setMenuFilter] = useState('');

    // Initial load for persistence
    useEffect(() => {
        const stored = localStorage.getItem('sidebar_is_collapsed');
        if (stored !== null) {
            setIsCollapsed(stored === 'true');
        }
    }, []);

    // This effect handles direct external control via a custom event if needed,
    // though we'll primarily use it locally for now.
    useEffect(() => {
        const handleOpenMobileMenu = () => setIsMobileMenuOpen(true);
        window.addEventListener('open-mobile-menu', handleOpenMobileMenu);
        return () => window.removeEventListener('open-mobile-menu', handleOpenMobileMenu);
    }, []);

    // State for expanded categories
    const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({
        'Main': true // Main always open by default
    });

    const activeLinkRef = useRef<HTMLAnchorElement>(null);
    const navScrollRef = useRef<HTMLDivElement>(null);

    // Static nav definition — hoisted out of render via useMemo so the whole
    // permission filtering below only recomputes when user/can actually change.
    const navigation: NavItem[] = useMemo(() => [
        { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, category: 'Main' },

        // HRMS (People)
        { name: 'Employees', href: '/hrms/employees', icon: Users, category: 'HRMS', module: 'Employee', planModule: 'hrms' },
        { name: 'Teams', href: '/hrms/teams', icon: Users, category: 'HRMS', module: 'EmployeeTeam', planModule: 'hrms' },
        { name: 'Departments', href: '/hrms/departments', icon: Layers, category: 'HRMS', module: 'Department', action: 'update', planModule: 'hrms' },
        { name: 'Positions', href: '/hrms/positions', icon: Briefcase, category: 'HRMS', module: 'Position', action: 'update', planModule: 'hrms' },
        { name: 'Assets', href: '/hrms/assets', icon: CreditCard, category: 'HRMS', module: 'Asset', planModule: 'hrms' },
        { name: 'Attendance', href: '/hrms/my-attendance', icon: CalendarCheck, category: 'HRMS', module: 'Attendance', planModule: 'hrms' },
        { name: 'Holidays', href: '/hrms/holidays', icon: CalendarCheck, category: 'HRMS', module: 'Holiday', planModule: 'hrms' },
        { name: 'My Leaves', href: '/hrms/leaves', icon: Briefcase, category: 'HRMS', module: 'Leave', planModule: 'hrms' },
        { name: 'Leave Approvals', href: '/hrms/leaves/approvals', icon: CalendarCheck, category: 'HRMS', module: 'Leave', action: 'update', planModule: 'hrms' },
        { name: 'Leave Balances', href: '/hrms/leaves/balances', icon: PieChart, category: 'HRMS', module: 'LeaveBalance', planModule: 'hrms' },
        { name: 'Shifts', href: '/hrms/shifts', icon: Activity, category: 'HRMS', module: 'Shift', action: 'update', planModule: 'hrms' },
        { name: 'Shift Roster', href: '/hrms/roster', icon: CalendarCheck, category: 'HRMS', module: 'ShiftRoster', planModule: 'hrms' },
        { name: 'All Attendance', href: '/hrms/admin', icon: Users, category: 'HRMS', module: 'Attendance', planModule: 'hrms' },
        { name: 'Leave Types', href: '/hrms/leaves/types', icon: Layers, category: 'HRMS', module: 'LeaveType', action: 'update', planModule: 'hrms' },
        { name: 'HR Policies', href: '/hrms/policies', icon: BookOpen, category: 'HRMS', module: 'Policy', planModule: 'hrms' },
        { name: 'Certificates', href: '/hrms/certificates', icon: Award, category: 'HRMS', module: 'Certificate', planModule: 'hrms' },
        { name: 'Roles & Permissions', href: '/settings/roles', icon: ShieldCheck, category: 'Settings', module: 'Role' },

        // Recruitment
        { name: 'Job Openings', href: '/recruitment/jobs', icon: Briefcase, category: 'Recruitment', module: 'Recruitment', planModule: 'recruitment' },
        { name: 'Candidates', href: '/recruitment/candidates', icon: Users, category: 'Recruitment', module: 'Recruitment', planModule: 'recruitment' },
        { name: 'Interviews', href: '/recruitment/interviews', icon: UserCircle, category: 'Recruitment', module: 'Recruitment', planModule: 'recruitment' },
        { name: 'Kanban Board', href: '/recruitment/board', icon: LayoutDashboard, category: 'Recruitment', module: 'RecruitmentBoard', planModule: 'recruitment' },
        { name: 'Funnel Report', href: '/recruitment/reports', icon: Filter, category: 'Recruitment', module: 'Recruitment', planModule: 'recruitment' },

        // CRM (Sales)
        { name: 'Leads', href: '/leads', icon: LineChart, category: 'CRM', module: 'Lead', planModule: 'crm' },
        { name: 'Deals', href: '/deals', icon: Target, category: 'CRM', module: 'Deal', planModule: 'crm' },
        { name: 'Clients', href: '/clients', icon: Users, category: 'CRM', module: 'Client', planModule: 'crm' },
        { name: 'Client Memberships', href: '/settings/memberships', icon: CreditCard, category: 'CRM', module: 'Client', planModule: 'crm' },
        { name: 'Quotations', href: '/quotations', icon: FileText, category: 'CRM', module: 'Lead', planModule: 'crm' },
        { name: 'Quote Templates', href: '/quotations/templates', icon: Copy, category: 'CRM', module: 'QuotationTemplate', planModule: 'crm' },
        { name: 'Contracts', href: '/crm/contracts', icon: ShieldCheck, category: 'CRM', module: 'Contract', planModule: 'crm' },

        // Finance
        { name: 'Invoices', href: '/invoices', icon: FileText, category: 'Finance', module: 'Invoice', planModule: 'invoices' },

        // Expenses (auth + Expense permission only; no plan module)
        { name: 'Expenses', href: '/expenses', icon: Receipt, category: 'Expenses', module: 'Expense' },
        { name: 'Expense Approvals', href: '/expenses/approvals', icon: ClipboardCheck, category: 'Expenses', module: 'Expense' },

        // Payroll
        { name: 'Payroll Cycles', href: '/payroll/run', icon: Banknote, category: 'Payroll', module: 'Payroll', planModule: 'payroll' },
        { name: 'Statutory Config', href: '/payroll/config', icon: ShieldCheck, category: 'Payroll', module: 'Payroll', planModule: 'payroll' },
        { name: 'Compliance Rules', href: '/payroll/rules', icon: Scale, category: 'Payroll', module: 'Payroll', planModule: 'payroll' },
        { name: 'My Payslips', href: '/payroll/my-payslips', icon: FileSpreadsheet, category: 'Payroll', module: 'Payroll', action: 'read', planModule: 'payroll' },
        { name: 'Salary Units', href: '/payroll/components', icon: Layers, category: 'Payroll', module: 'SalaryComponent', planModule: 'payroll' },
        { name: 'Structure Admin', href: '/payroll/structure', icon: Edit, category: 'Payroll', module: 'SalaryStructure', planModule: 'payroll' },
        { name: 'Bulk Assignment', href: '/payroll/structure/bulk', icon: CheckSquare, category: 'Payroll', module: 'SalaryStructure', planModule: 'payroll' },
        { name: 'Salary Templates', href: '/payroll/templates', icon: Copy, category: 'Payroll', module: 'SalaryStructure', planModule: 'payroll' },
        { name: 'Payroll Ledger', href: '/payroll/payslips', icon: FileSpreadsheet, category: 'Payroll', module: 'Payroll', planModule: 'payroll' },

        // Accounting
        { name: 'Chart of Accounts', href: '/accounting/chart-of-accounts', icon: BookOpen, category: 'Accounting', module: 'Accounting', planModule: 'accounting' },
        { name: 'Journal Entries', href: '/accounting/journal', icon: FileText, category: 'Accounting', module: 'Accounting', planModule: 'accounting' },
        { name: 'Credit Notes', href: '/accounting/credit-notes', icon: FileMinus, category: 'Accounting', module: 'Accounting', planModule: 'accounting' },
        { name: 'Reconciliation', href: '/accounting/reconciliation', icon: Landmark, category: 'Accounting', module: 'Accounting', planModule: 'accounting' },
        { name: 'Trial Balance', href: '/accounting/reports/trial-balance', icon: Scale, category: 'Accounting', module: 'Accounting', planModule: 'accounting' },
        { name: 'Balance Sheet', href: '/accounting/reports/balance-sheet', icon: Building2, category: 'Accounting', module: 'Accounting', planModule: 'accounting' },
        { name: 'Profit & Loss', href: '/accounting/reports/profit-loss', icon: LineChart, category: 'Accounting', module: 'Accounting', planModule: 'accounting' },
        { name: 'GST Summary', href: '/accounting/reports/gst-summary', icon: FileText, category: 'Accounting', module: 'Accounting', planModule: 'accounting' },
        { name: 'GSTR-1 Export', href: '/accounting/reports/gstr-1', icon: FileSpreadsheet, category: 'Accounting', module: 'Accounting', planModule: 'accounting' },
        { name: 'AR/AP Aging', href: '/accounting/reports/aging', icon: Clock, category: 'Accounting', module: 'Accounting', planModule: 'accounting' },
        { name: 'Day Book', href: '/accounting/reports/day-book', icon: CalendarDays, category: 'Accounting', module: 'Accounting', planModule: 'accounting' },
        { name: 'Cash Flow', href: '/accounting/reports/cash-flow', icon: Activity, category: 'Accounting', module: 'Accounting', planModule: 'accounting' },
        { name: 'GSTR-3B Summary', href: '/accounting/reports/gstr-3b', icon: FileSpreadsheet, category: 'Accounting', module: 'Accounting', planModule: 'accounting' },

        // Ops & Docs
        { name: 'Projects', href: '/projects', icon: LayoutDashboard, category: 'Operations', module: 'Project', planModule: 'projects' },
        { name: 'Tasks', href: '/tasks', icon: CheckSquare, category: 'Operations', module: 'ProjectTask', planModule: 'projects' },
        { name: 'Calendar', href: '/calendar', icon: CalendarDays, category: 'Operations', module: 'Calendar' },
        { name: 'Timesheets', href: '/hrms/timesheets', icon: CalendarCheck, category: 'Operations', module: 'Timesheet' },
        { name: 'Documents', href: '/documents', icon: FileText, category: 'Operations', module: 'Document' },
        { name: 'Helpdesk', href: '/helpdesk', icon: LifeBuoy, category: 'Operations', module: 'Ticket' },
        { name: 'Knowledge Base', href: '/helpdesk/kb', icon: BookOpen, category: 'Operations', module: 'KnowledgeBase' },
        { name: 'Email Center', href: '/emails', icon: Mail, category: 'Operations', module: 'Company' },
        { name: 'My Microsoft 365', href: '/my-microsoft', icon: Cloud, category: 'Operations' },

        // LMS (Learning Management)
        { name: 'Students', href: '/lms/students', icon: Users, category: 'LMS', module: 'Student', planModule: 'lms' },
        { name: 'Courses', href: '/lms/courses', icon: BookOpen, category: 'LMS', module: 'Course', planModule: 'lms' },
        { name: 'Class Enrollments', href: '/lms/enrollments', icon: FileText, category: 'LMS', module: 'CourseEnrollment', planModule: 'lms' },
        { name: 'Online Classes', href: '/lms/classes', icon: CalendarDays, category: 'LMS', module: 'OnlineClass', planModule: 'lms' },
        { name: 'LMS Certificates', href: '/hrms/certificates', icon: Award, category: 'LMS', module: 'Certificate', planModule: 'lms' },

        // Settings
        { name: 'Company Settings', href: '/settings/company', icon: Briefcase, category: 'Settings', module: 'Company' },
        { name: 'Subscription Plans', href: '/settings/subscription-plans', icon: CreditCard, category: 'Settings', module: 'Company' },
        { name: 'Services', href: '/settings/services', icon: Briefcase, category: 'Settings', module: 'Company' },
        { name: 'SaaS Subscription', href: '/settings/billing', icon: CreditCard, category: 'Settings', module: 'Company' },
        { name: 'S3 Cloud Storage', href: '/settings/storage', icon: Database, category: 'Settings', module: 'Company' },
        { name: 'Email Settings', href: '/settings/email', icon: Mail, category: 'Settings', module: 'Company' },
        { name: 'Email Templates', href: '/settings/email-templates', icon: FileText, category: 'Settings', module: 'Company' },
        { name: 'Notifications', href: '/settings/notifications', icon: Bell, category: 'Settings', module: 'Company' },
        { name: 'Integrations', href: '/settings/integrations', icon: Plug, category: 'Settings', module: 'Company' },
        // Personal preference — intentionally no module/role gate (every user can theme their own UI)
        { name: 'Appearance', href: '/settings/appearance', icon: Palette, category: 'Settings' },

        // Platform Admin (Super Admin only)
        { name: 'Platform Overview', href: '/superadmin/dashboard', icon: LayoutDashboard, category: 'Platform Admin', role: 'Super Admin' },
        { name: 'Manage Tenants', href: '/superadmin/tenants', icon: Building2, category: 'Platform Admin', role: 'Super Admin' },
        { name: 'Tenant Plans', href: '/superadmin/plans', icon: CreditCard, category: 'Platform Admin', role: 'Super Admin' },
        { name: 'Statutory Rules', href: '/superadmin/rules', icon: ShieldCheck, category: 'Platform Admin', role: 'Super Admin' },
        { name: 'COA Templates', href: '/superadmin/coa', icon: BookOpen, category: 'Platform Admin', role: 'Super Admin' },
        { name: 'Platform Accounting', href: '/superadmin/accounting', icon: Banknote, category: 'Platform Admin', role: 'Super Admin' },
    ], []);

    const [isHovered, setIsHovered] = useState(false);

    const isExpanded = !isCollapsed || isHovered;

    const toggleMobileMenu = () => setIsMobileMenuOpen(!isMobileMenuOpen);
    const closeMobileMenu = () => setIsMobileMenuOpen(false);
    const toggleSidebar = () => {
        const next = !isCollapsed;
        setIsCollapsed(next);
        if (next) setIsHovered(false);
        localStorage.setItem('sidebar_is_collapsed', String(next));
    };

    const { can } = usePermission();
    // Plan-aware nav: module flags come from the tenant subscription (single
    // source, normalized in hooks/usePlan.ts). Unknown plan data locks nothing.
    const { isModuleLocked } = usePlan();
    const isStudent = user?.roles?.some(r => r.toLowerCase() === 'student');

    // Filter navigation based on permissions (memoized — only recomputes when
    // user or `can` changes, not on every sidebar render/hover/pathname change)
    const filteredNavigation = useMemo(() => navigation
        .map(item => {
            if (isStudent && item.name === 'Courses') {
                return { ...item, name: 'My Courses' };
            }
            if (isStudent && item.name === 'LMS Certificates') {
                return { ...item, name: 'My Certificates' };
            }
            return item;
        })
        .filter(item => {
            if (!user) return false;

            if (isStudent) {
                return ['Dashboard', 'My Courses', 'Online Classes', 'My Certificates'].includes(item.name);
            }

            if (item.name === 'Dashboard') return true;
            if (!item.module && !(item as any).role) return true;

            const isAdmin = user.roles?.some(r => r.toLowerCase() === 'admin' || r.toLowerCase() === 'administrator');
            const isSuperAdmin = user.roles?.some(r => r.toLowerCase() === 'super admin' || r.toLowerCase() === 'platform admin');

            if ((item as any).role) {
                const requiredRole = (item as any).role;
                if (requiredRole === 'Super Admin') {
                    if (!isSuperAdmin) return false;
                } else if (!user.roles?.includes(requiredRole) && !isAdmin && !isSuperAdmin) {
                    return false;
                }
            }

            if (item.module) {
                const moduleName = item.module;
                const requiredAction = (item as any).action || 'read';

                if (!can(moduleName, requiredAction)) {
                    return false;
                }

                if (item.name === 'All Attendance') {
                    const perm = user?.permissions?.[moduleName];
                    if (perm?.readLevel === 'owned') return false;
                }

                if (item.name === 'Leave Approvals') {
                    const perm = user?.permissions?.[moduleName];
                    if (perm?.updateLevel === 'owned' || perm?.updateLevel === 'none') return false;
                }
            }
            return true;
        }), [navigation, isStudent, user, can]);

    const groupedNav = useMemo(() => {
        const q = menuFilter.trim().toLowerCase();
        const visible = q
            ? filteredNavigation.filter(item =>
                item.name.toLowerCase().includes(q) || item.category.toLowerCase().includes(q)
            )
            : filteredNavigation;
        return visible.reduce((acc, item: any) => {
            if (!acc[item.category]) acc[item.category] = [];
            acc[item.category].push(item);
            return acc;
        }, {} as Record<string, typeof filteredNavigation>);
    }, [filteredNavigation, menuFilter]);

    // Initialize expanded state based on active route and scroll to active item
    useEffect(() => {
        // Find single best-matching nav item (exact match wins; otherwise longest href prefix)
        const flatItems = Object.values(groupedNav).flat();
        const exact = flatItems.find(item => pathname === item.href);
        const prefixMatches = flatItems
            .filter(item => item.href !== '/dashboard' && pathname?.startsWith(item.href + '/'))
            .sort((a, b) => b.href.length - a.href.length);
        const bestMatch = exact || prefixMatches[0];

        const foundCategory = bestMatch
            ? Object.entries(groupedNav).find(([_, items]) => items.some(i => i.href === bestMatch.href))?.[0]
            : undefined;

        if (foundCategory) {
            setExpandedCategories(prev => ({
                ...prev,
                [foundCategory]: true
            }));
        }

        // Auto-scroll sidebar container smoothly only when active link sits outside visible bounds
        const timer = setTimeout(() => {
            const container = navScrollRef.current;
            const active = activeLinkRef.current;
            if (!container || !active) return;
            const cRect = container.getBoundingClientRect();
            const aRect = active.getBoundingClientRect();
            if (aRect.top < cRect.top + 8 || aRect.bottom > cRect.bottom - 8) {
                const offsetTop = aRect.top - cRect.top + container.scrollTop - cRect.height / 2 + aRect.height / 2;
                container.scrollTo({ top: Math.max(0, offsetTop), behavior: 'smooth' });
            }
        }, 220);
        return () => clearTimeout(timer);
    }, [pathname, user]); // Re-run when pathname changes or user loads (permissions update)

    const toggleCategory = (category: string) => {
        setExpandedCategories(prev => ({
            ...prev,
            [category]: !prev[category]
        }));
    };

    const handleLogout = () => {
        logout();
        window.location.href = '/login';
    };

    return (
        <>
            {/* Reserved flow width follows ONLY pinned `isCollapsed`, so hovering the rail expands as an overlay without shifting page content */}
            <div
                className={`hidden md:block shrink-0 transition-[width] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isCollapsed ? 'w-[60px]' : 'w-[244px]'
                }`}
                aria-hidden="true"
            />

            {/* Integrated Translucent Light-Glass Sidebar (OPEN 244px / COLLAPSED 60px Icon Rail / Hover Overlay) */}
            <div
                className={`
                    fixed inset-y-0 left-0 flex flex-col
                    transition-[width,transform,box-shadow,background-color] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]
                    ${isCollapsed && isHovered ? 'z-50' : 'z-40'}
                    ${isGlass
                        ? 'glass-sidebar'
                        : isCollapsed && isHovered
                            ? 'bg-white/[0.97] border-r border-white shadow-[0_24px_60px_-15px_rgba(15,23,42,0.22),1px_0_0_rgba(15,23,42,0.06)] text-[#475569]'
                            : 'bg-white/[0.58] border-r border-white/85 shadow-[1px_0_0_rgba(15,23,42,0.05)] text-[#475569]'}
                    ${isMobileMenuOpen ? 'translate-x-0 bg-white/[0.97]' : '-translate-x-full'}
                    md:translate-x-0
                    ${isExpanded ? 'w-[244px] px-2.5 pt-3 pb-2.5 gap-2.5' : 'w-[60px] px-2 pt-3 pb-2.5 gap-2.5 items-center'}
                `}
                onMouseEnter={() => { if (isCollapsed) setIsHovered(true); }}
                onMouseLeave={() => setIsHovered(false)}
            >

                {/* Head: Jet-black Rounded-Square Monogram + Brand + Collapse Toggle */}
                <div className={`flex items-center shrink-0 ${!isExpanded ? 'justify-center' : 'justify-between px-1'}`}>
                    <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-[10px] bg-[#111827] text-white flex items-center justify-center flex-shrink-0 font-bold text-[14px] shadow-[0_6px_14px_-5px_rgba(17,24,39,0.45)]">
                            A
                        </div>
                        {isExpanded && (
                            <div className="overflow-hidden whitespace-nowrap">
                                <h1 className={`text-[13.5px] font-semibold tracking-[-0.015em] leading-tight ${isDarkGlass ? 'text-white' : 'text-[#0f172a]'}`}>Applizor</h1>
                                <p className={`text-[10.5px] font-normal leading-tight ${isDarkGlass ? 'text-slate-400' : 'text-[#64748b]'}`}>Softech ERP</p>
                            </div>
                        )}
                    </div>
                    {isExpanded && (
                        <button
                            type="button"
                            onClick={toggleSidebar}
                            aria-label={isCollapsed ? 'Pin sidebar open' : 'Collapse sidebar'}
                            title={isCollapsed ? 'Pin sidebar open' : 'Collapse to icon rail'}
                            className={`hidden md:inline-flex w-6 h-6 items-center justify-center rounded-lg border transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.9] ${
                                isDarkGlass
                                    ? 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/15'
                                    : 'border-slate-900/[0.07] bg-white/75 text-[#64748b] hover:bg-white hover:text-[#0f172a]'
                            }`}
                        >
                            <ChevronLeft size={13} aria-hidden="true" />
                        </button>
                    )}
                </div>

                {/* Inline Quick Menu Filter (Expanded only) */}
                {isExpanded && (
                    <div className={`flex items-center gap-2 h-8 px-2.5 rounded-lg border shrink-0 ${
                        isDarkGlass
                            ? 'bg-white/5 border-white/10 text-slate-300'
                            : 'bg-white/70 border-white/95 shadow-[inset_0_1px_2px_rgba(15,23,42,0.04)] text-[#64748b]'
                    }`}>
                        <Menu size={12} className="opacity-60 shrink-0" aria-hidden="true" />
                        <input
                            type="text"
                            value={menuFilter}
                            onChange={(e) => setMenuFilter(e.target.value)}
                            placeholder="Filter menu…"
                            aria-label="Filter navigation menu"
                            className="w-full bg-transparent text-[12px] outline-none placeholder:text-[#94a3b8] text-inherit"
                        />
                    </div>
                )}

                {/* Navigation Groups — Zero Nested Heavy Boxes */}
                <div ref={navScrollRef} className="flex-1 overflow-y-auto space-y-2.5 no-scrollbar w-full">
                    {Object.entries(groupedNav).map(([category, items]) => {
                        const isOpen = !!menuFilter.trim() || category === 'Main' || !!expandedCategories[category];
                        const flatAll = filteredNavigation;
                        const activeHref = (() => {
                            const exact = flatAll.find(i => pathname === i.href);
                            if (exact) return exact.href;
                            const prefixes = flatAll
                                .filter(i => i.href !== '/dashboard' && pathname?.startsWith(i.href + '/'))
                                .sort((a, b) => b.href.length - a.href.length);
                            return prefixes[0]?.href ?? '';
                        })();
                        return (
                            <div key={category} className="flex flex-col gap-0.5">
                                {category !== 'Main' && (
                                    !isExpanded ? (
                                        <div className={`h-px mx-2 my-1.5 ${isDarkGlass ? 'bg-white/10' : 'bg-slate-900/[0.07]'}`} title={category} />
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => toggleCategory(category)}
                                            aria-expanded={isOpen}
                                            className={`w-full flex items-center justify-between px-2.5 py-1 text-[11px] font-medium transition-colors rounded-md ${
                                                isDarkGlass
                                                    ? 'text-slate-400 hover:text-white'
                                                    : 'text-[#64748b] hover:text-[#0f172a]'
                                            }`}
                                        >
                                            <span>{category}</span>
                                            {isOpen ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
                                        </button>
                                    )
                                )}

                                {category === 'Main' && isExpanded && (
                                    <h3 className={`px-2.5 py-1 text-[11px] font-medium ${isDarkGlass ? 'text-slate-400' : 'text-[#64748b]'}`}>
                                        Workspace
                                    </h3>
                                )}

                                <div className={`grid transition-[grid-template-rows,opacity,visibility] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${!isExpanded || isOpen ? 'grid-rows-[1fr] opacity-100 visible' : 'grid-rows-[0fr] opacity-0 invisible pointer-events-none'}`}>
                                    <nav className="min-h-0 overflow-hidden space-y-0.5">
                                        {items.map((item) => {
                                            const planLocked = !isStudent && isModuleLocked(item.planModule);
                                            const isActive = !planLocked && item.href === activeHref;
                                            const href = planLocked ? '/settings/billing' : item.href;
                                            const lockHint = planLocked
                                                ? `${item.name} is not included in your current plan. Upgrade to unlock.`
                                                : item.name;

                                            return (
                                                <Link
                                                    key={item.name}
                                                    href={href}
                                                    ref={isActive ? activeLinkRef : null}
                                                    aria-label={!isExpanded || planLocked ? lockHint : undefined}
                                                    title={!isExpanded || planLocked ? lockHint : undefined}
                                                    aria-current={isActive ? 'page' : undefined}
                                                    data-plan-locked={planLocked || undefined}
                                                    className={`
                                                        group flex items-center text-[12.5px] rounded-lg relative border transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98]
                                                        ${!isExpanded ? 'w-9 h-9 mx-auto justify-center p-0' : 'h-[33px] px-2.5 gap-2.5'}
                                                        ${isActive
                                                            ? isDarkGlass
                                                                ? 'bg-white/15 border-white/20 text-white font-semibold'
                                                                : 'bg-white border-white text-[#0f172a] font-semibold shadow-[0_3px_10px_-4px_rgba(15,23,42,0.14),0_1px_2px_rgba(15,23,42,0.05)]'
                                                            : planLocked
                                                                ? 'border-transparent text-[#94a3b8] hover:bg-white/50 font-normal'
                                                                : isDarkGlass
                                                                    ? 'border-transparent text-slate-300 hover:bg-white/10 hover:text-white font-medium'
                                                                    : 'border-transparent text-[#475569] hover:bg-white/75 hover:text-[#0f172a] font-medium'}
                                                    `}
                                                    onClick={() => setIsMobileMenuOpen(false)}
                                                >
                                                    <item.icon aria-hidden="true" className={`h-[15px] w-[15px] flex-shrink-0 transition-colors ${
                                                        isActive
                                                            ? isDarkGlass ? 'text-white' : 'text-[#111827]'
                                                            : planLocked
                                                                ? 'text-[#94a3b8]'
                                                                : isDarkGlass
                                                                    ? 'text-slate-400 group-hover:text-white'
                                                                    : 'text-[#64748b] group-hover:text-[#0f172a]'
                                                    }`} />
                                                    {isExpanded && <span className="whitespace-nowrap truncate">{item.name}</span>}
                                                    {isActive && isExpanded && !planLocked && (
                                                        <span className={`ml-auto w-1.5 h-1.5 rounded-full shrink-0 ${isDarkGlass ? 'bg-white' : 'bg-[#111827]'}`} aria-hidden="true" />
                                                    )}
                                                    {planLocked && (
                                                        <Lock
                                                            size={12}
                                                            aria-hidden="true"
                                                            className={`flex-shrink-0 ${isExpanded ? 'ml-auto' : 'absolute right-0.5 bottom-0.5'} text-amber-600`}
                                                        />
                                                    )}
                                                </Link>
                                            );
                                        })}
                                    </nav>
                                </div>
                            </div>
                        );
                    })}
                </div>

                {/* Bottom Divider + Expand/User Strip */}
                <div className={`w-full border-t pt-2 space-y-2 shrink-0 ${isDarkGlass ? 'border-white/10' : 'border-slate-900/[0.06]'}`}>
                    {!isExpanded && (
                        <button
                            type="button"
                            onClick={toggleSidebar}
                            aria-label="Expand sidebar"
                            title="Expand sidebar"
                            className={`hidden md:flex w-9 h-9 mx-auto items-center justify-center rounded-lg border transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.92] ${
                                isDarkGlass
                                    ? 'bg-white/10 border-white/15 text-white hover:bg-white/20'
                                    : 'bg-white/80 border-white text-[#0f172a] shadow-[0_2px_8px_-3px_rgba(15,23,42,0.12)] hover:bg-white'
                            }`}
                        >
                            <ChevronRight size={15} aria-hidden="true" />
                        </button>
                    )}

                    <Link
                        href="/profile"
                        className={`flex items-center rounded-lg transition-[background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] ${
                            !isExpanded
                                ? 'justify-center w-9 h-9 mx-auto'
                                : `gap-2.5 p-2 border ${isDarkGlass ? 'bg-white/5 border-white/10 hover:bg-white/10' : 'bg-white/70 border-white/95 shadow-[0_2px_8px_-4px_rgba(15,23,42,0.08)] hover:bg-white'}`
                        }`}
                        title={user ? `${user.firstName} ${user.lastName}` : 'Profile'}
                    >
                        <span className="w-7 h-7 rounded-full bg-[#111827] text-white text-[10.5px] font-semibold flex items-center justify-center shrink-0">
                            {user?.firstName?.[0]}{user?.lastName?.[0]}
                        </span>
                        {isExpanded && (
                            <span className="min-w-0 flex-1">
                                <span className={`block text-[12px] font-semibold truncate leading-tight ${isDarkGlass ? 'text-white' : 'text-[#0f172a]'}`}>
                                    {user?.firstName} {user?.lastName}
                                </span>
                                <span className={`block text-[10.5px] truncate leading-tight ${isDarkGlass ? 'text-slate-400' : 'text-[#64748b]'}`}>
                                    {user?.email || 'Account'}
                                </span>
                            </span>
                        )}
                    </Link>
                </div>
            </div>

            {/* Overlay for mobile */}
            {isMobileMenuOpen && (
                <div
                    className="fixed inset-0 bg-slate-950/30 z-30 md:hidden animate-fade-in"
                    onClick={() => setIsMobileMenuOpen(false)}
                    aria-hidden="true"
                />
            )}

            <style jsx global>{`
                .no-scrollbar::-webkit-scrollbar { display: none; }
                .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
            `}</style>
        </>
    );
}
