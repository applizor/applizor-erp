/**
 * Integration test factories — REAL Postgres (applizor_erp_test) ke liye.
 *
 * Har factory ek overrides object leta hai, required fields unique defaults se
 * bharta hai aur shared extended Prisma client (`src/prisma/client`) se row
 * create karta hai. `cleanupFactories()` sirf inhi factory-created rows ko
 * reverse creation order (= reverse dependency order) me delete karta hai, is
 * liye suite ka baaki data untouched rehta hai.
 *
 *   const company = await companyFactory();
 *   const user = await userFactory({ companyId: company.id });
 *   const employee = await employeeFactory({ companyId: company.id, userId: user.id });
 *   // afterAll:
 *   await cleanupFactories();
 */
import { Prisma } from '@prisma/client';
import prisma from '../../src/prisma/client';

let counter = 0;

/** Unique suffix: repeated calls (aur repeated runs) unique columns par clash na karein. */
const uniqueSuffix = (): string =>
  `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export type CompanyFactoryOverrides = Partial<Prisma.CompanyUncheckedCreateInput>;
export type UserFactoryOverrides = Partial<Prisma.UserUncheckedCreateInput>;
/** Employee ka companyId required hai — caller pehle company banata hai. */
export type EmployeeFactoryOverrides = Partial<Prisma.EmployeeUncheckedCreateInput> & {
  companyId: string;
};

type TrackedModel = 'employee' | 'user' | 'company';
const trackedRows: Array<{ model: TrackedModel; id: string }> = [];

const track = (model: TrackedModel, id: string): void => {
  trackedRows.push({ model, id });
};

export const companyFactory = async (overrides: CompanyFactoryOverrides = {}) => {
  const company = await prisma.company.create({
    data: { name: `Factory Co ${uniqueSuffix()}`, ...overrides },
  });
  track('company', company.id);
  return company;
};

export const userFactory = async (overrides: UserFactoryOverrides = {}) => {
  const suffix = uniqueSuffix();
  const user = await prisma.user.create({
    data: {
      email: `factory-${suffix}@example.test`,
      password: 'not-a-real-hash',
      firstName: 'Factory',
      lastName: 'User',
      ...overrides,
    },
  });
  track('user', user.id);
  return user;
};

export const employeeFactory = async (overrides: EmployeeFactoryOverrides) => {
  const suffix = uniqueSuffix();
  const employee = await prisma.employee.create({
    data: {
      employeeId: `EMP-${suffix}`,
      firstName: 'Factory',
      lastName: 'Employee',
      email: `factory-emp-${suffix}@example.test`,
      dateOfJoining: new Date('2024-01-01'),
      ...overrides,
    },
  });
  track('employee', employee.id);
  return employee;
};

const isAlreadyGone = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';

/**
 * Tracked rows ko reverse creation order me delete karo.
 * P2025 (row pehle hi delete ho chuki) ignore hota hai; baaki errors log hote
 * hain taaki leak chhup na jaye, lekin baaki rows ki cleanup rukti nahi.
 */
export const cleanupFactories = async (): Promise<void> => {
  // Extension audit log fire-and-forget likhta hai; pending writes settle hone do.
  await new Promise((resolve) => setTimeout(resolve, 200));

  for (const row of [...trackedRows].reverse()) {
    try {
      if (row.model === 'employee') {
        await prisma.employee.delete({ where: { id: row.id } });
      } else if (row.model === 'user') {
        await prisma.user.delete({ where: { id: row.id } });
      } else {
        await prisma.company.delete({ where: { id: row.id } });
      }
    } catch (error) {
      if (isAlreadyGone(error)) continue;
      console.error(`[integration factories] ${row.model} ${row.id} delete failed:`, error);
    }
  }
  trackedRows.length = 0;
};
