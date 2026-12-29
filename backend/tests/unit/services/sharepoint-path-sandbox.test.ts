import prisma from '@/prisma/client';
import { getMicrosoftGraphToken, getSharePointGraphToken } from '@/services/graph-token.service';
import { graphGet } from '@/services/graph.client';
import {
    assertItemInsideProjectRoot,
    encodeSharingUrlToGraphPath,
    listProjectSharePointItems,
    normalizeSharePointPath,
} from '@/services/sharepoint.service';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        project: { findFirst: jest.fn() },
        projectSharePointConfig: { findUnique: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn() },
        projectSharePointItem: { findMany: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn() },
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

const mockedGraphGet = graphGet as jest.Mock;
const projectFindFirst = prisma.project.findFirst as jest.Mock;
const spConfigFindUnique = (prisma as any).projectSharePointConfig.findUnique as jest.Mock;

describe('SharePoint Path Sandbox & Config Guard', () => {
    it('normalizes valid paths and rejects traversal/empty/null-byte paths', () => {
        expect(normalizeSharePointPath('/Clients/ITLabSpeed/')).toBe('Clients/ITLabSpeed');
        expect(() => normalizeSharePointPath('')).toThrow();
        expect(() => normalizeSharePointPath('../Secrets')).toThrow();
        expect(() => normalizeSharePointPath('Clients/../../Other')).toThrow();
        expect(() => normalizeSharePointPath('Clients/foo\0bar')).toThrow();
        expect(() => normalizeSharePointPath('Clients\\Other')).toThrow();
    });

    it('encodes SharePoint sharing URLs into Graph /shares/u!... format without unpadded +/=', () => {
        const url = 'https://contoso.sharepoint.com/:f:/s/Eng/EqTestFolder';
        const graphPath = encodeSharingUrlToGraphPath(url);
        expect(graphPath.startsWith('/shares/u!')).toBe(true);
        expect(graphPath.endsWith('/driveItem')).toBe(true);
        const tokenPart = graphPath.slice('/shares/u!'.length, -'/driveItem'.length);
        expect(tokenPart).not.toMatch(/[+/=]/);
    });

    it('allows rootItemId and descendants under rootFolderPath', () => {
        const config = {
            driveId: 'drv-1',
            rootItemId: 'root-item',
            rootFolderPath: 'Clients/ITLabSpeed',
        };
        expect(
            assertItemInsideProjectRoot(
                { id: 'root-item', parentReference: { driveId: 'drv-1', path: '/drive/root:/Clients' } },
                config
            )
        ).toBe('');
        expect(
            assertItemInsideProjectRoot(
                {
                    id: 'child-1',
                    name: 'Specs.pdf',
                    parentReference: { driveId: 'drv-1', path: '/drive/root:/Clients/ITLabSpeed' },
                },
                config
            )
        ).toBe('Specs.pdf');
        expect(
            assertItemInsideProjectRoot(
                {
                    id: 'nested-1',
                    name: 'v1.png',
                    parentReference: { driveId: 'drv-1', path: '/drive/root:/Clients/ITLabSpeed/Designs' },
                },
                config
            )
        ).toBe('Designs/v1.png');
    });

    it('blocks sibling prefix bypasses (Clients/ITLabSpeed-2) and other drives', () => {
        const config = {
            driveId: 'drv-1',
            rootItemId: 'root-item',
            rootFolderPath: 'Clients/ITLabSpeed',
        };
        expect(() =>
            assertItemInsideProjectRoot(
                {
                    id: 'evil-1',
                    name: 'Secret.docx',
                    parentReference: { driveId: 'drv-1', path: '/drive/root:/Clients/ITLabSpeed-2' },
                },
                config
            )
        ).toThrow(/outside project folder/i);

        expect(() =>
            assertItemInsideProjectRoot(
                {
                    id: 'evil-2',
                    name: 'X.docx',
                    parentReference: { driveId: 'drv-OTHER', path: '/drive/root:/Clients/ITLabSpeed' },
                },
                config
            )
        ).toThrow(/outside project folder/i);
    });

    it('makes zero Graph calls when project has no SharePoint config (empty-by-default guard)', async () => {
        projectFindFirst.mockResolvedValue({ id: 'p1', companyId: 'c1', name: 'ITLabSpeed' });
        spConfigFindUnique.mockResolvedValue(null);

        const result = await listProjectSharePointItems('c1', 'p1', 'u1');
        expect(result).toEqual({ configured: false, items: [], breadcrumbs: [] });
        expect(getMicrosoftGraphToken).not.toHaveBeenCalled();
        expect(getSharePointGraphToken).not.toHaveBeenCalled();
        expect(mockedGraphGet).not.toHaveBeenCalled();
    });
});
