/**
 * Shared password policy for the new-password forms (portal reset/set/change).
 * Backend bhi min 8 + letter + number enforce karta hai; ye client-side
 * validation sirf turant feedback ke liye hai.
 */

export const PASSWORD_MIN_LENGTH = 8;

export const PASSWORD_HINT = 'At least 8 characters, including a letter and a number.';

/** Naya password validate karo. Valid hone par null, warna pehla error message. */
export function validateNewPassword(password: string): string | null {
  if (!password) return 'Password is required.';
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'Password must include both a letter and a number.';
  }
  return null;
}

/** Confirm field validate karo (empty + mismatch dono cases). */
export function validatePasswordConfirmation(password: string, confirm: string): string | null {
  if (!confirm) return 'Please confirm your password.';
  if (password !== confirm) return 'Passwords do not match.';
  return null;
}
