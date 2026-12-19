/**
 * Integration factories ka smoke test (REAL Postgres):
 *  - Company/User/Employee unique defaults ke saath create aur link hote hain
 *  - cleanupFactories sirf factory-created rows delete karta hai
 */
import { disconnectPrisma, prisma, uniqueSuffix } from './helpers';
import {
  cleanupFactories,
  companyFactory,
  employeeFactory,
  userFactory,
} from './factories';

describe('integration factories (real Postgres)', () => {
  afterAll(async () => {
    await cleanupFactories();
    await disconnectPrisma();
  });

  it('Company/User/Employee unique defaults ke saath create aur link hote hain', async () => {
    const company = await companyFactory();
    const user = await userFactory({ companyId: company.id });
    const employee = await employeeFactory({ companyId: company.id, userId: user.id });
    const secondEmployee = await employeeFactory({ companyId: company.id });

    expect(employee.companyId).toBe(company.id);
    expect(employee.userId).toBe(user.id);
    // Unique columns repeated calls par clash nahi karte.
    expect(secondEmployee.employeeId).not.toBe(employee.employeeId);
    expect(secondEmployee.email).not.toBe(employee.email);
  });

  it('cleanupFactories sirf factory-created rows delete karta hai', async () => {
    const factoryCompany = await companyFactory();
    const outsider = await prisma.company.create({
      data: { name: `Outsider ${uniqueSuffix()}` },
    });

    try {
      await cleanupFactories();

      const factoryGone = await prisma.company.findUnique({ where: { id: factoryCompany.id } });
      const outsiderIntact = await prisma.company.findUnique({ where: { id: outsider.id } });

      expect(factoryGone).toBeNull();
      expect(outsiderIntact).not.toBeNull();
    } finally {
      await prisma.company.delete({ where: { id: outsider.id } });
    }
  });
});
