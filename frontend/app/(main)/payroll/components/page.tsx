'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useConfirm } from '@/context/ConfirmationContext';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, DollarSign, Percent, Settings2, Activity } from 'lucide-react';
import { payrollApi, SalaryComponent } from '@/lib/api/payroll';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import api from '@/lib/api';
import { useCurrency } from '@/context/CurrencyContext';

export default function PayrollComponentsPage() {
    const { formatCurrency } = useCurrency();
    const toast = useToast();
    const { confirm } = useConfirm();
    const router = useRouter();
    const [components, setComponents] = useState<SalaryComponent[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingComponent, setEditingComponent] = useState<SalaryComponent | null>(null);
    const [accounts, setAccounts] = useState<any[]>([]);

    // Form State
    const [formData, setFormData] = useState<Partial<SalaryComponent>>({
        name: '',
        type: 'earning',
        calculationType: 'flat',
        defaultValue: 0,
        isActive: true
    });

    useEffect(() => {
        fetchComponents();
        fetchAccounts();
    }, []);

    const fetchAccounts = async () => {
        try {
            const res = await api.get('/accounting/accounts');
            setAccounts(res.data || []);
        } catch (error) {
            console.error('Failed to fetch accounts', error);
        }
    };

    const fetchComponents = async () => {
        try {
            const data = await payrollApi.getComponents();
            setComponents(data);
        } catch (error) {
            console.error('Failed to fetch components', error);
        } finally {
            setIsLoading(false);
        }
    };

    const handleOpenModal = (component?: SalaryComponent) => {
        if (component) {
            setEditingComponent(component);
            setFormData(component);
        } else {
            setEditingComponent(null);
            setFormData({
                name: '',
                type: 'earning',
                calculationType: 'flat',
                defaultValue: 0,
                isActive: true
            });
        }
        setIsModalOpen(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            if (editingComponent) {
                await payrollApi.updateComponent(editingComponent.id, formData);
            } else {
                await payrollApi.createComponent(formData);
            }
            setIsModalOpen(false);
            fetchComponents();
        } catch (error) {
            console.error('Failed to save component', error);
            toast.error('Failed to save component');
        }
    };



    const handleDelete = async (id: string) => {
        if (!await confirm({ message: 'Are you sure you want to delete this component?', type: 'danger' })) return;
        try {
            await payrollApi.deleteComponent(id);
            fetchComponents();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete component');
        }
    };

    if (isLoading) {
        return (
            <div className="ent-card py-16 flex flex-col items-center justify-center">
                <LoadingSpinner size="lg" />
                <p className="mt-3 text-[12.5px] font-medium text-[#64748b]">Loading salary components…</p>
            </div>
        );
    }

    return (
        <div className="space-y-5">
            <PageHeader
                title="Salary components"
                subtitle="Define earnings and deduction rules used across salary structures"
                icon={Settings2}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="ent-badge ent-badge-info tabular-nums">
                            <Activity size={12} aria-hidden="true" />
                            {components.filter(c => c.isActive).length} active
                        </span>
                        <button
                            type="button"
                            onClick={() => handleOpenModal()}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Plus size={14} aria-hidden="true" /> Add component
                        </button>
                    </div>
                }
            />

            <div className="ent-card overflow-hidden">
                <div className="ent-table-container hidden md:block">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th className="text-left">Component</th>
                                <th className="text-left">Type</th>
                                <th className="text-left">Calculation</th>
                                <th className="text-left">Default value</th>
                                <th className="text-left">Ledger account</th>
                                <th className="text-left">Status</th>
                                <th className="text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {components.length === 0 ? (
                                <tr>
                                    <td colSpan={7} className="px-5 py-16 text-center text-[#64748b] text-[12.5px]">
                                        No salary components defined yet.
                                    </td>
                                </tr>
                            ) : (
                                components.map((comp) => (
                                    <tr key={comp.id} className="group">
                                        <td className="font-medium text-[#0f172a]">{comp.name}</td>
                                        <td>
                                            <span className={`ent-badge capitalize ${comp.type === 'earning' ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                                {comp.type}
                                            </span>
                                        </td>
                                        <td>
                                            <div className="flex items-center gap-1.5 text-[12.5px] text-[#475569]">
                                                {comp.calculationType === 'flat' ? <DollarSign size={13} className="text-[#1d4ed8]" aria-hidden="true" /> : <Percent size={13} className="text-[#1d4ed8]" aria-hidden="true" />}
                                                {comp.calculationType === 'flat' ? 'Flat amount' : 'Percentage of basic'}
                                            </div>
                                        </td>
                                        <td className="font-semibold text-[#0f172a] font-mono tabular-nums">
                                            {comp.defaultValue !== null && comp.defaultValue !== undefined ? formatCurrency(comp.defaultValue) : '—'}
                                            {comp.calculationType === 'percentage_basic' && '%'}
                                        </td>
                                        <td>
                                            <div className="flex flex-col">
                                                <span className="text-[12px] font-medium text-[#0f172a] font-mono">
                                                    {accounts.find(a => a.id === comp.ledgerAccountId)?.code || '—'}
                                                </span>
                                                <span className="text-[11.5px] text-[#64748b] mt-0.5">
                                                    {accounts.find(a => a.id === comp.ledgerAccountId)?.name || 'Not mapped'}
                                                </span>
                                            </div>
                                        </td>
                                        <td>
                                            <span className={`ent-badge ${comp.isActive ? 'ent-badge-info' : 'ent-badge-neutral'}`}>
                                                {comp.isActive ? 'Active' : 'Inactive'}
                                            </span>
                                        </td>
                                        <td className="text-right">
                                            <div className="flex items-center justify-end gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => handleOpenModal(comp)}
                                                    className="btn-secondary h-8 px-3 text-[12px] whitespace-nowrap"
                                                >
                                                    Edit
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDelete(comp.id)}
                                                    className="ent-button-danger h-8 px-3 text-[12px] whitespace-nowrap"
                                                >
                                                    Delete
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>

                {/* Mobile card layout (< md): same data and actions as the table */}
                <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Salary components">
                    {components.length === 0 ? (
                        <li className="px-5 py-16 text-center text-[#64748b] text-[12.5px]">
                            No salary components defined yet.
                        </li>
                    ) : (
                        components.map((comp) => (
                            <li key={comp.id} className="p-4 space-y-2.5">
                                <div className="flex items-start justify-between gap-3">
                                    <p className="font-semibold text-[#0f172a] text-[13.5px] truncate">{comp.name}</p>
                                    <span className={`ent-badge capitalize shrink-0 ${comp.type === 'earning' ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                        {comp.type}
                                    </span>
                                </div>
                                <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
                                    <div>
                                        <dt className="text-[11px] font-medium text-[#64748b]">Calculation</dt>
                                        <dd className="text-[12.5px] text-[#334155] flex items-center gap-1">
                                            {comp.calculationType === 'flat' ? <DollarSign size={12} className="text-[#1d4ed8]" aria-hidden="true" /> : <Percent size={12} className="text-[#1d4ed8]" aria-hidden="true" />}
                                            {comp.calculationType === 'flat' ? 'Flat amount' : 'Percentage of basic'}
                                        </dd>
                                    </div>
                                    <div>
                                        <dt className="text-[11px] font-medium text-[#64748b]">Default</dt>
                                        <dd className="text-[13px] font-semibold text-[#0f172a] font-mono tabular-nums">
                                            {comp.defaultValue !== null && comp.defaultValue !== undefined ? formatCurrency(comp.defaultValue) : '—'}
                                            {comp.calculationType === 'percentage_basic' && '%'}
                                        </dd>
                                    </div>
                                    <div className="col-span-2 min-w-0">
                                        <dt className="text-[11px] font-medium text-[#64748b]">Ledger account</dt>
                                        <dd className="text-[12.5px] font-medium text-[#0f172a] truncate">
                                            <span className="font-mono">{accounts.find(a => a.id === comp.ledgerAccountId)?.code || '—'}</span>
                                            <span className="ml-1.5 text-[12px] text-[#64748b] font-normal">
                                                {accounts.find(a => a.id === comp.ledgerAccountId)?.name || 'Not mapped'}
                                            </span>
                                        </dd>
                                    </div>
                                </dl>
                                <div className="flex items-center justify-between gap-3 pt-2.5 border-t border-slate-900/[0.06]">
                                    <span className={`ent-badge ${comp.isActive ? 'ent-badge-info' : 'ent-badge-neutral'}`}>
                                        {comp.isActive ? 'Active' : 'Inactive'}
                                    </span>
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => handleOpenModal(comp)}
                                            className="btn-secondary h-8 px-3 text-[12px] whitespace-nowrap"
                                        >
                                            Edit
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => handleDelete(comp.id)}
                                            className="ent-button-danger h-8 px-3 text-[12px] whitespace-nowrap"
                                        >
                                            Delete
                                        </button>
                                    </div>
                                </div>
                            </li>
                        ))
                    )}
                </ul>
            </div>

            {/* Modal */}
            <Dialog
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title={editingComponent ? 'Edit salary component' : 'Add salary component'}
                maxWidth="sm"
            >
                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div className="ent-form-group">
                                <label className="ent-label">Component name</label>
                                <input
                                    type="text"
                                    required
                                    className="ent-input"
                                    placeholder="e.g. Basic salary"
                                    value={formData.name}
                                    onChange={e => setFormData({ ...formData, name: e.target.value })}
                                />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div className="ent-form-group">
                                    <CustomSelect
                                        label="Type"
                                        options={[
                                            { label: 'Earning (+)', value: 'earning' },
                                            { label: 'Deduction (-)', value: 'deduction' }
                                        ]}
                                        value={formData.type || 'earning'}
                                        onChange={(val: any) => setFormData({ ...formData, type: val as 'earning' | 'deduction' })}
                                        searchable={false}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <CustomSelect
                                        label="Calculation"
                                        options={[
                                            { label: 'Flat amount', value: 'flat' },
                                            { label: 'Percentage of basic', value: 'percentage_basic' }
                                        ]}
                                        value={formData.calculationType || 'flat'}
                                        onChange={(val: any) => setFormData({ ...formData, calculationType: val as 'flat' | 'percentage_basic' })}
                                        searchable={false}
                                    />
                                </div>
                            </div>

                            <div className="ent-form-group">
                                <label className="ent-label">
                                    {formData.calculationType === 'percentage_basic' ? 'Default percentage' : 'Default amount'}
                                </label>
                                <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    required
                                    className="ent-input tabular-nums"
                                    value={formData.defaultValue}
                                    onChange={e => setFormData({ ...formData, defaultValue: parseFloat(e.target.value) })}
                                />
                            </div>

                            <div className="ent-form-group">
                                <CustomSelect
                                    label="Ledger account"
                                    options={accounts.map(a => ({ value: a.id, label: `${a.code} - ${a.name}` }))}
                                    value={formData.ledgerAccountId || ''}
                                    onChange={(val: any) => setFormData({ ...formData, ledgerAccountId: val })}
                                    placeholder="Select account"
                                />
                                <p className="text-[11.5px] text-[#64748b] mt-1">Maps this component to the chart of accounts</p>
                            </div>

                            <label htmlFor="isActive" className="inline-flex items-center gap-2.5 py-1 text-[12.5px] font-medium text-[#334155] cursor-pointer">
                                <input
                                    type="checkbox"
                                    id="isActive"
                                    checked={formData.isActive}
                                    onChange={e => setFormData({ ...formData, isActive: e.target.checked })}
                                    className="w-4 h-4 text-[#111827] rounded border-slate-300 focus:ring-slate-900/20"
                                />
                                Active component
                            </label>

                            <div className="flex justify-end gap-2.5 mt-6 pt-4 border-t border-slate-900/[0.06]">
                                <button
                                    type="button"
                                    onClick={() => setIsModalOpen(false)}
                                    className="btn-secondary whitespace-nowrap"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="btn-primary whitespace-nowrap"
                                >
                                    Save component
                                </button>
                            </div>
                        </form>
            </Dialog>
        </div>
    );
}
