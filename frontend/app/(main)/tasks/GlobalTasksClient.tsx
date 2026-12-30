'use client';

import React from 'react';
import { TaskBoard } from '@/components/tasks/TaskBoard';

/** Global task surface: all projects + ad-hoc tasks. Shared board, no project scope. */
export default function GlobalTasksClient() {
    return (
        <TaskBoard
            title="Global Tasks Board"
            subtitle="Manage and view tasks across all projects and ad-hoc containers"
        />
    );
}
