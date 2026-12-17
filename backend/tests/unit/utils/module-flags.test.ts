import { normalizeEnabledModules, hasModuleEnabled } from '@/utils/module-flags';

// PM-6 item 4: plan module alias single source (crm↔clients, hrms↔employees,
// projects↔tasks, invoices↔billing) + case-insensitive lookups.
describe('normalizeEnabledModules', () => {
    it('CRM true → crm, clients aur leads sab true (case-insensitive key)', () => {
        const normalized = normalizeEnabledModules({ CRM: true });
        expect(normalized).toEqual(expect.objectContaining({ crm: true, clients: true, leads: true }));
    });

    it('clients true → crm bhi true (dono directions)', () => {
        const normalized = normalizeEnabledModules({ clients: true });
        expect(normalized).toEqual(expect.objectContaining({ crm: true, clients: true }));
    });

    it('projects ↔ tasks aur invoices ↔ billing dono directions', () => {
        expect(normalizeEnabledModules({ projects: true })).toEqual(expect.objectContaining({ projects: true, tasks: true }));
        expect(normalizeEnabledModules({ tasks: true })).toEqual(expect.objectContaining({ projects: true, tasks: true }));
        expect(normalizeEnabledModules({ invoices: true })).toEqual(expect.objectContaining({ invoices: true, billing: true }));
        expect(normalizeEnabledModules({ billing: true })).toEqual(expect.objectContaining({ invoices: true, billing: true }));
    });

    it('hrms ↔ employees dono directions', () => {
        expect(normalizeEnabledModules({ hrms: true })).toEqual(expect.objectContaining({ hrms: true, employees: true }));
        expect(normalizeEnabledModules({ employees: true })).toEqual(expect.objectContaining({ hrms: true, employees: true }));
    });

    it('array input aur empty/invalid input handle karta hai', () => {
        expect(normalizeEnabledModules(['CRM', 'Projects'])).toEqual(
            expect.objectContaining({ crm: true, clients: true, projects: true, tasks: true })
        );
        expect(normalizeEnabledModules(null)).toBeNull();
        expect(normalizeEnabledModules({})).toBeNull();
        expect(normalizeEnabledModules([])).toBeNull();
    });
});

describe('hasModuleEnabled', () => {
    it("'CRM': true par clients aur leads dono allow", () => {
        const modules = { CRM: true };
        expect(hasModuleEnabled(modules, 'crm')).toBe(true);
        expect(hasModuleEnabled(modules, 'clients')).toBe(true);
        expect(hasModuleEnabled(modules, 'leads')).toBe(true);
    });

    it('case variants: key aur query dono ka case ignore hota hai', () => {
        expect(hasModuleEnabled({ Clients: true }, 'CRM')).toBe(true);
        expect(hasModuleEnabled({ TASKS: true }, 'Projects')).toBe(true);
        expect(hasModuleEnabled({ Billing: true }, 'invoices')).toBe(true);
        expect(hasModuleEnabled({ HRMS: true }, 'Employees')).toBe(true);
    });

    it('false / missing module deny karta hai', () => {
        expect(hasModuleEnabled({ crm: false }, 'clients')).toBe(false);
        expect(hasModuleEnabled({ accounting: true }, 'crm')).toBe(false);
        expect(hasModuleEnabled(null, 'crm')).toBe(false);
        expect(hasModuleEnabled({}, 'crm')).toBe(false);
    });

    it('array input par bhi alias kaam karta hai', () => {
        expect(hasModuleEnabled(['clients'], 'crm')).toBe(true);
        expect(hasModuleEnabled(['CRM'], 'leads')).toBe(true);
    });
});
