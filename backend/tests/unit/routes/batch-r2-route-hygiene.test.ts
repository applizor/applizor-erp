import fs from 'fs';
import path from 'path';

// Batch R2: route registration hygiene + dead code removal (source-order based,
// jaise payroll-route-dedupe.test.ts me hai).

const srcDir = path.join(__dirname, '../../../src');
const read = (relative: string) => fs.readFileSync(path.join(srcDir, relative), 'utf8');

const collectFiles = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? collectFiles(full) : [full];
    });

describe('R2 item 1: payroll declarations route order', () => {
    it("GET /declarations/pending, GET /declarations/:employeeId se pehle register hai", () => {
        const source = read('routes/payroll.routes.ts');
        const pendingIndex = source.indexOf("router.get('/declarations/pending'");
        const employeeIndex = source.indexOf("router.get('/declarations/:employeeId'");

        expect(pendingIndex).toBeGreaterThanOrEqual(0);
        expect(employeeIndex).toBeGreaterThanOrEqual(0);
        // Express pehla match jeetta hai: pending pehle nahi to :employeeId use ho jayega.
        expect(pendingIndex).toBeLessThan(employeeIndex);
    });
});

describe('R2 item 2: document.engine dead code', () => {
    it('document.engine.ts exist nahi karta', () => {
        expect(fs.existsSync(path.join(srcDir, 'services/document.engine.ts'))).toBe(false);
    });

    it('koi src/test file document.engine ko import nahi karti', () => {
        const testsDir = path.join(__dirname, '../..');
        const files = [...collectFiles(srcDir), ...collectFiles(testsDir)];
        const importPattern = /(?:from\s+|require\()\s*['"][^'"]*document\.engine['"]/;
        const offenders = files.filter((file) => importPattern.test(fs.readFileSync(file, 'utf8')));

        expect(offenders).toEqual([]);
    });
});

describe('R2 item 3: employee-document upload limits', () => {
    it("employee-document.routes documentUpload (10MB, 1 file) use karta hai", () => {
        const source = read('routes/employee-document.routes.ts');

        expect(source).toContain("from '../middleware/upload'");
        expect(source).toContain("documentUpload.single('file')");
        expect(source).not.toMatch(/multer\(/);
    });
});

describe('R2 item 5: invoice revoke-link duplicate', () => {
    it("POST /:id/revoke-link sirf ek baar registered hai", () => {
        const source = read('routes/invoice.routes.ts');
        const registrations = source.match(/router\.post\('\/:id\/revoke-link'/g) ?? [];

        expect(registrations).toHaveLength(1);
    });
});
