import { getIO } from '@/socket';
import { NotificationService } from '@/services/notification.service';

// PM-2: project/company room payload filtering.
// Internal comments must never reach the project room; money fields and
// sensitive task fields are stripped before anything goes on the wire.
jest.mock('@/prisma/client', () => ({}));
jest.mock('@/socket', () => ({ getIO: jest.fn() }));

describe('notification project update filtering', () => {
    let emit: jest.Mock;
    let to: jest.Mock;

    beforeEach(() => {
        emit = jest.fn();
        to = jest.fn().mockReturnValue({ emit });
        (getIO as jest.Mock).mockReturnValue({ to });
    });

    const emittedPayloads = () => emit.mock.calls.map((call) => call[1]);
    const emittedRooms = () => to.mock.calls.map((call) => call[0]);

    it('emits an internal comment only to the company room', () => {
        NotificationService.emitProjectUpdate(
            'p1',
            'COMMENT_ADDED',
            { taskId: 't1', comment: { id: 'c1', isInternal: true, content: 'internal secret' } },
            'co-1',
        );

        expect(emittedRooms()).toEqual(['company:co-1']);
        expect(emit).toHaveBeenCalledWith(
            'COMMENT_ADDED',
            expect.objectContaining({ _projectId: 'p1' }),
        );
    });

    it('emits an external comment to project, portal, and company rooms', () => {
        NotificationService.emitProjectUpdate(
            'p1',
            'COMMENT_ADDED',
            { taskId: 't1', comment: { id: 'c2', isInternal: false, content: 'hello' } },
            'co-1',
        );

        expect(emittedRooms()).toEqual(['project:p1', 'project-portal:p1', 'company:co-1']);
    });

    it('strips milestone amount from project, portal, and company payloads', () => {
        NotificationService.emitProjectUpdate(
            'p1',
            'MILESTONE_CREATED',
            { id: 'm1', title: 'Milestone', amount: 5000, currency: 'INR' },
            'co-1',
        );

        const payloads = emittedPayloads();
        expect(emittedRooms()).toEqual(['project:p1', 'project-portal:p1', 'company:co-1']);
        expect(payloads).toHaveLength(3);
        for (const payload of payloads) {
            expect(payload).not.toHaveProperty('amount');
            expect(payload).toMatchObject({ id: 'm1', title: 'Milestone' });
        }
    });

    it('strips description and assignee emails from task payloads only', () => {
        NotificationService.emitProjectUpdate(
            'p1',
            'TASK_UPDATED',
            {
                id: 't1',
                title: 'Task title',
                status: 'todo',
                description: 'private description',
                assignee: { id: 'u1', firstName: 'A', email: 'a@example.com' },
                assignees: [{ userId: 'u1', user: { id: 'u1', firstName: 'A', email: 'a@example.com' } }],
            },
            'co-1',
        );

        for (const payload of emittedPayloads()) {
            expect(payload).not.toHaveProperty('description');
            expect(payload.assignee).not.toHaveProperty('email');
            expect(payload.assignees[0]).not.toHaveProperty('email');
            expect(payload.assignees[0].user).not.toHaveProperty('email');
            expect(payload).toMatchObject({ id: 't1', title: 'Task title', status: 'todo' });
            expect(payload.assignee.firstName).toBe('A');
        }
    });
});
