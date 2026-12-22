'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Banknote, FileSpreadsheet, Layers, PieChart, Edit, Activity, FileText, LogOut, Scale, WalletCards } from 'lucide-react';
import { usePermission, type PermissionAction, type PermissionModule } from '@/hooks/usePermission';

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
        { name: 'Payroll Cycles', href: '/payroll/run', icon: Banknote },
        { name: 'Salary Units', href: '/payroll/components', icon: Layers },
        { name: 'Structure Admin', href: '/payroll/structure', icon: Edit },
        { name: 'Payroll Ledger', href: '/payroll/payslips', icon: FileSpreadsheet },
        { name: 'My Payslips', href: '/payroll/my-payslips', icon: PieChart },
        { name: 'Adjustments', href: '/payroll/adjustments', icon: Scale, permission: { module: 'Payroll', action: 'read' } },
        { name: 'Loans', href: '/payroll/loans', icon: WalletCards, permission: { module: 'Loan', action: 'read' } },
        { name: 'FnF', href: '/payroll/fnf', icon: LogOut, permission: { module: 'FnF', action: 'read' } },
        { name: 'Tax Forms', href: '/payroll/form16', icon: FileText, permission: { module: 'Payroll', action: 'read' } },
        { name: 'Accounting', href: '/accounting/chart-of-accounts', icon: Activity },
    ];

    const visibleTabs = tabs.filter((tab) => !tab.permission || can(tab.permission.module, tab.permission.action));

    return (
        <div className="min-h-screen bg-white">
            <div className="bg-white border-b border-gray-200 sticky top-0 z-20">
                <div className="px-4 md:px-8">
                    {/* Header Section */}
                    <div className="py-5 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                        <div className="flex items-center gap-4">
                            <div className="w-10 h-10 bg-primary-900 rounded-md flex items-center justify-center shadow-lg shadow-primary-900/10">
                                <Banknote className="w-5 h-5 text-white" />
                            </div>
                            <div>
                                <h1 className="text-lg font-black text-gray-900 uppercase tracking-tight leading-none">Finance & Payroll</h1>
                                <p className="text-[10px] text-gray-400 font-bold uppercase tracking-[0.2em] mt-1">Enterprise Remuneration Management</p>
                            </div>
                        </div>
                    </div>

                    {/* Navigation Tabs */}
                    <nav className="flex space-x-6 overflow-x-auto no-scrollbar" aria-label="Payroll sections">
                        {visibleTabs.map((tab) => {
                            const isActive = pathname === tab.href || (tab.href !== '/payroll' && pathname?.startsWith(tab.href + '/'));
                            return (
                                <Link
                                    key={tab.name}
                                    href={tab.href}
                                    aria-current={isActive ? 'page' : undefined}
                                    className={`
                                        whitespace-nowrap py-4 px-1 border-b-2 font-black text-[10px] uppercase tracking-widest transition-all flex items-center gap-2
                                        ${isActive
                                            ? 'border-primary-600 text-primary-600'
                                            : 'border-transparent text-gray-400 hover:text-gray-600 hover:border-gray-200'}
                                    `}
                                >
                                    <tab.icon size={12} aria-hidden="true" />
                                    {tab.name}
                                </Link>
                            );
                        })}
                    </nav>
                </div>
            </div>
            <div className="p-4 md:p-8">
                {children}
            </div>
        </div>
    );
}
