import { PrismaClient, Prisma } from '@prisma/client';
import { companyContextStore } from '../utils/context';

const basePrisma = new PrismaClient({
  log: process.env.NODE_ENV === 'production' ? ['warn', 'error'] : ['query', 'info', 'warn', 'error'],
});

// Dynamic Detection of Tenant-Scoped Models (those containing a companyId field)
const tenantModels = new Set<string>(
  Prisma.dmmf.datamodel.models
    .filter(m => m.fields.some(f => f.name === 'companyId'))
    .map(m => m.name)
);

const hasCompanyIdFilter = (where: any): boolean => {
  if (!where) return false;
  if ('companyId' in where) return true;
  if (where.OR && Array.isArray(where.OR)) {
    return where.OR.some((cond: any) => 'companyId' in cond || hasCompanyIdFilter(cond));
  }
  if (where.AND && Array.isArray(where.AND)) {
    return where.AND.some((cond: any) => 'companyId' in cond || hasCompanyIdFilter(cond));
  }
  return false;
};

// AuditLog.changes me secrets kabhi plaintext na jayein: recursive redaction.
const AUDIT_SENSITIVE_KEY_PATTERN = /password|token|secret|authorization|cookie|apiKey/i;
const AUDIT_SENSITIVE_FIELDS = new Set([
  'emailConfig',
  'paymentConfig',
  'storageConfig',
  'ssoConfig',
  'integrationsConfig',
  'variables',
  'headers',
  'auth',
  'collectionAuth',
  'folderAuth',
]);
const API_MODELS_WITH_SECRET_PAYLOADS = new Set([
  'ApiEnvironment',
  'ApiRequest',
  'ApiCollection',
  'ApiFolder',
]);
const AUDIT_SKIP_MODELS = new Set([
  'AuditLog',
  'ApiRequestHistory',
]);

function redactAuditValue(value: any, depth = 0, model?: string): any {
  if (depth > 50) return '[REDACTED]';
  if (Array.isArray(value)) return value.map((item) => redactAuditValue(item, depth + 1, model));
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value)) {
      const redactApiValue =
        model &&
        API_MODELS_WITH_SECRET_PAYLOADS.has(model) &&
        (key === 'value' || key === 'queryParams' || key === 'body' || key === 'url' || key === 'examples');
      out[key] =
        AUDIT_SENSITIVE_KEY_PATTERN.test(key) || AUDIT_SENSITIVE_FIELDS.has(key) || redactApiValue
          ? '[REDACTED]'
          : redactAuditValue(item, depth + 1, model);
    }
    return out;
  }
  return value;
}

const prisma = basePrisma.$extends({
  query: {
    $allModels: {
      async $allOperations({ model, operation, args: _args, query }) {
        const args = _args as any;
        if (model === 'AuditLog') {
          return query(args);
        }

        const store = companyContextStore.getStore();
        const isTenantModel = tenantModels.has(model);

        // Special bypass for global StatutoryRule and Holiday write operations (where companyId is null)
        if (['StatutoryRule', 'Holiday'].includes(model) && ['update', 'delete', 'upsert'].includes(operation) && args.where?.id) {
          const record = await (basePrisma[model as any] as any).findFirst({
            where: { id: args.where.id }
          });
          if (record && record.companyId === null) {
            return query(args);
          }
        }

        // ── 1. Intercept Mutation Logging (Old Step 4) ──
        const mutations = ['create', 'update', 'delete', 'updateMany', 'deleteMany', 'upsert'];
        const isMutation = mutations.includes(operation);

        // ── 2. Apply Automatic Tenant Isolation ──
        if (store?.companyId && isTenantModel) {
          if (!['create', 'createMany'].includes(operation)) {
            args.where = args.where || {};
          }

          const hasExistingFilter = hasCompanyIdFilter(args.where);

          // Auto-inject companyId for read, count, delete, and update filters
          if (['findFirst', 'findMany', 'count', 'updateMany', 'deleteMany', 'delete'].includes(operation)) {
            if (!hasExistingFilter) {
              if (['StatutoryRule', 'Holiday'].includes(model)) {
                args.where.OR = args.where.OR || [];
                args.where.OR.push({ companyId: store.companyId }, { companyId: null });
              } else {
                args.where.companyId = store.companyId;
              }
            }
          }

          // findUnique has strict unique typings - rewrite to findFirst to append companyId safely
          if (operation === 'findUnique') {
            if (!hasExistingFilter) {
              if (['StatutoryRule', 'Holiday'].includes(model)) {
                args.where.OR = args.where.OR || [];
                args.where.OR.push({ companyId: store.companyId }, { companyId: null });
              } else {
                args.where.companyId = store.companyId;
              }
            }
            // Unpack compound unique key objects (e.g. companyId_prefix_year: { companyId, prefix, year }) for findFirst compatibility
            if (args.where) {
              for (const key of Object.keys(args.where)) {
                if (typeof args.where[key] === 'object' && args.where[key] !== null && !Array.isArray(args.where[key]) && key.includes('_')) {
                  Object.assign(args.where, args.where[key]);
                  delete args.where[key];
                }
              }
            }
            const result = await (basePrisma[model as any] as any).findFirst(args);
            return result;
          }

          // Populate companyId on writes — never overwrite an explicit companyId
          // (platform onboard / cross-tenant admin must create records for other companies)
          if (operation === 'create') {
            args.data = args.data || {};
            if (args.data.companyId == null) {
              args.data.companyId = store.companyId;
            }
          }

          if (operation === 'createMany') {
            if (args.data) {
              if (Array.isArray(args.data)) {
                args.data.forEach((item: any) => {
                  if (item && item.companyId == null) {
                    item.companyId = store.companyId;
                  }
                });
              } else if (args.data.companyId == null) {
                args.data.companyId = store.companyId;
              }
            }
          }

          if (operation === 'update') {
            if (!hasExistingFilter) {
              args.where.companyId = store.companyId;
            }
            // Do not force data.companyId — allow intentional moves / explicit values
          }

          if (operation === 'upsert') {
            // Preserve explicit companyId in where/create (e.g. Super Admin assigning a tenant plan)
            if (args.where && args.where.companyId == null && !hasCompanyIdFilter(args.where)) {
              args.where.companyId = store.companyId;
            }
            if (args.create && args.create.companyId == null) {
              args.create.companyId = store.companyId;
            }
          }
        }

        const result = await query(args);

        // ── 3. Asynchronous Audit Log creation ──
        if (isMutation && store && store.companyId && !AUDIT_SKIP_MODELS.has(model)) {
          Promise.resolve().then(async () => {
            try {
              let changes: any = null;
              if (args.data) {
                const dataCopy = JSON.parse(JSON.stringify(args.data));
                // Nested auth/headers/environment variables/API bodies bhi redact (recursive walk).
                changes = redactAuditValue(dataCopy, 0, model);
              }

              let entityId: string | null = null;
              if (result && typeof result === 'object') {
                entityId = (result as any).id || null;
              }

              await basePrisma.auditLog.create({
                data: {
                  companyId: store.companyId,
                  userId: store.userId || null,
                  action: `${operation.toUpperCase()}_${model.toUpperCase()}`,
                  module: model,
                  entityType: model,
                  entityId: entityId,
                  details: `Automated audit log for ${operation} on model ${model}`,
                  changes: changes,
                  ipAddress: store.ipAddress || null,
                  userAgent: store.userAgent || null,
                }
              });
            } catch (err) {
              console.error('[PrismaAudit] Failed to log database change:', err);
            }
          });
        }

        return result;
      }
    }
  }
});

export default prisma;
