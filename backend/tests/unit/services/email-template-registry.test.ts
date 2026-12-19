import {
    EMAIL_TEMPLATE_DEFAULTS,
    EMAIL_TEMPLATE_TYPES,
    getTemplateTypeKeys,
    getTemplateTypeMeta,
} from '@/services/email-template.registry';

// D11-B1: registry is the single contract for template types, variables,
// samples, preview metadata and defaults.

const PLACEHOLDER = /\{\{([a-zA-Z][a-zA-Z0-9_]*)\}\}/g;
const tokensOf = (text: string): string[] =>
    Array.from(text.matchAll(PLACEHOLDER), (match) => match[1]);

describe('email template registry', () => {
    it('exactly 9 types hain, contract order me, keys unique', () => {
        expect(EMAIL_TEMPLATE_TYPES.map((t) => t.key)).toEqual([
            'invoice',
            'invoice_followup',
            'quotation',
            'quotation_followup',
            'contract',
            'contract_followup',
            'interview_invite',
            'offer',
            'rejection',
        ]);
        expect(new Set(getTemplateTypeKeys()).size).toBe(9);
    });

    it('har type ke variable keys unique hain aur samples non-empty', () => {
        for (const meta of EMAIL_TEMPLATE_TYPES) {
            const keys = meta.variables.map((v) => v.key);
            expect(new Set(keys).size).toBe(keys.length);
            expect(meta.variables.length).toBeGreaterThan(0);
            for (const variable of meta.variables) {
                expect(variable.sample.length).toBeGreaterThan(0);
                expect(variable.label.length).toBeGreaterThan(0);
            }
        }
    });

    it('defaults har type ko exactly ek baar cover karte hain', () => {
        const defaultTypes = EMAIL_TEMPLATE_DEFAULTS.map((d) => d.type);
        expect(defaultTypes).toHaveLength(EMAIL_TEMPLATE_TYPES.length);
        expect(new Set(defaultTypes).size).toBe(EMAIL_TEMPLATE_TYPES.length);
        for (const meta of EMAIL_TEMPLATE_TYPES) {
            expect(defaultTypes).toContain(meta.key);
        }
    });

    it('har default ke saare {{tokens}} us type me declared hain (interview_invite ka jobTitle mismatch fix)', () => {
        for (const meta of EMAIL_TEMPLATE_TYPES) {
            const declared = new Set(meta.variables.map((v) => v.key));
            const tokens = [
                ...tokensOf(meta.defaultTemplate.subject),
                ...tokensOf(meta.defaultTemplate.body),
            ];
            expect(tokens.length).toBeGreaterThan(0);
            for (const token of tokens) {
                expect({ type: meta.key, token, declared: declared.has(token) }).toEqual({
                    type: meta.key,
                    token,
                    declared: true,
                });
            }
        }

        const interview = getTemplateTypeMeta('interview_invite')!;
        expect(interview.defaultTemplate.subject + interview.defaultTemplate.body).not.toContain('{{jobTitle}}');
    });

    it('preview metadata complete hai aur themeKey non-empty', () => {
        for (const meta of EMAIL_TEMPLATE_TYPES) {
            expect(meta.preview.title.length).toBeGreaterThan(0);
            expect(meta.preview.themeKey.length).toBeGreaterThan(0);
            expect(meta.preview.heroLabel.length).toBeGreaterThan(0);
            expect(['active', 'reserved']).toContain(meta.status);
            expect(['Finance', 'Sales', 'Legal', 'Recruitment']).toContain(meta.category);
        }
        // reserved sirf wo types hain jinka koi sender nahi (offer/rejection).
        expect(EMAIL_TEMPLATE_TYPES.filter((t) => t.status === 'reserved').map((t) => t.key)).toEqual([
            'offer',
            'rejection',
        ]);
    });

    it('har default non-empty name/subject/body ke saath registry type ka hai (B5 single source)', () => {
        const keys = new Set(getTemplateTypeKeys());
        for (const templateDefault of EMAIL_TEMPLATE_DEFAULTS) {
            expect(keys.has(templateDefault.type)).toBe(true);
            expect(templateDefault.name.trim().length).toBeGreaterThan(0);
            expect(templateDefault.subject.trim().length).toBeGreaterThan(0);
            expect(templateDefault.body.trim().length).toBeGreaterThan(0);
        }
        // Onboarding/bootstrapping me ambiguities na ho: names unique.
        expect(new Set(EMAIL_TEMPLATE_DEFAULTS.map((d) => d.name)).size).toBe(EMAIL_TEMPLATE_DEFAULTS.length);
    });

    it("getTemplateTypeMeta('nope') null hai, valid key par meta milta hai", () => {
        expect(getTemplateTypeMeta('nope')).toBeNull();
        expect(getTemplateTypeMeta('other')).toBeNull();
        expect(getTemplateTypeMeta('invoice')?.label).toBe('Invoice Dispatch');
    });
});
