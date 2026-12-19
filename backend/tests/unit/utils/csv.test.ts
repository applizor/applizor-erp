import { CSV_BOM, escapeCsvFormula, hasNulByte, stripCsvBom, withCsvBom } from '@/utils/csv';

// D9-9: CSV injection guard + BOM + encoding helpers.
describe('escapeCsvFormula', () => {
    it.each(['=', '+', '-', '@', '\t', '\r'])("'%s' se shuru hone wala text cell escape hota hai", (marker) => {
        expect(escapeCsvFormula(`${marker}SUM(A1:A2)`)).toBe(`'${marker}SUM(A1:A2)`);
    });

    it('normal text untouched rehta hai', () => {
        expect(escapeCsvFormula('Quarterly report')).toBe('Quarterly report');
        expect(escapeCsvFormula('A@x.com')).toBe('A@x.com'); // '@' sirf first char par
        expect(escapeCsvFormula('')).toBe('');
    });

    it('numbers/booleans untouched (negative amount numeric rehta hai)', () => {
        expect(escapeCsvFormula(-500.25)).toBe(-500.25);
        expect(escapeCsvFormula(3)).toBe(3);
        expect(escapeCsvFormula(true)).toBe(true);
    });
});

describe('CSV BOM', () => {
    it('withCsvBom BOM add karta hai aur duplicate nahi karta', () => {
        expect(withCsvBom('id,name\n1,Alpha')).toBe(`${CSV_BOM}id,name\n1,Alpha`);
        expect(withCsvBom(`${CSV_BOM}id,name`)).toBe(`${CSV_BOM}id,name`);
    });

    it('stripCsvBom leading BOM hataata hai', () => {
        expect(stripCsvBom(`${CSV_BOM}employeeId,date`)).toBe('employeeId,date');
        expect(stripCsvBom('employeeId,date')).toBe('employeeId,date'); // BOM na ho to unchanged
    });
});

describe('hasNulByte', () => {
    it('NUL byte string aur buffer dono me detect hota hai', () => {
        expect(hasNulByte('employeeId\u0000,date')).toBe(true);
        expect(hasNulByte(Buffer.from([0x61, 0x00, 0x62]))).toBe(true);
    });

    it('valid UTF-8 content reject nahi hota', () => {
        expect(hasNulByte('employeeId,date\nEMP1,2026-07-01')).toBe(false);
        expect(hasNulByte(Buffer.from(`${CSV_BOM}employeeId,date`, 'utf8'))).toBe(false);
        expect(hasNulByte(Buffer.from('नमस्ते,世界'))).toBe(false);
    });
});
