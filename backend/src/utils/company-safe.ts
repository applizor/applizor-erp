/**
 * API responses me secrets kabhi serialize nahi hone chahiye (Phase A T2).
 * Company row par email/payment/storage/sso config JSONs rehte hain jinki andar
 * asal credentials (SMTP passwords, gateway secrets, AWS keys) hote hain.
 * Client row par portal password hash rehta hai.
 */

const COMPANY_SECRET_KEYS = ['emailConfig', 'paymentConfig', 'storageConfig', 'ssoConfig', 'integrationsConfig'] as const;
const PORTAL_INTERNAL_COMPANY_KEYS = [
    ...COMPANY_SECRET_KEYS,
    'isPlatform',
    'enabledModules',
    'allowedIPs',
    'latitude',
    'longitude',
    'radius',
    'accountingLockDate',
    'offDays',
    'isActive',
] as const;

export function stripCompanySecrets<T>(company: T): T {
    if (!company || typeof company !== 'object') return company;
    const copy: any = { ...(company as any) };
    for (const key of COMPANY_SECRET_KEYS) delete copy[key];
    return copy;
}

export function stripPortalCompanyFields<T>(company: T): T {
    if (!company || typeof company !== 'object') return company;
    const copy: any = { ...(company as any) };
    for (const key of PORTAL_INTERNAL_COMPANY_KEYS) delete copy[key];
    return copy;
}

export function stripClientPassword<T>(client: T): T {
    if (!client || typeof client !== 'object') return client;
    const copy: any = { ...(client as any) };
    delete copy.password;
    return copy;
}

function isPlainObject(value: unknown): value is Record<string, any> {
    if (!value || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function sanitizeNestedCompany(payload: unknown, stripFn: <T>(c: T) => T): any {
    if (Array.isArray(payload)) {
        return payload.map((item) => sanitizeNestedCompany(item, stripFn));
    }
    // Preserve non-plain objects (Date, Prisma Decimal, Buffer, etc.) so their
    // prototypes and .toJSON() methods stay intact during JSON serialization.
    if (!isPlainObject(payload)) return payload;
    const copy: any = { ...(payload as any) };
    for (const key of Object.keys(copy)) {
        if (key === 'company') copy.company = stripFn(copy.company);
        else if (key === 'client') copy.client = stripClientPassword(copy.client);
        else if (copy[key] && typeof copy[key] === 'object') copy[key] = sanitizeNestedCompany(copy[key], stripFn);
    }
    return copy;
}

/** Payload me kahin bhi nested `company`/`client` keys hon to sanitize karta hai (recursive). */
export function sanitizeCompanyIn<T>(payload: T): T {
    return sanitizeNestedCompany(payload, stripCompanySecrets) as T;
}

/** Client/Public portal variant: strips integration secrets AND internal platform/org config fields. */
export function sanitizeCompanyForPortal<T>(payload: T): T {
    return sanitizeNestedCompany(payload, stripPortalCompanyFields) as T;
}
