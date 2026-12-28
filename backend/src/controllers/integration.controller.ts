import { Response } from 'express';
import crypto from 'crypto';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { SlackService } from '../services/slack.service';
import { TeamsService } from '../services/teams.service';
import { decryptPII } from '../utils/crypto.util';

// Slack Events API replay guard: signature timestamp 5 min se purana na ho.
const SLACK_TIMESTAMP_TOLERANCE_SECONDS = 5 * 60;

const asPlainObject = (value: unknown): Record<string, any> | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : null;

const timingSafeEqualStrings = (a: string, b: string): boolean => {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
};

/**
 * Signing secret: env SLACK_SIGNING_SECRET, warna company ssoConfig.slack.signingSecret
 * (encrypted). Company team_id se resolve hoti hai (events payload ka team_id ->
 * integrationsConfig.slack.teamId). Kuch na mile to null (fail-closed).
 */
const resolveSlackSigningSecret = async (teamId: unknown): Promise<string | null> => {
    if (process.env.SLACK_SIGNING_SECRET) return process.env.SLACK_SIGNING_SECRET;
    if (typeof teamId !== 'string' || !teamId) return null;

    const company = await prisma.company.findFirst({
        where: { integrationsConfig: { path: ['slack', 'teamId'], equals: teamId } },
        select: { ssoConfig: true },
    });

    const slack = asPlainObject(asPlainObject(company?.ssoConfig)?.slack);
    const stored = slack?.signingSecret;
    if (typeof stored !== 'string' || !stored) return null;

    try {
        const decrypted = decryptPII(stored);
        return typeof decrypted === 'string' && decrypted !== '[ENCRYPTED]' ? decrypted : null;
    } catch {
        return null;
    }
};

/**
 * Slack signature verification: `v0=HMAC-SHA256(v0:{timestamp}:{rawBody})`.
 * Raw body ke exact bytes par HMAC hota hai (JSON.stringify(req.body) nahi),
 * isliye server.ts me is path ke liye rawBody capture zaroori hai.
 */
export const verifySlackSignature = async (req: AuthRequest): Promise<boolean> => {
    const rawBody: Buffer | undefined = (req as any).rawBody;
    const signature = req.headers['x-slack-signature'];
    const timestamp = req.headers['x-slack-request-timestamp'];

    if (!rawBody || typeof signature !== 'string' || typeof timestamp !== 'string') return false;

    const ts = Number(timestamp);
    if (!Number.isFinite(ts)) return false;
    if (Math.abs(Date.now() / 1000 - ts) > SLACK_TIMESTAMP_TOLERANCE_SECONDS) return false;

    const secret = await resolveSlackSigningSecret(req.body?.team_id);
    if (!secret) return false;

    const expected = `v0=${crypto
        .createHmac('sha256', secret)
        .update(`v0:${timestamp}:${rawBody.toString('utf8')}`)
        .digest('hex')}`;

    return timingSafeEqualStrings(expected, signature);
};

export const handleSlackWebhook = async (req: AuthRequest, res: Response) => {
    try {
        // Signature verify hone se pehle challenge kabhi return nahi hota.
        const validSignature = await verifySlackSignature(req);
        if (!validSignature) {
            return res.status(401).json({ error: 'invalid signature' });
        }

        const { type, event } = req.body;

        if (type === 'url_verification') {
            return res.json({ challenge: req.body.challenge });
        }

        if (type === 'event_callback') {
            if (event.type === 'message') {
                await SlackService.processMessage(event);
            }
        }

        res.sendStatus(200);
    } catch (error) {
        console.error('Slack Webhook Error:', error);
        res.status(500).json({ error: 'Webhook processing failed' });
    }
};

export const handleTeamsWebhook = async (req: AuthRequest, res: Response) => {
    try {
        const body = req.body;

        // Handle Power Automate / Workflows format
        if (body?.message?.text || body?.['body']?.['content'] || body?.text) {
            await TeamsService.processMessage(body);
            return res.sendStatus(200);
        }

        // Handle native Teams webhook
        if (body.validationToken) {
            return res.send(body.validationToken);
        }

        if (body.type === 'message') {
            await TeamsService.processMessage(body);
            return res.sendStatus(200);
        }

        res.sendStatus(200);
    } catch (error) {
        console.error('Teams Webhook Error:', error);
        res.status(500).json({ error: 'Webhook processing failed' });
    }
};

export const replyToSlack = async (req: AuthRequest, res: Response) => {
    try {
        const { channel, thread_ts, text } = req.body || {};
        // postMessage(channel, text, thread_ts) — pehle thread_ts channel ban jata tha.
        if (typeof channel !== 'string' || channel.trim() === '' || typeof text !== 'string' || text.trim() === '') {
            return res.status(400).json({ error: 'channel and text are required' });
        }
        if (thread_ts !== undefined && thread_ts !== null && typeof thread_ts !== 'string') {
            return res.status(400).json({ error: 'thread_ts must be a string' });
        }
        const result = await SlackService.postMessage(channel, text, thread_ts || undefined);
        res.json(result);
    } catch (error) {
        console.error('Slack Reply Error:', error);
        res.status(500).json({ error: 'Failed to reply to Slack' });
    }
};

export const replyToTeams = async (req: AuthRequest, res: Response) => {
    try {
        const { messageId, text, channelId } = req.body || {};
        if (typeof messageId !== 'string' || messageId.trim() === '' || typeof text !== 'string' || text.trim() === '') {
            return res.status(400).json({ error: 'messageId and text are required' });
        }
        const result = await TeamsService.replyToMessage(messageId, text, channelId || undefined);
        res.json(result);
    } catch (error) {
        console.error('Teams Reply Error:', error);
        res.status(500).json({ error: 'Failed to reply to Teams' });
    }
};

/** Stored token response me kabhi raw nahi jata. */
const maskAccessToken = (token: string | null | undefined): string | null => {
    if (!token) return null;
    if (token.length <= 8) return '••••••••';
    return `${token.slice(0, 4)}••••${token.slice(-4)}`;
};

/** Project caller company ka hona chahiye (cross-tenant integration access band). */
const projectInCallerCompany = async (req: AuthRequest, projectId: string) => {
    if (!projectId || !req.user?.companyId) return null;
    return prisma.project.findFirst({
        where: { id: projectId, companyId: req.user.companyId },
        select: { id: true },
    });
};

export const getProjectIntegration = async (req: AuthRequest, res: Response) => {
    try {
        const { projectId } = req.params;
        if (!(await projectInCallerCompany(req, projectId))) {
            return res.status(404).json({ error: 'Project not found' });
        }
        const integrations = await prisma.projectIntegration.findMany({
            where: { projectId }
        });
        res.json(integrations.map(integration => ({
            ...integration,
            accessToken: maskAccessToken(integration.accessToken),
        })));
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch integrations' });
    }
};

export const saveProjectIntegration = async (req: AuthRequest, res: Response) => {
    try {
        const { projectId } = req.params;
        const { provider, externalChannelId, settings, accessToken, isActive } = req.body || {};

        if (typeof provider !== 'string' || !['SLACK', 'MICROSOFT_TEAMS'].includes(provider)) {
            return res.status(400).json({ error: 'provider must be SLACK or MICROSOFT_TEAMS' });
        }

        // Input validation: token string, isActive boolean.
        if (accessToken !== undefined && (typeof accessToken !== 'string' || accessToken.trim() === '')) {
            return res.status(400).json({ error: 'accessToken must be a non-empty string' });
        }
        if (isActive !== undefined && typeof isActive !== 'boolean') {
            return res.status(400).json({ error: 'isActive must be a boolean' });
        }

        // Teams Graph routing: settings.teamId / settings.channelId accept karo
        // (strings, trimmed). Baaki settings keys jaisi hain waisi hi rehti hain.
        let normalizedSettings = settings;
        if (settings !== undefined && settings !== null) {
            if (typeof settings !== 'object' || Array.isArray(settings)) {
                return res.status(400).json({ error: 'settings must be an object' });
            }
            normalizedSettings = { ...settings };
            for (const key of ['teamId', 'channelId'] as const) {
                const value = (settings as any)[key];
                if (value !== undefined) {
                    if (typeof value !== 'string' || !value.trim() || value.length > 500) {
                        return res.status(400).json({ error: `${key} must be a non-empty string (max 500 chars)` });
                    }
                    normalizedSettings[key] = value.trim();
                }
            }
        }

        if (!(await projectInCallerCompany(req, projectId))) {
            return res.status(404).json({ error: 'Project not found' });
        }

        const data: any = { externalChannelId, settings: normalizedSettings };
        if (accessToken !== undefined) data.accessToken = accessToken;
        if (isActive !== undefined) data.isActive = isActive;

        const integration = await prisma.projectIntegration.upsert({
            where: { projectId_provider: { projectId, provider } },
            update: data,
            create: {
                projectId,
                provider,
                externalChannelId,
                settings: normalizedSettings,
                ...(accessToken !== undefined ? { accessToken } : {}),
                ...(isActive !== undefined ? { isActive } : {}),
            }
        });

        res.json({ ...integration, accessToken: maskAccessToken(integration.accessToken) });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Failed to save integration' });
    }
};