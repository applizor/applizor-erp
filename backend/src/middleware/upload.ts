import { NextFunction, Request, Response } from 'express';
import multer from 'multer';

const storage = multer.memoryStorage();
const POSTMAN_MAX_BYTES = 25 * 1024 * 1024; // 25MB limit for large Postman collections

export const upload = multer({
    storage: storage,
    limits: {
        fileSize: 10 * 1024 * 1024 // 10MB limit
    }
});

// Document engine routes: ek request me ek hi file, 10MB tak.
export const documentUpload = multer({
    storage: storage,
    limits: {
        fileSize: 10 * 1024 * 1024,
        files: 1
    }
});

export const postmanUpload = multer({
    storage: storage,
    limits: {
        fileSize: POSTMAN_MAX_BYTES,
        files: 1
    }
});

/** Converts Multer size/count errors into crisp 400 validation JSON instead of HTTP 500. */
export const postmanFileUpload = (fieldName = 'file') => {
    const middleware = postmanUpload.single(fieldName);
    return (req: Request, res: Response, next: NextFunction) => {
        middleware(req, res, (err: any) => {
            if (!err) return next();
            if (err instanceof multer.MulterError) {
                if (err.code === 'LIMIT_FILE_SIZE') {
                    return res.status(400).json({ error: 'Import file must be at most 25MB' });
                }
                return res.status(400).json({ error: err.message || 'Invalid uploaded file' });
            }
            return res.status(400).json({ error: err?.message || 'File upload failed' });
        });
    };
};
