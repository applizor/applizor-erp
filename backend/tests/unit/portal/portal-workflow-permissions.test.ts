import prisma from '@/prisma/client';
import { hashPassword } from '@/utils/password';
import { getProjectAccess, isMainClient, accessibleProjectWhere } from '@/utils/portal-access';
import { sendPortalTeamInvite } from '@/services/email.service';
import { issuePortalToken } from '@/services/portal-auth-token.service';
import { StorageService } from '@/services/storage.service';
import { PermissionService } from '@/services/permission.service';
import { AutomationService } from '@/services/automation.service';
import { HistoryService } from '@/services/history.service';
import { NotificationService } from '@/services/notification.service';
import { resolveApiActor, resolveWorkspaceCapabilities } from '@/services/api-access.service';
import { inviteTeamMember } from '@/controllers/portal-team.controller';
import { inviteClientTeamMember } from '@/controllers/client-team.controller';
import {
    createPortalTask,
    updatePortalTask,
    updatePortalTaskStatus,
    addPortalComment,
} from '@/controllers/portal.task.controller';
import {
    getMyProjectById,
    downloadPortalDocument,
    uploadDocument,
    reviewPortalMilestone,
    getDashboardSummary,
} from '@/controllers/portal.controller';

jest.mock('@/prisma/client', () => ({
    client: { findFirst: jest.fn(), findUnique: jest.fn(), companyId: 'comp-1' },
    clientTeamMember: { findFirst: jest.fn(), create: jest.fn(), findMany: jest.fn() },
    project: { findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn() },
    projectStatus: { findMany: jest.fn(), findFirst: jest.fn() },
    task: {
        create: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
        groupBy: jest.fn(),
    },
    taskClientAssignee: { findMany: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn() },
    taskComment: { create: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
    document: { findFirst: jest.fn(), create: jest.fn() },
    milestone: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    invoice: { findMany: jest.fn() },
    apiCollectionAccess: { findFirst: jest.fn() },
    apiFolderAccess: { findFirst: jest.fn() },
    apiDocAccess: { findFirst: jest.fn() },
    $transaction: jest.fn((ops: any[]) => Promise.all(ops)),
}));

jest.mock('@/utils/portal-access', () => ({
    getProjectAccess: jest.fn(),
    isMainClient: jest.fn(),
    accessibleProjectWhere: jest.fn(),
}));

jest.mock('@/utils/password', () => ({
    hashPassword: jest.fn(async (pw: string) => `hashed:${pw}`),
}));

jest.mock('@/services/portal-auth-token.service', () => ({
    issuePortalToken: jest.fn(async () => ({ token: 'tok-123' })),
}));

jest.mock('@/services/email.service', () => ({
    sendPortalTeamInvite: jest.fn(async () => undefined),
    sendClientMemberTaskAssigned: jest.fn(async () => undefined),
}));

jest.mock('@/services/notification.service', () => ({
    NotificationService: {
        emitProjectUpdate: jest.fn(),
        createNotification: jest.fn(async () => undefined),
        handleMentions: jest.fn(async () => undefined),
    },
}));

jest.mock('@/services/history.service', () => ({
    HistoryService: { recordTaskChanges: jest.fn(async () => undefined) },
}));

jest.mock('@/services/automation.service', () => ({
    AutomationService: { evaluateRules: jest.fn(async () => undefined) },
}));

jest.mock('@/services/storage.service', () => ({
    StorageService: {
        getFileStream: jest.fn(),
        uploadFile: jest.fn(async (_buf: Buffer, name: string) => name),
    },
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(() => true) },
}));

jest.mock('@/services/api-access.service', () => ({
    resolveApiActor: jest.fn(),
    resolveWorkspaceCapabilities: jest.fn(),
}));

jest.mock('@/socket', () => ({
    getIO: jest.fn(() => ({ to: jest.fn(() => ({ emit: jest.fn() })) })),
}));

const mockRes = () => {
    const res: any = {};
    res.headers = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn((k: string, v: string) => {
        res.headers[k.toLowerCase()] = v;
    });
    return res;
};

const memberReq = (
    overrides: Partial<any> = {},
    flags: Partial<{
        canManageTasks: boolean;
        canReviewMilestones: boolean;
        canUploadDocuments: boolean;
        canComment: boolean;
        canViewBudget: boolean;
    }> = {},
): any => ({
    params: {},
    query: {},
    body: {},
    clientId: 'client-1',
    client: { id: 'client-1', name: 'Acme Client', companyId: 'comp-1' },
    clientTeamMember: { id: 'mem-1', name: 'Neha', email: 'neha@acme.com' },
    portalActor: {
        actorType: 'client_member',
        clientId: 'client-1',
        memberId: 'mem-1',
        companyId: 'comp-1',
        ...overrides.portalActor,
    },
    _flags: flags,
    ...overrides,
});

describe('portal workflow, direct creation, permissions, preview & api visibility', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (isMainClient as jest.Mock).mockReturnValue(false);
        (accessibleProjectWhere as jest.Mock).mockReturnValue({ clientId: 'client-1' });
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
        (hashPassword as jest.Mock).mockImplementation(async (pw: string) => `hashed:${pw}`);
        (issuePortalToken as jest.Mock).mockResolvedValue({ token: 'tok-123' });
        (sendPortalTeamInvite as jest.Mock).mockResolvedValue(undefined);
        (AutomationService.evaluateRules as jest.Mock).mockResolvedValue(undefined);
        (HistoryService.recordTaskChanges as jest.Mock).mockResolvedValue(undefined);
        (NotificationService.createNotification as jest.Mock).mockResolvedValue(undefined);
        (NotificationService.handleMentions as jest.Mock).mockResolvedValue(undefined);
        (StorageService.uploadFile as jest.Mock).mockImplementation(async (_buf: Buffer, name: string) => name);
        (prisma.$transaction as jest.Mock).mockImplementation((ops: any[]) => Promise.all(ops));
    });

    describe('direct profile creation vs email invite', () => {
        it('portal main client creates an active member directly with hashed password without emailing', async () => {
            (isMainClient as jest.Mock).mockReturnValue(true);
            (prisma.client.findFirst as jest.Mock).mockResolvedValue(null);
            (prisma.clientTeamMember.findFirst as jest.Mock).mockResolvedValue(null);
            (prisma.clientTeamMember.create as jest.Mock).mockResolvedValue({
                id: 'mem-new',
                companyId: 'comp-1',
                clientId: 'client-1',
                name: 'Rohan Mehta',
                email: 'rohan@acme.com',
                status: 'active',
            });

            const req: any = {
                portalActor: { actorType: 'client', clientId: 'client-1', companyId: 'comp-1' },
                client: { id: 'client-1', name: 'Acme' },
                body: {
                    name: 'Rohan Mehta',
                    email: 'Rohan@Acme.com',
                    mode: 'direct',
                    password: 'Password123',
                },
            };
            const res = mockRes();

            await inviteTeamMember(req, res);

            expect(res.status).toHaveBeenCalledWith(201);
            expect(hashPassword).toHaveBeenCalledWith('Password123');
            expect(prisma.clientTeamMember.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({
                        email: 'rohan@acme.com',
                        status: 'active',
                        password: 'hashed:Password123',
                    }),
                }),
            );
            expect(issuePortalToken).not.toHaveBeenCalled();
            expect(sendPortalTeamInvite).not.toHaveBeenCalled();
            expect(res.json).toHaveBeenCalledWith(
                expect.objectContaining({
                    message: 'Team member profile created',
                    member: expect.objectContaining({ status: 'active' }),
                }),
            );
        });

        it('rejects direct creation with weak password (400)', async () => {
            (isMainClient as jest.Mock).mockReturnValue(true);
            const req: any = {
                portalActor: { actorType: 'client', clientId: 'client-1', companyId: 'comp-1' },
                client: { id: 'client-1', name: 'Acme' },
                body: {
                    name: 'Rohan Mehta',
                    email: 'rohan@acme.com',
                    mode: 'direct',
                    password: 'short',
                },
            };
            const res = mockRes();

            await inviteTeamMember(req, res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(prisma.clientTeamMember.create).not.toHaveBeenCalled();
        });

        it('staff side direct creation creates active client member without invite email', async () => {
            (prisma.client.findFirst as jest.Mock)
                .mockResolvedValueOnce({ id: 'client-1', name: 'Acme', companyId: 'comp-1' })
                .mockResolvedValueOnce(null);
            (prisma.clientTeamMember.findFirst as jest.Mock).mockResolvedValue(null);
            (prisma.clientTeamMember.create as jest.Mock).mockResolvedValue({
                id: 'mem-staff-direct',
                name: 'Anita',
                email: 'anita@acme.com',
                status: 'active',
            });

            const req: any = {
                params: { id: 'client-1' },
                user: { companyId: 'comp-1' },
                userId: 'user-1',
                body: {
                    name: 'Anita',
                    email: 'anita@acme.com',
                    mode: 'direct',
                    password: 'SecretPass1',
                },
            };
            const res = mockRes();

            await inviteClientTeamMember(req, res);

            expect(res.status).toHaveBeenCalledWith(201);
            expect(sendPortalTeamInvite).not.toHaveBeenCalled();
            expect(prisma.clientTeamMember.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ status: 'active', password: 'hashed:SecretPass1' }),
                }),
            );
        });
    });

    describe('client_member permission flag enforcement', () => {
        const makeAccess = (flags: Partial<{
            canManageTasks: boolean;
            canReviewMilestones: boolean;
            canUploadDocuments: boolean;
            canComment: boolean;
            canViewBudget: boolean;
        }>) => ({
            project: { id: 'proj-1', name: 'Portal Revamp', companyId: 'comp-1' },
            isMainClient: false,
            membership: {
                role: 'member',
                canManageTasks: false,
                canReviewMilestones: false,
                canUploadDocuments: false,
                canComment: false,
                canViewBudget: false,
                ...flags,
            },
        });

        it('blocks task creation with attachments when canManageTasks=true but canUploadDocuments=false (403)', async () => {
            (getProjectAccess as jest.Mock).mockResolvedValue(
                makeAccess({ canManageTasks: true, canUploadDocuments: false }),
            );
            const req: any = memberReq({
                body: { projectId: 'proj-1', title: 'Bug with screenshot' },
                files: [{ originalname: 'shot.png', mimetype: 'image/png', size: 100, buffer: Buffer.from('x') }],
            });
            const res = mockRes();

            await createPortalTask(req, res);

            expect(res.status).toHaveBeenCalledWith(403);
            expect(prisma.task.create).not.toHaveBeenCalled();
        });

        it('allows transitioning to any portalVisible custom workflow status when canManageTasks=true', async () => {
            (getProjectAccess as jest.Mock).mockResolvedValue(makeAccess({ canManageTasks: true }));
            (prisma.task.findUnique as jest.Mock).mockResolvedValue({
                id: 'task-1',
                title: 'UI fix',
                projectId: 'proj-1',
                status: 'todo',
                visibility: 'client',
                createdClientId: null,
                project: { id: 'proj-1', name: 'Portal Revamp', companyId: 'comp-1' },
            });
            (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue(null); // not hidden
            (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([
                { key: 'todo', category: 'todo', portalVisible: true },
                { key: 'qa-verification', category: 'review', portalVisible: true },
                { key: 'internal-audit', category: 'review', portalVisible: false },
            ]);
            (prisma.task.update as jest.Mock).mockResolvedValue({
                id: 'task-1',
                title: 'UI fix',
                status: 'qa-verification',
                clientAssignees: [],
                assignees: [],
            });

            const req: any = memberReq({
                params: { id: 'task-1' },
                body: { status: 'qa-verification' },
            });
            const res = mockRes();

            await updatePortalTask(req, res);

            expect(res.status).not.toHaveBeenCalledWith(400);
            expect(prisma.task.update).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: expect.objectContaining({ status: 'qa-verification' }),
                }),
            );
        });

        it('rejects transitioning a task to a portalVisible=false status key (400)', async () => {
            (getProjectAccess as jest.Mock).mockResolvedValue(makeAccess({ canManageTasks: true }));
            (prisma.task.findUnique as jest.Mock).mockResolvedValue({
                id: 'task-1',
                title: 'UI fix',
                projectId: 'proj-1',
                status: 'todo',
                visibility: 'client',
                project: { id: 'proj-1', name: 'Portal Revamp', companyId: 'comp-1' },
            });
            (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue(null);
            (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([
                { key: 'todo', category: 'todo', portalVisible: true },
                { key: 'internal-audit', category: 'review', portalVisible: false },
            ]);

            const req: any = memberReq({
                params: { id: 'task-1' },
                body: { status: 'internal-audit' },
            });
            const res = mockRes();

            await updatePortalTask(req, res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(prisma.task.update).not.toHaveBeenCalled();
        });

        it('enforces canComment and canUploadDocuments independently', async () => {
            (getProjectAccess as jest.Mock).mockResolvedValue(
                makeAccess({ canManageTasks: true, canComment: false, canUploadDocuments: false }),
            );
            (prisma.task.findUnique as jest.Mock).mockResolvedValue({
                id: 'task-1',
                projectId: 'proj-1',
                status: 'todo',
                visibility: 'client',
                project: { id: 'proj-1', companyId: 'comp-1' },
            });
            (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue(null);

            const commentRes = mockRes();
            await addPortalComment(
                memberReq({ params: { id: 'task-1' }, body: { content: 'Looks good' } }),
                commentRes,
            );
            expect(commentRes.status).toHaveBeenCalledWith(403);
            expect(prisma.taskComment.create).not.toHaveBeenCalled();

            const uploadRes = mockRes();
            await uploadDocument(
                memberReq({
                    body: { projectId: 'proj-1', name: 'spec.pdf' },
                    file: { originalname: 'spec.pdf', mimetype: 'application/pdf', size: 100, buffer: Buffer.from('a') },
                }),
                uploadRes,
            );
            expect(uploadRes.status).toHaveBeenCalledWith(403);
            expect(prisma.document.create).not.toHaveBeenCalled();
        });

        it('enforces canViewBudget on milestone review response and blocks status approve without canManageTasks', async () => {
            (getProjectAccess as jest.Mock).mockResolvedValue(
                makeAccess({ canManageTasks: false, canReviewMilestones: true, canViewBudget: false }),
            );
            (prisma.task.findUnique as jest.Mock).mockResolvedValue({
                id: 'task-1',
                projectId: 'proj-1',
                status: 'review',
                visibility: 'client',
                project: { id: 'proj-1', companyId: 'comp-1' },
            });
            (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue(null);

            const taskApproveRes = mockRes();
            await updatePortalTaskStatus(
                memberReq({ params: { id: 'task-1' }, body: { action: 'approve' } }),
                taskApproveRes,
            );
            expect(taskApproveRes.status).toHaveBeenCalledWith(403);

            (prisma.milestone.findFirst as jest.Mock).mockResolvedValue({
                id: 'ms-1',
                projectId: 'proj-1',
                title: 'Phase 1',
                reviewStatus: 'pending',
                status: 'in_progress',
                description: 'Scope',
                amount: 50000,
                project: { id: 'proj-1', name: 'Portal Revamp', companyId: 'comp-1' },
            });
            (prisma.milestone.update as jest.Mock).mockResolvedValue({
                id: 'ms-1',
                projectId: 'proj-1',
                title: 'Phase 1',
                reviewStatus: 'approved',
                status: 'completed',
                amount: 50000,
            });
            (prisma.project.findUnique as jest.Mock).mockResolvedValue({ companyId: 'comp-1', members: [] });

            const msRes = mockRes();
            await reviewPortalMilestone(
                memberReq({ params: { id: 'ms-1' }, body: { action: 'approve' } }),
                msRes,
            );
            expect(msRes.json).toHaveBeenCalledWith(
                expect.objectContaining({
                    milestone: expect.objectContaining({ amount: null }),
                }),
            );
        });
    });

    describe('document inline preview vs attachment safety', () => {
        it('serves inline Content-Disposition for safe previewable PDFs/images when inline=1', async () => {
            (prisma.document.findFirst as jest.Mock).mockResolvedValue({
                id: 'doc-1',
                projectId: 'proj-1',
                clientId: 'client-1',
                name: 'report.pdf',
                filePath: 'projects/proj-1/report.pdf',
                mimeType: 'application/pdf',
                workflowType: 'standard',
            });
            (getProjectAccess as jest.Mock).mockResolvedValue({ project: { id: 'proj-1' }, isMainClient: true });
            const mockStream = { pipe: jest.fn() };
            (StorageService.getFileStream as jest.Mock).mockResolvedValue(mockStream);

            const req: any = memberReq({ params: { id: 'doc-1' }, query: { inline: '1' } });
            const res = mockRes();

            await downloadPortalDocument(req, res);

            expect(res.headers['content-type']).toBe('application/pdf');
            expect(res.headers['content-disposition']).toMatch(/^inline;/);
            expect(res.headers['x-content-type-options']).toBe('nosniff');
            expect(mockStream.pipe).toHaveBeenCalledWith(res);
        });

        it('forces attachment disposition for SVG even when inline=1 (XSS protection)', async () => {
            (prisma.document.findFirst as jest.Mock).mockResolvedValue({
                id: 'doc-2',
                projectId: 'proj-1',
                clientId: 'client-1',
                name: 'vector.svg',
                filePath: 'projects/proj-1/vector.svg',
                mimeType: 'image/svg+xml',
                workflowType: 'standard',
            });
            (getProjectAccess as jest.Mock).mockResolvedValue({ project: { id: 'proj-1' }, isMainClient: true });
            (StorageService.getFileStream as jest.Mock).mockResolvedValue({ pipe: jest.fn() });

            const req: any = memberReq({ params: { id: 'doc-2' }, query: { inline: '1' } });
            const res = mockRes();

            await downloadPortalDocument(req, res);

            expect(res.headers['content-disposition']).toMatch(/^attachment;/);
        });
    });

    describe('API Workspace visibility & dashboard deep links', () => {
        it('sets apiWorkspaceVisible=false when clientApiEnabled=false or defaults=none for main client', async () => {
            (isMainClient as jest.Mock).mockReturnValue(true);
            (getProjectAccess as jest.Mock).mockResolvedValue({ project: { id: 'proj-1' }, isMainClient: true });
            (prisma.project.findFirst as jest.Mock).mockResolvedValue({
                id: 'proj-1',
                name: 'API App',
                statuses: [],
                members: [],
                _count: { members: 0 },
            });
            (prisma.task.groupBy as jest.Mock).mockResolvedValue([]);
            (resolveApiActor as jest.Mock).mockReturnValue({ kind: 'client', clientId: 'client-1', companyId: 'comp-1' });
            (resolveWorkspaceCapabilities as jest.Mock).mockResolvedValue({
                settings: { clientApiEnabled: true },
                canViewCollections: false,
                canExecute: false,
                defaultCollectionLevel: null,
                defaultDocLevel: null,
            });

            const resHidden = mockRes();
            await getMyProjectById(
                {
                    params: { id: 'proj-1' },
                    portalActor: { actorType: 'client', clientId: 'client-1', companyId: 'comp-1' },
                } as any,
                resHidden,
            );
            expect(resHidden.json).toHaveBeenCalledWith(
                expect.objectContaining({ apiWorkspaceVisible: false }),
            );

            (resolveWorkspaceCapabilities as jest.Mock).mockResolvedValue({
                settings: { clientApiEnabled: true },
                canViewCollections: true,
                canExecute: true,
                defaultCollectionLevel: 'execute',
                defaultDocLevel: 'view',
            });
            const resVisible = mockRes();
            await getMyProjectById(
                {
                    params: { id: 'proj-1' },
                    portalActor: { actorType: 'client', clientId: 'client-1', companyId: 'comp-1' },
                } as any,
                resVisible,
            );
            expect(resVisible.json).toHaveBeenCalledWith(
                expect.objectContaining({ apiWorkspaceVisible: true }),
            );
        });

        it('sets apiWorkspaceVisible=true for client_member when per-collection access is granted even if defaults are none', async () => {
            (getProjectAccess as jest.Mock).mockResolvedValue({ project: { id: 'proj-1' }, isMainClient: false });
            (prisma.project.findFirst as jest.Mock).mockResolvedValue({
                id: 'proj-1',
                name: 'API App',
                statuses: [],
                members: [],
                _count: { members: 0 },
            });
            (prisma.task.groupBy as jest.Mock).mockResolvedValue([]);
            (resolveApiActor as jest.Mock).mockReturnValue({
                kind: 'client_member',
                memberId: 'mem-1',
                clientId: 'client-1',
                companyId: 'comp-1',
            });
            (resolveWorkspaceCapabilities as jest.Mock).mockResolvedValue({
                settings: { clientApiEnabled: true },
                canViewCollections: false,
                canExecute: false,
                defaultCollectionLevel: null,
                defaultDocLevel: null,
            });
            (prisma.apiCollectionAccess.findFirst as jest.Mock).mockResolvedValue({ id: 'grant-1' });
            (prisma.apiFolderAccess.findFirst as jest.Mock).mockResolvedValue(null);
            (prisma.apiDocAccess.findFirst as jest.Mock).mockResolvedValue(null);

            const res = mockRes();
            await getMyProjectById(
                memberReq({ params: { id: 'proj-1' } }) as any,
                res,
            );
            expect(res.json).toHaveBeenCalledWith(
                expect.objectContaining({ apiWorkspaceVisible: true }),
            );
        });

        it('includes taskId and projectId on recentActivities for exact deep-linking', async () => {
            (isMainClient as jest.Mock).mockReturnValue(true);
            (prisma.invoice.findMany as jest.Mock).mockResolvedValue([]);
            (prisma.project.findMany as jest.Mock).mockResolvedValue([
                { id: 'proj-1', status: 'active', statuses: [] },
            ]);
            (prisma.task.findMany as jest.Mock).mockResolvedValue([]);
            (prisma.taskComment.findMany as jest.Mock).mockResolvedValue([
                {
                    id: 'comm-1',
                    content: '<p>Ready to check</p>',
                    createdAt: new Date('2026-12-29T10:00:00Z'),
                    user: { firstName: 'Arun', lastName: 'K' },
                    task: { id: 'task-99', title: 'Checkout Flow', projectId: 'proj-1', status: 'review' },
                },
            ]);

            const res = mockRes();
            await getDashboardSummary(
                {
                    portalActor: { actorType: 'client', clientId: 'client-1', companyId: 'comp-1' },
                    clientId: 'client-1',
                    client: { currency: 'INR' },
                } as any,
                res,
            );

            expect(res.json).toHaveBeenCalledWith(
                expect.objectContaining({
                    recentActivities: [
                        expect.objectContaining({
                            id: 'comm-1',
                            taskId: 'task-99',
                            projectId: 'proj-1',
                            taskTitle: 'Checkout Flow',
                        }),
                    ],
                }),
            );
        });
    });
});
