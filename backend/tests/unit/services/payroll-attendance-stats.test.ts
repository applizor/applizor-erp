import { PayrollService } from '@/services/payroll.service';

// TC-PAY-07 (Auto): PayrollService.computeAttendanceStats pure LOP logic hai
// (processPayroll isi logic ka inline twin use karta hai — yahan canonical version pin hota hai).
jest.mock('@/prisma/client', () => ({
    company: { findUnique: jest.fn() },
    statutoryConfig: { findUnique: jest.fn(), create: jest.fn(), upsert: jest.fn() },
    salaryTemplate: { findUnique: jest.fn() },
    statutoryRule: { findMany: jest.fn() },
    country: { findFirst: jest.fn() },
}));

describe('PayrollService.computeAttendanceStats', () => {
    const thursday = new Date(2026, 0, 1); // 2026-01-01 Thursday

    it('TC-PAY-07a: present + absent + offday + holiday mix', () => {
        const result = PayrollService.computeAttendanceStats(
            [
                { date: new Date(2026, 0, 1), status: 'present' },
                { date: new Date(2026, 0, 2), status: 'absent' },
            ],
            4, // Jan 1 Thu .. Jan 4 Sun
            thursday,
            ['Saturday'],
            ['2026-01-04'],
            new Set<string>(),
        );
        // present: Jan1 record + Jan3 Saturday off + Jan4 holiday = 3; lop: Jan2 absent = 1
        expect(result.presentDays).toBe(3);
        expect(result.lopDays).toBe(1);
        expect(result.attendanceRecords).toBe(2);
    });

    it('TC-PAY-07b: half-day = 0.5 present + 0.5 LOP', () => {
        const result = PayrollService.computeAttendanceStats(
            [{ date: new Date(2026, 0, 1), status: 'half-day' }],
            1,
            thursday,
        );
        expect(result.presentDays).toBe(0.5);
        expect(result.lopDays).toBe(0.5);
    });

    it('TC-PAY-07c: working day par record na ho to pura LOP', () => {
        const result = PayrollService.computeAttendanceStats([], 1, thursday);
        expect(result.presentDays).toBe(0);
        expect(result.lopDays).toBe(1);
    });

    it('TC-PAY-07d: approved leave wala no-record din paid mana jata hai', () => {
        const result = PayrollService.computeAttendanceStats(
            [],
            1,
            thursday,
            [],
            [],
            new Set(['2026-01-01']),
        );
        expect(result.presentDays).toBe(1);
        expect(result.lopDays).toBe(0);
    });
});
