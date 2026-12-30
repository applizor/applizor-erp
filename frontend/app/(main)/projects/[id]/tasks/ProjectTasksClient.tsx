'use client';

import React from 'react';
import { useParams } from 'next/navigation';
import { TaskBoard } from '@/components/tasks/TaskBoard';

/** Project task board: the shared TaskBoard scoped to this project. */
export default function ProjectTasksClient() {
    const { id: projectId } = useParams();
    return <TaskBoard projectId={projectId as string} />;
}
