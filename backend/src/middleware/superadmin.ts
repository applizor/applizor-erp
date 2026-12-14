import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth';
import { userIsPlatformAdmin } from '../utils/role-validation';

export const requireSuperAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

    // Sirf naam kaafi nahi — system role (isSystem) hona zaroori hai, warna tenant
    // apni company me "Super Admin" naam ka role bana kar platform access le sakta hai.
    const isSuperAdmin = userIsPlatformAdmin(req.user);

    if (!isSuperAdmin) {
        return res.status(403).json({ error: 'Access denied. Super Admin privileges required.' });
    }

    next();
};
