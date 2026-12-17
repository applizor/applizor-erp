/**
 * Plan module flags — single source of truth (PM-6 item 4).
 *
 * UI keys aur route gates alag naam use karte hain (clients vs crm, tasks vs
 * projects, billing vs invoices, employees vs hrms). Dono taraf ke callers
 * (`platform.controller` normalization aur `enforcePlanLimit` gates) yahi
 * helpers use karte hain, taaki alias drift dobara na ho.
 */

/** Ek group ke saare aliases ek saath on/off hote hain (dono directions). */
export const MODULE_ALIAS_GROUPS: readonly (readonly string[])[] = [
    ['crm', 'clients', 'leads'],
    ['hrms', 'employees', 'attendance', 'leaves'],
    ['projects', 'tasks'],
    ['invoices', 'billing'],
    ['payroll'],
    ['accounting'],
    ['recruitment'],
    ['lms'],
];

const MODULE_GROUP_BY_KEY: Record<string, readonly string[]> = (() => {
    const map: Record<string, readonly string[]> = {};
    for (const group of MODULE_ALIAS_GROUPS) {
        for (const key of group) map[key] = group;
    }
    return map;
})();

/**
 * Module flags ko canonical lowercase map me normalize karta hai.
 * Object ya array input dono accepted; alias group ka koi bhi member true ho
 * to poora group true hota hai. Kuch bhi valid na ho to null.
 */
export function normalizeEnabledModules(modules: unknown): Record<string, boolean> | null {
    const mapped: Record<string, boolean> = {};

    if (Array.isArray(modules)) {
        for (const item of modules) {
            if (typeof item === 'string' && item.trim()) mapped[item.trim().toLowerCase()] = true;
        }
    } else if (modules && typeof modules === 'object') {
        for (const [key, value] of Object.entries(modules as Record<string, unknown>)) {
            if (!key || !key.trim()) continue;
            mapped[key.trim().toLowerCase()] = !!value;
        }
    } else {
        return null;
    }

    if (Object.keys(mapped).length === 0) return null;

    // Alias groups propagate both directions (true wins within a group).
    for (const group of MODULE_ALIAS_GROUPS) {
        if (group.some((key) => mapped[key])) {
            for (const key of group) mapped[key] = true;
        }
    }

    return mapped;
}

/** Kya diya gaya module (alias/case kuch bhi) plan me enabled hai? */
export function hasModuleEnabled(modules: unknown, moduleName: string): boolean {
    const normalized = normalizeEnabledModules(modules);
    if (!normalized) return false;
    return normalized[String(moduleName || '').trim().toLowerCase()] === true;
}

/** Test/debug ke liye: ek module ke saare aliases. */
export function moduleAliases(moduleName: string): readonly string[] {
    const key = String(moduleName || '').trim().toLowerCase();
    return MODULE_GROUP_BY_KEY[key] || [key];
}
