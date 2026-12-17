import { isStrongPassword, validatePasswordPolicy, PASSWORD_POLICY_ERROR } from '@/utils/password-policy';

// PM-6 item 2: shared password policy (min 8, at least one letter + one number).
describe('password policy', () => {
    it('weak passwords reject karta hai', () => {
        for (const weak of ['', 'short1', 'abcdefgh', '12345678', 'abc1234']) {
            expect(isStrongPassword(weak)).toBe(false);
            expect(validatePasswordPolicy(weak)).toBe(PASSWORD_POLICY_ERROR);
        }
    });

    it('non-string values reject', () => {
        expect(isStrongPassword(undefined)).toBe(false);
        expect(isStrongPassword(12345678)).toBe(false);
    });

    it('strong password (8+, letter + number) pass karta hai', () => {
        for (const strong of ['secret123', 'Abcdefg1', 'a1bcdefg', 'P@ssw0rd']) {
            expect(isStrongPassword(strong)).toBe(true);
            expect(validatePasswordPolicy(strong)).toBeNull();
        }
    });
});
