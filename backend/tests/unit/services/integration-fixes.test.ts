import axios from 'axios';
import prisma from '@/prisma/client';
import { SlackService } from '@/services/slack.service';
import { TeamsService } from '@/services/teams.service';
import {
    getProjectIntegration,
    replyToSlack,
    saveProjectIntegration,
} from '@/controllers/integration.controller';
import integrationRoutes from '@/routes/integration.routes';

// PM-4 item 5: Slack/Teams fixes.
jest.mock('@/prisma/client', () => ({
    projectIntegration: { findFirst: jest.fn(), findMany: jest.fn(), upsert: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    project: { findFirst: jest.fn() },
    task: { create: jest.fn() },
    // Custom workflows: slack/teams task create default status resolve karta hai.
    projectStatus: { findMany: jest.fn().mockResolvedValue([]) },
}));
// Route permission assertions: middleware ko tag karke route stack me verify karte hain.
jest.mock('@/middleware/auth', () => ({
    authenticate: (_req: any, _res: any, next: any) => next(),
    checkPermission: jest.fn((module: string, action: string) => {
        const middleware: any = (_req: any, _res: any, next: any) => next();
        middleware.permission = `${module}:${action}`;
        return middleware;
    }),
}));
jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.sendStatus = jest.fn().mockReturnValue(res);
    return res;
};

beforeEach(() => {
    jest.clearAllMocks();
    (mockedAxios.post as jest.Mock).mockResolvedValue({ data: { ok: true } });
    (prisma.project.findFirst as jest.Mock).mockResolvedValue({ id: 'p1' });
    // resetMocks:true ki wajah se har test me dobara set karna padta hai.
    (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
});

describe('Slack inbound task creation', () => {
    it('status todo, priority lowercase medium aur createdById project manager se aata hai (ownerId invalid field nahi)', async () => {
        (prisma.projectIntegration.findFirst as jest.Mock).mockResolvedValue({
            id: 'pi1', projectId: 'p1', provider: 'SLACK', accessToken: 'xoxb',
            project: { id: 'p1', name: 'Proj' }, // koi ownerId field nahi
        });
        (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue({ employee: { userId: 'u-mgr' } });
        (prisma.task.create as jest.Mock).mockResolvedValue({ id: 't1', title: 'Hello from slack' });
        const postSpy = jest.spyOn(SlackService, 'postMessage').mockResolvedValue(undefined as any);

        await SlackService.processMessage({ text: 'Hello from slack', channel: 'C1', ts: '111.222' });

        expect(prisma.task.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                projectId: 'p1',
                status: 'todo',
                priority: 'medium',
                createdById: 'u-mgr',
                externalProvider: 'SLACK',
            }),
        }));
        expect(postSpy).toHaveBeenCalledWith('C1', expect.stringContaining('Task created'), '111.222');
    });
});

describe('Slack reply arguments', () => {
    it('replyToSlack postMessage(channel, text, thread_ts) sahi order me call karta hai', async () => {
        const postSpy = jest.spyOn(SlackService, 'postMessage').mockResolvedValue({ ok: true } as any);
        const res = mockRes();
        await replyToSlack({ body: { channel: 'C1', text: 'reply text', thread_ts: 'TS1' } } as any, res);

        expect(postSpy).toHaveBeenCalledWith('C1', 'reply text', 'TS1');
        expect(res.json).toHaveBeenCalledWith({ ok: true });
    });

    it('channel/text missing par 400, postMessage nahi', async () => {
        const postSpy = jest.spyOn(SlackService, 'postMessage');
        const res = mockRes();
        await replyToSlack({ body: { text: 'no channel' } } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(postSpy).not.toHaveBeenCalled();
    });

    it('postMessage axios ko channel/text/thread_ts bhejta hai', async () => {
        (prisma.projectIntegration.findFirst as jest.Mock).mockResolvedValue({ accessToken: 'xoxb' });
        await SlackService.postMessage('C1', 'hi', 'TS1');

        expect(mockedAxios.post).toHaveBeenCalledWith(
            'https://slack.com/api/chat.postMessage',
            { channel: 'C1', text: 'hi', thread_ts: 'TS1' },
            expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer xoxb' }) }),
        );
    });
});

describe('Teams reply implementation', () => {
    it('webhook URL ho to wahi post hota hai', async () => {
        (prisma.projectIntegration.findFirst as jest.Mock).mockResolvedValue({
            id: 'pi', provider: 'MICROSOFT_TEAMS', accessToken: null,
            settings: { webhookUrl: 'https://hook.example/teams' },
        });

        await TeamsService.replyToMessage('msg1', 'hello team', 'chan1');

        expect(mockedAxios.post).toHaveBeenCalledWith('https://hook.example/teams', { text: 'hello team' });
    });

    it('webhook na ho to Graph replies path use hota hai (postMessage jaisa)', async () => {
        (prisma.projectIntegration.findFirst as jest.Mock).mockResolvedValue({
            id: 'pi', provider: 'MICROSOFT_TEAMS', accessToken: 'graph-token',
            settings: { teamId: 'team1' },
        });

        await TeamsService.replyToMessage('msg1', 'hello team', 'chan1');

        expect(mockedAxios.post).toHaveBeenCalledWith(
            'https://graph.microsoft.com/v1.0/teams/team1/channels/chan1/messages/msg1/replies',
            expect.objectContaining({ body: expect.objectContaining({ contentType: 'html', content: 'hello team' }) }),
            expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer graph-token' }) }),
        );
    });
});

describe('saveProjectIntegration token API', () => {
    const RAW_TOKEN = 'xoxb-1234567890-secret';

    it('accessToken aur isActive accept/store hote hain, response me token masked', async () => {
        (prisma.projectIntegration.upsert as jest.Mock).mockResolvedValue({
            id: 'pi', projectId: 'p1', provider: 'SLACK', externalChannelId: 'C1',
            accessToken: RAW_TOKEN, isActive: false, settings: {},
        });

        const res = mockRes();
        await saveProjectIntegration(
            {
                params: { projectId: 'p1' },
                body: { provider: 'SLACK', externalChannelId: 'C1', accessToken: RAW_TOKEN, isActive: false },
                user: { id: 'u1', companyId: 'comp-1' },
            } as any,
            res,
        );

        expect(prisma.projectIntegration.upsert).toHaveBeenCalledWith(expect.objectContaining({
            update: expect.objectContaining({ accessToken: RAW_TOKEN, isActive: false }),
            create: expect.objectContaining({ accessToken: RAW_TOKEN, isActive: false }),
        }));
        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.accessToken).not.toBe(RAW_TOKEN);
        expect(body.accessToken).toBe('xoxb••••cret');
    });

    it('invalid accessToken (non-string) par 400', async () => {
        const res = mockRes();
        await saveProjectIntegration({
            params: { projectId: 'p1' },
            body: { provider: 'SLACK', externalChannelId: 'C1', accessToken: 123 },
            user: { id: 'u1', companyId: 'comp-1' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.projectIntegration.upsert).not.toHaveBeenCalled();
    });

    it('invalid isActive (non-boolean) par 400', async () => {
        const res = mockRes();
        await saveProjectIntegration({
            params: { projectId: 'p1' },
            body: { provider: 'SLACK', externalChannelId: 'C1', isActive: 'yes' },
            user: { id: 'u1', companyId: 'comp-1' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.projectIntegration.upsert).not.toHaveBeenCalled();
    });
});

describe('project integration project scope + token masking', () => {
    const authReq = (projectId: string, body: any = {}) => ({
        params: { projectId },
        body,
        user: { id: 'u1', companyId: 'comp-1' },
    } as any);

    it('GET: dusri company ka projectId 404 deta hai, integrations query nahi chalti', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await getProjectIntegration(authReq('p-foreign'), res);

        expect(prisma.project.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ id: 'p-foreign', companyId: 'comp-1' }),
        }));
        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.projectIntegration.findMany).not.toHaveBeenCalled();
    });

    it('GET: stored accessToken response me masked hota hai', async () => {
        (prisma.projectIntegration.findMany as jest.Mock).mockResolvedValue([
            { id: 'pi', projectId: 'p1', provider: 'SLACK', accessToken: 'xoxb-1234567890-secret' },
        ]);

        const res = mockRes();
        await getProjectIntegration(authReq('p1'), res);

        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body[0].accessToken).toBe('xoxb••••cret');
        expect(body[0].accessToken).not.toBe('xoxb-1234567890-secret');
    });

    it('POST: dusri company ka projectId 404 deta hai, upsert nahi chalta', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await saveProjectIntegration(authReq('p-foreign', { provider: 'SLACK' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.projectIntegration.upsert).not.toHaveBeenCalled();
    });

    it('routes: GET par Project read aur POST par Project update permission lagti hai', () => {
        const layerFor = (method: 'get' | 'post') => (integrationRoutes as any).stack.find(
            (layer: any) => layer.route?.path === '/projects/:projectId/integrations' && layer.route.methods[method],
        );
        const permissionsOf = (method: 'get' | 'post') =>
            layerFor(method).route.stack.map((entry: any) => entry.handle?.permission).filter(Boolean);

        expect(permissionsOf('get')).toContain('Project:read');
        expect(permissionsOf('post')).toContain('Project:update');
    });
});
