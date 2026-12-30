import prisma from '../prisma/client';
import { getIO } from '../socket';
import { isTaskVisibleToPortal } from '../utils/task-visibility';

/**
 * Realtime payload se woh fields hatao jo room listeners ko nahi jaani chahiye:
 * - MILESTONE_*: money (`amount`) kabhi wire par nahi (FE detail se fetch kare).
 * - TASK_CREATED/UPDATED: `description` + assignee emails (board handler payload
 *   ke fields seedha spread karta hai, isliye baaki fields rakhte hain).
 */
export const sanitizeProjectEventPayload = (event: string, data: any): any => {
    if (!data || typeof data !== 'object') return data;

    if (event === 'MILESTONE_CREATED' || event === 'MILESTONE_UPDATED') {
        const { amount, ...rest } = data;
        return rest;
    }

    if (event === 'TASK_CREATED' || event === 'TASK_UPDATED') {
        const { description, project, estimateHours, externalId, externalProvider, externalThreadId, externalChannelId, outlookEventId, lastReminderAt, ...rest } = data;

        if (rest.assignee && typeof rest.assignee === 'object') {
            const { email, ...assignee } = rest.assignee;
            rest.assignee = assignee;
        }

        if (Array.isArray(rest.assignees)) {
            rest.assignees = rest.assignees.map((row: any) => {
                if (!row || typeof row !== 'object') return row;
                const { email, ...assigneeRow } = row;
                if (assigneeRow.user && typeof assigneeRow.user === 'object') {
                    const { email: userEmail, ...user } = assigneeRow.user;
                    assigneeRow.user = user;
                }
                return assigneeRow;
            });
        }

        if (Array.isArray(rest.clientAssignees)) {
            rest.clientAssignees = rest.clientAssignees.map((row: any) => {
                if (!row || typeof row !== 'object') return row;
                const copy = { ...row };
                if (copy.client && typeof copy.client === 'object') {
                    const { email, ...client } = copy.client;
                    copy.client = client;
                }
                if (copy.clientTeamMember && typeof copy.clientTeamMember === 'object') {
                    const { email, ...member } = copy.clientTeamMember;
                    copy.clientTeamMember = member;
                }
                return copy;
            });
        }

        return rest;
    }

    return data;
};

export class NotificationService {
    /**
     * Creates a notification in the database and emits it via socket.
     *
     * Polymorphic recipient (Phase 2.5): exactly one of
     * `userId` (staff) / `clientTeamMemberId` (portal member) / `clientId`
     * (main portal client). Priority order is userId > clientTeamMemberId >
     * clientId; `recipientType` records which one won.
     */
    static async createNotification(data: {
        companyId: string;
        userId?: string;
        clientTeamMemberId?: string;
        clientId?: string;
        title: string;
        message: string;
        type?: 'info' | 'success' | 'warning' | 'error' | 'task_update' | 'task_assigned' | 'task_reminder';
        link?: string;
    }) {
        try {
            let recipientType: 'user' | 'client_member' | 'client';
            let room: string;

            if (data.userId) {
                recipientType = 'user';
                room = `user:${data.userId}`;
            } else if (data.clientTeamMemberId) {
                recipientType = 'client_member';
                room = `client_member:${data.clientTeamMemberId}`;
            } else if (data.clientId) {
                recipientType = 'client';
                room = `client:${data.clientId}`;
            } else {
                console.error('createNotification: no recipient (userId/clientTeamMemberId/clientId)');
                return null;
            }

            const notification = await prisma.notification.create({
                data: {
                    companyId: data.companyId,
                    userId: recipientType === 'user' ? data.userId : null,
                    clientTeamMemberId: recipientType === 'client_member' ? data.clientTeamMemberId : null,
                    clientId: recipientType === 'client' ? data.clientId : null,
                    recipientType,
                    title: data.title,
                    message: data.message,
                    type: data.type || 'info',
                    link: data.link
                }
            });

            // Emit to the recipient-type specific room.
            const io = getIO();
            io.to(room).emit('notification', notification);

            return notification;
        } catch (error) {
            console.error('Error creating notification:', error);
            // Don't throw - notifications shouldn't crash the main flow
            return null;
        }
    }

    /**
     * Emits an event to project room AND company room (for global listeners).
     * Pass companyId to also broadcast company-wide for global pages like the task board.
     * Internal comments never reach the project room (portal clients listen there).
     */
    static emitProjectUpdate(projectId: string, event: string, data: any, companyId?: string) {
        try {
            const io = getIO();
            const payload = sanitizeProjectEventPayload(event, data);
            const isInternalComment = event === 'COMMENT_ADDED' && data?.comment?.isInternal === true;

            // Staff project room receives sanitized events (except internal comments stay in company/staff room).
            if (!isInternalComment) {
                io.to(`project:${projectId}`).emit(event, payload);
            }

            // Portal project room ONLY receives strictly portal-safe events (never notes, sprints,
            // staff member mutations, internal comments/deletes, or internal-only tasks).
            const isPortalAllowedEvent = (() => {
                if (
                    event === 'MILESTONE_CREATED' ||
                    event === 'MILESTONE_UPDATED' ||
                    event === 'MILESTONE_DELETED' ||
                    event === 'PROJECT_STATUSES_UPDATED' ||
                    event === 'PORTAL_DOCUMENT_UPDATED' ||
                    (event === 'API_WORKSPACE_UPDATED' && ['settings', 'permissions', 'access'].includes(data?.entity))
                ) {
                    return true;
                }
                if (event === 'TASK_CREATED' || event === 'TASK_UPDATED' || event === 'TASK_DELETED') {
                    return isTaskVisibleToPortal(data?.task || data || {});
                }
                if (event === 'COMMENT_ADDED') {
                    if (isInternalComment) return false;
                    return data?.task ? isTaskVisibleToPortal(data.task) : true;
                }
                return false;
            })();

            if (isPortalAllowedEvent) {
                io.to(`project-portal:${projectId}`).emit(event, payload);
            }

            if (companyId) {
                io.to(`company:${companyId}`).emit(event, { ...payload, _projectId: projectId });
            }
        } catch (error) {
            console.error('Error emitting project update:', error);
        }
    }

    /**
     * Emits an event strictly to the Client Portal room for a project (used when a task
     * switches visibility from client-visible back to internal without deleting it from staff boards).
     */
    static emitPortalProjectUpdate(projectId: string, event: string, data: any) {
        try {
            const io = getIO();
            const payload = sanitizeProjectEventPayload(event, data);
            io.to(`project-portal:${projectId}`).emit(event, payload);
        } catch (error) {
            console.error('Error emitting portal project update:', error);
        }
    }

    /**
     * Emits an event to all users in a specific company room
     */
    static emitCompanyUpdate(companyId: string, event: string, data: any) {
        try {
            const io = getIO();
            io.to(`company:${companyId}`).emit(event, data);
        } catch (error) {
            console.error('Error emitting company update:', error);
        }
    }

    /**
     * Parses HTML content for mentions and notifies users via Automation Rules
     */
    static async handleMentions(content: string, commenterName: string, task: any, project: any, companyId: string) {
        try {
            // Regex to find data-id in mention tags
            const mentionRegex = /class="mention" data-id="([^"]+)"/g;
            const matches = [...content.matchAll(mentionRegex)];
            const uniqueUserIds = [...new Set(matches.map(m => m[1]))];

            if (uniqueUserIds.length === 0) return;

            // Fetch user info for automation payload
            const users = await prisma.user.findMany({
                where: { id: { in: uniqueUserIds } },
                select: { id: true, email: true, firstName: true, lastName: true }
            });

            // Trigger Automation
            const { AutomationService } = await import('./automation.service');
            await AutomationService.evaluateRules(project.id, 'MENTION_FOUND', {
                taskId: task.id,
                projectId: project.id,
                taskTitle: task.title,
                commenterName,
                commentContent: content,
                mentions: users.map(u => ({ id: u.id, email: u.email, name: `${u.firstName} ${u.lastName}`, firstName: u.firstName })),
                companyId
            });
        } catch (error) {
            console.error('Mention handling error:', error);
        }
    }
}
