'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Briefcase, Users, LayoutDashboard, UserCircle, BarChart3 } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { RouteTransition } from '@/components/ui/RouteTransition';

export default function RecruitmentLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();

    const tabs = [
        { name: 'Job openings', href: '/recruitment/jobs', icon: Briefcase },
        { name: 'Candidates', href: '/recruitment/candidates', icon: Users },
        { name: 'Interviews', href: '/recruitment/interviews', icon: UserCircle },
        { name: 'Pipeline board', href: '/recruitment/board', icon: LayoutDashboard },
        { name: 'Funnel report', href: '/recruitment/reports', icon: BarChart3 },
    ];

    return (
        <div className="space-y-5">
            <div className="flex flex-col gap-3">
                <PageHeader
                    title="Recruitment"
                    subtitle="Manage job openings, candidates, interviews, and hiring stages"
                    icon={Briefcase}
                    actions={
                        <nav className="ent-seg-tabs overflow-x-auto max-w-full" aria-label="Recruitment navigation">
                            {tabs.map((tab) => {
                                const isActive = pathname === tab.href || (tab.href !== '/recruitment' && pathname?.startsWith(tab.href + '/'));
                                return (
                                    <Link
                                        key={tab.name}
                                        href={tab.href}
                                        data-active={isActive ? 'true' : 'false'}
                                        className="ent-seg-tab inline-flex items-center gap-1.5"
                                    >
                                        <tab.icon size={13} aria-hidden="true" />
                                        {tab.name}
                                    </Link>
                                );
                            })}
                        </nav>
                    }
                />
            </div>

            <RouteTransition>{children}</RouteTransition>
        </div>
    );
}
