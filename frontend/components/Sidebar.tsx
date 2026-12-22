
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
    Filter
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
    const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
    const [isCollapsed, setIsCollapsed] = useState(false);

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

    const groupedNav = useMemo(() => filteredNavigation.reduce((acc, item: any) => {
        if (!acc[item.category]) acc[item.category] = [];
        acc[item.category].push(item);
        return acc;
    }, {} as Record<string, typeof filteredNavigation>), [filteredNavigation]);

    // Initialize expanded state based on active route and scroll to active item
    useEffect(() => {
        const foundCategory = Object.entries(groupedNav).find(([_, items]) =>
            items.some(item =>
                pathname === item.href || (item.href !== '/dashboard' && pathname?.startsWith(item.href + '/'))
            )
        )?.[0];

        if (foundCategory) {
            setExpandedCategories(prev => ({
                ...prev,
                [foundCategory]: true
            }));
        }

        // Auto-scroll to active link after a short delay to ensure rendering
        setTimeout(() => {
            if (activeLinkRef.current) {
                activeLinkRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }, 300);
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
            {/* Sidebar Container */}
            <div 
                className={`
                    fixed inset-y-0 left-0 z-40 flex flex-col
                    transition-[width,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]
                    ${isGlass
                        ? 'glass-sidebar'
                        : 'bg-slate-950 text-white border-r border-white/5 shadow-[4px_0_24px_-8px_rgba(0,0,0,0.35)]'}
                    ${isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full'}
                    md:translate-x-0 md:sticky md:top-0 md:h-screen
                    ${isExpanded ? 'w-64' : 'w-20'}
                `}
                onMouseEnter={() => setIsHovered(true)}
                onMouseLeave={() => setIsHovered(false)}
            >

                {/* Brand Section */}
                <div className={`h-16 flex items-center border-b bg-brand-gradient transition-all duration-300 ${isLightGlass ? 'border-[color:var(--glass-border)]' : 'border-white/5'} ${!isExpanded ? 'justify-center px-0' : 'px-5 gap-3'}`}>
                    <div className={`w-8 h-8 bg-white/10 rounded-lg flex items-center justify-center border border-white/10 flex-shrink-0 ${isGlass ? '' : 'backdrop-blur-md'}`}>
                        <Building2 size={18} className="text-white" />
                    </div>
                    {isExpanded && (
                        <div className="overflow-hidden whitespace-nowrap animate-fade-in-shimmer">
                            <h1 className="sidebar-logo-text text-sm">Applizor</h1>
                            <p className="text-[9px] font-black text-primary-300 uppercase tracking-[0.2em]">Softech ERP</p>
                        </div>
                    )}
                </div>

                {/* Navigation Section */}
                <div className="flex-1 overflow-y-auto py-4 no-scrollbar">
                    {Object.entries(groupedNav).map(([category, items]) => (
                        <div key={category} className={`mb-2 ${!isExpanded ? 'px-2' : 'px-3'}`}>

                            {/* Category Header */}
                            {category !== 'Main' && (
                                !isExpanded ? (
                                    <div className={`h-px mx-2 my-3 ${isLightGlass ? 'bg-slate-300' : 'bg-slate-800'}`} title={category} />
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => toggleCategory(category)}
                                        aria-expanded={!!expandedCategories[category]}
                                        className={`w-full flex items-center justify-between px-3 py-2 text-[9px] font-black text-slate-500 uppercase tracking-[0.2em] mb-1 transition-colors animate-fade-in-shimmer ${isLightGlass ? 'hover:text-slate-800' : 'hover:text-slate-300'}`}
                                    >
                                        <span>{category}</span>
                                        {expandedCategories[category] ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
                                    </button>
                                )
                            )}

                            {/* When collapsed, Main category needs no header/separator if it's top of list */}
                            {category === 'Main' && isExpanded && (
                                <h3 className={`px-3 py-2 text-[9px] font-black uppercase tracking-[0.2em] mb-1 animate-fade-in-shimmer ${isLightGlass ? 'text-slate-600' : 'text-slate-500'}`}>
                                    {category}
                                </h3>
                            )}

                            {/* Collapsible Content */}
                            <div className={`space-y-1 transition-all duration-300 ease-in-out overflow-hidden
                                ${!isExpanded ? 'max-h-[2000px] opacity-100' : (category === 'Main' || expandedCategories[category] ? 'max-h-[1000px] opacity-100' : 'max-h-0 opacity-0')}
                            `}>
                                <nav className="space-y-1">
                                    {items.map((item) => {
                                        // Plan-locked: keep the entry visible (discoverability) but
                                        // route it to the upgrade page instead of a 403 screen.
                                        // Student nav is already a minimal LMS set — leave it alone.
                                        const planLocked = !isStudent && isModuleLocked(item.planModule);
                                        const isActive = !planLocked && (pathname === item.href ||
                                            (item.href !== '/dashboard' && pathname?.startsWith(item.href + '/')));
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
                                                    group flex items-center text-[11px] font-bold rounded-lg relative
                                                    transition-[background-color,color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]
                                                    ${!isExpanded ? 'justify-center p-2.5' : 'px-3.5 py-2'}
                                                    ${isActive
                                                        ? 'bg-primary-600 text-white shadow-md shadow-primary-900/30'
                                                        : planLocked
                                                            ? isLightGlass
                                                                ? 'text-slate-400 hover:text-primary-700 hover:bg-primary-50/60'
                                                                : 'text-slate-500 hover:text-slate-200 hover:bg-white/5'
                                                            : isLightGlass
                                                                ? 'text-slate-600 hover:text-primary-800 hover:bg-primary-50/70'
                                                                : 'text-slate-400 hover:text-white hover:bg-white/5'}
                                                `}
                                                onClick={() => setIsMobileMenuOpen(false)}
                                            >
                                                {isActive && isExpanded && (
                                                    <span className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-5 rounded-r-full bg-primary-200" />
                                                )}
                                                <item.icon aria-hidden="true" className={`${!isExpanded ? 'mr-0' : 'mr-3'} h-4 w-4 flex-shrink-0 transition-colors duration-200 ${isActive ? 'text-white' : planLocked ? 'text-slate-500' : isLightGlass ? 'text-slate-500 group-hover:text-slate-900' : 'text-slate-500 group-hover:text-slate-200'}`} />
                                                {isExpanded && <span className="animate-fade-in-shimmer whitespace-nowrap">{item.name}</span>}
                                                {planLocked && (
                                                    <Lock
                                                        size={12}
                                                        aria-hidden="true"
                                                        className={`flex-shrink-0 ${isExpanded ? 'ml-auto' : 'absolute right-1 bottom-1'} ${isLightGlass ? 'text-amber-500' : 'text-amber-400'}`}
                                                    />
                                                )}
                                            </Link>
                                        );
                                    })}
                                </nav>
                            </div>
                        </div>
                    ))}
                </div>

                {/* Footer Section: Toggle Only */}
                <div className={`${isGlass ? 'border-t border-[color:var(--glass-border)]' : 'bg-slate-950/50 border-t border-slate-800/50'}`}>
                    <div className="hidden md:flex justify-end p-2">
                        <button
                            type="button"
                            onClick={toggleSidebar}
                            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                            aria-expanded={!isCollapsed}
                            title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                            className={`p-1.5 text-slate-500 rounded-md transition-colors ${isLightGlass ? 'hover:text-slate-900 hover:bg-white/60' : 'hover:text-white hover:bg-slate-800'}`}
                        >
                            {isCollapsed ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronLeft size={16} aria-hidden="true" />}
                        </button>
                    </div>
                </div>
            </div>

            {/* Overlay for mobile */}
            {isMobileMenuOpen && (
                <div
                    className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-30 md:hidden animate-fade-in"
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
