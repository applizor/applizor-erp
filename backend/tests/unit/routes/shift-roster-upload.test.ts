import express from 'express';
import request from 'supertest';
import fs from 'fs';
import path from 'path';

// D9-9: roster CSV upload par multer 5MB limit + error par temp file cleanup.
jest.mock('@/middleware/auth', () => ({
    authenticate: (_req: any, _res: any, next: any) => next(),
}));
jest.mock('@/controllers/shift-roster.controller', () => ({
    getRoster: jest.fn(),
    updateRoster: jest.fn(),
    syncPreviousWeek: jest.fn(),
    uploadRosterCSV: jest.fn(),
}));

import shiftRosterRouter from '@/routes/shift-roster.routes';
import { uploadRosterCSV } from '@/controllers/shift-roster.controller';

const app = express();
app.use('/shift-rosters', shiftRosterRouter);

const uploadsDir = path.join(process.cwd(), 'uploads');
const listUploads = () => (fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir).sort() : []);

let before: string[] = [];
beforeEach(() => {
    before = listUploads();
    // jest resetMocks implementations reset karta hai, isliye har test me default.
    (uploadRosterCSV as jest.Mock).mockImplementation((_req: any, res: any) => res.json({ ok: true }));
});
afterEach(() => {
    // Is test ke banaye temp files clean karo (parallel workers wali na chhedo).
    for (const file of listUploads()) {
        if (!before.includes(file)) fs.unlinkSync(path.join(uploadsDir, file));
    }
});

const smallCsv = Buffer.from('employeeId,shiftName,date\nEMP1,General Shift,2026-07-01');

describe('shift roster CSV upload multer', () => {
    it('5MB se bada file 413 ke saath reject hota hai aur koi temp file nahi bachti', async () => {
        const oversized = Buffer.alloc(5 * 1024 * 1024 + 1, 1);
        const res = await request(app).post('/shift-rosters/upload').attach('file', oversized, 'roster.csv');

        expect(res.status).toBe(413);
        expect(listUploads()).toEqual(before);
    });

    it('5MB ke andar ki CSV accept hoti hai', async () => {
        const res = await request(app).post('/shift-rosters/upload').attach('file', smallCsv, 'roster.csv');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ ok: true });
    });

    it('controller error par uploaded temp file delete ho jaati hai', async () => {
        (uploadRosterCSV as jest.Mock).mockImplementation(() => {
            throw new Error('boom');
        });

        const res = await request(app).post('/shift-rosters/upload').attach('file', smallCsv, 'roster.csv');

        expect(res.status).toBe(500);
        expect(listUploads()).toEqual(before);
    });
});
