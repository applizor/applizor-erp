import prisma from '../prisma/client';

export type ProjectActivityInput = {
    userId?: string | null;
    taskId?: string | null;
    type: string;
    message: string;
    metadata?: any;
};

/**
 * Project activity trail me ek row likhta hai (fire-and-forget).
 *
 * Callers isse await nahi karte: activity logging kabhi main operation ko fail
 * ya slow nahi karta. Errors (async reject ya sync throw) sirf log hote hain.
 */
export const recordProjectActivity = (projectId: string, activity: ProjectActivityInput): void => {
    try {
        void prisma.projectActivity
            .create({
                data: {
                    projectId,
                    userId: activity.userId ?? null,
                    taskId: activity.taskId ?? null,
                    type: activity.type,
                    message: activity.message,
                    metadata: activity.metadata === undefined ? undefined : activity.metadata,
                },
            })
            .catch((error: unknown) => console.error('Project activity log error:', error));
    } catch (error) {
        console.error('Project activity log error:', error);
    }
};
