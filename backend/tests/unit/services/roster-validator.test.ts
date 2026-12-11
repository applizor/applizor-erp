import { RosterValidatorService } from '@/services/roster-validator.service';

// TC-HRMS-08 (Auto): getShiftDateRange pure helper hai (night shift midnight-cross).
// validateAssignments DB par nirbhar hai — Manual/Smoke (test-cases.md).
jest.mock('@/prisma/client', () => ({}));

describe('RosterValidatorService.getShiftDateRange', () => {
    it('day shift: start/end same date par', () => {
        const { start, end } = RosterValidatorService.getShiftDateRange('2026-01-05', '09:00', '18:00');
        expect(start.getDate()).toBe(5);
        expect(start.getHours()).toBe(9);
        expect(end.getDate()).toBe(5);
        expect(end.getHours()).toBe(18);
        expect(end.getTime() - start.getTime()).toBe(9 * 3600 * 1000);
    });

    it('night shift 22:00–06:00: end agle din par (+1 date, 8h span)', () => {
        const { start, end } = RosterValidatorService.getShiftDateRange('2026-01-05', '22:00', '06:00');
        expect(start.getDate()).toBe(5);
        expect(end.getDate()).toBe(6);
        expect(end.getHours()).toBe(6);
        expect(end.getTime() - start.getTime()).toBe(8 * 3600 * 1000);
    });
});
