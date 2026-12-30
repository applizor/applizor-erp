import PizZip from 'pizzip';
import {
    PROJECT_STATUS_CATEGORIES,
    isClosedCategory,
    isCompletedCategory,
    isEditableTodoCategory,
    isValidStatusCategory,
} from '@/utils/project-status';
import {
    CREATABLE_FILE_TYPES,
    buildCreatableFileBuffer,
    normalizeCreatableFileName,
} from '@/services/sharepoint-file-template.service';

describe('workflow status categories & creatable file templates', () => {
    describe('project status categories lifecycle helpers', () => {
        it('supports full enterprise lifecycle categories', () => {
            expect(PROJECT_STATUS_CATEGORIES).toEqual([
                'backlog',
                'todo',
                'in_progress',
                'blocked',
                'review',
                'done',
                'cancelled',
            ]);
            for (const cat of PROJECT_STATUS_CATEGORIES) {
                expect(isValidStatusCategory(cat)).toBe(true);
            }
            expect(isValidStatusCategory('invalid_bucket')).toBe(false);
        });

        it('distinguishes completed done from closed cancelled and editable todo/backlog', () => {
            expect(isCompletedCategory('done')).toBe(true);
            expect(isCompletedCategory('cancelled')).toBe(false);

            expect(isClosedCategory('done')).toBe(true);
            expect(isClosedCategory('cancelled')).toBe(true);
            expect(isClosedCategory('blocked')).toBe(false);
            expect(isClosedCategory('in_progress')).toBe(false);

            expect(isEditableTodoCategory('todo')).toBe(true);
            expect(isEditableTodoCategory('backlog')).toBe(true);
            expect(isEditableTodoCategory('blocked')).toBe(false);
            expect(isEditableTodoCategory('review')).toBe(false);
        });
    });

    describe('sharepoint/onedrive creatable file templates', () => {
        it('normalizes extensions cleanly and blocks path traversal / disallowed types', () => {
            expect(normalizeCreatableFileName('Project Brief', 'docx')).toEqual({
                fileName: 'Project Brief.docx',
                baseName: 'Project Brief',
                extension: 'docx',
            });
            expect(normalizeCreatableFileName('sprint-plan.md', 'md')).toEqual({
                fileName: 'sprint-plan.md',
                baseName: 'sprint-plan',
                extension: 'md',
            });

            expect(() => normalizeCreatableFileName('../secret', 'txt')).toThrow('Invalid characters in file name');
            expect(() => normalizeCreatableFileName('dir/file', 'txt')).toThrow('Invalid characters in file name');
            expect(() => normalizeCreatableFileName('payload', 'exe')).toThrow('Unsupported file type');
        });

        it('builds valid OOXML Word (.docx) package with heading and body', async () => {
            const out = await buildCreatableFileBuffer('Architecture Spec', 'docx', 'Line one\nLine two');
            expect(out.fileName).toBe('Architecture Spec.docx');
            expect(out.mimeType).toContain('wordprocessingml.document');
            const zip = new PizZip(out.buffer);
            const docXml = zip.file('word/document.xml')?.asText() || '';
            expect(docXml).toContain('Architecture Spec');
            expect(docXml).toContain('Line one');
            expect(docXml).toContain('Line two');
        });

        it('builds valid OOXML Excel (.xlsx) workbook with escaped cell values', async () => {
            const out = await buildCreatableFileBuffer('QA Matrix', 'xlsx', 'Item,Status\nLogin & Signup,Passed');
            expect(out.fileName).toBe('QA Matrix.xlsx');
            expect(out.mimeType).toContain('spreadsheetml.sheet');
            const zip = new PizZip(out.buffer);
            expect(zip.file('xl/workbook.xml')).toBeTruthy();
            expect(zip.file('xl/styles.xml')).toBeTruthy();
            const sheetXml = zip.file('xl/worksheets/sheet1.xml')?.asText() || '';
            expect(sheetXml).toContain('Login &amp; Signup');
            expect(sheetXml).toContain('Passed');
        });

        it('builds valid OOXML PowerPoint (.pptx) 16:9 deck with title & notes', async () => {
            const out = await buildCreatableFileBuffer('Sprint Demo', 'pptx', 'Key updates & <demo>');
            expect(out.fileName).toBe('Sprint Demo.pptx');
            expect(out.mimeType).toContain('presentationml.presentation');
            const zip = new PizZip(out.buffer);
            expect(zip.file('ppt/presentation.xml')).toBeTruthy();
            const slideXml = zip.file('ppt/slides/slide1.xml')?.asText() || '';
            expect(slideXml).toContain('Sprint Demo');
            expect(slideXml).toContain('Key updates &amp; &lt;demo&gt;');
        });

        it('builds text formats cleanly and validates JSON', async () => {
            expect(CREATABLE_FILE_TYPES).toContain('md');
            const md = await buildCreatableFileBuffer('README', 'md');
            expect(md.buffer.toString('utf8')).toBe('# README\n\n');

            const json = await buildCreatableFileBuffer('config', 'json', '{"ok":true}');
            expect(json.buffer.toString('utf8')).toBe('{"ok":true}');

            await expect(buildCreatableFileBuffer('broken', 'json', '{invalid')).rejects.toThrow('Invalid JSON content');
        });
    });
});
