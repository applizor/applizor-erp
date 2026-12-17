'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';
import api from '@/lib/api';
import { formatCurrency as formatCurrencyValue, getCurrencySymbol } from '@/lib/format';

interface CurrencyContextType {
    currency: string;
    symbol: string;
    formatCurrency: (amount: number | string | null | undefined) => string;
    refreshCurrency: () => Promise<void>;
    loading: boolean;
}

const CurrencyContext = createContext<CurrencyContextType | undefined>(undefined);

export const CurrencyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [currency, setCurrency] = useState('USD');
    const [loading, setLoading] = useState(true);

    const refreshCurrency = async () => {
        try {
            const token = localStorage.getItem('token');
            if (token) {
                const res = await api.get('/company');
                if (res.data?.company?.currency) {
                    setCurrency(res.data.company.currency);
                }
            }
        } catch (error) {
            console.error('Failed to fetch currency settings', error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        refreshCurrency();
    }, []);

    const symbol = getCurrencySymbol(currency);

    // Delegates to the shared formatter so every surface formats money the same way.
    const formatCurrency = (amount: number | string | null | undefined) =>
        formatCurrencyValue(amount, currency);

    return (
        <CurrencyContext.Provider value={{ currency, symbol, formatCurrency, refreshCurrency, loading }}>
            {children}
        </CurrencyContext.Provider>
    );
};

export const useCurrency = () => {
    const context = useContext(CurrencyContext);
    if (!context) {
        throw new Error('useCurrency must be used within a CurrencyProvider');
    }
    return context;
};
