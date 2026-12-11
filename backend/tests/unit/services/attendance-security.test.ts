import { AttendanceSecurityService } from '@/services/attendance-security.service';

// TC-HRMS-03/04 (Auto): punch security ke pure checks.
// checkImpossibleTravel / verifyIpLocationProximity DB/network par nirbhar hain — wo Manual/Smoke hain (test-cases.md).
jest.mock('@/prisma/client', () => ({}));

describe('AttendanceSecurityService.verifyClientMetadata (TC-HRMS-03)', () => {
    it('mocked GPS flag par fail', () => {
        const r = AttendanceSecurityService.verifyClientMetadata(true, 25);
        expect(r.isSecure).toBe(false);
        expect(r.reason).toMatch(/Mock Location/);
    });

    it('accuracy exactly 0 par fail (spoof signature)', () => {
        expect(AttendanceSecurityService.verifyClientMetadata(false, 0).isSecure).toBe(false);
    });

    it('accuracy > 1500m par fail, == 1500 pass', () => {
        expect(AttendanceSecurityService.verifyClientMetadata(false, 1501).isSecure).toBe(false);
        expect(AttendanceSecurityService.verifyClientMetadata(false, 1500).isSecure).toBe(true);
    });

    it('normal metadata pass; missing metadata bhi pass (existing behavior)', () => {
        expect(AttendanceSecurityService.verifyClientMetadata(false, 25).isSecure).toBe(true);
        expect(AttendanceSecurityService.verifyClientMetadata(undefined, undefined).isSecure).toBe(true);
    });
});

describe('AttendanceSecurityService.getDistanceInMeters (TC-HRMS-04)', () => {
    it('same point par 0', () => {
        expect(AttendanceSecurityService.getDistanceInMeters(19.076, 72.8777, 19.076, 72.8777)).toBe(0);
    });

    it('Mumbai–Delhi great-circle lagbhag 1150 km ke andar', () => {
        const d = AttendanceSecurityService.getDistanceInMeters(19.076, 72.8777, 28.6139, 77.209);
        expect(d).toBeGreaterThan(1_100_000);
        expect(d).toBeLessThan(1_200_000);
    });

    it('distance symmetric hai', () => {
        const ab = AttendanceSecurityService.getDistanceInMeters(19.076, 72.8777, 28.6139, 77.209);
        const ba = AttendanceSecurityService.getDistanceInMeters(28.6139, 77.209, 19.076, 72.8777);
        expect(Math.abs(ab - ba)).toBeLessThan(0.001);
    });
});
