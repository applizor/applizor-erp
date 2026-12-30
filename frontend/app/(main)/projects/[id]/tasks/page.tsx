import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { buildTaskShareMetadata } from '@/lib/task-preview-metadata';
import ProjectTasksClient from './ProjectTasksClient';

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
    });
}

export default function ProjectTasksPage() {
    return (
        <Suspense fallback={null}>
            <ProjectTasksClient />
        </Suspense>
    );
}
