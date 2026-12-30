import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { buildTaskShareMetadata } from '@/lib/task-preview-metadata';
import PortalProjectDetailClient from './PortalProjectDetailClient';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
    params,
    searchParams,
}: {
    params: { id: string };
    searchParams: { taskId?: string | string[] };
}): Promise<Metadata> {
    return buildTaskShareMetadata({
        projectId: params.id,
        taskId: searchParams?.taskId,
        portal: true,
    });
}

export default function PortalProjectDetailPage({ params }: { params: { id: string } }) {
    return (
        <Suspense fallback={null}>
            <PortalProjectDetailClient params={params} />
        </Suspense>
    );
}
