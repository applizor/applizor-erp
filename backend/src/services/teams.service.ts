import prisma from '../prisma/client';
import axios from 'axios';
import { graphPost } from './graph.client';
import { getMicrosoftGraphToken } from './graph-token.service';
import { resolveDefaultProjectStatusKey } from '../utils/project-status';

export class TeamsService {
    // Normalize message from both Power Automate and native Teams formats
    private static normalizeMessage(body: any) {
        // Power Automate format: body.content, body.from.user.displayName, channelIdentity.channelId
        // Native Teams: message.text, message.from.name, channelId
        const text = body.body?.content || body.message?.text || body.text || '';
        const senderName = body.body?.from?.user?.displayName || body.message?.from?.displayName || body.message?.from?.name || body.from || 'Unknown';
        const senderId = body.body?.from?.user?.id || body.message?.from?.id || body.userId || '';
        const channelId = body.channelIdentity?.channelId || body.channelId || body.channel || '';
        const messageId = body.id || body.messageId || '';
        const threadId = body.body?.parentMessageId || body.id || '';

        return { text, senderName, senderId, channelId, messageId, threadId };
    }

    static async processMessage(body: any) {
        const msg = this.normalizeMessage(body);

        // Skip bot messages
        if (body.type === 'message' && body.message?.from?.role === 'bot') return;

        const integration = await prisma.projectIntegration.findFirst({
            where: {
                provider: 'MICROSOFT_TEAMS',
                externalChannelId: msg.channelId,
                isActive: true
            },
            include: { project: true }
        });

        if (!integration) {
            console.log(`[Teams] No integration found for channel: ${msg.channelId}`);
            return;
        }

        // Auto-store teamId from incoming webhook
        const settings = integration.settings as any;
        const teamId = body.channelIdentity?.teamId || settings?.teamId;
        if (teamId && !settings?.teamId) {
            await prisma.projectIntegration.update({
                where: { id: integration.id },
                data: { settings: { ...(settings || {}), teamId } }
            });
            integration.settings = { ...(settings || {}), teamId };
        }

        // Check if there's an existing task for this thread
        // In Power Automate, thread replies have parentMessageId different from id
        const isThreadReply = msg.threadId && msg.threadId !== msg.messageId;

        if (!isThreadReply) {
            await this.createTaskFromTeams(msg, integration);
        } else {
            await this.addCommentToTask(msg, integration);
        }
    }

    private static async createTaskFromTeams(msg: any, integration: any) {
        const task = await prisma.task.create({
            data: {
                projectId: integration.projectId,
                title: msg.text.replace(/<[^>]+>/g, '').substring(0, 200), // strip HTML
                description: msg.text.replace(/<[^>]+>/g, ''),
                status: await resolveDefaultProjectStatusKey(integration.projectId),
                priority: 'medium',
                createdById: undefined,
                externalId: msg.messageId,
                externalProvider: 'MICROSOFT_TEAMS',
                externalThreadId: msg.messageId,
                externalChannelId: msg.channelId
            }
        });

        console.log(`[Teams] Task created: ${task.id} from: ${msg.senderName} | message: ${msg.text.substring(0, 50)}`);
        return task;
    }

    private static async addCommentToTask(msg: any, integration: any) {
        const task = await prisma.task.findFirst({
            where: {
                projectId: integration.projectId,
                externalProvider: 'MICROSOFT_TEAMS',
                OR: [
                    { externalThreadId: msg.threadId },
                    { externalId: msg.threadId }
                ]
            }
        });

        if (!task) {
            console.log(`[Teams] No task found for thread: ${msg.threadId}`);
            return;
        }

        // Try to find matching ERP user by name
        let userId: string | undefined = undefined;
        if (msg.senderName && msg.senderName !== 'Unknown') {
            const parts = msg.senderName.split(' ');
            if (parts.length >= 2) {
                const user = await prisma.user.findFirst({
                    where: { firstName: parts[0], lastName: parts.slice(1).join(' ') }
                });
                if (user) userId = user.id;
            }
        }

        // Prefix comment with sender name for traceability
        await prisma.taskComment.create({
            data: {
                taskId: task.id,
                content: `[${msg.senderName}] ${msg.text}`,
                userId: userId || undefined
            }
        });

        console.log(`[Teams] Comment added to task: ${task.id} from: ${msg.senderName}`);
    }

    /**
     * Sends an HTML message to a Teams channel via Microsoft Graph.
     * Uses the shared graph.client (fixed host, timeout, retry, normalized errors).
     * `replyToMessageId` diya ho to us message ke thread me reply jata hai
     * (`/messages/{id}/replies`), warna naya top-level channel message
     * (`/messages`).
     */
    static async sendTeamsChannelMessage(
        accessToken: string,
        teamId: string,
        channelId: string,
        htmlContent: string,
        replyToMessageId?: string
    ) {
        if (typeof teamId !== 'string' || !teamId.trim()) throw new Error('teamId is required');
        if (typeof channelId !== 'string' || !channelId.trim()) throw new Error('channelId is required');
        if (typeof htmlContent !== 'string' || !htmlContent.trim()) throw new Error('htmlContent is required');
        if (replyToMessageId !== undefined && (typeof replyToMessageId !== 'string' || !replyToMessageId.trim())) {
            throw new Error('replyToMessageId must be a non-empty string');
        }

        const messagesPath = `/teams/${encodeURIComponent(teamId)}/channels/${encodeURIComponent(channelId)}/messages`;
        const path = replyToMessageId
            ? `${messagesPath}/${encodeURIComponent(replyToMessageId)}/replies`
            : messagesPath;

        return graphPost(path, accessToken, { body: { contentType: 'html', content: htmlContent } });
    }

    /**
     * Per-tenant Graph path: jab ProjectIntegration.settings me teamId+channelId
     * hain aur company ka Microsoft 365 connected hai. `replyToMessageId` present
     * ho to threaded reply, warna channel message. Fail ho to false return karta
     * hai taaki purana webhook path chalta rahe.
     */
    private static async tryGraphChannelMessage(
        integration: any,
        channelId: string | undefined,
        htmlContent: string,
        replyToMessageId?: string
    ): Promise<boolean> {
        const settings = integration.settings as any;
        const teamId = settings?.teamId;
        const targetChannelId = settings?.channelId || channelId;
        const companyId = integration.project?.companyId;

        if (!teamId || !targetChannelId || !companyId) return false;

        try {
            const accessToken = await getMicrosoftGraphToken(companyId);
            await this.sendTeamsChannelMessage(accessToken, teamId, targetChannelId, htmlContent, replyToMessageId);
            console.log(`[Teams] Message posted via Graph to channel ${targetChannelId}`);
            return true;
        } catch (error: any) {
            // Token not connected / Graph failure: fall back to webhook/legacy path.
            console.warn(`[Teams] Graph send failed, falling back: ${error?.message || 'unknown error'}`);
            return false;
        }
    }

    static async postMessage(threadId: string, channelId: string, comment: any) {
        const integration = await prisma.projectIntegration.findFirst({
            where: {
                provider: 'MICROSOFT_TEAMS',
                externalChannelId: channelId,
                isActive: true
            },
            include: { project: { select: { companyId: true } } }
        });

        if (!integration) {
            console.log(`[Teams] No integration found for channel: ${channelId}`);
            return;
        }

        const senderName = comment.user
            ? `${comment.user.firstName} ${comment.user.lastName}`
            : comment.client?.name || 'ERP';

        const messageText = `**${senderName}:** ${comment.content.replace(/<[^>]+>/g, '').replace(/\n/g, ' ')}`;

        // threadId Teams message id (non-empty) ho to usi thread ka reply banate
        // hain (Graph /messages/{id}/replies); warna channel me naya top-level
        // message jata hai (Graph /messages).
        const threadReplyId =
            typeof threadId === 'string' && threadId.trim() && typeof channelId === 'string' && channelId.trim()
                ? threadId
                : undefined;

        // Method 0: per-tenant Microsoft 365 Graph token (teamId+channelId configured)
        if (await this.tryGraphChannelMessage(integration, channelId, messageText, threadReplyId)) return;

        // Method 1: Try webhook URL (Power Automate)
        const settings = integration.settings as any;
        if (settings?.webhookUrl) {
            try {
                await axios.post(settings.webhookUrl, {
                    text: messageText
                });
                console.log(`[Teams] Comment posted via webhook to channel ${channelId}`);
                return;
            } catch (error) {
                console.log(`[Teams] Webhook failed, trying Graph API...`);
            }
        }

        // Method 2: Try Graph API with access token
        const teamId = settings?.teamId;
        if (teamId && integration.accessToken) {
            const graphUrl = `https://graph.microsoft.com/v1.0/teams/${teamId}/channels/${channelId}/messages/${threadId}/replies`;
            try {
                await axios.post(graphUrl, {
                    body: {
                        contentType: 'html',
                        content: messageText
                    }
                }, {
                    headers: {
                        'Authorization': `Bearer ${integration.accessToken}`,
                        'Content-Type': 'application/json'
                    }
                });
                console.log(`[Teams] Comment posted via Graph API to channel ${channelId}`);
                return;
            } catch (error) {
                console.error(`[Teams] Graph API failed:`, error);
            }
        }

        console.log(`[Teams] Could not post comment - no webhook URL or access token configured`);
    }

    /**
     * Reply to a Teams message: Microsoft 365 connected + teamId/channelId ho to
     * Graph threaded reply (`/messages/{messageId}/replies`), warna webhook,
     * warna legacy Graph replies path (integration accessToken).
     */
    static async replyToMessage(messageId: string, text: string, channelId?: string) {
        if (typeof messageId !== 'string' || !messageId.trim() || typeof text !== 'string' || !text.trim()) {
            throw new Error('messageId and text are required');
        }

        const integration = await prisma.projectIntegration.findFirst({
            where: {
                provider: 'MICROSOFT_TEAMS',
                isActive: true,
                ...(channelId ? { externalChannelId: channelId } : {}),
            },
            include: { project: { select: { companyId: true } } },
        });

        if (!integration) {
            console.log(`[Teams] No integration found for reply ${messageId}`);
            return;
        }

        // Method 0: per-tenant Microsoft 365 Graph token (teamId+channelId configured)
        // messageId ke saath: threaded reply, top-level channel message nahi.
        if (await this.tryGraphChannelMessage(integration, channelId, text, messageId)) return;

        const settings = integration.settings as any;

        // Method 1: Power Automate webhook
        if (settings?.webhookUrl) {
            await axios.post(settings.webhookUrl, { text });
            return;
        }

        // Method 2: Graph API reply
        const teamId = settings?.teamId;
        if (teamId && integration.accessToken && channelId) {
            const graphUrl = `https://graph.microsoft.com/v1.0/teams/${teamId}/channels/${channelId}/messages/${messageId}/replies`;
            await axios.post(graphUrl, {
                body: {
                    contentType: 'html',
                    content: text
                }
            }, {
                headers: {
                    'Authorization': `Bearer ${integration.accessToken}`,
                    'Content-Type': 'application/json'
                }
            });
            return;
        }

        console.log(`[Teams] Could not reply - no webhook URL or Graph credentials`);
    }
}