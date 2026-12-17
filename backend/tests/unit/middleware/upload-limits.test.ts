import express from 'express';
import request from 'supertest';
import { documentUpload } from '@/middleware/upload';

// PM-5c item 3: document routes ke liye multer limits (10MB, 1 file).
describe('documentUpload multer limits', () => {
    it('fileSize 10MB aur files 1 configured hai', () => {
        expect((documentUpload as any).limits).toEqual(
            expect.objectContaining({ fileSize: 10 * 1024 * 1024, files: 1 }),
        );
    });

    it('10MB se bada file LIMIT_FILE_SIZE error deta hai', async () => {
        const app = express();
        app.post('/upload', documentUpload.single('file'), (req, res) => res.json({ ok: true }));
        app.use((err: any, req: any, res: any, next: any) => {
            res.status(413).json({ code: err.code });
        });

        const oversized = Buffer.alloc(10 * 1024 * 1024 + 1, 1);
        const response = await request(app).post('/upload').attach('file', oversized, 'big.pdf');

        expect(response.status).toBe(413);
        expect(response.body.code).toBe('LIMIT_FILE_SIZE');
    });

    it('limit ke andar ki file accept hoti hai', async () => {
        const app = express();
        app.post('/upload', documentUpload.single('file'), (req, res) => res.json({ ok: true }));

        const response = await request(app).post('/upload').attach('file', Buffer.from('small'), 'small.pdf');

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ ok: true });
    });
});
