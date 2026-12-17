/**
 * Shared password policy (PM-6).
 *
 * Minimum 8 characters, at least one letter and at least one number.
 * Har account-create / password-set flow (register, reset, invite, platform
 * admin create) yahi validator use karta hai.
 */

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_POLICY_ERROR =
    'Password must be at least 8 characters long and contain at least one letter and one number';

export function validatePasswordPolicy(password: unknown): string | null {
    if (typeof password !== 'string') return PASSWORD_POLICY_ERROR;
    if (password.length < PASSWORD_MIN_LENGTH) return PASSWORD_POLICY_ERROR;
    if (!/[A-Za-z]/.test(password)) return PASSWORD_POLICY_ERROR;
    if (!/[0-9]/.test(password)) return PASSWORD_POLICY_ERROR;
    return null;
}

export function isStrongPassword(password: unknown): boolean {
    return validatePasswordPolicy(password) === null;
}

/**
 * Generated temporary passwords ko policy-compliant banata hai
 * (hex-only random string me letter ya number miss ho sakta hai).
 */
export function ensureStrongTempPassword(candidate: string): string {
    let password = candidate || '';
    if (!/[A-Za-z]/.test(password)) password += 'a';
    if (!/[0-9]/.test(password)) password += '1';
    if (password.length < PASSWORD_MIN_LENGTH) password = password.padEnd(PASSWORD_MIN_LENGTH, '1');
    return password;
}
