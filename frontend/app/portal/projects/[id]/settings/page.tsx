'use client';

import React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, ShieldCheck, Code2 } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { useTheme } from '@/context/ThemeContext';

/**
 * Client Portal API Access status page (`/portal/projects/[id]/settings`).
 * API workspace permissions for the client organization and team members are
 * strictly managed by the delivery team (staff side).
 */
export default function PortalProjectApiSettingsPage() {
    const params = useParams();
    const projectId = String(params?.id || '');
    const { theme } = useTheme();
    const isGlass = theme !== 'default';

    return (
        <div className={`space-y-5 max-w-3xl${isGlass ? ' portal-page' : ''}`}>
            <Link
                href={`/portal/projects/${projectId}`}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-primary-600"
            >
                <ArrowLeft className="h-3.5 w-3.5" /> Back to Project
            </Link>

            <PageHeader
                title="API Access"
                subtitle="API Workspace access is managed by your delivery team."
                icon={ShieldCheck}
            />

            <div className="ent-card p-6 space-y-4">
                <div className="flex items-start gap-3">
                    <div className="p-2.5 rounded-lg bg-primary-50 text-primary-600 shrink-0">
                        <ShieldCheck className="h-5 w-5" />
                    </div>
                    <div className="space-y-1.5">
                        <h2 className="text-sm font-semibold text-slate-900">Managed by Delivery Team</h2>
                        <p className="text-sm text-slate-600 leading-relaxed">
                            To protect project security and credentials, API collections, environments, and team member permissions are configured exclusively by your Applizor project administrator. Contact your project manager if you or a teammate needs API access.
                        </p>
                    </div>
                </div>

                <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-2">
                    <Link
                        href={`/portal/projects/${projectId}/api`}
                        className="btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5"
                    >
                        <Code2 className="h-3.5 w-3.5" /> Open API Workspace
                    </Link>
                    <Link
                        href={`/portal/projects/${projectId}`}
                        className="btn-secondary px-4 py-2 text-xs inline-flex items-center gap-1.5"
                    >
                        Return to Project
                    </Link>
                </div>
            </div>
        </div>
    );
}
