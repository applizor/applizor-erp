'use client';

import React from 'react';
import { 
    FileText, 
    Building2, 
    Users, 
    Table, 
    CreditCard, 
    PenTool, 
    RotateCcw,
    Check
} from 'lucide-react';

export interface InvoiceSettingsData {
    showLogo?: boolean;
    showHeader?: boolean;
    showGstin?: boolean;
    showPan?: boolean;
    showClientGstin?: boolean;
    showClientPan?: boolean;
    showClientContact?: boolean;
    showHsnSac?: boolean;
    showUnit?: boolean;
    showDiscount?: boolean;
    showTaxBreakdown?: boolean;
    showBankDetails?: boolean;
    showNotes?: boolean;
    showTerms?: boolean;
    showSignature?: boolean;
}

interface InvoiceDisplaySettingsProps {
    settings: InvoiceSettingsData;
    onChange: (newSettings: InvoiceSettingsData) => void;
}

const DEFAULT_SETTINGS: InvoiceSettingsData = {
    showLogo: true,
    showHeader: true,
    showGstin: true,
    showPan: true,
    showClientGstin: true,
    showClientPan: true,
    showClientContact: true,
    showHsnSac: true,
    showUnit: true,
    showDiscount: true,
    showTaxBreakdown: true,
    showBankDetails: true,
    showNotes: true,
    showTerms: true,
    showSignature: true,
};

export default function InvoiceDisplaySettings({ settings, onChange }: InvoiceDisplaySettingsProps) {
    const current = { ...DEFAULT_SETTINGS, ...(settings || {}) };

    const handleToggle = (key: keyof InvoiceSettingsData) => {
        onChange({
            ...current,
            [key]: !current[key]
        });
    };

    const handleResetDefaults = () => {
        onChange(DEFAULT_SETTINGS);
    };

    const renderToggle = (
        key: keyof InvoiceSettingsData, 
        label: string, 
        description: string
    ) => {
        const isChecked = current[key] !== false;
        return (
            <div 
                key={key}
                onClick={() => handleToggle(key)}
                className="flex items-center justify-between py-3 px-2.5 rounded-xl hover:bg-slate-50/80 transition-colors cursor-pointer select-none group"
            >
                <div className="pr-4 space-y-0.5">
                    <span className="text-[13px] font-medium text-[#0f172a] flex items-center gap-1.5">
                        {label}
                        {isChecked && <Check className="w-3.5 h-3.5 text-[#15803d] inline" />}
                    </span>
                    <p className="text-[12px] text-[#64748b] leading-snug">
                        {description}
                    </p>
                </div>
                
                {/* Switch button */}
                <div 
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200 ease-in-out ${
                        isChecked ? 'bg-[#111827]' : 'bg-slate-300'
                    }`}
                >
                    <span 
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition duration-200 ease-in-out shadow-sm ${
                            isChecked ? 'translate-x-4' : 'translate-x-1'
                        }`} 
                    />
                </div>
            </div>
        );
    };

    return (
        <div className="space-y-5 animate-fade-in">
            {/* Top Toolbar / Reset */}
            <div className="ent-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <span className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                        <FileText className="w-4 h-4" />
                    </span>
                    <div>
                        <h3 className="text-[14.5px] font-semibold text-[#0f172a]">
                            Invoice &amp; document display rules
                        </h3>
                        <p className="text-[12px] text-[#64748b] mt-0.5">
                            Configure which elements appear when generating PDF invoices and quotations
                        </p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={handleResetDefaults}
                    className="btn-secondary gap-1.5 whitespace-nowrap"
                >
                    <RotateCcw className="w-3.5 h-3.5 text-[#64748b]" />
                    Reset defaults
                </button>
            </div>

            {/* Grid of Setting Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* 1. Header & Company Branding */}
                <div className="ent-card p-5 space-y-3">
                    <div className="flex items-center gap-3 border-b border-slate-900/[0.06] pb-3">
                        <div className="w-9 h-9 rounded-full bg-[#eef2f6] text-[#111827] flex items-center justify-center shrink-0">
                            <Building2 className="w-4 h-4" />
                        </div>
                        <div>
                            <h4 className="text-[14px] font-semibold text-[#0f172a]">
                                Company header &amp; identity
                            </h4>
                            <p className="text-[12px] text-[#64748b]">
                                Top header section on page 1
                            </p>
                        </div>
                    </div>
                    <div className="divide-y divide-slate-100/80">
                        {renderToggle('showLogo', 'Company brand logo', 'Show your company brand logo on the top header')}
                        {renderToggle('showHeader', 'Company address & details', 'Show company address, phone, email in the header')}
                        {renderToggle('showGstin', 'Company GSTIN', 'Show your company GST identification number')}
                        {renderToggle('showPan', 'Company PAN / TAN', 'Show your company Permanent Account Number')}
                    </div>
                </div>

                {/* 2. Client / Recipient Details */}
                <div className="ent-card p-5 space-y-3">
                    <div className="flex items-center gap-3 border-b border-slate-900/[0.06] pb-3">
                        <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                            <Users className="w-4 h-4" />
                        </div>
                        <div>
                            <h4 className="text-[14px] font-semibold text-[#0f172a]">
                                Client (billed-to) details
                            </h4>
                            <p className="text-[12px] text-[#64748b]">
                                Recipient tax and contact block
                            </p>
                        </div>
                    </div>
                    <div className="divide-y divide-slate-100/80">
                        {renderToggle('showClientGstin', 'Client GSTIN', 'Show client GST identification number under Billed To')}
                        {renderToggle('showClientPan', 'Client PAN / TAN', 'Show client PAN / TAN details under Billed To')}
                        {renderToggle('showClientContact', 'Client email & phone', 'Show client direct contact email and phone numbers')}
                    </div>
                </div>

                {/* 3. Items Table Columns */}
                <div className="ent-card p-5 space-y-3">
                    <div className="flex items-center gap-3 border-b border-slate-900/[0.06] pb-3">
                        <div className="w-9 h-9 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                            <Table className="w-4 h-4" />
                        </div>
                        <div>
                            <h4 className="text-[14px] font-semibold text-[#0f172a]">
                                Line items table columns
                            </h4>
                            <p className="text-[12px] text-[#64748b]">
                                Columns visible in the products and services table
                            </p>
                        </div>
                    </div>
                    <div className="divide-y divide-slate-100/80">
                        {renderToggle('showHsnSac', 'HSN / SAC code column', 'Include the HSN/SAC code column for products and services')}
                        {renderToggle('showUnit', 'Unit of measurement (UoM)', 'Display the UoM column (e.g. Nos, Pcs, Hours, Kg)')}
                        {renderToggle('showDiscount', 'Discount % column', 'Display item-level discount percentage column and total')}
                    </div>
                </div>

                {/* 4. Payment & Bank Information */}
                <div className="ent-card p-5 space-y-3">
                    <div className="flex items-center gap-3 border-b border-slate-900/[0.06] pb-3">
                        <div className="w-9 h-9 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
                            <CreditCard className="w-4 h-4" />
                        </div>
                        <div>
                            <h4 className="text-[14px] font-semibold text-[#0f172a]">
                                Totals &amp; bank details
                            </h4>
                            <p className="text-[12px] text-[#64748b]">
                                Settlement and tax calculation blocks
                            </p>
                        </div>
                    </div>
                    <div className="divide-y divide-slate-100/80">
                        {renderToggle('showTaxBreakdown', 'Detailed tax breakdown', 'Show individual tax percentage breakdown (CGST, SGST, IGST)')}
                        {renderToggle('showBankDetails', 'Bank account for wire transfer', 'Print bank account number, IFSC code, and branch details')}
                    </div>
                </div>

                {/* 5. Notes, Terms & Signatures */}
                <div className="ent-card p-5 space-y-3 md:col-span-2">
                    <div className="flex items-center gap-3 border-b border-slate-900/[0.06] pb-3">
                        <div className="w-9 h-9 rounded-full bg-[#f1ebff] text-[#6d28d9] flex items-center justify-center shrink-0">
                            <PenTool className="w-4 h-4" />
                        </div>
                        <div>
                            <h4 className="text-[14px] font-semibold text-[#0f172a]">
                                Remarks, terms &amp; legal signatures
                            </h4>
                            <p className="text-[12px] text-[#64748b]">
                                Footer and authorized signatory stamp
                            </p>
                        </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-x-6 divide-y md:divide-y-0 divide-slate-100/80">
                        {renderToggle('showNotes', 'Remarks / notes', 'Show custom remarks and notes on document')}
                        {renderToggle('showTerms', 'Terms & conditions', 'Show payment terms, delivery terms, and contract clauses')}
                        {renderToggle('showSignature', 'Authorized signatory', 'Display authorized signature image and signatory block')}
                    </div>
                </div>
            </div>
        </div>
    );
}
