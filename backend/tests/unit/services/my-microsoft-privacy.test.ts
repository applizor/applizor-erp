import prisma from '@/prisma/client';
import { resolveUserGraphContext } from '@/services/graph-token.service';
import { graphGet, graphGetBinary, graphPost } from '@/services/graph.client';
import {
    getMyOneDriveItemPreview,
    getMyOutlookEvents,
    getMyOutlookMessages,
    getMyTeamsOverview,
    listMyOneDriveAndProjectFolders,
    sendMyOutlookEmail,
    streamMyOneDriveItemPdf,
} from '@/services/my-microsoft.service';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        userMicrosoftConnection: { findUnique: jest.fn() },
        employee: { findFirst: jest.fn() },
        projectMember: { findMany: jest.fn() },
        task: { findMany: jest.fn() },
    },
}));
jest.mock('@/services/graph-token.service', () => ({
    resolveUserGraphContext: jest.fn(),
    getMicrosoftGraphToken: jest.fn(),
    getSharePointGraphToken: jest.fn(),
}));
jest.mock('@/services/graph.client', () => ({
    GRAPH_API_BASE: 'https://graph.microsoft.com/v1.0',
    graphGet: jest.fn(),
    graphPost: jest.fn(),
    graphPatch: jest.fn(),
    graphPut: jest.fn(),
    graphDelete: jest.fn(),
    graphGetBinary: jest.fn(),
}));

const mockedGet = graphGet as jest.Mock;
const mockedPost = graphPost as jest.Mock;
const mockedGetBinary = graphGetBinary as jest.Mock;
const mockedResolveCtx = resolveUserGraphContext as jest.Mock;
const connFindUnique = (prisma as any).userMicrosoftConnection.findUnique as jest.Mock;
const empFindFirst = prisma.employee.findFirst as jest.Mock;

describe('My Microsoft Privacy, OneDrive Path Lock & Office Preview', () => {
    beforeEach(() => {
        empFindFirst.mockResolvedValue(null);
    });

    it('blocks personal Outlook inbox read & send in app_only mode without calling Graph', async () => {
        mockedResolveCtx.mockResolvedValue({
            mode: 'app_only',
            accessToken: 'app-tok',
            userPrefix: '/users/emp%40applizor.com',
            microsoftEmail: 'emp@applizor.com',
        });

        const res = await getMyOutlookMessages({ id: 'u1', companyId: 'c1', email: 'emp@applizor.com' });
        expect(res).toEqual({ available: false, reason: 'personal_connect_required', messages: [] });
        await expect(
            sendMyOutlookEmail(
                { id: 'u1', companyId: 'c1', email: 'emp@applizor.com' },
                { to: 'a@b.com', subject: 'Hi', bodyHtml: '<p>Test</p>' }
            )
        ).rejects.toThrow(/connect/i);
        expect(mockedGet).not.toHaveBeenCalled();
        expect(mockedPost).not.toHaveBeenCalled();
    });

    it('withholds private 1:1 chats in app_only mode while returning joinedTeams', async () => {
        mockedResolveCtx.mockResolvedValue({
            mode: 'app_only',
            accessToken: 'app-tok',
            userPrefix: '/users/emp%40applizor.com',
            microsoftEmail: 'emp@applizor.com',
        });
        mockedGet.mockResolvedValueOnce({ value: [{ id: 't1', displayName: 'Engineering' }] });
        mockedGet.mockResolvedValueOnce({ value: [{ id: 'ch1', displayName: 'General' }] });

        const res = await getMyTeamsOverview({ id: 'u1', companyId: 'c1', email: 'emp@applizor.com' });
        expect(res.canReadChats).toBe(false);
        expect(res.chats).toEqual([]);
        expect(res.teams).toHaveLength(1);
        expect(mockedGet).not.toHaveBeenCalledWith(expect.stringContaining('/chats'), expect.anything(), expect.anything());
    });

    it('allows delegated user to read own inbox via /me', async () => {
        mockedResolveCtx.mockResolvedValue({
            mode: 'delegated',
            accessToken: 'user-tok',
            userPrefix: '/me',
            microsoftEmail: 'emp@applizor.com',
        });
        mockedGet.mockResolvedValue({ value: [{ id: 'msg1', subject: 'Sprint' }] });

        const inbox = await getMyOutlookMessages({ id: 'u1', companyId: 'c1', email: 'emp@applizor.com' });
        expect(inbox.available).toBe(true);
        expect(mockedGet).toHaveBeenCalledWith('/me/messages', 'user-tok', expect.any(Object));
    });

    it('queries /users/{jwtEmail}/calendarView for calendar in app_only mode', async () => {
        mockedResolveCtx.mockResolvedValue({
            mode: 'app_only',
            accessToken: 'app-tok',
            userPrefix: '/users/emp%40applizor.com',
            microsoftEmail: 'emp@applizor.com',
        });
        mockedGet.mockResolvedValue({ value: [] });

        await getMyOutlookEvents(
            { id: 'u1', companyId: 'c1', email: 'emp@applizor.com' },
            '2026-12-28T00:00:00Z',
            '2027-01-04T00:00:00Z'
        );
        expect(mockedGet).toHaveBeenCalledWith(
            '/users/emp%40applizor.com/calendarView',
            'app-tok',
            expect.any(Object)
        );
    });

    it('rejects escaping personalFolderPath with outside folderId in OneDrive', async () => {
        mockedResolveCtx.mockResolvedValue({
            mode: 'delegated',
            accessToken: 'user-tok',
            userPrefix: '/me',
            microsoftEmail: 'emp@applizor.com',
        });
        connFindUnique.mockResolvedValue({ personalFolderPath: 'WorkDocs' });
        mockedGet.mockResolvedValue({
            id: 'other-folder',
            name: 'Private',
            parentReference: { path: '/drive/root:/PrivateVault' },
        });

        await expect(
            listMyOneDriveAndProjectFolders(
                { id: 'u1', companyId: 'c1', email: 'emp@applizor.com' },
                'other-folder'
            )
        ).rejects.toThrow(/outside personal folder/i);
    });

    it('previews and converts Word/PPT from user OneDrive when inside allowed path', async () => {
        mockedResolveCtx.mockResolvedValue({
            mode: 'delegated',
            accessToken: 'user-tok',
            userPrefix: '/me',
            microsoftEmail: 'emp@applizor.com',
        });
        connFindUnique.mockResolvedValue({ personalFolderPath: 'WorkDocs' });
        mockedGet.mockResolvedValueOnce({
            id: 'my-doc-1',
            name: 'Deck.pptx',
            parentReference: { path: '/drive/root:/WorkDocs' },
            file: { mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
            webUrl: 'https://onedrive.live.com/deck',
        });
        mockedPost.mockResolvedValueOnce({ getUrl: 'https://onedrive.live.com/embed/deck' });

        const meta = await getMyOneDriveItemPreview(
            { id: 'u1', companyId: 'c1', email: 'emp@applizor.com' },
            'my-doc-1'
        );
        expect(meta.previewKind).toBe('office');
        expect(meta.supportsPdfConversion).toBe(true);

        mockedGet.mockResolvedValueOnce({
            id: 'my-doc-1',
            name: 'Deck.pptx',
            parentReference: { path: '/drive/root:/WorkDocs' },
        });
        mockedGetBinary.mockResolvedValueOnce('pdf-stream');
        const pdfRes = await streamMyOneDriveItemPdf(
            { id: 'u1', companyId: 'c1', email: 'emp@applizor.com' },
            'my-doc-1'
        );
        expect(mockedGetBinary).toHaveBeenCalledWith(
            '/me/drive/items/my-doc-1/content?format=pdf',
            'user-tok',
            'stream'
        );
        expect(pdfRes.name).toBe('Deck.pdf');
    });
});
