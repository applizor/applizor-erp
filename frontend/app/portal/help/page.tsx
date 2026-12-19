'use client';

import { BookOpen } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { HelpCenterBrowser, usePortalCompanyId } from '@/components/helpdesk/HelpCenter';

/**
 * D6-U7: portal Help Center (`/portal/help`, spec §9.5 KB part).
 *
 * The public KB routes are keyed by companyId, so it comes from the portal
 * context (`localStorage.user`, set by POST /portal/login) - never hardcoded.
 * There is no RBAC denied state: every portal identity may read the KB.
 */
export default function PortalHelpCenterPage() {
    const { companyId, ready } = usePortalCompanyId();

    return (
        <div className="animate-fade-in space-y-6">
            <PageHeader
                title="Help Center"
                subtitle="Browse guides and answers from our knowledge base."
                icon={BookOpen}
            />

            {!ready ? (
                <div className="ent-card space-y-3 p-4" role="status" aria-label="Loading help center">
                    <Skeleton className="h-9 w-full" />
                    <div className="flex gap-1.5">
                        <Skeleton className="h-7 w-16 rounded-full" />
                        <Skeleton className="h-7 w-20 rounded-full" />
                        <Skeleton className="h-7 w-14 rounded-full" />
                    </div>
                </div>
            ) : !companyId ? (
                <ErrorState
                    title="Help center unavailable"
                    message="We couldn't identify your company for this session. Sign out and sign in again to reload your portal profile."
                />
            ) : (
                <HelpCenterBrowser companyId={companyId} articleBasePath="/portal/help" />
            )}
        </div>
    );
}
