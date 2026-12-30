'use client';

/**
 * Global command palette (⌘K / Ctrl+K).
 *
 * Zero new dependencies: built on the existing Dialog primitive + a plain
 * input/list with roving keyboard selection (Arrow keys / Enter / Escape).
 *
 * Sections: quick actions, module navigation (permission-filtered), and live
 * global search results from `GET /search?q=` (projects/tasks/milestones and
 * the other searchable entities), grouped by type.
 *
 * NOTE: the module list mirrors `components/Sidebar.tsx` (which is outside this
 * batch's file scope, so it could not be exported/reused directly). Keep the
 * two lists in sync when adding a module.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
    Activity, Award, Banknote, BookOpen, Briefcase, Building2, CalendarCheck, CalendarDays,
    CheckSquare, Clock, CornerDownLeft, CreditCard, Droplets, Edit, FileSpreadsheet,
    FileText, Flag, Layers, LayoutDashboard, LifeBuoy, LineChart, Mail, MoonStar, Palette,
    PieChart, Receipt, Scale, Search, ShieldCheck, Sun, Target, UserCheck, UserCircle, Users,
    Filter, Cloud,
} from 'lucide-react';
import { Dialog } from './Dialog';
import { consumeActiveModalHistoryTrap } from '@/hooks/useModalHistoryTrap';
import api from '@/lib/api';
import { useTheme, AppTheme } from '@/context/ThemeContext';
import { usePermission } from '@/hooks/usePermission';

type PaletteIcon = React.ComponentType<{ size?: number | string; className?: string }>;

interface PaletteEntry {
    id: string;
    label: string;
    hint?: string;
    group: string;
    icon?: PaletteIcon;
    href?: string;
    onSelect?: () => void;
}

interface SearchResult {
    id: string;
    type: string;
    label: string;
    subtitle?: string;
    description?: string;
    href: string;
}

/** Top-level module routes (mirrors the Sidebar list; `module` gates by permission). */
const MODULE_NAV: { name: string; href: string; icon: PaletteIcon; module?: string }[] = [
    { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
    // HRMS
    { name: 'Employees', href: '/hrms/employees', icon: Users, module: 'Employee' },
    { name: 'Teams', href: '/hrms/teams', icon: Users, module: 'EmployeeTeam' },
    { name: 'Departments', href: '/hrms/departments', icon: Layers, module: 'Department' },
    { name: 'Positions', href: '/hrms/positions', icon: Briefcase, module: 'Position' },
    { name: 'Assets', href: '/hrms/assets', icon: CreditCard, module: 'Asset' },
    { name: 'Attendance', href: '/hrms/my-attendance', icon: CalendarCheck, module: 'Attendance' },
    { name: 'Holidays', href: '/hrms/holidays', icon: CalendarCheck, module: 'Holiday' },
    { name: 'My Leaves', href: '/hrms/leaves', icon: Briefcase, module: 'Leave' },
    { name: 'Leave Approvals', href: '/hrms/leaves/approvals', icon: CalendarCheck, module: 'Leave' },
    { name: 'Leave Balances', href: '/hrms/leaves/balances', icon: PieChart, module: 'LeaveBalance' },
    { name: 'Shifts', href: '/hrms/shifts', icon: Activity, module: 'Shift' },
    { name: 'Shift Roster', href: '/hrms/roster', icon: CalendarCheck, module: 'ShiftRoster' },
    { name: 'All Attendance', href: '/hrms/admin', icon: Users, module: 'Attendance' },
    { name: 'Leave Types', href: '/hrms/leaves/types', icon: Layers, module: 'LeaveType' },
    { name: 'HR Policies', href: '/hrms/policies', icon: BookOpen, module: 'Policy' },
    { name: 'Certificates', href: '/hrms/certificates', icon: Award, module: 'Certificate' },
    // Recruitment
    { name: 'Job Openings', href: '/recruitment/jobs', icon: Briefcase, module: 'Recruitment' },
    { name: 'Candidates', href: '/recruitment/candidates', icon: Users, module: 'Recruitment' },
    { name: 'Interviews', href: '/recruitment/interviews', icon: UserCircle, module: 'Recruitment' },
    { name: 'Recruitment Board', href: '/recruitment/board', icon: LayoutDashboard, module: 'RecruitmentBoard' },
    { name: 'Funnel Report', href: '/recruitment/reports', icon: Filter, module: 'Recruitment' },
    // CRM / Sales
    { name: 'Leads', href: '/leads', icon: LineChart, module: 'Lead' },
    { name: 'Deals', href: '/deals', icon: Target, module: 'Deal' },
    { name: 'Clients', href: '/clients', icon: Users, module: 'Client' },
    { name: 'Quotations', href: '/quotations', icon: FileText, module: 'Lead' },
    { name: 'Contracts', href: '/crm/contracts', icon: ShieldCheck, module: 'Contract' },
    // Finance / Payroll / Accounting
    { name: 'Invoices', href: '/invoices', icon: FileText, module: 'Invoice' },
    { name: 'Payroll Cycles', href: '/payroll/run', icon: Banknote, module: 'Payroll' },
    { name: 'My Payslips', href: '/payroll/my-payslips', icon: FileSpreadsheet, module: 'Payroll' },
    { name: 'Salary Units', href: '/payroll/components', icon: Layers, module: 'SalaryComponent' },
    { name: 'Structure Admin', href: '/payroll/structure', icon: Edit, module: 'SalaryStructure' },
    { name: 'Payroll Ledger', href: '/payroll/payslips', icon: FileSpreadsheet, module: 'Payroll' },
    { name: 'Chart of Accounts', href: '/accounting/chart-of-accounts', icon: BookOpen, module: 'Accounting' },
    { name: 'Journal Entries', href: '/accounting/journal', icon: FileText, module: 'Accounting' },
    { name: 'Trial Balance', href: '/accounting/reports/trial-balance', icon: Scale, module: 'Accounting' },
    { name: 'Balance Sheet', href: '/accounting/reports/balance-sheet', icon: Building2, module: 'Accounting' },
    { name: 'Profit & Loss', href: '/accounting/reports/profit-loss', icon: LineChart, module: 'Accounting' },
    { name: 'GST Summary', href: '/accounting/reports/gst-summary', icon: FileText, module: 'Accounting' },
    { name: 'AR/AP Aging', href: '/accounting/reports/aging', icon: Clock, module: 'Accounting' },
    { name: 'Day Book', href: '/accounting/reports/day-book', icon: CalendarDays, module: 'Accounting' },
    { name: 'Cash Flow', href: '/accounting/reports/cash-flow', icon: Activity, module: 'Accounting' },
    { name: 'GSTR-3B Summary', href: '/accounting/reports/gstr-3b', icon: FileSpreadsheet, module: 'Accounting' },
    // Operations
    { name: 'Projects', href: '/projects', icon: LayoutDashboard, module: 'Project' },
    { name: 'Tasks', href: '/tasks', icon: CheckSquare, module: 'ProjectTask' },
    { name: 'Calendar', href: '/calendar', icon: CalendarDays, module: 'Calendar' },
    { name: 'Timesheets', href: '/hrms/timesheets', icon: CalendarCheck, module: 'Timesheet' },
    { name: 'Documents', href: '/documents', icon: FileText, module: 'Document' },
    { name: 'Helpdesk', href: '/helpdesk', icon: LifeBuoy, module: 'Ticket' },
    { name: 'Email Center', href: '/emails', icon: Mail, module: 'Company' },
    { name: 'My Microsoft 365', href: '/my-microsoft', icon: Cloud },
    // LMS
    { name: 'Students', href: '/lms/students', icon: Users, module: 'Student' },
    { name: 'Courses', href: '/lms/courses', icon: BookOpen, module: 'Course' },
    { name: 'Class Enrollments', href: '/lms/enrollments', icon: FileText, module: 'CourseEnrollment' },
    { name: 'Online Classes', href: '/lms/classes', icon: CalendarDays, module: 'OnlineClass' },
    // Settings
    { name: 'Roles & Permissions', href: '/settings/roles', icon: ShieldCheck, module: 'Role' },
    { name: 'Company Settings', href: '/settings/company', icon: Briefcase, module: 'Company' },
    { name: 'Appearance', href: '/settings/appearance', icon: Palette },
];

const RESULT_META: Record<string, { label: string; icon: PaletteIcon }> = {
    project: { label: 'Projects', icon: LayoutDashboard },
    task: { label: 'Tasks', icon: CheckSquare },
    milestone: { label: 'Milestones', icon: Flag },
    employee: { label: 'Employees', icon: Users },
    client: { label: 'Clients', icon: Building2 },
    invoice: { label: 'Invoices', icon: Receipt },
    document: { label: 'Documents', icon: FileText },
    lead: { label: 'Leads', icon: UserCheck },
};

const RESULT_ORDER = ['project', 'task', 'milestone', 'employee', 'client', 'invoice', 'document', 'lead'];

const THEME_ORDER: AppTheme[] = ['default', 'liquid-glass', 'liquid-glass-dark'];
const THEME_LABEL: Record<AppTheme, string> = {
    'default': 'Light Glass',
    'liquid-glass': 'Frosted Glass',
    'liquid-glass-dark': 'Dark Glass',
};
const THEME_ICON: Record<AppTheme, PaletteIcon> = {
    'default': Sun,
    'liquid-glass': Droplets,
    'liquid-glass-dark': MoonStar,
};

type FilterCategory = 'all' | 'navigate' | 'task' | 'project' | 'client' | 'invoice' | 'employee';

const FILTER_CHIPS: { key: FilterCategory; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'navigate', label: 'Modules' },
    { key: 'project', label: 'Projects' },
    { key: 'task', label: 'Tasks' },
    { key: 'client', label: 'Clients' },
    { key: 'invoice', label: 'Invoices' },
    { key: 'employee', label: 'People' },
];

export function CommandPalette() {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [activeFilter, setActiveFilter] = useState<FilterCategory>('all');
    const [searchMs, setSearchMs] = useState<number | null>(null);
    const [selectedIndex, setSelectedIndex] = useState(0);
    const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
    const [searching, setSearching] = useState(false);
    const router = useRouter();
    const { theme, setTheme } = useTheme();
    const { can } = usePermission();
    const isGlass = theme !== 'default';
    const inputRef = useRef<HTMLInputElement>(null);

    const close = useCallback(() => {
        setOpen(false);
        setQuery('');
        setActiveFilter('all');
        setSearchMs(null);
        setSearchResults([]);
    }, []);

    // Global ⌘K / Ctrl+K shortcut.
    useEffect(() => {
        const handler = (event: KeyboardEvent) => {
            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
                event.preventDefault();
                setOpen((prev) => !prev);
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, []);

    // External trigger (e.g. header search field): `open-command-palette` event.
    useEffect(() => {
        const handler = () => setOpen(true);
        window.addEventListener('open-command-palette', handler);
        return () => window.removeEventListener('open-command-palette', handler);
    }, []);

    // Dialog's focus trap focuses the header close button first; re-focus the
    // input on the next frame so typing works immediately.
    useEffect(() => {
        if (!open) return;
        const frame = requestAnimationFrame(() => inputRef.current?.focus());
        return () => cancelAnimationFrame(frame);
    }, [open]);

    // Debounced global search (same endpoint/shape as the /search page).
    useEffect(() => {
        const q = query.trim();
        if (!open || q.length < 2) {
            setSearchResults([]);
            setSearchMs(null);
            setSearching(false);
            return;
        }
        let cancelled = false;
        setSearching(true);
        const timer = setTimeout(async () => {
            const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
            try {
                const res = await api.get('/search', { params: { q } });
                if (!cancelled) {
                    setSearchResults(res.data?.results || []);
                    const elapsed = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt));
                    setSearchMs(elapsed);
                }
            } catch {
                if (!cancelled) {
                    setSearchResults([]);
                    setSearchMs(null);
                }
            } finally {
                if (!cancelled) setSearching(false);
            }
        }, 250);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [query, open]);

    const entries = useMemo<PaletteEntry[]>(() => {
        const q = query.trim().toLowerCase();
        const matches = (text?: string) => !q || (text || '').toLowerCase().includes(q);
        const list: PaletteEntry[] = [];

        if (activeFilter === 'all') {
            // Quick actions
            const nextTheme = THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length];
            const NextThemeIcon = THEME_ICON[nextTheme];
            if (matches('new task create task')) {
                list.push({
                    id: 'action-new-task',
                    label: 'New Task',
                    hint: 'Open the tasks workspace',
                    group: 'Quick actions',
                    icon: CheckSquare,
                    href: '/tasks',
                });
            }
            if (matches(`toggle theme switch theme ${nextTheme}`)) {
                list.push({
                    id: 'action-toggle-theme',
                    label: `Switch theme to ${THEME_LABEL[nextTheme]}`,
                    hint: `Current: ${THEME_LABEL[theme]}`,
                    group: 'Quick actions',
                    icon: NextThemeIcon,
                    onSelect: () => setTheme(nextTheme),
                });
            }
        }

        // Module navigation (permission-filtered like the sidebar)
        if (activeFilter === 'all' || activeFilter === 'navigate') {
            MODULE_NAV.filter((item) => !item.module || can(item.module, 'read'))
                .filter((item) => matches(item.name))
                .forEach((item) => {
                    const Icon = item.icon;
                    list.push({
                        id: `nav-${item.href}`,
                        label: item.name,
                        hint: item.href,
                        group: 'Navigate',
                        icon: Icon,
                        href: item.href,
                    });
                });
        }

        // Global search results, grouped by entity type.
        const orderedTypes = [
            ...RESULT_ORDER,
            ...Array.from(new Set(searchResults.map((r) => r.type))).filter((t) => !RESULT_ORDER.includes(t)),
        ].filter((type) => activeFilter === 'all' || type === activeFilter);
        orderedTypes.forEach((type) => {
            const meta = RESULT_META[type] || { label: type.charAt(0).toUpperCase() + type.slice(1) + 's', icon: Search };
            searchResults
                .filter((result) => result.type === type)
                .forEach((result) => {
                    list.push({
                        id: `result-${type}-${result.id}`,
                        label: result.label,
                        hint: result.subtitle || result.description,
                        group: meta.label,
                        icon: meta.icon,
                        href: result.href,
                    });
                });
        });

        // Full search page escape hatch.
        if (q.length >= 2 && activeFilter === 'all') {
            list.push({
                id: 'action-search-all',
                label: `View all results for “${query.trim()}”`,
                group: searching ? 'Searching…' : 'Search',
                icon: Search,
                href: `/search?q=${encodeURIComponent(query.trim())}`,
            });
        }

        return list;
    }, [query, theme, can, setTheme, searchResults, searching, activeFilter]);

    // Group while preserving the flat order (used for rendering + arrow keys).
    const groups = useMemo(() => {
        const map = new Map<string, PaletteEntry[]>();
        entries.forEach((entry) => {
            const bucket = map.get(entry.group);
            if (bucket) bucket.push(entry);
            else map.set(entry.group, [entry]);
        });
        return Array.from(map.entries());
    }, [entries]);

    const flatEntries = useMemo(() => groups.flatMap(([, items]) => items), [groups]);
    const indexById = useMemo(
        () => new Map(flatEntries.map((entry, index) => [entry.id, index])),
        [flatEntries]
    );

    // Keep the selection valid as results change.
    useEffect(() => {
        setSelectedIndex(0);
    }, [query, searchResults.length, activeFilter]);

    useEffect(() => {
        if (selectedIndex > flatEntries.length - 1) {
            setSelectedIndex(Math.max(0, flatEntries.length - 1));
        }
    }, [flatEntries.length, selectedIndex]);

    const select = useCallback((entry?: PaletteEntry) => {
        if (!entry) return;
        if (entry.href) {
            const shouldReplace = consumeActiveModalHistoryTrap();
            close();
            if (shouldReplace) router.replace(entry.href);
            else router.push(entry.href);
            return;
        }
        close();
        entry.onSelect?.();
    }, [close, router]);

    const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setSelectedIndex((prev) => (flatEntries.length ? (prev + 1) % flatEntries.length : 0));
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setSelectedIndex((prev) => (flatEntries.length ? (prev - 1 + flatEntries.length) % flatEntries.length : 0));
        } else if (event.key === 'Home') {
            event.preventDefault();
            setSelectedIndex(0);
        } else if (event.key === 'End') {
            event.preventDefault();
            setSelectedIndex(Math.max(0, flatEntries.length - 1));
        } else if (event.key === 'Enter') {
            event.preventDefault();
            select(flatEntries[selectedIndex]);
        }
    };

    const activeEntry = flatEntries[selectedIndex];

    return (
        <Dialog isOpen={open} onClose={close} title="Command palette" subtitle="Jump anywhere or run a quick action" maxWidth="xl">
            <div className="space-y-3">
                <div className="relative">
                    <Search
                        size={15}
                        aria-hidden="true"
                        className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b] pointer-events-none"
                    />
                    <input
                        ref={inputRef}
                        autoFocus
                        type="text"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        onKeyDown={handleKeyDown}
                        placeholder="Search modules, projects, tasks… or type a command"
                        aria-label="Command palette search"
                        role="combobox"
                        aria-expanded="true"
                        aria-controls="command-palette-list"
                        aria-autocomplete="list"
                        aria-activedescendant={activeEntry ? `command-option-${activeEntry.id}` : undefined}
                        className={`w-full pl-10 pr-14 py-2.5 text-[13px] rounded-lg border outline-none transition-colors ${isGlass
                            ? 'glass-input'
                            : 'bg-[#f8fafc] border-slate-900/[0.08] text-[#0f172a] placeholder:text-[#64748b] focus:bg-white focus:border-[#111827] focus:ring-[3px] focus:ring-slate-900/[0.08]'
                            }`}
                    />
                    <kbd className="absolute right-3 top-1/2 -translate-y-1/2 hidden sm:inline-flex items-center px-2 py-0.5 text-[10px] font-mono text-[#64748b] bg-white rounded border border-slate-900/[0.08]">
                        Esc
                    </kbd>
                </div>

                {/* Slide 13 category filter pills */}
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter results by category">
                    {FILTER_CHIPS.map((chip) => {
                        const isActive = activeFilter === chip.key;
                        return (
                            <button
                                key={chip.key}
                                type="button"
                                onClick={() => setActiveFilter(chip.key)}
                                aria-pressed={isActive}
                                className={`h-7 px-3 rounded-lg text-[11.5px] font-medium transition-colors ${
                                    isActive
                                        ? 'bg-[#111827] text-white shadow-[0_4px_10px_-3px_rgba(17,24,39,0.4)]'
                                        : isGlass
                                            ? 'bg-[color:var(--glass-input-bg)] text-[color:var(--glass-text-muted)] hover:text-[color:var(--glass-text)]'
                                            : 'bg-[#f1f5f9] text-[#475569] hover:bg-[#e2e8f0] hover:text-[#0f172a]'
                                }`}
                            >
                                {chip.label}
                            </button>
                        );
                    })}
                </div>

                <div
                    id="command-palette-list"
                    role="listbox"
                    aria-label="Command results"
                    className="max-h-[48vh] overflow-y-auto -mx-1 px-1"
                >
                    {flatEntries.length === 0 ? (
                        <div className="py-10 text-center">
                            <p className={`text-[12.5px] font-medium ${isGlass ? 'text-[color:var(--glass-text-muted)]' : 'text-[#64748b]'}`}>
                                {searching ? 'Searching…' : query.trim() ? 'No matches found' : 'Type to search or pick a module'}
                            </p>
                        </div>
                    ) : (
                        groups.map(([group, items]) => (
                            <div key={group} role="group" aria-label={group} className="py-1">
                                <p
                                    aria-hidden="true"
                                    className={`px-3 py-1 text-[11px] font-medium ${isGlass ? 'text-[color:var(--glass-text-muted)]' : 'text-[#64748b]'}`}
                                >
                                    {group}
                                </p>
                                {items.map((entry) => {
                                    const index = indexById.get(entry.id) ?? 0;
                                    const isSelected = index === selectedIndex;
                                    const Icon = entry.icon;
                                    return (
                                        <div
                                            key={entry.id}
                                            id={`command-option-${entry.id}`}
                                            role="option"
                                            aria-selected={isSelected}
                                            onMouseEnter={() => setSelectedIndex(index)}
                                            onClick={() => select(entry)}
                                            className={`flex items-center gap-2.5 px-3 py-2 rounded-lg cursor-pointer text-[13px] transition-colors ${isSelected
                                                ? isGlass
                                                    ? 'bg-[color:var(--glass-accent-soft)] text-[color:var(--glass-accent)]'
                                                    : 'bg-[#f1f5f9] text-[#0f172a]'
                                                : isGlass
                                                    ? 'text-[color:var(--glass-text)] hover:bg-[color:var(--glass-accent-soft)]'
                                                    : 'text-[#334155] hover:bg-[#f8fafc]'
                                                }`}
                                        >
                                            {Icon && (
                                                <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                                    isSelected && !isGlass
                                                        ? 'bg-[#111827] text-white'
                                                        : isGlass
                                                            ? 'bg-[color:var(--glass-input-bg)]'
                                                            : 'bg-[#f8fafc] text-[#475569] border border-slate-900/[0.06]'
                                                }`}>
                                                    <Icon size={13.5} />
                                                </span>
                                            )}
                                            <span className="flex-1 min-w-0 truncate font-medium">{entry.label}</span>
                                            {entry.hint && (
                                                <span className={`text-[11.5px] truncate max-w-[40%] ${isSelected ? 'text-[#475569]' : 'text-[#64748b]'}`}>
                                                    {entry.hint}
                                                </span>
                                            )}
                                            {isSelected && <CornerDownLeft size={12} className="shrink-0 opacity-60" aria-hidden="true" />}
                                        </div>
                                    );
                                })}
                            </div>
                        ))
                    )}
                </div>

                <div className={`flex flex-wrap items-center gap-3 px-1 pt-2.5 border-t text-[11px] font-medium ${isGlass ? 'border-[color:var(--glass-border-soft)] text-[color:var(--glass-text-muted)]' : 'border-slate-900/[0.06] text-[#64748b]'}`}>
                    <span>↑↓ Navigate</span>
                    <span>↵ Select</span>
                    <span>Esc Close</span>
                    <span className="ml-auto tabular-nums">
                        {searching
                            ? 'Searching…'
                            : searchMs !== null
                                ? `${flatEntries.length} ${flatEntries.length === 1 ? 'result' : 'results'} in ${searchMs} ms`
                                : `${flatEntries.length} items · ⌘K`}
                    </span>
                </div>
            </div>
        </Dialog>
    );
}

export default CommandPalette;
