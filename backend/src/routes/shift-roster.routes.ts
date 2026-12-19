import express, { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { getRoster, updateRoster, syncPreviousWeek, uploadRosterCSV } from '../controllers/shift-roster.controller';
import { authenticate } from '../middleware/auth';

const router = express.Router();

// Multer config: store uploaded CSV files in temp directory
const upload = multer({
    dest: path.join(process.cwd(), 'uploads/'),
    limits: { fileSize: 5 * 1024 * 1024 }, // D9-9: 5 MB max
    fileFilter: (_req, file, cb) => {
        if (file.mimetype === 'text/csv' || file.originalname.endsWith('.csv')) {
            cb(null, true);
        } else {
            cb(new Error('Only CSV files are allowed'));
        }
    }
});

// D9-9: multer/route error par temp file kabhi na chhodo.
const handleUploadError = (err: any, req: Request, res: Response, _next: NextFunction) => {
    const filePath = (req as any).file?.path;
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);

    if (err?.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: 'File too large. Maximum size is 5MB.' });
    }
    if (err?.name === 'MulterError' || err?.message === 'Only CSV files are allowed') {
        return res.status(400).json({ error: err.message });
    }
    console.error('Roster CSV upload route error:', err);
    return res.status(500).json({ error: 'Failed to process CSV upload' });
};

router.get('/',          authenticate, getRoster);
router.post('/batch',    authenticate, updateRoster);
router.post('/sync-prev', authenticate, syncPreviousWeek);

// NEW: CSV bulk upload endpoint
router.post('/upload', authenticate, upload.single('file'), uploadRosterCSV, handleUploadError);

export default router;
