import prisma from '@/prisma/client';
import { checkIn } from '@/controllers/attendance.controller';
import { PermissionService } from '@/services/permission.service';
import { AttendanceSecurityService } from '@/services/attendance-security.service';

// HRMS item 2: Company.latitude/longitude configured ho to lat/lng REQUIRED (400).
// HRMS item 3: same day dusra check-in → 409 + existing record state (stale 200 nahi).
jest.mock('@/prisma/client', () => ({
    employee: { findUnique: jest.fn() },
    attendance: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn() },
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

const employee = (company: any = {}) => ({
    id: 'emp-1',
    company: {
        id: 'comp-1',
        timezone: 'Asia/Kolkata',
        allowedIPs: null,
        radius: 100,
        latitude: null,
        longitude: null,
        ...company,
    },
    shift: null,
});

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (AttendanceSecurityService.verifyClientMetadata as jest.Mock).mockReturnValue({ isSecure: true });
    (AttendanceSecurityService.checkImpossibleTravel as jest.Mock).mockResolvedValue({ isSecure: true });
    (AttendanceSecurityService.verifyIpLocationProximity as jest.Mock).mockResolvedValue({ isSecure: true });
    (prisma.attendance.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.attendance.findUnique as jest.Mock).mockResolvedValue(null);
});

describe('checkIn GPS requirement (HRMS item 2)', () => {
    it('office coordinates configured + body me lat/lng nahi → 400, create nahi', async () => {
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(employee({ latitude: 12.9716, longitude: 77.5946 }));

        const res = mockRes();
        await checkIn(req({}), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.attendance.create).not.toHaveBeenCalled();
    });

    it('coordinates diye to geofence pass hone par punch hota hai', async () => {
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(employee({ latitude: 12.9716, longitude: 77.5946 }));
        (prisma.attendance.create as jest.Mock).mockResolvedValue({ id: 'att-1' });

        const res = mockRes();
        await checkIn(req({ latitude: 12.9716, longitude: 77.5946 }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.attendance.create).toHaveBeenCalled();
    });

    it('office configured nahi + coords nahi → purana behavior (punch chalega)', async () => {
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(employee());
        (prisma.attendance.create as jest.Mock).mockResolvedValue({ id: 'att-1' });

        const res = mockRes();
        await checkIn(req({}), res);

        expect(res.status).toHaveBeenCalledWith(201);
    });
});

describe('duplicate punch (HRMS item 3)', () => {
    it('same day dusra check-in → 409 + existing record state', async () => {
        const existing = { id: 'att-1', employeeId: 'emp-1', checkIn: new Date(), checkOut: new Date(), status: 'present' };
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(employee());
        (prisma.attendance.findFirst as jest.Mock).mockResolvedValue(existing);
        (prisma.attendance.findUnique as jest.Mock).mockResolvedValue(existing);

        const res = mockRes();
        await checkIn(req({}), res);

        expect(res.status).toHaveBeenCalledWith(409);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ attendance: existing }));
        expect(prisma.attendance.create).not.toHaveBeenCalled();
    });

    it('concurrent duplicate (create P2002) → 409 + row state, 500 nahi', async () => {
        const raced = { id: 'att-race', employeeId: 'emp-1', checkIn: new Date(), checkOut: null, status: 'present' };
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(employee());
        (prisma.attendance.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.attendance.findUnique as jest.Mock)
            .mockResolvedValueOnce(null) // pre-check
            .mockResolvedValueOnce(raced); // P2002 ke baad fetch
        (prisma.attendance.create as jest.Mock).mockRejectedValue({ code: 'P2002' });

        const res = mockRes();
        await checkIn(req({}), res);

        expect(res.status).toHaveBeenCalledWith(409);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ attendance: raced }));
        expect(res.status).not.toHaveBeenCalledWith(500);
    });
});
