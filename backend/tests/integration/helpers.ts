/**
 * Integration test helpers — REAL Postgres (applizor_erp_test) ke saath.
 *
 * Ye helpers real extended Prisma client (`src/prisma/client`) import karte hain,
 * isliye tenant-scoping extension ka actual behaviour DB par test hota hai,
 * mocked client par nahi.
 */
import { Prisma } from '@prisma/client';
import prisma from '../../src/prisma/client';
import { companyContextStore } from '../../src/utils/context';

export { prisma };

/** Unique suffix taaki repeated/parallel runs unique columns par clash na karein. */
export const uniqueSuffix = (): string =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

const trackedCompanyIds = new Set<string>();
const trackedUserIds = new Set<string>();

export const trackCompany = (id: string): void => {
  trackedCompanyIds.add(id);
};

/**
 * Callback ko tenant context (AsyncLocalStorage) me chalao.
 *
 *   await asCompany(companyId, () => prisma.client.findMany())
 *   await asCompany(companyId, userId, () => prisma.client.create({ ... }))
 *
 * IMPORTANT: callback ka promise ANDAR await hota hai. PrismaPromise lazy hai -
 * agar use context ke bahar await kiya jaye to query execution ke waqt ALS
 * store available nahi hota aur tenant filter lag hi nahi pata.
 */
export const asCompany = async <T>(
  companyId: string,
  userIdOrFn: string | (() => T | Promise<T>),
  maybeFn?: () => T | Promise<T>
): Promise<T> => {
  const userId = typeof userIdOrFn === 'string' ? userIdOrFn : undefined;
  const fn = typeof userIdOrFn === 'function' ? userIdOrFn : maybeFn;
  if (!fn) throw new Error('asCompany: callback zaroori hai');
  return companyContextStore.run({ companyId, userId }, async () => await fn());
};

/** Test company banao aur cleanup ke liye track karo. */
export const createTestCompany = async (label = 'Integration Test Co') => {
  const company = await prisma.company.create({
    data: { name: `${label} ${uniqueSuffix()}` },
  });
  trackCompany(company.id);
  return company;
};

/** Test user banao (AuditLog.userId FK valid rahe). */
export const createTestUser = async (companyId: string, firstName = 'Test') => {
  const suffix = uniqueSuffix();
  const user = await prisma.user.create({
    data: {
      email: `it-${suffix}@example.test`,
      password: 'not-a-real-hash',
      firstName,
      lastName: 'User',
      companyId,
    },
  });
  trackedUserIds.add(user.id);
  return user;
};

/**
 * Extension audit log fire-and-forget likhta hai; row aane tak short poll karo.
 */
export const waitForAuditLog = async (
  where: Prisma.AuditLogWhereInput,
  timeoutMs = 3000
) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const log = await prisma.auditLog.findFirst({
      where,
      orderBy: { createdAt: 'desc' },
    });
    if (log) return log;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(
    `AuditLog ${timeoutMs}ms ke andar nahi mila: ${JSON.stringify(where)}`
  );
};

/**
 * afterAll cleanup: pending async audit writes ko settle hone do, phir tracked
 * test companies delete karo (cascade unka data hata deta hai).
 */
export const cleanupTestCompanies = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 200));
  for (const id of trackedCompanyIds) {
    try {
      await prisma.company.delete({ where: { id } });
    } catch (error) {
      console.error(`[integration cleanup] company ${id} delete failed:`, error);
    }
  }
  trackedCompanyIds.clear();

  // Company delete ke baad users ka companyId null ho jata hai (SetNull) - unhe alag se hatao.
  for (const id of trackedUserIds) {
    try {
      await prisma.user.delete({ where: { id } });
    } catch (error) {
      console.error(`[integration cleanup] user ${id} delete failed:`, error);
    }
  }
  trackedUserIds.clear();
};

/** Jest ko clean exit dene ke liye pool band karo (afterAll ke end me). */
export const disconnectPrisma = async (): Promise<void> => {
  await prisma.$disconnect();
};
