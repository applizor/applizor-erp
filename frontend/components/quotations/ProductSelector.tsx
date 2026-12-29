'use client';

import { useState } from 'react';
import { Search, Plus } from 'lucide-react';
import { useCurrency } from '@/context/CurrencyContext';

// Mock Product Data (since we don't have a backend module yet)
// In a real scenario, this would come from an API
const PREDEFINED_PRODUCTS = [
    { id: '1', name: 'Web Development (Basic)', description: '5 Page Static Website, Mobile Responsive', price: 25000, tax: 18 },
    { id: '2', name: 'Web Development (Standard)', description: 'CMS based website with Admin Panel', price: 45000, tax: 18 },
    { id: '3', name: 'E-commerce Website', description: 'Full featured online store with payment gateway', price: 85000, tax: 18 },
    { id: '4', name: 'SEO Package (Monthly)', description: 'On-page and Off-page optimization', price: 15000, tax: 18 },
    { id: '5', name: 'Logo Design', description: '3 Concepts, Source Files Included', price: 5000, tax: 18 },
    { id: '6', name: 'Hosting (Annual)', description: 'Shared Hosting Plan - 10GB Storage', price: 3500, tax: 18 },
    { id: '7', name: 'Annual Maintenance Contract', description: 'Monthly backups and updates', price: 12000, tax: 18 },
];

interface ProductSelectorProps {
    onSelect: (product: typeof PREDEFINED_PRODUCTS[0]) => void;
}

export default function ProductSelector({ onSelect }: ProductSelectorProps) {
    const { formatCurrency } = useCurrency();
    const [isOpen, setIsOpen] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');

    const filteredProducts = PREDEFINED_PRODUCTS.filter(p =>
        p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.description.toLowerCase().includes(searchTerm.toLowerCase())
    );

    return (
        <div className="relative">
            {!isOpen ? (
                <button
                    type="button"
                    onClick={() => setIsOpen(true)}
                    className="btn-secondary h-8.5 px-3 text-[12px] gap-1.5"
                >
                    <Search className="w-3.5 h-3.5" />
                    Select from catalog
                </button>
            ) : (
                <div className="absolute left-0 top-0 z-50 w-96 bg-white/95 shadow-[var(--shadow-card)] rounded-xl border border-slate-900/[0.08] mt-1">
                    <div className="p-3 border-b border-slate-900/[0.06]">
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748b] w-3.5 h-3.5 pointer-events-none" />
                            <input
                                autoFocus
                                type="text"
                                placeholder="Search products…"
                                className="ent-input pl-9 h-9 text-[12.5px]"
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                            />
                        </div>
                    </div>

                    <div className="max-h-60 overflow-y-auto">
                        {filteredProducts.length === 0 ? (
                            <div className="p-4 text-center text-[#64748b] text-[12.5px]">No products found</div>
                        ) : (
                            <ul className="divide-y divide-slate-900/[0.05]">
                                {filteredProducts.map(product => (
                                    <li key={product.id}>
                                        <button
                                            type="button"
                                            className="w-full text-left px-4 py-2.5 hover:bg-[#f8fafc] transition-colors"
                                            onClick={() => {
                                                onSelect(product);
                                                setIsOpen(false);
                                                setSearchTerm('');
                                            }}
                                        >
                                            <div className="flex justify-between items-center gap-2">
                                                <span className="font-medium text-[#0f172a] text-[13px]">{product.name}</span>
                                                <span className="text-[12px] font-semibold text-[#0f172a] tabular-nums shrink-0">{formatCurrency(product.price)}</span>
                                            </div>
                                            <p className="text-[11.5px] text-[#64748b] truncate mt-0.5">{product.description}</p>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>

                    <div className="p-2 border-t border-slate-900/[0.06] flex justify-end">
                        <button
                            type="button"
                            onClick={() => setIsOpen(false)}
                            className="btn-ghost h-7 px-3 text-[12px]"
                        >
                            Close
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
