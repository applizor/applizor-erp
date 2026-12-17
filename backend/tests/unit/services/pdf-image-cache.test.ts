import { PDFService } from '@/services/pdf.service';
import { StorageService } from '@/services/storage.service';

// Perf audit #8: letterhead/logo har PDF par refetch hote hain. Chhota LRU
// (content path → base64, max 100) repeated reads ko rokta hai.

jest.mock('@/services/storage.service', () => ({
    StorageService: { getFileBuffer: jest.fn(), extractKey: jest.fn() },
}));

const getFileBuffer = StorageService.getFileBuffer as unknown as jest.Mock;

beforeEach(() => {
    getFileBuffer.mockImplementation(async () => Buffer.from('image-bytes'));
});

describe('PDFService.getImageBase64 LRU cache', () => {
    // NOTE: LRU test pehle chalta hai taaki module-level cache empty ho
    // (jest har file ko fresh module registry deta hai).
    it('LRU: max 100 entries, sabse purani evict hoti hai', async () => {
        for (let i = 0; i < 100; i++) {
            await PDFService.getImageBase64(`lru-${i}.png`);
        }
        expect(getFileBuffer).toHaveBeenCalledTimes(100);

        // lru-0 ko touch karo → recent ban jata hai
        await PDFService.getImageBase64('lru-0.png');
        expect(getFileBuffer).toHaveBeenCalledTimes(100);

        // 101st entry → oldest (lru-1) evict
        await PDFService.getImageBase64('lru-100.png');
        expect(getFileBuffer).toHaveBeenCalledTimes(101);

        // lru-0 abhi bhi cached
        await PDFService.getImageBase64('lru-0.png');
        expect(getFileBuffer).toHaveBeenCalledTimes(101);

        // lru-1 evict ho chuka → refetch
        await PDFService.getImageBase64('lru-1.png');
        expect(getFileBuffer).toHaveBeenCalledTimes(102);
    });

    it('same path dobara: storage se refetch nahi', async () => {
        const first = await PDFService.getImageBase64('logo-cache-a.png');
        const second = await PDFService.getImageBase64('logo-cache-a.png');

        expect(second).toBe(first);
        expect(first).toContain('data:image/png;base64,');
        expect(getFileBuffer.mock.calls.filter(([p]) => p === 'logo-cache-a.png')).toHaveLength(1);
    });

    it('alag path: alag fetch', async () => {
        await PDFService.getImageBase64('logo-cache-b.png');
        await PDFService.getImageBase64('logo-cache-c.png');

        expect(getFileBuffer.mock.calls.filter(([p]) => p === 'logo-cache-b.png')).toHaveLength(1);
        expect(getFileBuffer.mock.calls.filter(([p]) => p === 'logo-cache-c.png')).toHaveLength(1);
    });

    it('data: URI pehle se base64 hai to fetch nahi', async () => {
        const out = await PDFService.getImageBase64('data:image/png;base64,AAAA');

        expect(out).toBe('data:image/png;base64,AAAA');
        expect(getFileBuffer).not.toHaveBeenCalled();
    });
});
