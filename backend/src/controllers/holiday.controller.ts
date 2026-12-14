import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { PermissionService } from '../services/permission.service';

// Get Holidays
export const getHolidays = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        // Basic read permission. Usually all employees have this.
        if (!PermissionService.hasBasicPermission(req.user, 'Holiday', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { year } = req.query;
        const companyId = req.user!.companyId;
        const where: any = {};

        if (year) {
            const start = new Date(`${year}-01-01`);
            const end = new Date(`${year}-12-31`);
            where.date = { gte: start, lte: end };
        }

        if (companyId) {
            where.OR = [
                { companyId },
                { companyId: null }
            ];
        }

        const holidays = await prisma.holiday.findMany({
            where,
            orderBy: { date: 'asc' }
        });

        res.json(holidays);
    } catch (error) {
        console.error('Get holidays error:', error);
        res.status(500).json({ error: 'Failed to fetch holidays' });
    }
};

// Create Holiday
export const createHoliday = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Holiday', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for Holiday' });
        }

        const { name, date, type } = req.body;
        const companyId = req.user!.companyId;

        if (!name || typeof name !== 'string' || !date) {
            return res.status(400).json({ error: 'name and date are required' });
        }
        const holidayDate = new Date(date);
        if (isNaN(holidayDate.getTime())) {
            return res.status(400).json({ error: 'Invalid date' });
        }

        // App-level check: Postgres composite unique me NULL companyId rows distinct
        // hote hain, isliye global holidays (companyId NULL) duplicate ho sakti hain.
        const clash = await prisma.holiday.findFirst({
            where: { companyId: companyId ?? null, date: holidayDate }
        });
        if (clash) {
            return res.status(409).json({ error: 'A holiday already exists for this date' });
        }

        const holiday = await prisma.holiday.create({
            data: {
                name,
                date: holidayDate,
                type: type || 'national',
                isActive: true,
                companyId
            }
        });

        res.status(201).json(holiday);
    } catch (error: any) {
        // (companyId, date) unique — duplicate par 409, 500 nahi.
        if (error?.code === 'P2002') {
            return res.status(409).json({ error: 'A holiday already exists for this date' });
        }
        console.error('Create holiday error:', error);
        res.status(500).json({ error: 'Failed to create holiday' });
    }
};

// Update Holiday
export const updateHoliday = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Holiday', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for Holiday' });
        }

        const { id } = req.params;
        const { name, date, type, isActive } = req.body;
        const companyId = req.user!.companyId;

        const existing = await prisma.holiday.findFirst({
            where: { id, OR: [{ companyId }, { companyId: null }] }
        });
        if (!existing) return res.status(404).json({ error: 'Holiday not found' });

        if (!name || typeof name !== 'string' || !date) {
            return res.status(400).json({ error: 'name and date are required' });
        }
        const holidayDate = new Date(date);
        if (isNaN(holidayDate.getTime())) {
            return res.status(400).json({ error: 'Invalid date' });
        }

        // App-level check (row ke apne company space me) — NULL companyId duplicates
        // Postgres unique index se nahi pakde jate.
        const clash = await prisma.holiday.findFirst({
            where: { companyId: existing.companyId ?? null, date: holidayDate, NOT: { id } }
        });
        if (clash) {
            return res.status(409).json({ error: 'A holiday already exists for this date' });
        }

        const holiday = await prisma.holiday.update({
            where: { id },
            data: {
                name,
                date: holidayDate,
                type,
                isActive
            }
        });

        res.json(holiday);
    } catch (error: any) {
        // (companyId, date) unique — duplicate par 409, 500 nahi.
        if (error?.code === 'P2002') {
            return res.status(409).json({ error: 'A holiday already exists for this date' });
        }
        console.error('Update holiday error:', error);
        res.status(500).json({ error: 'Failed to update holiday' });
    }
};

// Delete Holiday
export const deleteHoliday = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Holiday', 'delete')) {
            return res.status(403).json({ error: 'Access denied: No delete rights for Holiday' });
        }

        const { id } = req.params;
        const companyId = req.user!.companyId;

        const existing = await prisma.holiday.findFirst({
            where: { id, OR: [{ companyId }, { companyId: null }] }
        });
        if (!existing) return res.status(404).json({ error: 'Holiday not found' });

        await prisma.holiday.delete({ where: { id } });
        res.json({ message: 'Holiday deleted' });
    } catch (error) {
        console.error('Delete holiday error:', error);
        res.status(500).json({ error: 'Failed to delete holiday' });
    }
};
