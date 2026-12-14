import prisma from '@/prisma/client';
import axios from 'axios';
import dns from 'dns';
import { sendEmail } from '@/services/email.service';
import { AutomationService, assertSafeWebhookUrl } from '@/services/automation.service';

// Flow-fix batch: automation SSRF + HTML injection + case-insensitive filters.
jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn() },
    automationRule: { findMany: jest.fn() },
    automationLog: { create: jest.fn() },
    task: { findUnique: jest.fn() },
    projectMember: { findMany: jest.fn() },
}));
jest.mock('@/services/email.service', () => ({
    sendEmail: jest.fn().mockResolvedValue(undefined),
    notifyTaskAssigned: jest.fn().mockResolvedValue(undefined),
    notifyTaskUpdated: jest.fn().mockResolvedValue(undefined),
    notifyNewTask: jest.fn().mockResolvedValue(undefined),
    notifyMention: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { createNotification: jest.fn() },
}));
jest.mock('axios');
jest.mock('dns', () => ({ promises: { lookup: jest.fn() } }));

const payload = (over: any = {}) => ({
    taskId: 'tk1', projectId: 'p1', taskTitle: 'Fix login', companyId: 'comp-1',
    priority: 'high', type: 'task', assigneeId: 'u1', newStatus: 'done', oldStatus: 'todo',
    ...over,
});

const PROJECT = { id: 'p1', name: 'Proj', client: null, settings: {} };

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.project.findFirst as jest.Mock).mockResolvedValue(PROJECT);
    (prisma.automationLog.create as jest.Mock).mockResolvedValue({ id: 'log1' });
    (axios.post as jest.Mock).mockResolvedValue({ data: 'ok', status: 200, headers: {} });
    (dns.promises.lookup as jest.Mock).mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
});

describe('webhook URL validation (SSRF)', () => {
    it('http URLs reject hote hain, sirf https chalta hai', async () => {
        await expect(assertSafeWebhookUrl('http://hooks.slack.com/services/x')).rejects.toThrow(/https/i);
        await expect(assertSafeWebhookUrl('ftp://example.com/x')).rejects.toThrow(/https/i);
    });

    it('private/link-local/metadata hosts block hote hain', async () => {
        const blocked = [
            'https://169.254.169.254/latest/meta-data',
            'https://127.0.0.1/x',
            'https://localhost/x',
            'https://10.1.2.3/x',
            'https://192.168.1.5/x',
            'https://172.20.0.1/x',
            'https://[::1]/x',
            'https://[fd00::1]/x',
            'https://192.0.0.10/x',
            'https://198.18.0.10/x',
            'https://224.0.0.1/x',
            'https://240.0.0.1/x',
        ];
        for (const url of blocked) {
            await expect(assertSafeWebhookUrl(url)).rejects.toThrow();
        }
    });

    it('IPv6 mapped/compatible IPv4 forms expand hokar block hote hain', async () => {
        const blocked = [
            'https://[::ffff:169.254.169.254]/',
            'https://[::ffff:127.0.0.1]/',
            'https://[::ffff:a9fe:a9fe]/',
            'https://[::ffff:7f00:1]/',
            'https://[::169.254.169.254]/',
            'https://[::127.0.0.1]/',
            'https://[::]/',
            'https://[::ffff:0:0]/',
        ];
        for (const url of blocked) {
            await expect(assertSafeWebhookUrl(url)).rejects.toThrow();
        }
    });

    it('DNS rebinding: hostname private IP par resolve ho to reject', async () => {
        (dns.promises.lookup as jest.Mock).mockResolvedValue([{ address: '169.254.169.254', family: 4 }]);
        await expect(assertSafeWebhookUrl('https://rebind.example.com/hook')).rejects.toThrow(/private/i);
    });

    it('public https webhook allow hota hai', async () => {
        await expect(assertSafeWebhookUrl('https://hooks.slack.com/services/T/B/X')).resolves.toBe('https://hooks.slack.com/services/T/B/X');
        expect(dns.promises.lookup).toHaveBeenCalledWith('hooks.slack.com', { all: true });
    });

    it('Teams action unsafe webhook par axios call nahi karta', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue({
            ...PROJECT, settings: { teamsWebhookUrl: 'https://169.254.169.254/latest/meta-data' },
        });
        const rule = { id: 'r1', name: 'R', triggerType: 'TASK_CREATED', triggerConfig: {}, actionType: 'TEAMS_NOTIFICATION', actionConfig: {} };

        await expect(AutomationService.executeAction(rule, payload())).rejects.toThrow();
        expect(axios.post).not.toHaveBeenCalled();
    });

    it('Teams action safe webhook par 5s timeout + maxRedirects:0 ke saath post karta hai', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue({
            ...PROJECT, settings: { teamsWebhookUrl: 'https://hooks.example.com/teams' },
        });
        const rule = { id: 'r1', name: 'R', triggerType: 'TASK_CREATED', triggerConfig: {}, actionType: 'TEAMS_NOTIFICATION', actionConfig: {} };

        await AutomationService.executeAction(rule, payload());

        expect(axios.post).toHaveBeenCalledWith(
            'https://hooks.example.com/teams',
            expect.any(Object),
            { timeout: 5000, maxRedirects: 0 }
        );
    });

    it('302 redirect private Location par reject hota hai (redirect follow nahi)', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue({
            ...PROJECT, settings: { teamsWebhookUrl: 'https://hooks.example.com/teams' },
        });
        (axios.post as jest.Mock).mockResolvedValue({
            status: 302,
            headers: { location: 'https://169.254.169.254/latest/meta-data' },
        });
        const rule = { id: 'r1', name: 'R', triggerType: 'TASK_CREATED', triggerConfig: {}, actionType: 'TEAMS_NOTIFICATION', actionConfig: {} };

        await expect(AutomationService.executeAction(rule, payload())).rejects.toThrow(/redirect/i);
        expect(axios.post).toHaveBeenCalledTimes(1);
    });
});

describe('email template escaping', () => {
    it('substituted values HTML-escaped hote hain (stored XSS band)', async () => {
        const rule = {
            id: 'r1', name: 'R', triggerType: 'TASK_CREATED', triggerConfig: {},
            actionType: 'SEND_EMAIL',
            actionConfig: { recipient: 'custom', customEmail: 'ops@example.com', subject: 'S: {{taskTitle}}', body: 'B: {{taskTitle}}' },
        };

        await AutomationService.executeAction(rule, payload({ taskTitle: '<img src=x onerror=alert(1)>' }));

        expect(sendEmail).toHaveBeenCalledTimes(1);
        const [, , html] = (sendEmail as jest.Mock).mock.calls[0];
        expect(html).toContain('&lt;img');
        expect(html).not.toContain('<img src=x');
        expect(html).not.toContain('onerror=alert(1)>');
    });

    it('config.body undefined par fallback body bhi tokenized + escaped hoti hai', async () => {
        const rule = {
            id: 'r1', name: 'R', triggerType: 'TASK_CREATED', triggerConfig: {},
            actionType: 'SEND_EMAIL',
            actionConfig: { recipient: 'custom', customEmail: 'ops@example.com' },
        };

        await AutomationService.executeAction(rule, payload({ taskTitle: '<img src=x onerror=alert(1)>' }));

        const [, , html] = (sendEmail as jest.Mock).mock.calls[0];
        expect(html).toContain('&lt;img');
        expect(html).not.toContain('<img src=x');
    });
});

describe('triggerConfig case-insensitive filters', () => {
    it("priority 'High' config 'high' payload se match karta hai", async () => {
        (prisma.automationRule.findMany as jest.Mock).mockResolvedValue([{
            id: 'r1', name: 'R', isActive: true, triggerType: 'TASK_STATUS_CHANGE',
            triggerConfig: { from: '*', to: '*', priority: 'High', type: 'TASK' },
            actionType: 'IN_APP_NOTIFICATION', actionConfig: { recipient: 'assignee' },
        }]);
        const spy = jest.spyOn(AutomationService, 'executeAction').mockResolvedValue(undefined);

        await AutomationService.evaluateRules('p1', 'TASK_STATUS_CHANGE', payload({ priority: 'high', type: 'task' }));

        expect(spy).toHaveBeenCalledTimes(1);
        spy.mockRestore();
    });

    it('mismatched priority filter rule ko rokta hai', async () => {
        (prisma.automationRule.findMany as jest.Mock).mockResolvedValue([{
            id: 'r1', name: 'R', isActive: true, triggerType: 'TASK_STATUS_CHANGE',
            triggerConfig: { from: '*', to: '*', priority: 'High' },
            actionType: 'IN_APP_NOTIFICATION', actionConfig: { recipient: 'assignee' },
        }]);
        const spy = jest.spyOn(AutomationService, 'executeAction').mockResolvedValue(undefined);

        await AutomationService.evaluateRules('p1', 'TASK_STATUS_CHANGE', payload({ priority: 'low' }));

        expect(spy).not.toHaveBeenCalled();
        spy.mockRestore();
    });
});
