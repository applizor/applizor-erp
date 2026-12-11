import { FormulaEvaluator } from '@/utils/formula-evaluator';

// TC-PAY-06 (Auto): salary formula components FormulaEvaluator se evaluate hote hain.
// Characterization tests — existing behavior pin karte hain taaki formula changes turant pakde jayen.
describe('FormulaEvaluator.evaluate', () => {
    it('TC-PAY-06a: BASIC * 0.4 percentage style formula', () => {
        expect(FormulaEvaluator.evaluate('BASIC * 0.4', { BASIC: 50000 })).toBe(20000);
    });

    it('TC-PAY-06b: CTC / 12 * 0.45 monthly gross style formula', () => {
        expect(FormulaEvaluator.evaluate('CTC / 12 * 0.45', { CTC: 1200000 })).toBe(45000);
    });

    it('TC-PAY-06c: result hamesha floor hota hai', () => {
        expect(FormulaEvaluator.evaluate('100 / 3', {})).toBe(33);
    });

    it('TC-PAY-06d: invalid formula par 0 return hota hai (throw nahi)', () => {
        const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
        expect(FormulaEvaluator.evaluate('BASIC *', { BASIC: 10 })).toBe(0);
        spy.mockRestore();
    });

    it('TC-PAY-06e:letters sanitizer se strip ho jate hain (eval safety)', () => {
        // Sirf math characters rehte hain: 'HELLO + 5' -> ' + 5' -> 5
        expect(FormulaEvaluator.evaluate('HELLO + 5', {})).toBe(5);
    });
});
