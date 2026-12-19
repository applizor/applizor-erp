'use client';

import { HelpCenterArticleView, PublicHelpCenterShell } from '@/components/helpdesk/HelpCenter';

/**
 * D6-U7: public help center article (`/help/[companyId]/[slug]`, spec §9.5).
 * Plain-text rendering; no login required.
 */
export default function PublicHelpCenterArticlePage({
    params,
}: {
    params: { companyId: string; slug: string };
}) {
    return (
        <PublicHelpCenterShell>
            <HelpCenterArticleView
                companyId={params.companyId}
                slug={params.slug}
                backHref={`/help/${params.companyId}`}
            />
        </PublicHelpCenterShell>
    );
}
