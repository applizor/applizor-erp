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
            <div className="flex items-center gap-3 pb-3 mb-2 border-b border-slate-900/[0.06]">
                <span className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                    <CalendarRange className="w-4 h-4" />
                </span>
                <div>
                    <h2 className="text-[15px] font-semibold text-[#0f172a]">
                        Fiscal &amp; tax configuration
                    </h2>
                    <p className="text-[12px] text-[#64748b] mt-0.5">
                        Fiscal calendar for payroll, tax and reports, plus statutory registration identifiers.
                    </p>
                </div>
            </div>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 my-5">
                <div className="ent-form-group">
                    <label className="ent-label">
                        Fiscal year start month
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
                    <label className="ent-label">
                        Fiscal year start day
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

            <div className="mb-6 rounded-xl ent-hero-tint border border-white shadow-[var(--shadow-sm)] px-4 py-3.5">
                <p className="text-[13px] font-semibold text-[#0f172a]">
                    Current fiscal year: {fiscalYear.displayLabel}
                </p>
                <p className="text-[12px] font-medium text-[#334155] mt-1 tabular-nums">
                    {formatDate(fiscalYear.start)} &ndash; {formatDate(fiscalYear.end)}
                    <span className="text-[#64748b]"> &middot; starts {describeFiscalStart(startMonth, startDay)}</span>
                </p>
                <p className="text-[11.5px] text-[#64748b] mt-1">
                    Default is 1 April. If a day doesn&apos;t exist in a month, the last day of that month is used.
                </p>
            </div>

            <div className="border-t border-slate-900/[0.06] pt-5">
                <h3 className="text-[13.5px] font-semibold text-[#0f172a] mb-1 flex items-center gap-2">
                    <span className="w-7 h-7 rounded-full bg-[#eef2f6] text-[#475569] flex items-center justify-center shrink-0">
                        <FileBadge className="w-3.5 h-3.5" />
                    </span>
                    Tax registrations
                </h3>
                <p className="text-[12px] text-[#64748b] mb-4">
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
