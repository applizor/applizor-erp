import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * MC-1: multi-country statutory rule shapes.
 *
 * Har rule row me teen country-semantics fields explicitly hote hain:
 *   - wageBaseType: 'gross' | 'basic'   -> kis wage par rule lagta hai
 *   - period:       'monthly' | 'annual' -> annual rules annual wage par slab/ceiling compare karte hain,
 *                                          phir amount /12 (monthly deduction)
 *   - slabMode:     'flat' | 'marginal'  -> marginal = progressive bands (har band ka sirf andar aaya hissa)
 *
 * Effective-dated behaviour: `getActiveRules` per code sabse naya `effectiveFrom` rakhta hai
 * (company override uske upar). Ye seed sirf missing rows insert karta hai - existing DB row ko
 * kabhi rewrite nahi karta; shape badalne par nayi effective date ke saath row add hoti hai.
 */

async function seedIndiaRules() {
  const india = await prisma.country.findUnique({ where: { code: 'IN' } });
  if (!india) { console.log('⚠ India not found, skipping'); return; }

  const rules = [
    {
      code: 'pf',
      name: 'Provident Fund',
      category: 'retirement',
      ruleType: 'percentage',
      employeeRate: 12,
      employerRate: 12,
      wageCeiling: 15000,
      // PF basic par, monthly, statutory ceiling ke saath.
      wageBaseType: 'basic',
      period: 'monthly',
      slabMode: 'flat',
      effectiveFrom: new Date('2024-04-01'),
    },
    {
      code: 'esi',
      name: 'Employee State Insurance',
      category: 'health',
      ruleType: 'percentage',
      employeeRate: 0.75,
      employerRate: 3.25,
      wageCeiling: 21000,
      // ESI gross par, monthly; gross > ceiling ho to contribution 0 (health ceiling rule).
      wageBaseType: 'gross',
      period: 'monthly',
      slabMode: 'flat',
      effectiveFrom: new Date('2024-04-01'),
    },
    {
      code: 'pt',
      name: 'Professional Tax',
      category: 'tax',
      ruleType: 'slab',
      slabData: {
        'Maharashtra': [
          { min: 0, max: 10000, amount: 0 },
          { min: 10001, max: 25000, amount: 200, exceptionMonth: 2, exceptionAmount: 300 },
          { min: 25001, max: 75000, amount: 300, exceptionMonth: 2, exceptionAmount: 400 },
          { min: 75001, max: Infinity, amount: 300, exceptionMonth: 2, exceptionAmount: 400 },
        ],
        'Karnataka': [
          { min: 0, max: 15000, amount: 0 },
          { min: 15001, max: 50000, amount: 150 },
          { min: 50001, max: 75000, amount: 300 },
          { min: 75001, max: 100000, amount: 500 },
          { min: 100001, max: Infinity, amount: 700 },
        ],
        'Tamil Nadu': [
          { min: 0, max: 3500, amount: 0 },
          { min: 3501, max: 5000, amount: 10 },
          { min: 5001, max: 6000, amount: 25 },
          { min: 6001, max: 10000, amount: 55 },
          { min: 10001, max: 15000, amount: 100 },
          { min: 15001, max: 20000, amount: 160 },
          { min: 20001, max: Infinity, amount: 200 },
        ],
        'Delhi': [
          { min: 0, max: 25000, amount: 0 },
          { min: 25001, max: Infinity, amount: 200 },
        ],
      },
      // PT gross par, monthly, flat state-keyed slabs (ptState se array unwrap hota hai).
      wageBaseType: 'gross',
      period: 'monthly',
      slabMode: 'flat',
      effectiveFrom: new Date('2024-04-01'),
    },
  ];

  for (const rule of rules) {
    const existing = await prisma.statutoryRule.findFirst({
      where: { countryId: india.id, code: rule.code, effectiveFrom: rule.effectiveFrom }
    });
    if (!existing) {
      await prisma.statutoryRule.create({
        data: { ...rule, countryId: india.id }
      });
    }
  }
  console.log(`✓ Seeded ${rules.length} Indian statutory rules`);
}

async function seedUSRules() {
  const us = await prisma.country.findUnique({ where: { code: 'US' } });
  if (!us) { console.log('⚠ US not found, skipping'); return; }

  const rules = [
    {
      code: 'social_security',
      name: 'Social Security',
      category: 'retirement',
      ruleType: 'percentage',
      employeeRate: 6.2,
      employerRate: 6.2,
      // 2025 Social Security wage base (annual ceiling).
      wageCeiling: 176100,
      wageBaseType: 'gross',
      period: 'annual',
      slabMode: 'flat',
      effectiveFrom: new Date('2025-01-01'),
    },
    {
      code: 'medicare',
      name: 'Medicare',
      category: 'health',
      ruleType: 'percentage',
      employeeRate: 1.45,
      employerRate: 1.45,
      // Medicare gross par, monthly, koi wage ceiling nahi.
      wageBaseType: 'gross',
      period: 'monthly',
      slabMode: 'flat',
      effectiveFrom: new Date('2025-01-01'),
    },
    {
      code: 'federal_tax',
      name: 'Federal Income Tax',
      category: 'tax',
      ruleType: 'slab',
      // 2025 single filer brackets, standard deduction $15,000 ko 0% band ke roop me.
      slabData: [
        { min: 0, max: 15000, rate: 0 },
        { min: 15000, max: 26925, rate: 10 },
        { min: 26925, max: 63475, rate: 12 },
        { min: 63475, max: 118350, rate: 22 },
        { min: 118350, max: 212300, rate: 24 },
        { min: 212300, max: 265525, rate: 32 },
        { min: 265525, max: 641350, rate: 35 },
        { min: 641350, max: Infinity, rate: 37 },
      ],
      wageBaseType: 'gross',
      period: 'annual',
      slabMode: 'marginal',
      effectiveFrom: new Date('2025-01-01'),
    },
  ];

  for (const rule of rules) {
    const existing = await prisma.statutoryRule.findFirst({
      where: { countryId: us.id, code: rule.code, effectiveFrom: rule.effectiveFrom }
    });
    if (!existing) {
      await prisma.statutoryRule.create({
        data: { ...rule, countryId: us.id }
      });
    }
  }
  console.log(`✓ Seeded ${rules.length} US statutory rules`);
}

async function seedUKRules() {
  const uk = await prisma.country.findUnique({ where: { code: 'GB' } });
  if (!uk) { console.log('⚠ UK not found, skipping'); return; }

  const rules = [
    {
      code: 'nic',
      name: 'National Insurance Contributions',
      category: 'social',
      ruleType: 'slab',
      // 2025-26 employee NIC: primary threshold £1,048/mo, 8% band, 2% above UEL £4,189/mo.
      slabData: [
        { min: 0, max: 1048, rate: 0 },
        { min: 1048, max: 4189, rate: 8 },
        { min: 4189, max: Infinity, rate: 2 },
      ],
      wageBaseType: 'gross',
      period: 'monthly',
      slabMode: 'marginal',
      effectiveFrom: new Date('2025-04-06'),
    },
    {
      code: 'paye',
      name: 'Pay As You Earn',
      category: 'tax',
      ruleType: 'slab',
      // PAYE annual bands (personal allowance 0% band samet), progressive.
      slabData: [
        { min: 0, max: 12570, rate: 0 },
        { min: 12570, max: 50270, rate: 20 },
        { min: 50270, max: 125140, rate: 40 },
        { min: 125140, max: Infinity, rate: 45 },
      ],
      wageBaseType: 'gross',
      period: 'annual',
      slabMode: 'marginal',
      effectiveFrom: new Date('2025-04-06'),
    },
  ];

  for (const rule of rules) {
    const existing = await prisma.statutoryRule.findFirst({
      where: { countryId: uk.id, code: rule.code, effectiveFrom: rule.effectiveFrom }
    });
    if (!existing) {
      await prisma.statutoryRule.create({
        data: { ...rule, countryId: uk.id }
      });
    }
  }
  console.log(`✓ Seeded ${rules.length} UK statutory rules`);
}

async function seedUAERules() {
  const uae = await prisma.country.findUnique({ where: { code: 'AE' } });
  if (!uae) { console.log('⚠ UAE not found, skipping'); return; }

  const rules = [
    {
      code: 'social_security',
      name: 'Social Security (UAE Nationals)',
      category: 'social',
      ruleType: 'percentage',
      employeeRate: 5,
      employerRate: 12.5,
      // MC-HYBRID-A: sirf UAE nationals (eligibility data-driven; expat par rule skip).
      // TODO: GCC extension (SA/QA/OM/BH/KW) - per-country nationality lists baad me.
      eligibility: { nationalities: ['AE'] },
      wageBaseType: 'gross',
      period: 'monthly',
      slabMode: 'flat',
      effectiveFrom: new Date('2026-01-01'),
    },
  ];

  for (const rule of rules) {
    const existing = await prisma.statutoryRule.findFirst({
      where: { countryId: uae.id, code: rule.code, effectiveFrom: rule.effectiveFrom }
    });
    if (!existing) {
      await prisma.statutoryRule.create({
        data: { ...rule, countryId: uae.id }
      });
    }
  }
  console.log(`✓ Seeded ${rules.length} UAE statutory rules`);
}

async function seedSGRules() {
  const sg = await prisma.country.findUnique({ where: { code: 'SG' } });
  if (!sg) { console.log('⚠ Singapore not found, skipping'); return; }

  // Ordinary Wage ceiling: 2026 se S$8,000 - knowledge-based, cpf.gov.sg se verify karo
  // (is checkout me docs/research available nahi hai).
  const CPF_OW_CEILING = 8000;
  const cpfBase = {
    code: 'cpf',
    name: 'Central Provident Fund',
    category: 'retirement',
    ruleType: 'percentage',
    wageBaseType: 'gross',
    period: 'monthly',
    slabMode: 'flat',
  };

  const rules = [
    {
      ...cpfBase,
      employeeRate: 20,
      employerRate: 17,
      // 2025 flat row (legacy) - eligibility rows ise override karte hain.
      wageCeiling: 6000,
      effectiveFrom: new Date('2025-01-01'),
    },
    // MC-HYBRID-A: 2026 age-band rates (cpf.gov.sg fetched 2026-12-17).
    // Age whole years hai, bands non-overlapping (55/56 boundary etc. official
    // "above 55 to 60" wording ka integer interpretation).
    {
      ...cpfBase, wageCeiling: CPF_OW_CEILING,
      employeeRate: 20, employerRate: 17,
      eligibility: { maxAge: 55 },
      effectiveFrom: new Date('2026-01-01'),
    },
    {
      ...cpfBase, wageCeiling: CPF_OW_CEILING,
      employeeRate: 18, employerRate: 16,
      eligibility: { minAge: 56, maxAge: 60 },
      effectiveFrom: new Date('2026-01-01'),
    },
    {
      ...cpfBase, wageCeiling: CPF_OW_CEILING,
      employeeRate: 12.5, employerRate: 12.5,
      eligibility: { minAge: 61, maxAge: 65 },
      effectiveFrom: new Date('2026-01-01'),
    },
    {
      ...cpfBase, wageCeiling: CPF_OW_CEILING,
      employeeRate: 7.5, employerRate: 9,
      eligibility: { minAge: 66, maxAge: 70 },
      effectiveFrom: new Date('2026-01-01'),
    },
    {
      ...cpfBase, wageCeiling: CPF_OW_CEILING,
      employeeRate: 5, employerRate: 7.5,
      eligibility: { minAge: 71 },
      effectiveFrom: new Date('2026-01-01'),
    },
  ];

  for (const rule of rules) {
    // Ek hi code+date par multiple age bands hoti hain - eligibility shape se match karo.
    const existing = await prisma.statutoryRule.findMany({
      where: { countryId: sg.id, code: rule.code, effectiveFrom: rule.effectiveFrom }
    });
    const shapeKey = (row: any) => JSON.stringify(row.eligibility ?? null);
    if (!existing.some((row: any) => shapeKey(row) === shapeKey(rule))) {
      await prisma.statutoryRule.create({
        data: { ...rule, countryId: sg.id }
      });
    }
  }
  console.log(`✓ Seeded ${rules.length} Singapore statutory rules`);
}

async function main() {
  console.log('\n📋 Seeding Statutory Rules...\n');
  await seedIndiaRules();
  await seedUSRules();
  await seedUKRules();
  await seedUAERules();
  await seedSGRules();
  console.log('\n✅ Statutory rules seeding complete!\n');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
