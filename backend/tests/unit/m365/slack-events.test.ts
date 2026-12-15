import crypto from 'crypto';
import axios from 'axios';
import prisma from '@/prisma/client';
import { handleSlackWebhook } from '@/controllers/integration.controller';
import { SlackService } from '@/services/slack.service';
import { decryptPII } from '@/utils/crypto.util';

// Wave 4B (Slack): Events API signature verification (v0 HMAC + 5 min replay guard)
// aur outbound token priority (company bot token > project integration token).

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        company: { findFirst: jest.fn(), findUnique: jest.fn() },
        projectIntegration: { findFirst: jest.fn() },
    },
}));
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));
jest.mock('@/utils/crypto.util', () => ({ encryptPII: jest.fn(), decryptPII: jest.fn() }));

const mockedAxiosPost = axios.post as jest.Mock;
const companyFindFirst = prisma.company.findFirst as jest.Mock;
const companyFindUnique = prisma.company.findUnique as jest.Mock;
const projectIntegrationFindFirst = prisma.projectIntegration.findFirst as jest.Mock;
const mockedDecrypt = decryptPII as jest.Mock;

const SECRET = 'slack-signing-secret';
const encrypt = (value: string) => `enc:${Buffer.from(value).toString('hex')}`;
const decrypt = (value: any) =>
    typeof value === 'string' && value.startsWith('enc:')
        ? Buffer.from(value.slice(4), 'hex').toString('utf8')
        : value;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.sendStatus = jest.fn().mockReturnValue(res);
    return res;
};

const sign = (timestamp: string, body: string, secret: string = SECRET) =>
    `v0=${crypto.createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex')}`;

const slackRequest = (
    payload: any,
    opts: { timestamp?: string; signature?: string; secret?: string; rawBody?: string } = {}
) => {
    const bodyText = opts.rawBody ?? JSON.stringify(payload);
    const timestamp = opts.timestamp ?? String(Math.floor(Date.now() / 1000));
    return {
        headers: {
            'x-slack-signature': opts.signature ?? sign(timestamp, bodyText, opts.secret ?? SECRET),
            'x-slack-request-timestamp': timestamp,
        },
        body: payload,
        rawBody: Buffer.from(bodyText),
    } as any;
};

const ORIGINAL_SIGNING_SECRET = process.env.SLACK_SIGNING_SECRET;

beforeEach(() => {
    process.env.SLACK_SIGNING_SECRET = SECRET;
    // resetMocks: true wipes factory implementations; re-register them here.
    mockedDecrypt.mockImplementation(decrypt);
    mockedAxiosPost.mockResolvedValue({ data: { ok: true } });
});

afterEach(() => {
    if (ORIGINAL_SIGNING_SECRET === undefined) delete process.env.SLACK_SIGNING_SECRET;
    else process.env.SLACK_SIGNING_SECRET = ORIGINAL_SIGNING_SECRET;
});

describe('POST /api/integrations/slack/webhook signature verification', () => {
    it('valid signature: url_verification challenge return hota hai', async () => {
        const payload = { type: 'url_verification', challenge: 'challenge-abc', team_id: 'T1' };
        const res = mockRes();

        await handleSlackWebhook(slackRequest(payload), res);

        expect(res.json).toHaveBeenCalledWith({ challenge: 'challenge-abc' });
        expect(res.status).not.toHaveBeenCalled();
    });

    it('invalid signature: 401 aur challenge kabhi return nahi', async () => {
        const payload = { type: 'url_verification', challenge: 'challenge-abc', team_id: 'T1' };
        const res = mockRes();

        await handleSlackWebhook(slackRequest(payload, { signature: 'v0=deadbeef' }), res);

        expect(res.status).toHaveBeenCalledWith(401);
        expect(res.json).toHaveBeenCalledWith({ error: 'invalid signature' });
        expect(res.json).not.toHaveBeenCalledWith({ challenge: 'challenge-abc' });
    });

    it('5 min se purana timestamp (valid signature ke saath bhi) replay guard se reject', async () => {
        const payload = { type: 'url_verification', challenge: 'challenge-abc', team_id: 'T1' };
        const staleTimestamp = String(Math.floor(Date.now() / 1000) - 301);
        const res = mockRes();

        await handleSlackWebhook(slackRequest(payload, { timestamp: staleTimestamp }), res);

        expect(res.status).toHaveBeenCalledWith(401);
        expect(res.json).toHaveBeenCalledWith({ error: 'invalid signature' });
    });

    it('signing secret available na ho to fail-closed 401', async () => {
        delete process.env.SLACK_SIGNING_SECRET;
        companyFindFirst.mockResolvedValue(null);
        const payload = { type: 'url_verification', challenge: 'challenge-abc', team_id: 'T1' };
        const res = mockRes();

        await handleSlackWebhook(slackRequest(payload), res);

        expect(res.status).toHaveBeenCalledWith(401);
        expect(res.json).toHaveBeenCalledWith({ error: 'invalid signature' });
    });

    it('env secret na ho to company ssoConfig.slack.signingSecret (encrypted) se verify', async () => {
        delete process.env.SLACK_SIGNING_SECRET;
        companyFindFirst.mockResolvedValue({
            ssoConfig: { slack: { signingSecret: encrypt(SECRET) } },
        });
        const payload = { type: 'url_verification', challenge: 'challenge-company', team_id: 'T-COMPANY' };
        const res = mockRes();

        await handleSlackWebhook(slackRequest(payload), res);

        expect(companyFindFirst).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { integrationsConfig: { path: ['slack', 'teamId'], equals: 'T-COMPANY' } },
            })
        );
        expect(res.json).toHaveBeenCalledWith({ challenge: 'challenge-company' });
    });

    it('raw body missing ho to fail-closed 401 (parsed body par HMAC nahi)', async () => {
        const payload = { type: 'url_verification', challenge: 'challenge-abc', team_id: 'T1' };
        const req = slackRequest(payload);
        delete (req as any).rawBody;
        const res = mockRes();

        await handleSlackWebhook(req, res);

        expect(res.status).toHaveBeenCalledWith(401);
    });
});

describe('SlackService.postMessage token priority', () => {
    it('company bot token (decrypt) prefer karta hai project integration token par', async () => {
        projectIntegrationFindFirst.mockResolvedValue({
            accessToken: 'xoxb-project-legacy',
            project: { companyId: 'company-1' },
        });
        companyFindUnique.mockResolvedValue({
            integrationsConfig: { slack: { accessToken: encrypt('xoxb-company-bot') } },
        });

        await SlackService.postMessage('C1', 'hi', 'TS1');

        expect(companyFindUnique).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: 'company-1' } })
        );
        expect(mockedAxiosPost).toHaveBeenCalledWith(
            'https://slack.com/api/chat.postMessage',
            { channel: 'C1', text: 'hi', thread_ts: 'TS1' },
            expect.objectContaining({
                headers: expect.objectContaining({ Authorization: 'Bearer xoxb-company-bot' }),
            })
        );
    });

    it('company bot token na ho to ProjectIntegration.accessToken fallback', async () => {
        projectIntegrationFindFirst.mockResolvedValue({
            accessToken: 'xoxb-project-legacy',
            project: { companyId: 'company-1' },
        });
        companyFindUnique.mockResolvedValue({ integrationsConfig: { microsoft: { accessToken: 'ms' } } });

        await SlackService.postMessage('C1', 'hi');

        expect(mockedAxiosPost).toHaveBeenCalledWith(
            'https://slack.com/api/chat.postMessage',
            { channel: 'C1', text: 'hi', thread_ts: undefined },
            expect.objectContaining({
                headers: expect.objectContaining({ Authorization: 'Bearer xoxb-project-legacy' }),
            })
        );
    });
});
