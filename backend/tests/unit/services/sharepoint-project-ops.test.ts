import axios from 'axios';
import prisma from '@/prisma/client';
import { getSharePointGraphToken } from '@/services/graph-token.service';
import { graphGet, graphGetBinary, graphPost, graphPut } from '@/services/graph.client';
import {
    classifyPreviewKind,
    deleteProjectSharePointItem,
    extractGraphRelativePath,
    getProjectSharePointItemPreview,
    streamProjectSharePointItemPdf,
    syncProjectSharePointDelta,
    uploadProjectSharePointFile,
} from '@/services/sharepoint.service';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        project: { findFirst: jest.fn() },
        projectSharePointConfig: { findUnique: jest.fn(), update: jest.fn() },
        projectSharePointItem: { upsert: jest.fn(), deleteMany: jest.fn(), findMany: jest.fn() },
    },
}));
jest.mock('@/services/graph-token.service', () => ({
    getMicrosoftGraphToken: jest.fn(),
    getSharePointGraphToken: jest.fn(),
}));
jest.mock('@/services/graph.client', () => ({
    GRAPH_API_BASE: 'https://graph.microsoft.com/v1.0',
    graphGet: jest.fn(),
    graphPost: jest.fn(),
    graphPut: jest.fn(),
    graphDelete: jest.fn(),
    graphGetBinary: jest.fn(),
}));
jest.mock('axios');

const mockedAxios = axios as jest.Mocked<typeof axios>;
const mockedGet = graphGet as jest.Mock;
const mockedPost = graphPost as jest.Mock;
const mockedPut = graphPut as jest.Mock;
const mockedGetBinary = graphGetBinary as jest.Mock;
const mockedSpToken = getSharePointGraphToken as jest.Mock;
const spConfigFindUnique = (prisma as any).projectSharePointConfig.findUnique as jest.Mock;
const spConfigUpdate = (prisma as any).projectSharePointConfig.update as jest.Mock;
const spItemUpsert = (prisma as any).projectSharePointItem.upsert as jest.Mock;
const projectFindFirst = prisma.project.findFirst as jest.Mock;

describe('SharePoint Project Ops, Delta Sync & Word/PPT/Excel Preview', () => {
    beforeEach(() => {
        mockedSpToken.mockResolvedValue('sp-token');
        projectFindFirst.mockResolvedValue({ id: 'p1', companyId: 'c1' });
        spConfigFindUnique.mockResolvedValue({
            id: 'cfg1',
            companyId: 'c1',
            projectId: 'p1',
            driveId: 'drv1',
            rootItemId: 'root1',
            rootFolderPath: 'Clients/ITLabSpeed',
            accessMode: 'company',
            deltaLink: null,
        });
    });

    it('rejects malicious non-Graph delta/next links (SSRF guard)', () => {
        expect(extractGraphRelativePath('https://graph.microsoft.com/v1.0/drives/d1/items/r1/delta?token=abc')).toBe(
            '/drives/d1/items/r1/delta?token=abc'
        );
        expect(() => extractGraphRelativePath('https://evil.example.com/v1.0/steal')).toThrow(/invalid microsoft graph link/i);
        expect(() => extractGraphRelativePath('http://169.254.169.254/latest/meta-data')).toThrow(/invalid microsoft graph link/i);
    });

    it('uses createUploadSession for files larger than 4 MB and chunks PUTs', async () => {
        const fiveMb = Buffer.alloc(5 * 1024 * 1024, 65);
        mockedGet.mockResolvedValue({ id: 'root1', parentReference: { driveId: 'drv1', path: '/drive/root:/Clients' } });
        mockedPost.mockResolvedValue({ uploadUrl: 'https://sn3302.up.1drv.com/upload-session-xyz' });
        (mockedAxios.put as jest.Mock).mockResolvedValue({ data: { id: 'new-item-5mb', name: 'large.pdf' } });

        const uploaded = await uploadProjectSharePointFile('c1', 'p1', 'u1', undefined, {
            buffer: fiveMb,
            originalname: 'large.pdf',
            mimetype: 'application/pdf',
            size: fiveMb.length,
        });

        expect(mockedPut).not.toHaveBeenCalled();
        expect(mockedPost).toHaveBeenCalledWith(
            '/drives/drv1/items/root1:/large.pdf:/createUploadSession',
            'sp-token',
            expect.any(Object)
        );
        expect(mockedAxios.put).toHaveBeenCalled();
        expect(uploaded.id).toBe('new-item-5mb');
    });

    it('forbids deleting the configured project root folder itself', async () => {
        await expect(deleteProjectSharePointItem('c1', 'p1', 'u1', 'root1')).rejects.toThrow(/root folder/i);
    });

    it('runs delta sync keeping clientVisible strictly false and stores sanitized deltaLink', async () => {
        mockedGet.mockResolvedValue({
            value: [
                {
                    id: 'file-1',
                    name: 'Spec.docx',
                    size: 1024,
                    file: { mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
                    parentReference: { driveId: 'drv1', id: 'root1', path: '/drive/root:/Clients/ITLabSpeed' },
                    webUrl: 'https://contoso.sharepoint.com/spec',
                    lastModifiedDateTime: '2026-12-29T10:00:00Z',
                },
            ],
            '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/drives/drv1/items/root1/delta?token=next123',
        });

        const res = await syncProjectSharePointDelta('c1', 'p1', 'u1');
        expect(res.synced).toBe(1);
        expect(spItemUpsert).toHaveBeenCalledWith(
            expect.objectContaining({
                create: expect.objectContaining({ clientVisible: false, size: BigInt(1024) }),
            })
        );
        expect(spConfigUpdate).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ deltaLink: '/drives/drv1/items/root1/delta?token=next123' }),
            })
        );
    });

    it('handles multi-GB SharePoint folder/file sizes (> INT4 max 2.14 GB) via BigInt during delta sync', async () => {
        const bigFolderBytes = 11742196210; // > 2^31 - 1 (previously crashed Postgres INT4)
        mockedGet.mockResolvedValue({
            value: [
                {
                    id: 'big-folder-1',
                    name: '03_Development_&_Builds',
                    size: bigFolderBytes,
                    folder: { childCount: 42 },
                    parentReference: { driveId: 'drv1', id: 'root1', path: '/drive/root:/Clients/ITLabSpeed' },
                    lastModifiedDateTime: '2026-12-30T10:30:00Z',
                },
            ],
        });

        const res = await syncProjectSharePointDelta('c1', 'p1', 'u1');
        expect(res.synced).toBe(1);
        expect(spItemUpsert).toHaveBeenCalledWith(
            expect.objectContaining({
                create: expect.objectContaining({ size: BigInt(bigFolderBytes) }),
                update: expect.objectContaining({ size: BigInt(bigFolderBytes) }),
            })
        );
    });

    it('classifies Word, PowerPoint, Excel, PDF, Images and Text correctly and blocks PDF conversion on non-Office binaries', async () => {
        expect(classifyPreviewKind('Contract.docx')).toBe('office');
        expect(classifyPreviewKind('Deck.pptx')).toBe('office');
        expect(classifyPreviewKind('Sheet.xlsx')).toBe('office');
        expect(classifyPreviewKind('Report.pdf')).toBe('pdf');
        expect(classifyPreviewKind('Mockup.png')).toBe('image');
        expect(classifyPreviewKind('Notes.md')).toBe('text');
        expect(classifyPreviewKind('Archive.zip')).toBe('download');

        mockedGet.mockResolvedValueOnce({
            id: 'ppt-1',
            name: 'Pitch.pptx',
            parentReference: { driveId: 'drv1', path: '/drive/root:/Clients/ITLabSpeed' },
            file: { mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
            webUrl: 'https://contoso.sharepoint.com/pitch.pptx',
        });
        mockedPost.mockResolvedValueOnce({ getUrl: 'https://contoso.sharepoint.com/embed/pitch' });

        const preview = await getProjectSharePointItemPreview('c1', 'p1', 'u1', 'ppt-1');
        expect(preview).toMatchObject({
            previewKind: 'office',
            supportsPdfConversion: true,
            embedUrl: 'https://contoso.sharepoint.com/embed/pitch',
            extension: 'pptx',
        });

        mockedGet.mockResolvedValueOnce({
            id: 'zip-1',
            name: 'bundle.zip',
            parentReference: { driveId: 'drv1', path: '/drive/root:/Clients/ITLabSpeed' },
        });
        await expect(streamProjectSharePointItemPdf('c1', 'p1', 'u1', 'zip-1')).rejects.toThrow(/pdf preview/i);

        mockedGet.mockResolvedValueOnce({
            id: 'docx-1',
            name: 'Proposal.docx',
            parentReference: { driveId: 'drv1', path: '/drive/root:/Clients/ITLabSpeed' },
        });
        mockedGetBinary.mockResolvedValueOnce('fake-stream');
        const pdfRes = await streamProjectSharePointItemPdf('c1', 'p1', 'u1', 'docx-1');
        expect(mockedGetBinary).toHaveBeenCalledWith('/drives/drv1/items/docx-1/content?format=pdf', 'sp-token', 'stream');
        expect(pdfRes.name).toBe('Proposal.pdf');
    });

    it('blocks preview/pdf conversion for items outside project folder scope (403)', async () => {
        mockedGet.mockResolvedValue({
            id: 'outsider-1',
            name: 'Other.docx',
            parentReference: { driveId: 'drv1', path: '/drive/root:/Clients/OtherProject' },
        });
        await expect(getProjectSharePointItemPreview('c1', 'p1', 'u1', 'outsider-1')).rejects.toThrow(/outside project folder/i);
    });
});
