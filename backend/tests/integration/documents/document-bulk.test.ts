/**
 * D12-B3: bulk document generation - REAL Postgres par.
 *
 * Spec §5.1 row 3, §5.2 documents rules, §5.4 edge cases:
 *  - request validation (templateId, 1..25 deduped employeeIds)
 *  - template company-scoped 404
 *  - per-item results + summary, partial failure kisi item ko abort nahi karta
 *  - Document.companyId hamesha caller ki company
 *  - single `/publish` path shared helper par chalta hai aur cross-tenant
 *    employee ab 404 deta hai
 *
 * Controllers directly call hote hain (baaki integration suites ki tarah) real
 * extended Prisma client ke saath; sirf external I/O (PDF/storage/email) mock
 * hoti hai taaki DB behaviour asli rahe.
 */
import { bulkGenerateDocuments } from '@/controllers/document-bulk.controller';
import { createDocument } from '@/controllers/document.controller';
import { PDFService } from '@/services/pdf.service';
import { StorageService } from '@/services/storage.service';
import { asCompany, disconnectPrisma, prisma, uniqueSuffix } from '../helpers';
import { cleanupFactories, companyFactory, employeeFactory, userFactory } from '../factories';

jest.mock('@/services/pdf.service', () => ({
  PDFService: { generateGenericPDF: jest.fn(), getImageBase64: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({
  StorageService: { uploadFile: jest.fn(), getFileBuffer: jest.fn(), deleteFile: jest.fn() },
}));
jest.mock('@/services/email.service', () => ({
  notifyDocumentStatus: jest.fn(),
}));

const resMock = () => {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  res.setHeader = jest.fn();
  return res;
};

const reqFor = (user: any, overrides: Record<string, any> = {}) =>
  ({ user, userId: user.id, params: {}, query: {}, body: {}, ...overrides } as any);

const userWithDocumentPermissions = (
  id: string,
  companyId: string,
  levels: Partial<Record<'createLevel' | 'readLevel' | 'updateLevel' | 'deleteLevel', string>> = {}
) => ({
  id,
  companyId,
  roles: [
    {
      role: {
        name: 'HR Manager',
        permissions: [
          { module: 'Document', createLevel: 'all', readLevel: 'all', updateLevel: 'all', deleteLevel: 'all', ...levels },
        ],
      },
    },
  ],
});

/** Controller ko tenant context me chalao (real request middleware jaisa). */
const run = async (handler: any, req: any) => {
  const res = resMock();
  await asCompany(req.user.companyId, req.userId, () => handler(req, res));
  return res;
};

const statusOf = (res: any): number => res.status.mock.calls[0]?.[0] ?? 200;
const bodyOf = (res: any): any => res.json.mock.calls[0]?.[0];

describe('document bulk generation (real Postgres)', () => {
  let companyA: Awaited<ReturnType<typeof companyFactory>>;
  let companyB: Awaited<ReturnType<typeof companyFactory>>;
  let userA: Awaited<ReturnType<typeof userFactory>>;
  let userB: Awaited<ReturnType<typeof userFactory>>;
  let empA1: Awaited<ReturnType<typeof employeeFactory>>;
  let empA2: Awaited<ReturnType<typeof employeeFactory>>;
  let empB: Awaited<ReturnType<typeof employeeFactory>>;
  let templateA: any;
  let templateB: any;
  let emptyTemplateA: any;

  beforeAll(async () => {
    companyA = await companyFactory({ name: `Doc Bulk Co A ${uniqueSuffix()}` });
    companyB = await companyFactory({ name: `Doc Bulk Co B ${uniqueSuffix()}` });
    userA = await userFactory({ companyId: companyA.id });
    userB = await userFactory({ companyId: companyB.id });
    empA1 = await employeeFactory({ companyId: companyA.id });
    empA2 = await employeeFactory({ companyId: companyA.id });
    empB = await employeeFactory({ companyId: companyB.id });

    const makeTemplate = (companyId: string, userId: string, data: Record<string, any> = {}) =>
      asCompany(companyId, userId, () =>
        prisma.documentTemplate.create({
          data: {
            companyId,
            name: `Bulk Tpl ${uniqueSuffix()}`,
            type: 'experience',
            content: '<p>[EMPLOYEE_NAME] [COMPANY_NAME]</p>',
            variables: [],
            ...data,
          },
        })
      );

    templateA = await makeTemplate(companyA.id, userA.id);
    templateB = await makeTemplate(companyB.id, userB.id);
    emptyTemplateA = await makeTemplate(companyA.id, userA.id, { content: null, filePath: null });
  });

  beforeEach(() => {
    (PDFService.generateGenericPDF as jest.Mock).mockResolvedValue(Buffer.from('pdf'));
    (StorageService.uploadFile as jest.Mock).mockImplementation(async (_buf: Buffer, key: string) => key);
    (StorageService.getFileBuffer as jest.Mock).mockResolvedValue(null);
    (StorageService.deleteFile as jest.Mock).mockResolvedValue(undefined);
  });

  afterAll(async () => {
    await cleanupFactories();
    await disconnectPrisma();
  });

  it('permission: Document/create na ho to 403 aur kuch process nahi hota', async () => {
    const res = await run(
      bulkGenerateDocuments,
      reqFor({ id: userA.id, companyId: companyA.id, roles: [] }, {
        body: { templateId: templateA.id, employeeIds: [empA1.id] },
      })
    );

    expect(statusOf(res)).toBe(403);
    expect(bodyOf(res).error).toBe('Access denied: No create rights for Document');
    expect(PDFService.generateGenericPDF).not.toHaveBeenCalled();
  });

  it('request validation: templateId aur 1..25 deduped employeeIds', async () => {
    const user = userWithDocumentPermissions(userA.id, companyA.id);
    const withBody = (body: any) => run(bulkGenerateDocuments, reqFor(user, { body }));

    let res = await withBody({ employeeIds: [empA1.id] });
    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res).error).toBe('templateId is required');

    res = await withBody({ templateId: templateA.id });
    expect(bodyOf(res).error).toBe('employeeIds must contain between 1 and 25 employee ids');

    res = await withBody({ templateId: templateA.id, employeeIds: [] });
    expect(bodyOf(res).error).toBe('employeeIds must contain between 1 and 25 employee ids');

    res = await withBody({ templateId: templateA.id, employeeIds: [empA1.id, 42] });
    expect(bodyOf(res).error).toBe('employeeIds must contain between 1 and 25 employee ids');

    // 26 unique ids -> 400, kuch bhi process nahi hua
    res = await withBody({
      templateId: templateA.id,
      employeeIds: Array.from({ length: 26 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`),
    });
    expect(statusOf(res)).toBe(400);
    expect(bodyOf(res).error).toBe('employeeIds must contain between 1 and 25 employee ids');
    expect(PDFService.generateGenericPDF).not.toHaveBeenCalled();

    // 26 entries par 25 unique -> dedupe ke baad valid
    res = await withBody({
      templateId: templateA.id,
      employeeIds: Array.from({ length: 26 }, (_, i) => `00000000-0000-0000-0000-${String(Math.min(i, 24)).padStart(12, '0')}`),
    });
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).summary.requested).toBe(25);
  });

  it('cross-tenant template -> 404 Template not found', async () => {
    const user = userWithDocumentPermissions(userA.id, companyA.id);
    const res = await run(
      bulkGenerateDocuments,
      reqFor(user, { body: { templateId: templateB.id, employeeIds: [empA1.id] } })
    );

    expect(statusOf(res)).toBe(404);
    expect(bodyOf(res).error).toBe('Template not found');
  });

  it('mixed batch: valid succeeded, other-tenant + unknown not_found, companyId caller ki', async () => {
    const user = userWithDocumentPermissions(userA.id, companyA.id);
    const unknownId = '00000000-0000-0000-0000-000000000000';
    const res = await run(
      bulkGenerateDocuments,
      reqFor(user, { body: { templateId: templateA.id, employeeIds: [empA1.id, empB.id, unknownId] } })
    );

    expect(statusOf(res)).toBe(200);
    const body = bodyOf(res);
    expect(body.summary).toEqual({ requested: 3, succeeded: 1, skipped: 0, notFound: 2, failed: 0 });

    const byId = Object.fromEntries(body.results.map((r: any) => [r.id, r]));
    expect(byId[empA1.id].status).toBe('succeeded');
    expect(byId[empA1.id].documentId).toBeTruthy();
    expect(byId[empB.id]).toEqual({ id: empB.id, status: 'not_found' });
    expect(byId[unknownId]).toEqual({ id: unknownId, status: 'not_found' });

    const created = await asCompany(companyA.id, () =>
      prisma.document.findUnique({ where: { id: byId[empA1.id].documentId } })
    );
    expect(created?.companyId).toBe(companyA.id);
    expect(created?.employeeId).toBe(empA1.id);
    expect(created?.status).toBe('pending_signature');
    expect(created?.filePath).toContain(`documents/${companyA.id}/`);

    // Dusre tenant ke employee ke liye koi document nahi bana
    const leaked = await asCompany(companyB.id, () =>
      prisma.document.findMany({ where: { employeeId: empB.id } })
    );
    expect(leaked).toHaveLength(0);
  });

  it('duplicate ids dedupe hote hain (ek hi baar process)', async () => {
    const user = userWithDocumentPermissions(userA.id, companyA.id);
    const res = await run(
      bulkGenerateDocuments,
      reqFor(user, { body: { templateId: templateA.id, employeeIds: [empA1.id, empA1.id, empA2.id] } })
    );

    const body = bodyOf(res);
    expect(body.summary.requested).toBe(2);
    expect(body.summary.succeeded).toBe(2);
    expect(body.results).toHaveLength(2);
    expect(PDFService.generateGenericPDF).toHaveBeenCalledTimes(2);
    expect(body.results.map((r: any) => r.id)).toEqual([empA1.id, empA2.id]);
  });

  it('partial failure: ek item fail ho to baaki process hote hain (no cross-item abort)', async () => {
    const user = userWithDocumentPermissions(userA.id, companyA.id);
    (StorageService.uploadFile as jest.Mock).mockRejectedValueOnce(new Error('s3 down'));

    const res = await run(
      bulkGenerateDocuments,
      reqFor(user, { body: { templateId: templateA.id, employeeIds: [empA1.id, empA2.id] } })
    );

    expect(statusOf(res)).toBe(200);
    const body = bodyOf(res);
    expect(body.summary).toEqual({ requested: 2, succeeded: 1, skipped: 0, notFound: 0, failed: 1 });
    expect(body.results[0]).toEqual({ id: empA1.id, status: 'failed', error: 'Document generation failed' });
    expect(body.results[1].status).toBe('succeeded');
    expect(body.results[1].id).toBe(empA2.id);
  });

  it('template me content aur filePath dono na ho to per-item failed "Content missing"', async () => {
    const user = userWithDocumentPermissions(userA.id, companyA.id);
    const res = await run(
      bulkGenerateDocuments,
      reqFor(user, { body: { templateId: emptyTemplateA.id, employeeIds: [empA1.id, empA2.id] } })
    );

    expect(statusOf(res)).toBe(200);
    const body = bodyOf(res);
    expect(body.summary).toEqual({ requested: 2, succeeded: 0, skipped: 0, notFound: 0, failed: 2 });
    expect(body.results).toEqual([
      { id: empA1.id, status: 'failed', error: 'Content missing' },
      { id: empA2.id, status: 'failed', error: 'Content missing' },
    ]);
  });

  it('saveAsDraft: true -> document draft status me banta hai', async () => {
    const user = userWithDocumentPermissions(userA.id, companyA.id);
    const res = await run(
      bulkGenerateDocuments,
      reqFor(user, { body: { templateId: templateA.id, employeeIds: [empA1.id], saveAsDraft: true } })
    );

    const documentId = bodyOf(res).results[0].documentId;
    const created = await asCompany(companyA.id, () =>
      prisma.document.findUnique({ where: { id: documentId } })
    );
    expect(created?.status).toBe('draft');
  });

  describe('single /publish path (shared core)', () => {
    it('own employee: document banta hai aur companyId caller ki hoti hai', async () => {
      const user = userWithDocumentPermissions(userA.id, companyA.id);
      const res = await run(
        createDocument,
        reqFor(user, { body: { templateId: templateA.id, employeeId: empA1.id } })
      );

      const doc = bodyOf(res);
      expect(doc.companyId).toBe(companyA.id);
      expect(doc.employeeId).toBe(empA1.id);
      expect(doc.status).toBe('pending_signature');
    });

    it('cross-tenant employee -> 404 Employee not found (pehle leak hota tha)', async () => {
      const user = userWithDocumentPermissions(userA.id, companyA.id);
      const res = await run(
        createDocument,
        reqFor(user, { body: { templateId: templateA.id, employeeId: empB.id } })
      );

      expect(statusOf(res)).toBe(404);
      expect(bodyOf(res).error).toBe('Employee not found');

      const leaked = await asCompany(companyB.id, () =>
        prisma.document.findMany({ where: { employeeId: empB.id } })
      );
      expect(leaked).toHaveLength(0);
    });
  });
});
