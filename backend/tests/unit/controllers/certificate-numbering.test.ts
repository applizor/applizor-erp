import prisma from '@/prisma/client';
import { generateCertificateNo } from '@/controllers/certificate.controller';

// Batch R1 item 1: certificate numbering race.
// Sequence row atomic upsert increment se claim hoti hai (InvoiceSequence pattern),
// isliye concurrent callers bhi duplicate number nahi paate.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        certificate: { findFirst: jest.fn() },
        certificateSequence: { upsert: jest.fn(), update: jest.fn() },
    },
}));

const mockPrisma = prisma as any;
const year = new Date().getFullYear();
const prefix = `CERT-${year}-`;

beforeEach(() => {
    (mockPrisma.certificate.findFirst as jest.Mock).mockResolvedValue(null);
    (mockPrisma.certificateSequence.update as jest.Mock).mockResolvedValue({});
});

describe('certificate numbering (atomic sequence)', () => {
    it('sequence increment se consecutive calls unique numbers deti hain', async () => {
        let seq = 0;
        (mockPrisma.certificateSequence.upsert as jest.Mock).mockImplementation(async () => ({ lastSeq: ++seq }));

        const n1 = await generateCertificateNo('comp-1');
        const n2 = await generateCertificateNo('comp-1');

        expect(n1).toBe(`${prefix}0001`);
        expect(n2).toBe(`${prefix}0002`);
        expect(mockPrisma.certificateSequence.upsert).toHaveBeenCalledWith({
            where: { companyId_year: { companyId: 'comp-1', year } },
            update: { lastSeq: { increment: 1 } },
            create: { companyId: 'comp-1', year, lastSeq: 1 },
        });
    });

    it('concurrent calls me duplicate number nahi aata', async () => {
        let seq = 0;
        (mockPrisma.certificateSequence.upsert as jest.Mock).mockImplementation(async () => {
            // DB row lock ko simulate: read-modify-write ek hi microtask me.
            const claimed = ++seq;
            await Promise.resolve();
            return { lastSeq: claimed };
        });

        const numbers = await Promise.all(
            Array.from({ length: 5 }, () => generateCertificateNo('comp-1')),
        );

        expect(new Set(numbers).size).toBe(5);
    });

    it('self-heal: DB me pehle se higher number ho to uske baad se generate hota hai', async () => {
        (mockPrisma.certificateSequence.upsert as jest.Mock).mockResolvedValue({ lastSeq: 3 });
        (mockPrisma.certificate.findFirst as jest.Mock)
            .mockResolvedValueOnce({ certificateNo: `${prefix}0042` })
            .mockResolvedValue(null);

        const next = await generateCertificateNo('comp-1');

        expect(next).toBe(`${prefix}0043`);
        expect(mockPrisma.certificateSequence.update).toHaveBeenCalledWith({
            where: { companyId_year: { companyId: 'comp-1', year } },
            data: { lastSeq: 43 },
        });
    });

    it('already existing number skip hota hai (rolled-back retry gap)', async () => {
        (mockPrisma.certificateSequence.upsert as jest.Mock).mockResolvedValue({ lastSeq: 1 });
        (mockPrisma.certificate.findFirst as jest.Mock).mockImplementation(async ({ where }: any) => {
            if (typeof where?.certificateNo === 'object' && where.certificateNo?.startsWith) return null; // self-heal
            if (where?.certificateNo === `${prefix}0001`) return { id: 'existing' };
            return null;
        });

        const next = await generateCertificateNo('comp-1');

        expect(next).toBe(`${prefix}0002`);
        expect(mockPrisma.certificateSequence.update).toHaveBeenCalledWith({
            where: { companyId_year: { companyId: 'comp-1', year } },
            data: { lastSeq: 2 },
        });
    });
});
