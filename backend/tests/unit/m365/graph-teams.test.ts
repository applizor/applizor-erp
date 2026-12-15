import axios from 'axios';
import prisma from '@/prisma/client';
import { TeamsService } from '@/services/teams.service';
import { getMicrosoftGraphToken } from '@/services/graph-token.service';
import { saveProjectIntegration } from '@/controllers/integration.controller';
import { AutomationService } from '@/services/automation.service';

// Wave 2 (Microsoft 365): Teams outbound Graph channel messages (shared graph.client)
// + company-level Graph token; webhook path intact.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        projectIntegration: { findFirst: jest.fn(), upsert: jest.fn() },
        project: { findFirst: jest.fn() },
    },
}));
jest.mock('@/services/graph-token.service', () => ({ getMicrosoftGraphToken: jest.fn() }));
jest.mock('@/services/email.service', () => ({
    sendEmail: jest.fn(),
    notifyTaskAssigned: jest.fn(),
    notifyTaskUpdated: jest.fn(),
    notifyNewTask: jest.fn(),
    notifyMention: jest.fn(),
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { createNotification: jest.fn() },
}));
jest.mock('dns', () => ({ promises: { lookup: jest.fn() } }));
jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const projectIntegrationFindFirst = prisma.projectIntegration.findFirst as jest.Mock;
const projectFindFirst = prisma.project.findFirst as jest.Mock;
const mockedGraphToken = getMicrosoftGraphToken as jest.Mock;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

beforeEach(() => {
    (mockedAxios.request as jest.Mock).mockResolvedValue({ data: { id: 'graph-message-1' } });
    (mockedAxios.post as jest.Mock).mockResolvedValue({ data: { ok: true } });
});

describe('graph.client (shared Graph wrapper)', () => {
    it('sendTeamsChannelMessage fixed Graph host + bearer token + html body use karta hai', async () => {
        await TeamsService.sendTeamsChannelMessage('graph-token', 'team1', 'chan1', '<b>Hello</b>');

        expect(mockedAxios.request).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'POST',
                url: 'https://graph.microsoft.com/v1.0/teams/team1/channels/chan1/messages',
                data: { body: { contentType: 'html', content: '<b>Hello</b>' } },
                headers: expect.objectContaining({ Authorization: 'Bearer graph-token' }),
                timeout: 15000,
            })
        );
    });

    it('429 par retry hota hai (max 2), phir success', async () => {
        (mockedAxios.request as jest.Mock)
            .mockRejectedValueOnce({ response: { status: 429, headers: { 'retry-after': '0' }, data: {} } })
            .mockResolvedValueOnce({ data: { id: 'ok' } });

        await expect(TeamsService.sendTeamsChannelMessage('token', 'team1', 'chan1', 'hi')).resolves.toEqual({
            id: 'ok',
        });
        expect(mockedAxios.request).toHaveBeenCalledTimes(2);
    });

    it('400 par normalized error (status + code) throw hota hai, retry nahi', async () => {
        (mockedAxios.request as jest.Mock).mockRejectedValue({
            response: { status: 400, data: { error: { code: 'BadRequest', message: 'Invalid channel id' } } },
        });

        await expect(TeamsService.sendTeamsChannelMessage('token', 'team1', 'bad', 'hi')).rejects.toMatchObject({
            message: 'Invalid channel id',
            status: 400,
            code: 'BadRequest',
        });
        expect(mockedAxios.request).toHaveBeenCalledTimes(1);
    });

    it('missing accessToken clear error deta hai', async () => {
        await expect(TeamsService.sendTeamsChannelMessage('', 'team1', 'chan1', 'hi')).rejects.toThrow(
            /access token/i
        );
    });
});

describe('TeamsService.replyToMessage', () => {
    it('settings me teamId+channelId ho to company Graph token se threaded reply jata hai (/messages/{id}/replies)', async () => {
        projectIntegrationFindFirst.mockResolvedValue({
            id: 'pi1',
            provider: 'MICROSOFT_TEAMS',
            settings: { teamId: 'team1', channelId: 'chan1' },
            project: { companyId: 'comp-1' },
        });
        mockedGraphToken.mockResolvedValue('graph-token');

        await TeamsService.replyToMessage('msg1', 'hello team', 'chan1');

        expect(mockedGraphToken).toHaveBeenCalledWith('comp-1');
        expect(mockedAxios.request).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'https://graph.microsoft.com/v1.0/teams/team1/channels/chan1/messages/msg1/replies',
                headers: expect.objectContaining({ Authorization: 'Bearer graph-token' }),
            })
        );
        expect(mockedAxios.post).not.toHaveBeenCalled();
    });

    it('webhook path intact: teamId/channelId na ho to webhook post hota hai', async () => {
        projectIntegrationFindFirst.mockResolvedValue({
            id: 'pi1',
            provider: 'MICROSOFT_TEAMS',
            settings: { webhookUrl: 'https://hook.example/teams' },
        });

        await TeamsService.replyToMessage('msg1', 'hello team', 'chan1');

        expect(mockedAxios.post).toHaveBeenCalledWith('https://hook.example/teams', { text: 'hello team' });
        expect(mockedAxios.request).not.toHaveBeenCalled();
        expect(mockedGraphToken).not.toHaveBeenCalled();
    });
});

describe('TeamsService.postMessage', () => {
    it('threadId message id ho to Graph token se reply jata hai (webhook se pehle)', async () => {
        projectIntegrationFindFirst.mockResolvedValue({
            id: 'pi1',
            provider: 'MICROSOFT_TEAMS',
            settings: { teamId: 'team1', channelId: 'chan1', webhookUrl: 'https://hook.example/teams' },
            project: { companyId: 'comp-1' },
        });
        mockedGraphToken.mockResolvedValue('graph-token');

        await TeamsService.postMessage('thread-1', 'chan1', {
            content: 'ERP comment',
            user: { firstName: 'Asha', lastName: 'Verma' },
        });

        expect(mockedGraphToken).toHaveBeenCalledWith('comp-1');
        expect(mockedAxios.request).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'https://graph.microsoft.com/v1.0/teams/team1/channels/chan1/messages/thread-1/replies',
                data: expect.objectContaining({
                    body: expect.objectContaining({ contentType: 'html', content: expect.stringContaining('Asha Verma') }),
                }),
            })
        );
        expect(mockedAxios.post).not.toHaveBeenCalled();
    });

    it('threadId khaali ho to top-level channel message jata hai (/messages)', async () => {
        projectIntegrationFindFirst.mockResolvedValue({
            id: 'pi1',
            provider: 'MICROSOFT_TEAMS',
            settings: { teamId: 'team1', channelId: 'chan1' },
            project: { companyId: 'comp-1' },
        });
        mockedGraphToken.mockResolvedValue('graph-token');

        await TeamsService.postMessage('', 'chan1', {
            content: 'Top-level note',
            user: { firstName: 'Asha', lastName: 'Verma' },
        });

        expect(mockedAxios.request).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'https://graph.microsoft.com/v1.0/teams/team1/channels/chan1/messages',
            })
        );
    });

    it('teamId/channelId na ho to webhook path chalta hai', async () => {
        projectIntegrationFindFirst.mockResolvedValue({
            id: 'pi1',
            provider: 'MICROSOFT_TEAMS',
            settings: { webhookUrl: 'https://hook.example/teams' },
        });

        await TeamsService.postMessage('thread-1', 'chan1', { content: 'hi', user: { firstName: 'A', lastName: 'B' } });

        expect(mockedAxios.post).toHaveBeenCalledWith('https://hook.example/teams', expect.any(Object));
        expect(mockedAxios.request).not.toHaveBeenCalled();
    });
});

describe('Automation TEAMS_NOTIFICATION Graph fallback', () => {
    it('webhook URL na ho par project integration teamId/channelId ho to Graph se bhejta hai', async () => {
        projectFindFirst.mockResolvedValue({ id: 'p1', name: 'Proj', client: null, settings: {} });
        projectIntegrationFindFirst.mockResolvedValue({ settings: { teamId: 'team1', channelId: 'chan1' } });
        mockedGraphToken.mockResolvedValue('graph-token');

        await AutomationService.executeAction(
            {
                id: 'r1',
                name: 'Teams notify',
                actionType: 'TEAMS_NOTIFICATION',
                actionConfig: { body: 'Task {{taskTitle}} update' },
            } as any,
            { taskId: 't1', projectId: 'p1', taskTitle: 'Fix login', companyId: 'comp-1' } as any
        );

        expect(mockedGraphToken).toHaveBeenCalledWith('comp-1');
        expect(mockedAxios.request).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'https://graph.microsoft.com/v1.0/teams/team1/channels/chan1/messages',
                headers: expect.objectContaining({ Authorization: 'Bearer graph-token' }),
            })
        );
        expect(mockedAxios.post).not.toHaveBeenCalled();
    });
});

describe('saveProjectIntegration Teams settings', () => {
    const authReq = (body: any) => ({
        params: { projectId: 'p1' },
        body,
        user: { id: 'u1', companyId: 'comp-1' },
    });

    it('settings me teamId/channelId accept hote hain; token response me masked rehta hai', async () => {
        projectFindFirst.mockResolvedValue({ id: 'p1' });
        const RAW_TOKEN = 'graph-1234567890-secret';
        (prisma.projectIntegration.upsert as jest.Mock).mockResolvedValue({
            id: 'pi1',
            projectId: 'p1',
            provider: 'MICROSOFT_TEAMS',
            externalChannelId: 'chan1',
            accessToken: RAW_TOKEN,
            settings: { teamId: 'team1', channelId: 'chan1' },
        });

        const res = mockRes();
        await saveProjectIntegration(
            authReq({
                provider: 'MICROSOFT_TEAMS',
                externalChannelId: 'chan1',
                accessToken: RAW_TOKEN,
                settings: { teamId: 'team1', channelId: 'chan1' },
            }) as any,
            res
        );

        expect(prisma.projectIntegration.upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                update: expect.objectContaining({ settings: { teamId: 'team1', channelId: 'chan1' } }),
                create: expect.objectContaining({ settings: { teamId: 'team1', channelId: 'chan1' } }),
            })
        );
        const body = res.json.mock.calls[0][0];
        expect(body.accessToken).toBe('grap••••cret');
        expect(body.accessToken).not.toBe(RAW_TOKEN);
    });

    it('teamId non-string ho to 400, upsert nahi chalta', async () => {
        projectFindFirst.mockResolvedValue({ id: 'p1' });
        const res = mockRes();

        await saveProjectIntegration(authReq({ provider: 'MICROSOFT_TEAMS', settings: { teamId: 123 } }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.projectIntegration.upsert).not.toHaveBeenCalled();
    });
});
