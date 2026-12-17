import React from 'react';
import { CustomSelect } from './CustomSelect';
import { currencyLabel } from '@/lib/format';

interface CurrencySelectProps {
    value: string;
    onChange: (value: string) => void;
    className?: string;
}

const CURRENCY_CODES = ['INR', 'USD', 'EUR', 'GBP', 'AED'];

export const CurrencySelect = ({ value, onChange, className = '' }: CurrencySelectProps) => {
    const options = CURRENCY_CODES.map((code) => ({
        label: currencyLabel(code),
        value: code,
    }));

    return (
        <CustomSelect
            options={options}
            value={value || 'INR'}
            onChange={onChange}
            className={className}
        />
    );
};
