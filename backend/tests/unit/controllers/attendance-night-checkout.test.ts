import prisma from '@/prisma/client';
import { checkOut } from '@/controllers/attendance.controller';
import { PermissionService } from '@/services/permission.service';
import { AttendanceSecurityService } from '@/services/attendance-security.service';

// HRMS item 1: 22:00–06:00 night shift ka checkout agle IST din par ho to
// pichhle din ka open record (checkIn hai, checkOut nahi) shift span ke andar dhoondho.
jest.mock('@/prisma/client', () => ({
    employee: { findUnique: jest.fn() },
    attendance: { findFirst: jest.fn(), update: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn().mockReturnValue(true) },
}));
jest.mock('@/services/attendance-security.service', () => ({
    AttendanceSecurityService: {
        verifyClientMetadata: jest.fn().mockReturnValue({ isSecure: true }),
        checkImpossibleTravel: jest.fn().mockResolvedValue({ isSecure: true }),
        verifyIpLocationProximity: jest.fn().mockResolvedValue({ isSecure: true }),
    },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const req = (body: any = {}) => ({
    userId: 'user-1',
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    body,
    ip: '127.0.0.1',
    headers: {},
}) as any;

const nightShiftEmployee = () => ({
    id: 'emp-1',
    company: { id: 'comp-1', timezone: 'Asia/Kolkata', latitude: null, longitude: null, allowedIPs: null, radius: 100 },
    shift: { startTime: '22:00', endTime: '06:00' },
});

const dayShiftEmployee = () => ({
    id: 'emp-1',
    company: { id: 'comp-1', timezone: 'Asia/Kolkata', latitude: null, longitude: null, allowedIPs: null, radius: 100 },
    shift: { startTime: '09:00', endTime: '18:00' },
});

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (AttendanceSecurityService.verifyClientMetadata as jest.Mock).mockReturnValue({ isSecure: true });
    (AttendanceSecurityService.checkImpossibleTravel as jest.Mock).mockResolvedValue({ isSecure: true });
    (AttendanceSecurityService.verifyIpLocationProximity as jest.Mock).mockResolvedValue({ isSecure: true });
});

afterEach(() => {
    jest.useRealTimers();
});

describe('checkOut night shift (HRMS item 1)', () => {
    it('01:00 IST par pichhle din ka open record shift span ke andar close karta hai', async () => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-01-05T19:30:00Z')); // 2026-01-06 01:00 IST

        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(nightShiftEmployee());
        (prisma.attendance.findFirst as jest.Mock)
            .mockResolvedValueOnce(null) // today
            .mockResolvedValueOnce({
                id: 'att-prev',
                employeeId: 'emp-1',
                date: new Date('2026-01-05T00:00:00Z'),
                checkIn: new Date('2026-01-04T17:00:00Z'),
                checkOut: null,
                notes: null,
            });
        (prisma.attendance.update as jest.Mock).mockResolvedValue({ id: 'att-prev', checkOut: new Date() });

        const res = mockRes();
        await checkOut(req(), res);

        // today (2026-01-06 IST) → khaali; phir yesterday (2026-01-05 IST) ka open record
        // (@db.Date column → UTC-midnight calendar date)
        expect(prisma.attendance.findFirst).toHaveBeenNthCalledWith(2, expect.objectContaining({
            where: expect.objectContaining({
                employeeId: 'emp-1',
                date: new Date('2026-01-05T00:00:00Z'),
                checkOut: null,
            }),
        }));
        expect(prisma.attendance.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'att-prev' },
        }));
        expect(res.json).toHaveBeenCalled();
    });

    it('day shift par purane din ka record nahi dhoondhta (404)', async () => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-01-05T19:30:00Z'));

        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(dayShiftEmployee());
        (prisma.attendance.findFirst as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await checkOut(req(), res);

        expect(prisma.attendance.findFirst).toHaveBeenCalledTimes(1);
        expect(res.status).toHaveBeenCalledWith(404);
    });
});
