import { walkLeaveDays, LeaveDayError } from '@/services/leave-day.service';

// HRMS leave-flow batch: sandwich edges, half-day validity, working-day precedence
// (roster > employee shift > company offDays), includeNonWorkingDays, aur month/year split.

const OFF_SAT_SUN = 'Saturday, Sunday';

describe('walkLeaveDays (sandwich + half-day)', () => {
    it('sandwich sirf beech ke non-working days count karta hai, leading/trailing nahi', () => {
        // Sat 2026-06-06 .. Tue 2026-06-09: weekend leading hai -> sirf Mon+Tue = 2
        const leading = walkLeaveDays({
            start: new Date(2026, 5, 6),
            end: new Date(2026, 5, 9),
            sandwichRule: true,
            companyOffDays: OFF_SAT_SUN,
        });
        expect(leading.totalDays).toBe(2);

        // Fri 2026-06-05 .. Mon 2026-06-08: weekend beech me hai -> 4
        const middle = walkLeaveDays({
            start: new Date(2026, 5, 5),
            end: new Date(2026, 5, 8),
            sandwichRule: true,
            companyOffDays: OFF_SAT_SUN,
        });
        expect(middle.totalDays).toBe(4);
    });

    it('half-day sirf single working day par valid, warna LeaveDayError (400)', () => {
        // multi-day half day
        expect(() => walkLeaveDays({
            start: new Date(2026, 5, 1),
            end: new Date(2026, 5, 2),
            durationType: 'first_half',
            companyOffDays: OFF_SAT_SUN,
        })).toThrow(LeaveDayError);

        // single day par weekend (Saturday)
        expect(() => walkLeaveDays({
            start: new Date(2026, 5, 6),
            end: new Date(2026, 5, 6),
            durationType: 'first_half',
            companyOffDays: OFF_SAT_SUN,
        })).toThrow(LeaveDayError);

        // valid: single working day -> 0.5
        const ok = walkLeaveDays({
            start: new Date(2026, 5, 1),
            end: new Date(2026, 5, 1),
            durationType: 'second_half',
            companyOffDays: OFF_SAT_SUN,
        });
        expect(ok.totalDays).toBe(0.5);
        expect(ok.perMonth['2026-06']).toBe(0.5);
        expect(ok.perYear[2026]).toBe(0.5);
    });

    it('includeNonWorkingDays true par weekends bhi count hote hain', () => {
        const r = walkLeaveDays({
            start: new Date(2026, 5, 5),
            end: new Date(2026, 5, 7),
            includeNonWorkingDays: true,
            companyOffDays: OFF_SAT_SUN,
        });
        expect(r.totalDays).toBe(3);
    });
});

describe('walkLeaveDays (working-day precedence)', () => {
    it('roster(date) shift > Employee.shift.workDays > Company.offDays', () => {
        // 2026-06-07 Sunday. Roster us din working Sunday deta hai -> count hota hai
        const roster = new Map<string, string[]>([['2026-06-07', ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday']]]);
        const withRoster = walkLeaveDays({
            start: new Date(2026, 5, 7),
            end: new Date(2026, 5, 7),
            companyOffDays: OFF_SAT_SUN,
            rosterWorkDaysByDate: roster,
        });
        expect(withRoster.totalDays).toBe(1);

        // Roster nahi: employee shift Mon-Fri -> Sunday off
        const withoutRoster = walkLeaveDays({
            start: new Date(2026, 5, 7),
            end: new Date(2026, 5, 7),
            companyOffDays: OFF_SAT_SUN,
            employeeShiftWorkDays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'],
        });
        expect(withoutRoster.totalDays).toBe(0);

        // Na roster na shift: company offDays hi default (Friday off)
        const fridayOff = walkLeaveDays({
            start: new Date(2026, 5, 5),
            end: new Date(2026, 5, 5),
            companyOffDays: 'Friday, Saturday',
        });
        expect(fridayOff.totalDays).toBe(0);
    });
});

describe('walkLeaveDays (month/year split)', () => {
    it('har din uske apne month/year me count hota hai (Dec 29 - Jan 5)', () => {
        const r = walkLeaveDays({
            start: new Date(2025, 11, 29),
            end: new Date(2026, 0, 5),
            companyOffDays: OFF_SAT_SUN,
        });
        // Dec: Mon29, Tue30, Wed31 = 3 ; Jan: Thu1, Fri2, Mon5 = 3
        expect(r.perMonth['2025-12']).toBe(3);
        expect(r.perMonth['2026-01']).toBe(3);
        expect(r.perYear[2025]).toBe(3);
        expect(r.perYear[2026]).toBe(3);
        expect(r.totalDays).toBe(6);
    });
});
