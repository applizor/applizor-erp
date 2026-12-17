'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { FiscalYearInfo, getDefaultPayrollPeriod, getFiscalYearForPeriod } from '@/lib/fiscal-year';

/**
 * Loads the company's fiscal-year config (GET /company) and returns the fiscal
 * year for the current payroll period (today's month/year).
 *
 * Month-granular like the backend (`backend/src/utils/fiscal-year.ts`), so tax
 * pages show exactly the financial year the payroll engine will use. Until the
 * request resolves (or if it fails) the April 1 default is used.
 */
export function useFiscalYear(): { fiscalYear: FiscalYearInfo; loading: boolean } {
    const [fiscalYear, setFiscalYear] = useState<FiscalYearInfo>(() => {
        const period = getDefaultPayrollPeriod();
        return getFiscalYearForPeriod(period.year, period.month);
    });
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let cancelled = false;
        const period = getDefaultPayrollPeriod();

        api.get('/company')
            .then((res) => {
                if (cancelled) return;
                const company = res.data?.company;
                setFiscalYear(getFiscalYearForPeriod(
                    period.year,
                    period.month,
                    company?.fiscalYearStartMonth,
                    company?.fiscalYearStartDay
                ));
            })
            .catch((error) => {
                // Keep the April 1 default; pages still work with the backend default.
                console.error('Failed to load fiscal year config:', error);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, []);

    return { fiscalYear, loading };
}
