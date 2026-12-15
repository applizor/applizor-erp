'use client';

/**
 * Backwards-compatible wrapper: the task detail surface is now TaskDrawer.
 * Existing importers keep working while every task surface shares one drawer.
 */
import React from 'react';
import TaskDrawer from '@/components/tasks/TaskDrawer';

interface TaskDetailModalProps {
    taskId: string | null;
    projectId?: string;
    onClose: () => void;
    onUpdate: () => void;
    canUpdate?: boolean;
    canCreate?: boolean;
}

export default function TaskDetailModal({ taskId, projectId, onClose, onUpdate, canUpdate, canCreate }: TaskDetailModalProps) {
    return (
        <TaskDrawer
            taskId={taskId}
            projectId={projectId}
            onClose={onClose}
            onUpdate={onUpdate}
            canUpdate={canUpdate}
            canCreate={canCreate}
        />
    );
}
