'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Banknote, FileSpreadsheet, Layers, PieChart, Edit, Activity, FileText, LogOut, Scale, WalletCards } from 'lucide-react';
import { usePermission, type PermissionAction, type PermissionModule } from '@/hooks/usePermission';
import { RouteTransition } from '@/components/ui/RouteTransition';

type PayrollTab = {
    name: string;
    href: string;
    icon: typeof Banknote;
    /** When set, the tab is only rendered if the user holds this permission. */
    permission?: { module: PermissionModule; action: PermissionAction };
};

export default function PayrollLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const { can } = usePermission();

    const tabs: PayrollTab[] = [
        { name: 'Payroll runs', href: '/payroll/run', icon: Banknote },
        { name: 'Components', href: '/payroll/components', icon: Layers },
        { name: 'Salary structures', href: '/payroll/structure', icon: Edit },
        { name: 'Payslips', href: '/payroll/payslips', icon: FileSpreadsheet },
        { name: 'My payslips', href: '/payroll/my-payslips', icon: PieChart },
        { name: 'Adjustments', href: '/payroll/adjustments', icon: Scale, permission: { module: 'Payroll', action: 'read' } },
        { name: 'Loans', href: '/payroll/loans', icon: WalletCards, permission: { module: 'Loan', action: 'read' } },
        { name: 'FnF', href: '/payroll/fnf', icon: LogOut, permission: { module: 'FnF', action: 'read' } },
        { name: 'Form-16', href: '/payroll/form16', icon: FileText, permission: { module: 'Payroll', action: 'read' } },
        { name: 'Accounting', href: '/accounting/chart-of-accounts', icon: Activity },
    ];

    const visibleTabs = tabs.filter((tab) => !tab.permission || can(tab.permission.module, tab.permission.action));

    return (
        <div className="space-y-5">
            <div className="space-y-3">
                <div className="flex items-center gap-3">
                    <div className="ent-icon-box shrink-0">
                        <Banknote className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                        <p className="text-[17px] font-semibold text-[#0f172a] tracking-[-0.02em] leading-tight">
                            Payroll &amp; compensation
                        </p>
                        <p className="text-[12px] text-[#64748b] mt-0.5">
                            Manage payroll runs, salary structures, and statutory compliance
                        </p>
                    </div>
                </div>

                {/* Segmented Pill Navigation */}
                <nav className="overflow-x-auto no-scrollbar pb-1" aria-label="Payroll sections">
                    <div className="ent-seg-tabs">
                        {visibleTabs.map((tab) => {
                            const isActive = pathname === tab.href || (tab.href !== '/payroll' && pathname?.startsWith(tab.href + '/'));
                            return (
                                <Link
                                    key={tab.name}
                                    href={tab.href}
                                    data-active={isActive ? 'true' : 'false'}
                                    aria-current={isActive ? 'page' : undefined}
                                    className="ent-seg-tab inline-flex items-center gap-1.5"
                                >
                                    <tab.icon size={13} aria-hidden="true" />
                                    {tab.name}
                                </Link>
                            );
                        })}
                    </div>
                </nav>
            </div>

            <RouteTransition>{children}</RouteTransition>
        </div>
    );
}
