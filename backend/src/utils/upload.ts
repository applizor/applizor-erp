import multer from 'multer';
import path from 'path';

const storage = multer.memoryStorage();


const fileFilter = (req: any, file: any, cb: any) => {
    const allowedTypes = /jpeg|jpg|png|gif/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);

    if (extname && mimetype) {
        return cb(null, true);
    } else {
        cb(new Error('Only images are allowed (jpeg, jpg, png, gif)'));
    }
};

export const uploadLogo = multer({
    storage: storage,
    limits: { fileSize: 2 * 1024 * 1024 }, // 2MB limit
    fileFilter: fileFilter
});

// Document Upload Configuration

const docFileFilter = (req: any, file: any, cb: any) => {
    const allowedTypes = /pdf|doc|docx|image|jpeg|jpg|png/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());

    // Mime type check can be tricky for some docs, so we rely mainly on ext for now or generic check
    if (extname) {
        return cb(null, true);
    } else {
        cb(new Error('Only PDF, DOC, DOCX and Images are allowed'));
    }
};

export const uploadDocument = multer({
    storage: storage,
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
    fileFilter: docFileFilter
});

// Leave Attachment Upload Configuration


export const uploadLeaveAttachment = multer({
    storage: storage,
    limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
    fileFilter: docFileFilter
});

// Signature Upload Configuration

export const uploadSignature = multer({
    storage: storage,
    limits: { fileSize: 2 * 1024 * 1024 }, // 2MB limit
    fileFilter: fileFilter
});

// Letterhead Upload Configuration

const letterheadFileFilter = (req: any, file: any, cb: any) => {
    const allowedTypes = /jpeg|jpg|png|gif|pdf/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);

    if (extname || mimetype) {
        return cb(null, true);
    } else {
        cb(new Error('Only images and PDFs are allowed (jpeg, jpg, png, gif, pdf)'));
    }
};

export const uploadLetterheadAsset = multer({
    storage: storage,
    limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
    fileFilter: letterheadFileFilter
});

// Profile Upload Configuration

export const uploadProfilePicture = multer({
    storage: storage,
    limits: { fileSize: 2 * 1024 * 1024 }, // 2MB limit
    fileFilter: fileFilter
});

// Ticket Attachment Upload Configuration (D6-B4, spec §5.2)
//
// Memory storage (no temp files), 10MB/file aur 5 files/request caps. Extension
// allowlist ke saath hard MIME deny-list - client MIME par akela bharosa nahi.
export const TICKET_ATTACHMENT_EXTENSIONS = [
    'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'txt', 'csv', 'md', 'log', 'json', 'doc', 'docx', 'xls', 'xlsx',
];

export const TICKET_ATTACHMENT_DENIED_MIME_TYPES = new Set([
    'text/html', 'image/svg+xml', 'application/javascript', 'application/x-msdownload', 'application/x-sh', 'application/x-executable',
]);

const TICKET_MAX_FILES_PER_REQUEST = 5;

const ticketAttachmentMulter = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024, files: TICKET_MAX_FILES_PER_REQUEST }, // 10MB/file, 5 files
    fileFilter: (_req, file, cb) => {
        const ext = path.extname(file.originalname || '').slice(1).toLowerCase();
        const mime = (file.mimetype || '').toLowerCase();
        if (!TICKET_ATTACHMENT_EXTENSIONS.includes(ext) || TICKET_ATTACHMENT_DENIED_MIME_TYPES.has(mime)) {
            return cb(new Error('File type not allowed'));
        }
        cb(null, true);
    },
});

/** `files` (≤5) multipart upload; multer errors ko spec ke exact messages me map karta hai. */
export const uploadTicketFiles = (req: any, res: any, next: any) => {
    ticketAttachmentMulter.array('files', TICKET_MAX_FILES_PER_REQUEST)(req, res, (err: any) => {
        if (!err) return next();
        if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'File too large (max 10MB)' });
        if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
            return res.status(400).json({ error: 'Attachment limit reached for this ticket' });
        }
        if (err.message === 'File type not allowed') return res.status(400).json({ error: 'File type not allowed' });
        return res.status(500).json({ error: 'Failed to upload attachment' });
    });
};
