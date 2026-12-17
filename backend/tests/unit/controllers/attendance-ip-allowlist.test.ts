import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { AttendanceSecurityService } from '@/services/attendance-security.service';
import { checkIn } from '@/controllers/attendance.controller';

// PM-5b item 5: Company.allowedIPs enforce (pehle commented no-op tha).
// - allowlist set + client IP list me nahi => 403
// - empty/missing allowlist => allow
// - x-forwarded-for proxy chain handle hoti hai

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        employee: { findUnique: jest.fn() },
        attendance: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn() },
        company: { findUnique: jest.fn() },
    },
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn() },
}));

jest.mock('@/services/attendance-security.service', () => ({
    AttendanceSecurityService: {
        verifyClientMetadata: jest.fn(),
        checkImpossibleTravel: jest.fn(),
        verifyIpLocationProximity: jest.fn(),
    },
}));

jest.mock('@/services/audit.service', () => ({ logAction: jest.fn() }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const req = (ip: any, headers: any = {}) => ({
    userId: 'user-1',
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    body: {},
    headers,
    params: {},
    query: {},
    ip,
} as any);

const employeeWith = (allowedIPs: string | null) => ({
    id: 'emp-1',
    company: { allowedIPs, timezone: 'UTC', latitude: null, longitude: null, radius: 100 },
    shift: null,
});

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (AttendanceSecurityService.verifyClientMetadata as jest.Mock).mockReturnValue({ isSecure: true });
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue(employeeWith('10.0.0.5, 10.0.0.6'));
    (prisma.attendance.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.attendance.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.attendance.create as jest.Mock).mockResolvedValue({ id: 'att-1' });
});

describe('attendance allowedIPs enforcement (PM-5b item 5)', () => {
    it('allowed IP check-in pass karta hai', async () => {
        const res = mockRes();
        await checkIn(req('10.0.0.5'), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.attendance.create).toHaveBeenCalled();
    });

    it('disallowed IP 403 aur koi attendance create nahi', async () => {
        const res = mockRes();
        await checkIn(req('192.168.1.99'), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.attendance.create).not.toHaveBeenCalled();
    });

    it('empty allowlist sabko allow karti hai', async () => {
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(employeeWith(''));

        const res = mockRes();
        await checkIn(req('192.168.1.99'), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.attendance.create).toHaveBeenCalled();
    });

    it('allowlist null ho to bhi allow', async () => {
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue(employeeWith(null));

        const res = mockRes();
        await checkIn(req('192.168.1.99'), res);

        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('x-forwarded-for chain me se allowed IP match hota hai', async () => {
        const res = mockRes();
        await checkIn(req(undefined, { 'x-forwarded-for': '203.0.113.9, 10.0.0.6' }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.attendance.create).toHaveBeenCalled();
    });
});
