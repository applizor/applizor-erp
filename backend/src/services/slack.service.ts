import prisma from '../prisma/client';
import axios from 'axios';
import { decryptPII } from '../utils/crypto.util';
import { resolveDefaultProjectStatusKey } from '../utils/project-status';

/** integrationsConfig.slack.accessToken (encrypted) safe tarike se decrypt karta hai. */
const decryptStoredSlackToken = (value: unknown): string | undefined => {
    if (typeof value !== 'string' || !value) return undefined;
    try {
        const decrypted = decryptPII(value);
        return typeof decrypted === 'string' && decrypted !== '[ENCRYPTED]' ? decrypted : undefined;
    } catch {
        return undefined; // Malformed ciphertext: project integration token fallback.
    }
};

export class SlackService {
    static async processMessage(event: any) {
        if (event.bot_id || event.subtype === 'bot_message' || !event.text) return;

        const integration = await prisma.projectIntegration.findFirst({
            where: {
                provider: 'SLACK',
                externalChannelId: event.channel,
                isActive: true
            },
            include: { project: true }
        });

        if (!integration) return;

        const isThreadReply = !!event.thread_ts && event.thread_ts !== event.ts;

        if (!isThreadReply) {
            await this.createTaskFromSlack(event, integration);
        } else {
            await this.addCommentToTask(event, integration);
        }
    }

    /**
     * Slack events me actor user chahiye. `Project` par ownerId/createdById field
     * hi nahi hai, isliye project manager/admin member ka linked user use karte hain.
     */
    private static async resolveProjectActorUserId(projectId: string): Promise<string | undefined> {
        const manager = await prisma.projectMember.findFirst({
            where: { projectId, role: { in: ['manager', 'admin'] } },
            include: { employee: { select: { userId: true } } },
        });
        return manager?.employee?.userId || undefined;
    }

    private static async createTaskFromSlack(event: any, integration: any) {
        const actorUserId = await this.resolveProjectActorUserId(integration.projectId);
        const task = await prisma.task.create({
            data: {
                projectId: integration.projectId,
                title: event.text.substring(0, 200),
                description: event.text,
                // Task status/priority vocabulary lowercase hai (staff create wahi validate karta hai).
                status: await resolveDefaultProjectStatusKey(integration.projectId),
                priority: 'medium',
                createdById: actorUserId,
                externalId: event.ts,
                externalProvider: 'SLACK',
                externalThreadId: event.ts,
                externalChannelId: event.channel
            }
        });

        await this.postMessage(event.channel, `✅ Task created: *${task.title}*`, event.ts);
    }

    private static async addCommentToTask(event: any, integration: any) {
        const task = await prisma.task.findFirst({
            where: {
                projectId: integration.projectId,
                externalThreadId: event.thread_ts,
                externalProvider: 'SLACK'
            }
        });

        if (!task) return;

        const actorUserId = await this.resolveProjectActorUserId(integration.projectId);

        await prisma.taskComment.create({
            data: {
                taskId: task.id,
                content: event.text,
                userId: actorUserId
            }
        });
    }

    static async postMessage(channel: string, text: string, thread_ts?: string) {
        const integration = await prisma.projectIntegration.findFirst({
            where: { externalChannelId: channel, provider: 'SLACK' },
            include: { project: { select: { companyId: true } } },
        });

        // Priority: company bot token (OAuth install) > project integration token.
        let accessToken: string | undefined = integration?.accessToken || undefined;

        const companyId = integration?.project?.companyId;
        if (companyId) {
            const company = await prisma.company.findUnique({
                where: { id: companyId },
                select: { integrationsConfig: true },
            });
            const config =
                company?.integrationsConfig && typeof company.integrationsConfig === 'object'
                    ? (company.integrationsConfig as Record<string, any>)
                    : {};
            const slack = config.slack && typeof config.slack === 'object' ? config.slack : {};
            accessToken = decryptStoredSlackToken(slack.accessToken) || accessToken;
        }

        if (!accessToken) return;

        try {
            const response = await axios.post('https://slack.com/api/chat.postMessage', {
                channel,
                text,
                thread_ts
            }, {
                headers: {
                    'Authorization': `Bearer ${accessToken}`,
                    'Content-Type': 'application/json'
                }
            });
            return response.data;
        } catch (error) {
            console.error('Slack postMessage failed:', error);
        }
    }
}