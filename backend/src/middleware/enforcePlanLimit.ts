import { Request, Response, NextFunction } from 'express';
import prisma from '../prisma/client';

type LimitType = 'maxUsers' | 'maxStorageGb';

interface LimitResult {
  allowed: boolean;
  message?: string;
}

const MODULE_ALIASES: Record<string, string[]> = {
  crm: ['crm', 'clients', 'leads'],
  clients: ['clients', 'crm'],
  hrms: ['hrms', 'employees', 'attendance', 'leaves'],
  employees: ['employees', 'hrms'],
  payroll: ['payroll'],
  projects: ['projects', 'tasks'],
  accounting: ['accounting'],
  recruitment: ['recruitment'],
  lms: ['lms'],
  invoices: ['invoices', 'billing'],
};

async function getSubscription(companyId: string) {
  return prisma.tenantSubscription.findUnique({
    where: { companyId },
    include: { plan: true },
  });
}

function hasModuleEnabled(modules: unknown, moduleName: string): boolean {
  const aliases = MODULE_ALIASES[moduleName] || [moduleName];
  const keysToCheck = new Set([moduleName, ...aliases].map((k) => k.toLowerCase()));

  if (Array.isArray(modules)) {
    return modules.some((m) => keysToCheck.has(String(m).toLowerCase()));
  }
  if (modules && typeof modules === 'object') {
    const map = modules as Record<string, boolean>;
    return Array.from(keysToCheck).some((key) => !!map[key]);
  }
  return false;
}

/**
 * Date-aware expiry check. Status string 'active'/'trial' hone ke bawajood
 * trialEndsAt/currentPeriodEnd past ho sakta hai (write-only dates pehle).
 * Null dates = purana behaviour (allow).
 */
export function subscriptionExpiryMessage(
  subscription: { status: string; trialEndsAt?: Date | string | null; currentPeriodEnd?: Date | string | null },
  now: Date = new Date(),
): string | null {
  if (subscription.status === 'trial' && subscription.trialEndsAt && new Date(subscription.trialEndsAt) < now) {
    return 'Trial expired';
  }
  if (subscription.status === 'active' && subscription.currentPeriodEnd && new Date(subscription.currentPeriodEnd) < now) {
    return 'Subscription expired';
  }
  return null;
}

export async function checkLimit(companyId: string, limitType: LimitType): Promise<LimitResult> {
  const subscription = await getSubscription(companyId);

  if (!subscription || !subscription.plan) {
    return { allowed: false, message: 'No active subscription. Contact admin.' };
  }

  if (subscription.status !== 'active' && subscription.status !== 'trial') {
    return { allowed: false, message: `Subscription is ${subscription.status}. Contact admin.` };
  }

  const expiryMessage = subscriptionExpiryMessage(subscription);
  if (expiryMessage) {
    return { allowed: false, message: expiryMessage };
  }

  const plan = subscription.plan;

  switch (limitType) {
    case 'maxUsers': {
      // Seat limit covers both login users and employee records
      const [userCount, employeeCount] = await Promise.all([
        prisma.user.count({ where: { companyId } }),
        prisma.employee.count({ where: { companyId } }),
      ]);
      const count = Math.max(userCount, employeeCount);
      if (count >= plan.maxUsers) {
        return { allowed: false, message: `User limit reached (${plan.maxUsers}/${plan.maxUsers}). Upgrade your plan.` };
      }
      return { allowed: true };
    }
    case 'maxStorageGb': {
      const totalBytes = await prisma.document.aggregate({
        where: { companyId },
        _sum: { fileSize: true },
      });
      const usedMb = (totalBytes._sum.fileSize || 0) / (1024 * 1024);
      const limitMb = plan.maxStorageGb * 1024;
      if (usedMb >= limitMb) {
        return { allowed: false, message: `Storage limit reached (${Math.round(usedMb)}MB / ${limitMb}MB). Upgrade your plan.` };
      }
      return { allowed: true };
    }
    default:
      return { allowed: true };
  }
}

export function enforcePlanLimit(limitType: LimitType) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const companyId = (req as any).user?.companyId;
    if (!companyId) return next();

    const result = await checkLimit(companyId, limitType);
    if (!result.allowed) {
      return _res.status(403).json({ error: result.message });
    }
    next();
  };
}

export async function getPlanFeatures(companyId: string): Promise<Record<string, boolean>> {
  const subscription = await getSubscription(companyId);
  if (!subscription?.plan?.features) return {};
  return (subscription.plan.features as Record<string, boolean>) || {};
}

export function requireFeature(featureName: string) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const companyId = (req as any).user?.companyId;
    if (!companyId) return next();

    const subscription = await getSubscription(companyId);
    if (!subscription?.plan?.features) {
      return _res.status(403).json({
        error: `"${featureName}" feature is not included in your ${subscription?.plan?.name || 'current'} plan. Upgrade to unlock.`,
      });
    }

    const features = subscription.plan.features as Record<string, boolean>;
    if (!features[featureName]) {
      return _res.status(403).json({
        error: `"${featureName}" feature is not included in your ${subscription.plan.name} plan. Upgrade to unlock.`,
      });
    }

    next();
  };
}

export function requireModule(moduleName: string) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const companyId = (req as any).user?.companyId;
    if (!companyId) return next();

    const subscription = await getSubscription(companyId);
    if (!subscription?.plan?.enabledModules) return next();

    if (!hasModuleEnabled(subscription.plan.enabledModules, moduleName)) {
      return _res.status(403).json({
        error: `"${moduleName}" module is not included in your ${subscription.plan.name} plan. Upgrade to unlock.`,
      });
    }
    next();
  };
}
