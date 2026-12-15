import prisma from '@/prisma/client';
import {
    formatCurrencyWithCode,
    formatNumber,
    getCompanyDefaultsForCountry,
    getCompanyTimezone,
} from '@/services/locale.service';

// MC-3: country-driven company defaults + real company timezone.
jest.mock('@/prisma/client', () => ({
    company: { findUnique: jest.fn() },
}));

describe('MC-3 country-driven company defaults', () => {
    it('US country → USD / America/New_York / en-US', () => {
        expect(getCompanyDefaultsForCountry({ code: 'US', currency: { code: 'USD' } })).toEqual({
            currency: 'USD',
            timezone: 'America/New_York',
            locale: 'en-US',
        });
    });

    it('known country codes map: GB, AE, SG, IN', () => {
        expect(getCompanyDefaultsForCountry({ code: 'GB', currency: { code: 'GBP' } }).timezone).toBe('Europe/London');
        expect(getCompanyDefaultsForCountry({ code: 'AE', currency: { code: 'AED' } })).toEqual({
            currency: 'AED',
            timezone: 'Asia/Dubai',
            locale: 'en-AE',
        });
        expect(getCompanyDefaultsForCountry({ code: 'SG', currency: { code: 'SGD' } }).timezone).toBe('Asia/Singapore');
        expect(getCompanyDefaultsForCountry({ code: 'IN', currency: { code: 'INR' } })).toEqual({
            currency: 'INR',
            timezone: 'Asia/Kolkata',
            locale: 'en-IN',
        });
    });

    it('unknown/missing country → UTC + en-US defaults', () => {
        expect(getCompanyDefaultsForCountry(null)).toEqual({
            currency: 'USD',
            timezone: 'UTC',
            locale: 'en-US',
        });
        expect(getCompanyDefaultsForCountry({ code: 'ZZ', currency: null }).timezone).toBe('UTC');
    });

    it('getCompanyTimezone Company.timezone field se real value return karta hai', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ timezone: 'America/New_York' });

        await expect(getCompanyTimezone('c1')).resolves.toBe('America/New_York');
        expect(prisma.company.findUnique).toHaveBeenCalledWith({
            where: { id: 'c1' },
            select: { timezone: true },
        });
    });

    it('getCompanyTimezone: null timezone ya missing company → Asia/Kolkata', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ timezone: null });
        await expect(getCompanyTimezone('c1')).resolves.toBe('Asia/Kolkata');

        (prisma.company.findUnique as jest.Mock).mockResolvedValue(null);
        await expect(getCompanyTimezone('c2')).resolves.toBe('Asia/Kolkata');
    });

    it('formatCurrencyWithCode company currency/locale use karta hai (invalid par INR/en-IN)', () => {
        expect(formatCurrencyWithCode(1234.5, 'USD', 'en-US')).toContain('$');
        expect(formatCurrencyWithCode(1234.5, 'AED', 'en-AE')).toContain('1,234.50');
        expect(formatCurrencyWithCode(10, 'NOT_A_CURRENCY', 'en-IN')).toContain('\u20B9');
    });

    it('formatNumber valid Intl locale tag use karta hai (underscore nahi → RangeError nahi)', () => {
        expect(formatNumber(1234.5, 'en-US')).toBe('1,234.5');
        expect(formatNumber(123456.5, 'en-IN')).toBe('1,23,456.5');
    });
});
