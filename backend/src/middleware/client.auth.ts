import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { JWT_SECRET, passwordFingerprint } from '../utils/jwt';
import prisma from '../prisma/client';

export interface ClientAuthRequest extends Request {
    clientId?: string;
    client?: any;
    files?: any; // Add files for multer compatibility in controllers
}

export const authenticateClient = async (
    req: ClientAuthRequest,
    res: Response,
    next: NextFunction
) => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const token = authHeader.startsWith('Bearer ')
            ? authHeader.replace('Bearer ', '')
            : authHeader;

        if (!token) {
            return res.status(401).json({ error: 'Token not provided' });
        }

        const decoded = jwt.verify(token, JWT_SECRET) as { userId: string; pwd?: string };

        if (!decoded || !decoded.userId) {
            return res.status(401).json({ error: 'Invalid token payload' });
        }

        // Check Client Table (include sirf company relation; saare scalars,
        // including password, row me aate hain)
        const client = await prisma.client.findFirst({
            where: { id: decoded.userId, status: 'active', portalAccess: true },
            include: { company: true }
        });

        if (!client) {
            return res.status(401).json({ error: 'Client not found or access revoked' });
        }

        // Password badalne par purane client JWT revoke: token ka `pwd` claim
        // current password hash ke fingerprint se match karna chahiye.
        // Legacy claim-less tokens aur bina password wale clients allow.
        if (decoded.pwd && client.password && decoded.pwd !== passwordFingerprint(client.password)) {
            return res.status(401).json({ error: 'Session expired, please login again' });
        }

        req.clientId = decoded.userId;
        req.client = client;
        next();
    } catch (error: any) {
        if (error.name === 'TokenExpiredError') {
            return res.status(401).json({ error: 'Token expired' });
        }
        return res.status(401).json({ error: 'Authentication failed' });
    }
};
