import {
    addDaysToDateKey,
    dateKeyToDateOnly,
    getDateKeyInTimezone,
    getDateOnlyInTimezone,
    getStartOfDayInTimezone,
    zonedTimeToUtc,
} from '@/services/locale.service';

// HRMS item 1: IST/timezone helpers Company.timezone se drive hote hain
// (default Asia/Kolkata). Ye pure helpers attendance punch day-key banate hain.
describe('locale timezone helpers', () => {
    it('Asia/Kolkata: 20:00Z = agle din 00:00 IST → day-start 18:30Z', () => {
        const d = new Date('2026-01-05T20:00:00Z');
        expect(getDateKeyInTimezone(d, 'Asia/Kolkata')).toBe('2026-01-06');
        expect(getStartOfDayInTimezone(d, 'Asia/Kolkata').toISOString()).toBe('2026-01-05T18:30:00.000Z');
    });

    it('America/New_York: offset timezone se aata hai (EST −5), hardcoded IST nahi', () => {
        const d = new Date('2026-01-05T20:00:00Z'); // 15:00 EST
        expect(getDateKeyInTimezone(d, 'America/New_York')).toBe('2026-01-05');
        expect(getStartOfDayInTimezone(d, 'America/New_York').toISOString()).toBe('2026-01-05T05:00:00.000Z');
    });

    it('zonedTimeToUtc: night shift 22:00 IST = 16:30Z', () => {
        expect(zonedTimeToUtc('2026-01-05', 22, 0, 'Asia/Kolkata').toISOString()).toBe('2026-01-05T16:30:00.000Z');
    });

    it('addDaysToDateKey month/year boundary cross karta hai', () => {
        expect(addDaysToDateKey('2026-01-01', -1)).toBe('2025-12-31');
        expect(addDaysToDateKey('2026-12-31', 1)).toBe('2027-01-01');
    });

    it('getDateOnlyInTimezone: @db.Date ke liye company-TZ calendar din UTC-midnight (off-by-one nahi)', () => {
        const d = new Date('2026-01-05T20:00:00Z'); // IST me Jan 6
        expect(getDateOnlyInTimezone(d, 'Asia/Kolkata').toISOString()).toBe('2026-01-06T00:00:00.000Z');
        expect(dateKeyToDateOnly('2026-01-05').toISOString()).toBe('2026-01-05T00:00:00.000Z');
    });
});
