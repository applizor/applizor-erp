'use client';

import { useState } from 'react';
import { CalendarRange, FileBadge } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import {
    KeyValueEditor,
    KeyValueRow,
    keyValueRowsToRecord,
    objectToKeyValueRows,
} from '@/components/ui/KeyValueEditor';
import { getFiscalYear, describeFiscalStart } from '@/lib/fiscal-year';
import { formatDate } from '@/lib/format';
import { getSuggestedTaxRegistrationKeys } from '@/lib/country';

interface FiscalTaxConfigurationProps {
    /** 1-12 fiscal year start month. */
    startMonth: number;
    /** 1-31 fiscal year start day. */
    startDay: number;
    onFiscalStartChange: (month: number, day: number) => void;
    /** Company.taxRegistrations JSON object. */
    taxRegistrations: Record<string, string>;
    onTaxRegistrationsChange: (next: Record<string, string>) => void;
    /** Resolved ISO country code, drives the suggested registration keys. */
    countryCode: string;
}

const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => ({
    value: String(i + 1),
    label: new Date(2000, i, 1).toLocaleDateString('en-US', { month: 'long' }),
}));

const DAY_OPTIONS = Array.from({ length: 31 }, (_, i) => ({
    value: String(i + 1),
    label: String(i + 1).padStart(2, '0'),
}));

/**
 * "Fiscal & Tax Configuration" card for Settings → Company.
 *
 * Fiscal year start month/day (April 1 default) plus the free-form
 * taxRegistrations key-value editor. Country suggestions are chips only: a
 * suggested fiscal start is applied from the country-change banner on the
 * page, never automatically.
 */
export default function FiscalTaxConfiguration({
    startMonth,
    startDay,
    onFiscalStartChange,
    taxRegistrations,
    onTaxRegistrationsChange,
    countryCode,
}: FiscalTaxConfigurationProps) {
    const [rows, setRows] = useState<KeyValueRow[]>(() => objectToKeyValueRows(taxRegistrations));
    const fiscalYear = getFiscalYear(startMonth, startDay);

    const handleRowsChange = (nextRows: KeyValueRow[]) => {
        setRows(nextRows);
        onTaxRegistrationsChange(keyValueRowsToRecord(nextRows));
    };

    return (
        <div className="ent-card p-6">
            <h2 className="text-sm font-black text-gray-900 mb-2 flex items-center gap-2 uppercase tracking-tight border-b border-gray-100 pb-2">
                <CalendarRange className="w-4 h-4 text-primary-600" />
                Fiscal &amp; Tax Configuration
            </h2>
            <p className="text-[10px] text-gray-500 mb-6 uppercase font-bold tracking-tight">
                Fiscal calendar for payroll, tax and reports, plus statutory registration identifiers.
            </p>

            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 mb-6">
                <div className="ent-form-group">
                    <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">
                        Fiscal Year Start Month
                    </label>
                    <CustomSelect
                        options={MONTH_OPTIONS}
                        value={String(startMonth)}
                        onChange={(val) => onFiscalStartChange(Number(val), startDay)}
                        placeholder="Select month"
                        ariaLabel="Fiscal year start month"
                        className="w-full"
                    />
                </div>
                <div className="ent-form-group">
                    <label className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">
                        Fiscal Year Start Day
                    </label>
                    <CustomSelect
                        options={DAY_OPTIONS}
                        value={String(startDay)}
                        onChange={(val) => onFiscalStartChange(startMonth, Number(val))}
                        placeholder="Select day"
                        ariaLabel="Fiscal year start day"
                        className="w-full"
                    />
                </div>
            </div>

            <div className="mb-6 rounded-md border border-primary-100 bg-primary-50/50 px-4 py-3">
                <p className="text-[10px] font-black uppercase tracking-widest text-primary-700">
                    Current fiscal year: {fiscalYear.displayLabel}
                </p>
                <p className="text-[10px] font-bold text-gray-600 mt-1">
                    {formatDate(fiscalYear.start)} &ndash; {formatDate(fiscalYear.end)}
                    <span className="text-gray-500"> &middot; starts {describeFiscalStart(startMonth, startDay)}</span>
                </p>
                <p className="text-[9px] text-gray-500 mt-1">
                    Default is 1 April. If a day doesn&apos;t exist in a month, the last day of that month is used.
                </p>
            </div>

            <div className="border-t border-gray-100 pt-6">
                <h3 className="text-[10px] font-black text-gray-900 uppercase tracking-widest mb-1 flex items-center gap-2">
                    <FileBadge className="w-3.5 h-3.5 text-primary-600" />
                    Tax Registrations
                </h3>
                <p className="text-[9px] font-bold text-gray-500 uppercase tracking-tight mb-4">
                    Free-form identifiers stored on the company (GSTIN, EIN, PAYE reference, UEN, WPS agent code…).
                </p>
                <KeyValueEditor
                    label="Tax registration"
                    rows={rows}
                    onChange={handleRowsChange}
                    suggestedKeys={getSuggestedTaxRegistrationKeys(countryCode)}
                    keyPlaceholder="e.g. gstin"
                    valuePlaceholder="Registration number"
                    addLabel="Add registration"
                    emptyText="No tax registrations configured yet."
                    helperText="Saved with the company profile"
                />
            </div>
        </div>
    );
}
