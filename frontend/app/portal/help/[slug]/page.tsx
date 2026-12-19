'use client';

import { BookOpen } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { HelpCenterArticleView, usePortalCompanyId } from '@/components/helpdesk/HelpCenter';

/**
 * D6-U7: portal Help Center article detail (`/portal/help/[slug]`, spec §9.5).
 * `companyId` comes from the portal context; the article itself is public-read.
 */
export default function PortalHelpArticlePage({ params }: { params: { slug: string } }) {
    const { companyId, ready } = usePortalCompanyId();

    return (
        <div className="animate-fade-in space-y-6">
            <PageHeader
                title="Help Center"
                subtitle="Knowledge base article"
                icon={BookOpen}
            />

            {!ready ? (
                <div className="ent-card space-y-3 p-5 md:p-8" role="status" aria-label="Loading article">
                    <Skeleton className="h-6 w-2/3" />
                    <Skeleton className="h-3 w-1/3" />
                    <Skeleton className="h-3 w-full" />
                    <Skeleton className="h-3 w-5/6" />
                </div>
            ) : !companyId ? (
                <ErrorState
                    title="Help center unavailable"
                    message="We couldn't identify your company for this session. Sign out and sign in again to reload your portal profile."
                />
            ) : (
                <HelpCenterArticleView
                    companyId={companyId}
                    slug={params.slug}
                    backHref="/portal/help"
                />
            )}
        </div>
    );
}
