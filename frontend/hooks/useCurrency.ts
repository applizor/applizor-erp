'use client';

import { useCallback } from 'react';

/**
 * @deprecated Stateless INR-default formatter kept only for its existing consumers
 * (sales/targets, crm, operations/projects pages). New code should use the shared
 * formatters in `lib/format.ts`, or `useCurrency()` from `context/CurrencyContext`
 * inside the authenticated shell for company-currency formatting.
 * Removal is tracked with the consumer migration (P4a).
 */
export const useCurrency = () => {
    const formatCurrency = useCallback((amount: number | string | undefined | null, currency: string = 'INR') => {
        if (amount === undefined || amount === null) return '-';
        const value = typeof amount === 'string' ? parseFloat(amount) : amount;
        if (isNaN(value)) return '-';

        try {
            return new Intl.NumberFormat('en-US', { // Changed to US for standard formatting, or keep IN but handle robustness
                style: 'currency',
                currency: currency,
                minimumFractionDigits: 0,
                maximumFractionDigits: 2,
            }).format(value);
        } catch (e) {
            return `${currency} ${value}`;
        }
    }, []);

    return { formatCurrency };
};
