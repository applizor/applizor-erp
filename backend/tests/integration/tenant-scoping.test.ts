/**
 * Tenant-scoping extension ka REAL Postgres par test.
 *
 * `src/prisma/client` ka extended client import hota hai - koi mock nahi.
 * Do companies (A/B) ke beech isolation, companyId auto-inject, cross-tenant
 * update/delete block, global StatutoryRule visibility aur async AuditLog.
 */
import {
  asCompany,
  disconnectPrisma,
  prisma,
  uniqueSuffix,
  waitForAuditLog,
} from './helpers';
import { cleanupFactories, companyFactory, userFactory } from './factories';

describe('tenant scoping extension (real Postgres)', () => {
  let companyA: Awaited<ReturnType<typeof companyFactory>>;
  let companyB: Awaited<ReturnType<typeof companyFactory>>;
  let userA: Awaited<ReturnType<typeof userFactory>>;
  let country: { id: string } | undefined;
  let globalRule: { id: string } | undefined;

  beforeAll(async () => {
    companyA = await companyFactory({ name: `Tenant A ${uniqueSuffix()}` });
    companyB = await companyFactory({ name: `Tenant B ${uniqueSuffix()}` });
    userA = await userFactory({ companyId: companyA.id });

    const suffix = uniqueSuffix();
    country = await prisma.country.create({
      data: { name: `Testland ${suffix}`, code: `T${suffix.slice(0, 8).toUpperCase()}` },
    });
    // Global rule: companyId NULL - sab tenants ko dikhna chahiye.
    globalRule = await prisma.statutoryRule.create({
      data: {
        countryId: country.id,
        companyId: null,
        code: 'pf',
        name: 'Global PF',
        category: 'retirement',
        ruleType: 'percentage',
        effectiveFrom: new Date('2020-01-01'),
      },
    });
  });

  afterAll(async () => {
    if (country?.id) {
      await prisma.statutoryRule.deleteMany({ where: { countryId: country.id } });
      await prisma.country.delete({ where: { id: country.id } });
    }
    await cleanupFactories();
    await disconnectPrisma();
  });

  it('create par active tenant ka companyId auto-inject hota hai', async () => {
    const client = await asCompany(companyA.id, () =>
      prisma.client.create({ data: { name: `Auto Inject ${uniqueSuffix()}` } as any })
    );

    expect(client.companyId).toBe(companyA.id);
  });

  it('findMany/findUnique sirf apne tenant ka data dete hain', async () => {
    const suffix = uniqueSuffix();
    const aClient = await asCompany(companyA.id, () =>
      prisma.client.create({ data: { name: `Iso A ${suffix}` } as any })
    );
    const bClient = await asCompany(companyB.id, () =>
      prisma.client.create({ data: { name: `Iso B ${suffix}` } as any })
    );

    const seenByA = await asCompany(companyA.id, () =>
      prisma.client.findMany({ where: { name: { contains: suffix } } })
    );
    const seenByB = await asCompany(companyB.id, () =>
      prisma.client.findMany({ where: { name: { contains: suffix } } })
    );

    expect(seenByA.map((c) => c.id)).toEqual([aClient.id]);
    expect(seenByB.map((c) => c.id)).toEqual([bClient.id]);

    // B ke context me A ka record id se bhi nahi milega.
    const crossTenant = await asCompany(companyB.id, () =>
      prisma.client.findUnique({ where: { id: aClient.id } })
    );
    expect(crossTenant).toBeNull();
  });

  it('cross-tenant update/delete block hote hain (record intact rehta hai)', async () => {
    const originalName = `Scoped ${uniqueSuffix()}`;
    const aClient = await asCompany(companyA.id, () =>
      prisma.client.create({ data: { name: originalName } as any })
    );

    await expect(
      asCompany(companyB.id, () =>
        prisma.client.update({ where: { id: aClient.id }, data: { name: 'hijacked' } })
      )
    ).rejects.toThrow();

    await expect(
      asCompany(companyB.id, () => prisma.client.delete({ where: { id: aClient.id } }))
    ).rejects.toThrow();

    const stillThere = await asCompany(companyA.id, () =>
      prisma.client.findUnique({ where: { id: aClient.id } })
    );
    expect(stillThere?.name).toBe(originalName);
  });

  it('global StatutoryRule (companyId null) har tenant ko dikhti hai, doosre tenant ki nahi', async () => {
    const bRule = await asCompany(companyB.id, () =>
      prisma.statutoryRule.create({
        data: {
          countryId: country!.id,
          code: 'esi',
          name: 'B-only ESI',
          category: 'health',
          ruleType: 'percentage',
          effectiveFrom: new Date('2020-01-01'),
        },
      })
    );

    const visibleToA = await asCompany(companyA.id, () =>
      prisma.statutoryRule.findMany({ where: { countryId: country!.id } })
    );
    const ids = visibleToA.map((r) => r.id);

    expect(ids).toContain(globalRule!.id);
    expect(ids).not.toContain(bRule.id);

    // findUnique bhi rewrite ho kar global row dhundh leta hai.
    const globalById = await asCompany(companyA.id, () =>
      prisma.statutoryRule.findUnique({ where: { id: globalRule!.id } })
    );
    expect(globalById?.id).toBe(globalRule!.id);
  });

  it('mutation ke baad AuditLog row likhi jati hai (async wait)', async () => {
    const lead = await asCompany(companyA.id, userA.id, () =>
      prisma.lead.create({ data: { name: `Audit Lead ${uniqueSuffix()}` } as any })
    );

    const log = await waitForAuditLog({
      companyId: companyA.id,
      action: 'CREATE_LEAD',
      entityId: lead.id,
    });

    expect(log.module).toBe('Lead');
    expect(log.userId).toBe(userA.id);
  });
});
