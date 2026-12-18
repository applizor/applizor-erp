'use client';

/**
 * Client portal → project settings → API Access.
 *
 * Main client: full matrix over their own client team members (collection and
 * doc grants; folder grants stay with the project team). Team members: a
 * read-only summary of their own effective levels per item.
 */
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Lock, Shield } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ApiAccessSection, type MatrixSelfMember } from '@/components/api-workspace/ApiAccessMatrix';
import type { AccessPanelApi } from '@/components/api-workspace/AccessPanel';
import { apiErrorMessage } from '@/lib/api/api-workspace';
import { portalApiWorkspace } from '@/lib/api/api-workspace-portal';
import { getMyTeam } from '@/lib/api/portal-team';
import { getPortalActor, type PortalActor } from '@/lib/portal-access';

export default function PortalProjectApiSettingsPage({ params }: { params: { id: string } }) {
    const projectId = params.id;

    // localStorage-backed actor: read after mount (deterministic first render).
    const [actor, setActor] = useState<PortalActor | null | undefined>(undefined);
    useEffect(() => {
        setActor(getPortalActor());
    }, []);

    const isMainClient = actor?.isMainClient === true;

    const portalMatrixApi = useMemo<AccessPanelApi>(
        () => ({
            listAccess: (scope, targetId) => {
                if (scope === 'collections') return portalApiWorkspace.listAccess(projectId, targetId);
                if (scope === 'docs') return portalApiWorkspace.listDocAccess(projectId, targetId);
                return Promise.reject(new Error('Folder sharing is managed by the project team'));
            },
            upsertAccess: (scope, targetId, input) => {
                if (scope === 'collections') return portalApiWorkspace.upsertAccess(projectId, targetId, input);
                if (scope === 'docs') return portalApiWorkspace.upsertDocAccess(projectId, targetId, input);
                return Promise.reject(new Error('Folder sharing is managed by the project team'));
            },
            deleteAccess: (scope, targetId, grantId) => {
                if (scope === 'collections') return portalApiWorkspace.deleteAccess(projectId, targetId, grantId);
                if (scope === 'docs') return portalApiWorkspace.deleteDocAccess(projectId, targetId, grantId);
                return Promise.reject(new Error('Folder sharing is managed by the project team'));
            },
            listCandidates: async () => {
                try {
                    const team = await getMyTeam();
                    return {
                        candidates: team
                            .filter((member) => member.status !== 'disabled')
                            .map((member) => ({
                                value: `client:${member.id}`,
                                label: `${member.name} · Client`,
                                name: member.name,
                                kind: 'client' as const,
                                description: [member.email, member.status].filter(Boolean).join(' · '),
                            })),
                    };
                } catch (error) {
                    return { candidates: [], error: apiErrorMessage(error, 'Failed to load your team') };
                }
            },
        }),
        [projectId]
    );

    const selfMember: MatrixSelfMember | undefined =
        actor && !isMainClient && actor.memberId
            ? {
                  value: `client:${actor.memberId}`,
                  name: actor.name ?? 'You',
                  description: actor.email ?? undefined,
              }
            : undefined;

    const backLink = (
        <Link
            href={`/portal/projects/${projectId}/api`}
            className="mb-3 inline-flex items-center gap-1 rounded text-[10px] font-black uppercase tracking-widest text-slate-400 transition-colors hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        >
            <ArrowLeft size={10} aria-hidden="true" /> Back to API workspace
        </Link>
    );

    if (actor === undefined) {
        return (
            <div className="space-y-4">
                {backLink}
                <div className="ent-card flex items-center gap-2 p-6 text-xs font-medium text-slate-500" role="status">
                    <LoadingSpinner size="sm" /> Loading your access…
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-4">
            {backLink}
            <PageHeader
                title="API Access"
                subtitle={
                    isMainClient
                        ? 'Share API collections, folders and docs with your team members'
                        : 'Your effective API access for this project'
                }
                icon={Shield}
            />

            {!isMainClient && (
                <p className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <Lock size={11} aria-hidden="true" /> Read-only: the main client manages your access.
                </p>
            )}

            {isMainClient ? (
                <p className="text-[11px] font-medium text-slate-500">
                    Folder sharing stays with the project team. Collection and doc grants are managed by you.
                </p>
            ) : null}

            <ApiAccessSection
                projectId={projectId}
                loadWorkspace={async () => ({
                    collections: await portalApiWorkspace.listCollections(projectId),
                    docs: await portalApiWorkspace.listDocs(projectId),
                })}
                api={isMainClient ? portalMatrixApi : undefined}
                canEdit={isMainClient}
                selfMember={selfMember}
            />
        </div>
    );
}
