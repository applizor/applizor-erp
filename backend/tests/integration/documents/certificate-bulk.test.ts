/**
 * D12-B2: bulk certificate PDF generation + email - REAL Postgres par.
 *
 * Spec §5.1 rows 1-2, §5.2 processing rules, §5.4 edge cases:
 *  - route ordering (`/bulk/*` `/:id/*` se pehle) + plan-limit middleware
 *  - cap/validation/dedupe
 *  - per-item statuses (succeeded/skipped/not_found/failed) + summary
 *  - PDF skip/regenerate, email claim/revert, resend
 *  - scope filter (owned employee / student) aur tenant isolation
 *
 * Controllers directly call hote hain (baaki integration suites ki tarah) real
 * extended Prisma client ke saath; sirf external I/O (Gotenberg/storage/email)
 * mock hoti hai taaki DB behaviour asli rahe.
 */
import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { bulkGenerateCertificatePdf, bulkSendCertificateEmail } from '@/controllers/certificate-bulk.controller';
import { StorageService } from '@/services/storage.service';
import { sendEmail } from '@/services/email.service';
import { asCompany, disconnectPrisma, prisma, uniqueSuffix } from '../helpers';
import { cleanupFactories, companyFactory, employeeFactory, userFactory } from '../factories';

jest.mock('@/services/storage.service', () => ({
  StorageService: { uploadFile: jest.fn(), deleteFile: jest.fn(), getFileBuffer: jest.fn() },
}));
jest.mock('@/services/email.service', () => ({
  sendEmail: jest.fn(),
}));
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));

const resMock = () => {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  res.setHeader = jest.fn();
  return res;
};

const reqFor = (user: any, overrides: Record<string, any> = {}) =>
  ({ user, userId: user.id, params: {}, query: {}, body: {}, ...overrides } as any);

const userWithCertificatePermissions = (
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
          { module: 'Certificate', createLevel: 'all', readLevel: 'all', updateLevel: 'all', deleteLevel: 'all', ...levels },
        ],
      },
    },
  ],
});

const run = async (handler: any, req: any) => {
  const res = resMock();
  await asCompany(req.user.companyId, req.userId, () => handler(req, res));
  return res;
};

const statusOf = (res: any): number => res.status.mock.calls[0]?.[0] ?? 200;
const bodyOf = (res: any): any => res.json.mock.calls[0]?.[0];

describe('certificate bulk actions (real Postgres)', () => {
  let companyA: Awaited<ReturnType<typeof companyFactory>>;
  let companyB: Awaited<ReturnType<typeof companyFactory>>;
  let userA: Awaited<ReturnType<typeof userFactory>>;
  let userB: Awaited<ReturnType<typeof userFactory>>;
  let employeeA: Awaited<ReturnType<typeof employeeFactory>>;
  let employeeB: Awaited<ReturnType<typeof employeeFactory>>;

  const makeCertificate = (companyId: string, overrides: Record<string, any> = {}) =>
    asCompany(companyId, () =>
      prisma.certificate.create({
        data: {
          companyId,
          certificateNo: `CERT-T-${uniqueSuffix()}`,
          type: 'custom',
          title: 'Test Certificate',
          issuedDate: new Date('2026-01-05'),
          status: 'issued',
          ...overrides,
        },
      })
    );

  const pdfUser = () => userWithCertificatePermissions(userA.id, companyA.id);

  beforeAll(async () => {
    companyA = await companyFactory({ name: `Cert Bulk Co A ${uniqueSuffix()}` });
    companyB = await companyFactory({ name: `Cert Bulk Co B ${uniqueSuffix()}` });
    userA = await userFactory({ companyId: companyA.id });
    userB = await userFactory({ companyId: companyB.id });
    employeeA = await employeeFactory({ companyId: companyA.id });
    employeeB = await employeeFactory({ companyId: companyB.id });
  });

  beforeEach(() => {
    (axios.post as jest.Mock).mockResolvedValue({ data: Buffer.from('pdf') });
    (StorageService.uploadFile as jest.Mock).mockImplementation(async (_buf: Buffer, key: string) => key);
    (StorageService.deleteFile as jest.Mock).mockResolvedValue(undefined);
    (StorageService.getFileBuffer as jest.Mock).mockResolvedValue(Buffer.from('pdf'));
    (sendEmail as jest.Mock).mockResolvedValue(undefined);
  });

  afterAll(async () => {
    await cleanupFactories();
    await disconnectPrisma();
  });

  describe('route registration', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '../../../src/routes/certificate.routes.ts'),
      'utf8'
    );

    it('bulk routes `/:id` action routes se pehle registered hain', () => {
      const bulkPdf = source.indexOf("router.post('/bulk/generate-pdf'");
      const bulkEmail = source.indexOf("router.post('/bulk/send-email'");
      const idPdf = source.indexOf("router.post('/:id/generate-pdf'");
      const idEmail = source.indexOf("router.post('/:id/send-email'");

      expect(bulkPdf).toBeGreaterThanOrEqual(0);
      expect(bulkEmail).toBeGreaterThanOrEqual(0);
      expect(bulkPdf).toBeLessThan(idPdf);
      expect(bulkEmail).toBeLessThan(idEmail);
    });

    it('dono bulk routes plan-limit middleware use karte hain', () => {
      expect(source).toMatch(/router\.post\('\/bulk\/generate-pdf', enforcePlanLimit\('maxStorageGb'\)/);
      expect(source).toMatch(/router\.post\('\/bulk\/send-email', enforcePlanLimit\('maxStorageGb'\)/);
    });
  });

  it('permission: Certificate/update na ho to 403 aur kuch process nahi hota', async () => {
    const cert = await makeCertificate(companyA.id, { employeeId: employeeA.id });

    for (const handler of [bulkGenerateCertificatePdf, bulkSendCertificateEmail]) {
      const res = await run(
        handler,
        reqFor({ id: userA.id, companyId: companyA.id, roles: [] }, { body: { ids: [cert.id] } })
      );
      expect(statusOf(res)).toBe(403);
      expect(bodyOf(res).error).toBe('Access denied: No update rights for Certificate');
    }
    expect(axios.post).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('validation: ids array required, strings only, 1..25 deduped', async () => {
    for (const handler of [bulkGenerateCertificatePdf, bulkSendCertificateEmail]) {
      const withBody = (body: any) => run(handler, reqFor(pdfUser(), { body }));

      for (const body of [
        {},
        { ids: 'not-an-array' },
        { ids: [] },
        { ids: [42] },
        { ids: Array.from({ length: 26 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`) },
      ]) {
        const res = await withBody(body);
        expect(statusOf(res)).toBe(400);
        expect(bodyOf(res).error).toBe('ids must contain between 1 and 25 certificate ids');
      }
    }

    expect(axios.post).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();

    // 26 entries par 25 unique -> dedupe ke baad valid
    const res = await run(
      bulkGenerateCertificatePdf,
      reqFor(pdfUser(), {
        body: { ids: Array.from({ length: 26 }, (_, i) => `00000000-0000-0000-0000-${String(Math.min(i, 24)).padStart(12, '0')}`) },
      })
    );
    expect(statusOf(res)).toBe(200);
    expect(bodyOf(res).summary.requested).toBe(25);
  });

  describe('bulk generate-pdf', () => {
    it('issued certificate ka PDF banta hai: result + DB pdfPath + companyId storage call', async () => {
      const cert = await makeCertificate(companyA.id, { employeeId: employeeA.id });

      const res = await run(bulkGenerateCertificatePdf, reqFor(pdfUser(), { body: { ids: [cert.id] } }));

      expect(statusOf(res)).toBe(200);
      const body = bodyOf(res);
      expect(body.summary).toEqual({ requested: 1, succeeded: 1, skipped: 0, notFound: 0, failed: 0 });
      expect(body.results[0].status).toBe('succeeded');
      expect(body.results[0].pdfPath).toBeTruthy();

      const persisted = await asCompany(companyA.id, () =>
        prisma.certificate.findUnique({ where: { id: cert.id } })
      );
      expect(persisted?.pdfPath).toBe(body.results[0].pdfPath);
      expect(StorageService.uploadFile).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringMatching(/^certificates\//),
        'application/pdf',
        companyA.id
      );
    });

    it('existing PDF skip hota hai; regenerate:true par dobara banta hai aur purana delete hota hai', async () => {
      const cert = await makeCertificate(companyA.id, { employeeId: employeeA.id, pdfPath: 'certificates/old.pdf' });

      let res = await run(bulkGenerateCertificatePdf, reqFor(pdfUser(), { body: { ids: [cert.id] } }));
      expect(bodyOf(res).summary).toEqual({ requested: 1, succeeded: 0, skipped: 1, notFound: 0, failed: 0 });
      expect(bodyOf(res).results[0]).toEqual({ id: cert.id, status: 'skipped', reason: 'pdf_exists' });
      expect(axios.post).not.toHaveBeenCalled();

      res = await run(bulkGenerateCertificatePdf, reqFor(pdfUser(), { body: { ids: [cert.id], regenerate: true } }));
      expect(bodyOf(res).results[0].status).toBe('succeeded');
      expect(StorageService.deleteFile).toHaveBeenCalledWith('certificates/old.pdf', companyA.id);
    });

    it('non-issued certificate skip hota hai (not_issued)', async () => {
      const cert = await makeCertificate(companyA.id, { status: 'draft' });
      const res = await run(bulkGenerateCertificatePdf, reqFor(pdfUser(), { body: { ids: [cert.id] } }));

      expect(bodyOf(res).results[0]).toEqual({ id: cert.id, status: 'skipped', reason: 'not_issued' });
      expect(axios.post).not.toHaveBeenCalled();
    });

    it('other-tenant aur unknown ids not_found hote hain (koi data leak nahi)', async () => {
      const foreign = await makeCertificate(companyB.id, { employeeId: employeeB.id });
      const unknown = '00000000-0000-0000-0000-000000000000';

      const res = await run(
        bulkGenerateCertificatePdf,
        reqFor(pdfUser(), { body: { ids: [foreign.id, unknown] } })
      );

      expect(bodyOf(res).summary).toEqual({ requested: 2, succeeded: 0, skipped: 0, notFound: 2, failed: 0 });
      expect(bodyOf(res).results.map((r: any) => r.status)).toEqual(['not_found', 'not_found']);
      expect(axios.post).not.toHaveBeenCalled();

      const untouched = await asCompany(companyB.id, () =>
        prisma.certificate.findUnique({ where: { id: foreign.id } })
      );
      expect(untouched?.pdfPath).toBeNull();
    });

    it('partial failure: ek item fail ho to baaki process hote hain (HTTP 200)', async () => {
      const c1 = await makeCertificate(companyA.id, { employeeId: employeeA.id });
      const c2 = await makeCertificate(companyA.id, { employeeId: employeeA.id });
      (axios.post as jest.Mock).mockRejectedValueOnce(new Error('gotenberg down'));

      const res = await run(bulkGenerateCertificatePdf, reqFor(pdfUser(), { body: { ids: [c1.id, c2.id] } }));

      expect(statusOf(res)).toBe(200);
      const body = bodyOf(res);
      expect(body.summary).toEqual({ requested: 2, succeeded: 1, skipped: 0, notFound: 0, failed: 1 });
      expect(body.results[0]).toEqual({ id: c1.id, status: 'failed', error: 'PDF generation failed' });
      expect(body.results[1].status).toBe('succeeded');
    });

    it('scope: non-all staff sirf apne employee ke certificates par act kar sakta hai', async () => {
      const scopedUser = await userFactory({ companyId: companyA.id });
      const ownEmployee = await employeeFactory({ companyId: companyA.id, userId: scopedUser.id });
      const otherEmployee = await employeeFactory({ companyId: companyA.id });

      const ownCert = await makeCertificate(companyA.id, { employeeId: ownEmployee.id });
      const otherCert = await makeCertificate(companyA.id, { employeeId: otherEmployee.id });

      const scoped = userWithCertificatePermissions(scopedUser.id, companyA.id, { updateLevel: 'owned' });
      const res = await run(
        bulkGenerateCertificatePdf,
        reqFor(scoped, { body: { ids: [ownCert.id, otherCert.id] } })
      );

      const body = bodyOf(res);
      expect(body.summary).toEqual({ requested: 2, succeeded: 1, skipped: 0, notFound: 1, failed: 0 });
      expect(body.results[0].status).toBe('succeeded');
      expect(body.results[1]).toEqual({ id: otherCert.id, status: 'not_found' });
    });

    it('scope: student sirf apne studentId ke certificates par act kar sakta hai', async () => {
      const studentUser = await userFactory({ companyId: companyA.id });
      const ownStudent = await asCompany(companyA.id, () =>
        prisma.student.create({
          data: {
            companyId: companyA.id,
            userId: studentUser.id,
            studentId: `STU-${uniqueSuffix()}`,
            firstName: 'Own',
            lastName: 'Student',
            email: `own-${uniqueSuffix()}@example.test`,
          },
        })
      );
      const otherStudent = await asCompany(companyA.id, () =>
        prisma.student.create({
          data: {
            companyId: companyA.id,
            studentId: `STU-${uniqueSuffix()}`,
            firstName: 'Other',
            lastName: 'Student',
            email: `other-${uniqueSuffix()}@example.test`,
          },
        })
      );

      const ownCert = await makeCertificate(companyA.id, { studentId: ownStudent.id });
      const otherCert = await makeCertificate(companyA.id, { studentId: otherStudent.id });

      const studentReqUser = {
        id: studentUser.id,
        companyId: companyA.id,
        roles: [{ role: { name: 'Student', permissions: [{ module: 'Certificate', updateLevel: 'all' }] } }],
      };
      const res = await run(
        bulkGenerateCertificatePdf,
        reqFor(studentReqUser, { body: { ids: [ownCert.id, otherCert.id] } })
      );

      const body = bodyOf(res);
      expect(body.results[0].status).toBe('succeeded');
      expect(body.results[1]).toEqual({ id: otherCert.id, status: 'not_found' });
    });
  });

  describe('bulk send-email', () => {
    const emailUser = () => userWithCertificatePermissions(userA.id, companyA.id);

    it('email bhejta hai, claim set karta hai aur body escaped hoti hai', async () => {
      const evilEmployee = await employeeFactory({
        companyId: companyA.id,
        firstName: '<script>x</script>',
        email: `evil-${uniqueSuffix()}@example.test`,
      });
      const cert = await makeCertificate(companyA.id, {
        employeeId: evilEmployee.id,
        pdfPath: 'certificates/c1.pdf',
        title: '<b>Best</b>',
      });

      const res = await run(bulkSendCertificateEmail, reqFor(emailUser(), { body: { ids: [cert.id] } }));

      expect(statusOf(res)).toBe(200);
      expect(bodyOf(res).summary).toEqual({ requested: 1, succeeded: 1, skipped: 0, notFound: 0, failed: 0 });
      expect(sendEmail).toHaveBeenCalledTimes(1);

      const [, , body] = (sendEmail as jest.Mock).mock.calls[0];
      expect(body).toContain('&lt;script&gt;x&lt;/script&gt;');
      expect(body).not.toContain('<script>x</script>');
      expect(body).toContain('&lt;b&gt;Best&lt;/b&gt;');
      expect(body).toContain(cert.certificateNo);

      const persisted = await asCompany(companyA.id, () =>
        prisma.certificate.findUnique({ where: { id: cert.id } })
      );
      expect(persisted?.emailSentAt).not.toBeNull();
    });

    it('already sent skip hota hai; resend:true par dobara bhejta hai', async () => {
      const cert = await makeCertificate(companyA.id, {
        employeeId: employeeA.id,
        pdfPath: 'certificates/c1.pdf',
        emailSentAt: new Date(),
      });

      let res = await run(bulkSendCertificateEmail, reqFor(emailUser(), { body: { ids: [cert.id] } }));
      expect(bodyOf(res).results[0]).toEqual({ id: cert.id, status: 'skipped', reason: 'already_sent' });
      expect(sendEmail).not.toHaveBeenCalled();

      res = await run(bulkSendCertificateEmail, reqFor(emailUser(), { body: { ids: [cert.id], resend: true } }));
      expect(bodyOf(res).results[0]).toEqual({ id: cert.id, status: 'succeeded' });
      expect(sendEmail).toHaveBeenCalledTimes(1);
    });

    it('not_issued / pdf_missing / recipient_missing reasons', async () => {
      const draft = await makeCertificate(companyA.id, { employeeId: employeeA.id, pdfPath: 'certificates/c1.pdf', status: 'draft' });
      const noPdf = await makeCertificate(companyA.id, { employeeId: employeeA.id });
      const noRecipient = await makeCertificate(companyA.id, { pdfPath: 'certificates/c3.pdf' });

      const res = await run(
        bulkSendCertificateEmail,
        reqFor(emailUser(), { body: { ids: [draft.id, noPdf.id, noRecipient.id] } })
      );

      expect(bodyOf(res).results).toEqual([
        { id: draft.id, status: 'skipped', reason: 'not_issued' },
        { id: noPdf.id, status: 'skipped', reason: 'pdf_missing' },
        { id: noRecipient.id, status: 'skipped', reason: 'recipient_missing' },
      ]);
      expect(sendEmail).not.toHaveBeenCalled();
    });

    it('storage par PDF file na mile to pdf_missing aur claim revert hota hai', async () => {
      const cert = await makeCertificate(companyA.id, { employeeId: employeeA.id, pdfPath: 'certificates/missing.pdf' });
      (StorageService.getFileBuffer as jest.Mock).mockResolvedValue(null);

      const res = await run(bulkSendCertificateEmail, reqFor(emailUser(), { body: { ids: [cert.id] } }));

      expect(bodyOf(res).results[0]).toEqual({ id: cert.id, status: 'skipped', reason: 'pdf_missing' });
      const persisted = await asCompany(companyA.id, () =>
        prisma.certificate.findUnique({ where: { id: cert.id } })
      );
      expect(persisted?.emailSentAt).toBeNull();
    });

    it('send fail ho to item failed aur claim revert hota hai', async () => {
      const cert = await makeCertificate(companyA.id, { employeeId: employeeA.id, pdfPath: 'certificates/c1.pdf' });
      (sendEmail as jest.Mock).mockRejectedValueOnce(new Error('queue down'));

      const res = await run(bulkSendCertificateEmail, reqFor(emailUser(), { body: { ids: [cert.id] } }));

      expect(statusOf(res)).toBe(200);
      expect(bodyOf(res).summary).toEqual({ requested: 1, succeeded: 0, skipped: 0, notFound: 0, failed: 1 });
      expect(bodyOf(res).results[0]).toEqual({ id: cert.id, status: 'failed', error: 'Email sending failed' });

      const persisted = await asCompany(companyA.id, () =>
        prisma.certificate.findUnique({ where: { id: cert.id } })
      );
      expect(persisted?.emailSentAt).toBeNull();
    });

    it('other-tenant certificate not_found hota hai aur uski emailSentAt nahi badalti', async () => {
      const foreign = await makeCertificate(companyB.id, { employeeId: employeeB.id, pdfPath: 'certificates/b.pdf' });

      const res = await run(bulkSendCertificateEmail, reqFor(emailUser(), { body: { ids: [foreign.id] } }));

      expect(bodyOf(res).results[0]).toEqual({ id: foreign.id, status: 'not_found' });
      expect(sendEmail).not.toHaveBeenCalled();
      const persisted = await asCompany(companyB.id, () =>
        prisma.certificate.findUnique({ where: { id: foreign.id } })
      );
      expect(persisted?.emailSentAt).toBeNull();
    });
  });
});
