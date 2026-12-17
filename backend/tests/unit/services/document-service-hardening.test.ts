import createReport from 'docx-templates';
import axios from 'axios';
import { Document as DocxDocument, Packer, Paragraph, TextRun } from 'docx';
import { DocumentGenerationService } from '@/services/document.service';

jest.mock('docx-templates', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));

const createReportMock = createReport as unknown as jest.Mock;

const runJsFromLastCall = (): ((o: any) => any) => createReportMock.mock.calls[0][0].runJs;

const buildDocx = async (text: string): Promise<Buffer> => {
    const doc = new DocxDocument({
        sections: [{ children: [new Paragraph({ children: [new TextRun(text)] })] }],
    });
    return Packer.toBuffer(doc);
};

// PM-5c item 3: DOCX template JS execution band.
describe('DocumentGenerationService DOCX hardening', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        createReportMock.mockResolvedValue(Buffer.from('docx-out'));
    });

    it('createReport ko custom runJs ke saath call karta hai', async () => {
        await DocumentGenerationService.generateDocx(Buffer.from('tpl'), {});

        expect(createReportMock).toHaveBeenCalledWith(
            expect.objectContaining({ cmdDelimiter: ['{{', '}}'], runJs: expect.any(Function) }),
        );
    });

    it('plain data path resolve hota hai (normal interpolation chalti hai)', async () => {
        await DocumentGenerationService.generateDocx(Buffer.from('tpl'), {});
        const runJs = runJsFromLastCall();

        const result = runJs({ sandbox: { __code__: 'employee.name', employee: { name: 'Ram' } }, ctx: {} });

        expect(result.result).toBe('Ram');
    });

    it('arbitrary JS command execute nahi hota (safe error)', async () => {
        await DocumentGenerationService.generateDocx(Buffer.from('tpl'), {});
        const runJs = runJsFromLastCall();

        expect(() => runJs({ sandbox: { __code__: "process.mainModule.require('child_process')" }, ctx: {} })).toThrow();
        expect(() => runJs({ sandbox: { __code__: 'require("fs")' }, ctx: {} })).toThrow();
        expect(() => runJs({ sandbox: { __code__: '1 + 1' }, ctx: {} })).toThrow();
        expect(() => runJs({ sandbox: { __code__: '(()=>{})()' }, ctx: {} })).toThrow();
    });

    it('__proto__/constructor chain block hoti hai', async () => {
        await DocumentGenerationService.generateDocx(Buffer.from('tpl'), {});
        const runJs = runJsFromLastCall();

        expect(() => runJs({ sandbox: { __code__: '__proto__.constructor' }, ctx: {} })).toThrow();
        expect(() => runJs({ sandbox: { __code__: 'employee.constructor', employee: {} }, ctx: {} })).toThrow();
    });

    it('crafted real DOCX template ka JS command execute nahi hota', async () => {
        await DocumentGenerationService.generateDocx(Buffer.from('tpl'), {});
        const runJs = runJsFromLastCall();
        const realCreateReport = jest.requireActual('docx-templates').default;

        const template = await buildDocx('{{ 1 + 1 }}');

        await expect(
            realCreateReport({ template, data: {}, cmdDelimiter: ['{{', '}}'], runJs }),
        ).rejects.toThrow();
    });

    it('LibreOffice conversion axios par 30000ms timeout lagta hai', async () => {
        (axios.post as jest.Mock).mockResolvedValue({ data: Buffer.from('pdf') });

        await DocumentGenerationService.convertToPdf(Buffer.from('docx'));

        expect(axios.post).toHaveBeenCalledWith(
            expect.stringContaining('/forms/libreoffice/convert'),
            expect.anything(),
            expect.objectContaining({ timeout: 30000 }),
        );
    });
});
