'use client';

import { HelpCenterBrowser, PublicHelpCenterShell } from '@/components/helpdesk/HelpCenter';

/**
 * D6-U7: public help center (`/help/[companyId]`, spec §9.5) - no login,
 * mirroring `/careers/[companyId]`. `companyId` comes from the route.
 */
export default function PublicHelpCenterPage({ params }: { params: { companyId: string } }) {
    return (
        <PublicHelpCenterShell>
            <div className="mb-6">
                <h1 className="text-xl font-black uppercase tracking-tight text-slate-900 md:text-2xl">
                    How can we help?
                </h1>
                <p className="mt-1 text-xs font-medium text-slate-500">
                    Search the knowledge base or browse by category.
                </p>
            </div>
            <HelpCenterBrowser
                companyId={params.companyId}
                articleBasePath={`/help/${params.companyId}`}
            />
        </PublicHelpCenterShell>
    );
}
