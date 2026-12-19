// D9-9: shared CSV hardening helpers.
//
// - Formula injection: Excel/Sheets `=`, `+`, `-`, `@`, TAB aur CR se shuru hone
//   wale cell ko formula samajhta hai. Text cell ko `'` prefix se neutralize karte
//   hain. Numbers/dates (non-string) kabhi escape nahi hote, taaki negative
//   amounts numeric rahen.
// - BOM: har CSV export UTF-8 BOM ke saath (Excel compatibility), aur har
//   importer parse se pehle leading BOM hataata hai.
// - Encoding: sirf UTF-8 CSV accept hota hai; NUL byte binary content ka signal
//   hai aur 400 dete hain.

export const CSV_BOM = '\uFEFF';

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function escapeCsvFormula(value: string): string;
export function escapeCsvFormula<T>(value: T): T;
export function escapeCsvFormula(value: unknown): unknown {
    if (typeof value !== 'string') return value;
    return FORMULA_PREFIX.test(value) ? `'${value}` : value;
}

/** CSV string ke aage BOM lagata hai (already present ho to nahi). */
export function withCsvBom(csv: string): string {
    return csv.startsWith(CSV_BOM) ? csv : `${CSV_BOM}${csv}`;
}

/** Leading UTF-8 BOM hataata hai (Papa.parse se pehle). */
export function stripCsvBom(text: string): string {
    return text.startsWith(CSV_BOM) ? text.slice(1) : text;
}

/** Non-UTF-8/binary content detect karta hai (NUL byte). */
export function hasNulByte(input: string | Buffer): boolean {
    return typeof input === 'string' ? input.includes('\u0000') : input.includes(0);
}
