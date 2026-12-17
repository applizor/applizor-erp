import { getAgeAt, getCountryFiscalDefaults, getFiscalYear } from '@/utils/fiscal-year';

// MC-HYBRID-A: fiscal year helper (Company.fiscalYearStartMonth/Day).
// Payroll months whole-month periods hote hain, isliye startDay sirf startDate/endDate
// precision ke liye hai - monthIndexInFy/remainingMonths month-boundary par nikalte hain.

describe('MC-HYBRID-A fiscal year helper', () => {
    describe('IN (Apr 1 - Mar 31)', () => {
        it('April = FY ka pehla month: window, label aur 12 remaining months', () => {
            const fy = getFiscalYear({ year: 2026, month: 4, startMonth: 4, startDay: 1 });

            expect(fy.fyStartYear).toBe(2026);
            expect(fy.monthIndexInFy).toBe(0);
            expect(fy.remainingMonths).toBe(12);
            expect(fy.fyString).toBe('2026-27');
            expect(fy.startDate.toISOString()).toBe('2026-04-01T00:00:00.000Z');
            expect(fy.endDate.toISOString()).toBe('2027-03-31T23:59:59.999Z');
            expect(fy.ytdFilters).toEqual([]);
        });

        it('year boundary: Jan-Mar pichhle calendar year ki FY me girti hai', () => {
            const fy = getFiscalYear({ year: 2027, month: 3, startMonth: 4, startDay: 1 });

            expect(fy.fyStartYear).toBe(2026);
            expect(fy.monthIndexInFy).toBe(11);
            expect(fy.remainingMonths).toBe(1);
            // YTD = FY ke pehle months, do calendar years me split.
            expect(fy.ytdFilters).toEqual([
                { year: 2026, month: { gte: 4 } },
                { year: 2027, month: { lt: 3 } },
            ]);
        });

        it('same calendar year me YTD ek hi range hai', () => {
            const fy = getFiscalYear({ year: 2026, month: 6, startMonth: 4, startDay: 1 });

            expect(fy.remainingMonths).toBe(10);
            expect(fy.ytdFilters).toEqual([{ year: 2026, month: { gte: 4, lt: 6 } }]);
        });
    });

    describe('US (Jan 1 - Dec 31)', () => {
        it('calendar year: Dec me remaining 1, YTD same year ke pehle months', () => {
            const fy = getFiscalYear({ year: 2026, month: 12, startMonth: 1, startDay: 1 });

            expect(fy.fyStartYear).toBe(2026);
            expect(fy.monthIndexInFy).toBe(11);
            expect(fy.remainingMonths).toBe(1);
            expect(fy.ytdFilters).toEqual([{ year: 2026, month: { lt: 12 } }]);
        });

        it('January = naya FY, koi YTD filter nahi', () => {
            const fy = getFiscalYear({ year: 2026, month: 1, startMonth: 1, startDay: 1 });

            expect(fy.remainingMonths).toBe(12);
            expect(fy.ytdFilters).toEqual([]);
            expect(fy.startDate.toISOString()).toBe('2026-01-01T00:00:00.000Z');
            expect(fy.endDate.toISOString()).toBe('2026-12-31T23:59:59.999Z');
        });
    });

    describe('GB (Apr 6 - Apr 5)', () => {
        it('startDay 6 window ko exact karta hai', () => {
            const fy = getFiscalYear({ year: 2026, month: 5, startMonth: 4, startDay: 6 });

            expect(fy.fyStartYear).toBe(2026);
            expect(fy.monthIndexInFy).toBe(1);
            expect(fy.remainingMonths).toBe(11);
            expect(fy.startDate.toISOString()).toBe('2026-04-06T00:00:00.000Z');
            expect(fy.endDate.toISOString()).toBe('2027-04-05T23:59:59.999Z');
            expect(fy.ytdFilters).toEqual([{ year: 2026, month: { gte: 4, lt: 5 } }]);
        });

        it('documented approximation: April payroll startDay 6 ke baad bhi FY ka pehla month hai', () => {
            const fy = getFiscalYear({ year: 2026, month: 4, startMonth: 4, startDay: 6 });

            expect(fy.monthIndexInFy).toBe(0);
            expect(fy.remainingMonths).toBe(12);
        });
    });

    it('defaults Apr 1 hain jab startMonth/startDay na diye jaayen', () => {
        const fy = getFiscalYear({ year: 2026, month: 4 });

        expect(fy.fyStartYear).toBe(2026);
        expect(fy.startDate.toISOString()).toBe('2026-04-01T00:00:00.000Z');
    });

    it('invalid month reject hota hai (validation)', () => {
        expect(() => getFiscalYear({ year: 2026, month: 13 })).toThrow(/month/);
        expect(() => getFiscalYear({ year: 2026, month: 0 })).toThrow(/month/);
        expect(() => getFiscalYear({ year: 2026, month: 5, startMonth: 0 })).toThrow(/startMonth/);
        expect(() => getFiscalYear({ year: 2026, month: 5, startDay: 32 })).toThrow(/startDay/);
    });

    it('country defaults: IN 4/1, GB 4/6, US/AE/SG 1/1, unknown 4/1 (migration backfill ke barabar)', () => {
        expect(getCountryFiscalDefaults('IN')).toEqual({ month: 4, day: 1 });
        expect(getCountryFiscalDefaults('GB')).toEqual({ month: 4, day: 6 });
        expect(getCountryFiscalDefaults('US')).toEqual({ month: 1, day: 1 });
        expect(getCountryFiscalDefaults('AE')).toEqual({ month: 1, day: 1 });
        expect(getCountryFiscalDefaults('SG')).toEqual({ month: 1, day: 1 });
        expect(getCountryFiscalDefaults('ZZ')).toEqual({ month: 4, day: 1 });
        expect(getCountryFiscalDefaults(null)).toEqual({ month: 4, day: 1 });
    });

    describe('getAgeAt', () => {
        it('birthday se ek din pehle kam, birthday par poora saal', () => {
            const dob = new Date('1990-06-15');

            expect(getAgeAt(dob, new Date('2026-06-14'))).toBe(35);
            expect(getAgeAt(dob, new Date('2026-06-15'))).toBe(36);
            expect(getAgeAt(dob, new Date('2027-01-01'))).toBe(36);
        });
    });
});
