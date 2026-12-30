import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import { buildTaskShareMetadata } from '@/lib/task-preview-metadata';
import GlobalTasksClient from './GlobalTasksClient';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
    searchParams,
}: {
    searchParams: { taskId?: string | string[] };
}): Promise<Metadata> {
    return buildTaskShareMetadata({
        taskId: searchParams?.taskId,
    });
}

export default function GlobalTasksPage() {
    return (
        <Suspense fallback={null}>
            <GlobalTasksClient />
        </Suspense>
    );
}
