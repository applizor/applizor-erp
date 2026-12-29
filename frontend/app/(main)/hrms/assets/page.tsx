'use client';

import { Plus, Briefcase, Edit2, Trash2 } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/context/ConfirmationContext';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';

import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { CurrencySelect } from '@/components/ui/CurrencySelect';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { formatDate } from '@/lib/format';
import { Dialog } from '@/components/ui/Dialog';

interface Employee {
    id: string;
    firstName: string;
    lastName: string;
    employeeId: string;
}

interface Asset {
    id: string;
    name: string;
    type: string;
    serialNumber: string;
    status: string;
    purchaseDate?: string;
    price?: number;
    currency?: string;
    employeeId?: string | null;
    employee?: Employee;
    assignedDate?: string;
}

function statusBadge(status: string): string {
    switch (status) {
        case 'Available':
            return 'ent-badge-success';
        case 'Assigned':
            return 'ent-badge-info';
        case 'Retired':
        case 'Lost':
            return 'ent-badge-danger';
        default:
            return 'ent-badge-warning';
    }
}

export default function AssetsPage() {
    const toast = useToast();
    const [assets, setAssets] = useState<Asset[]>([]);
    const [employees, setEmployees] = useState<Employee[]>([]);
    const [loading, setLoading] = useState(true);
    const [showModal, setShowModal] = useState(false);
    const [isEditing, setIsEditing] = useState(false);

    const [currentAsset, setCurrentAsset] = useState<Partial<Asset>>({
        name: '',
        type: 'Laptop',
        serialNumber: '',
        status: 'Available',
        purchaseDate: '',
        price: 0,
        currency: 'INR',
        employeeId: ''
    });

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            setLoading(true);
            const [assetsRes, empRes] = await Promise.all([
                api.get('/assets'),
                api.get('/employees')
            ]);
            setAssets(assetsRes.data);
            setEmployees(empRes.data);
        } catch (error) {
            console.error('Failed to load data:', error);
        } finally {
            setLoading(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            if (isEditing && currentAsset.id) {
                await api.put(`/assets/${currentAsset.id}`, currentAsset);
            } else {
                await api.post('/assets', currentAsset);
            }
            setShowModal(false);
            resetForm();
            loadData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to save asset');
        }
    };

    const { confirm } = useConfirm();

    const handleDelete = async (id: string) => {
        if (!await confirm({ message: 'Are you sure you want to delete this asset? This cannot be undone.', type: 'danger' })) return;
        try {
            await api.delete(`/assets/${id}`);
            loadData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete asset');
        }
    };

    const resetForm = () => {
        setCurrentAsset({
            name: '',
            type: 'Laptop',
            serialNumber: '',
            status: 'Available',
            purchaseDate: '',
            price: 0,
            employeeId: ''
        });
        setIsEditing(false);
    };

    const handleEdit = (asset: Asset) => {
        setCurrentAsset({
            ...asset,
            purchaseDate: asset.purchaseDate ? new Date(asset.purchaseDate).toISOString().split('T')[0] : '',
            employeeId: asset.employeeId || ''
        });
        setIsEditing(true);
        setShowModal(true);
    };

    const assignedCount = assets.filter((a) => a.status === 'Assigned' || Boolean(a.employeeId)).length;
    const availableCount = assets.filter((a) => a.status === 'Available').length;
    const retiredOrMaint = assets.filter((a) => a.status !== 'Assigned' && a.status !== 'Available').length;
    const assignedPct = assets.length > 0 ? Math.round((assignedCount / assets.length) * 100) : 0;

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Assets"
                subtitle="Track company equipment, licenses, and employee assignments"
                icon={Briefcase}
                actions={
                    <button
                        onClick={() => { resetForm(); setShowModal(true); }}
                        className="btn-primary h-9 gap-1.5"
                    >
                        <Plus size={14} /> Add asset
                    </button>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Total assets"
                    value={assets.length}
                    sublabel={`${employees.length} team members tracked`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Assigned"
                    value={assignedCount}
                    sublabel={`${assignedPct}% allocated to staff`}
                    visual="ring"
                    progress={assignedPct}
                    highlight
                />
                <MicroBentoCard
                    label="Available"
                    value={availableCount}
                    sublabel="Ready for issuance"
                    visual="progress"
                    progress={assets.length > 0 ? Math.round((availableCount / assets.length) * 100) : 0}
                />
                <MicroBentoCard
                    label="Maintenance / retired"
                    value={retiredOrMaint}
                    sublabel="Out of active circulation"
                />
            </div>

            {loading ? (
                <div className="ent-card py-14 text-center text-[13px] text-[#64748b]">Loading assets…</div>
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">Asset</th>
                                    <th className="text-left">Type</th>
                                    <th className="text-left">Serial no.</th>
                                    <th className="text-left">Status</th>
                                    <th className="text-left">Assigned to</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {assets.map((asset) => (
                                    <tr key={asset.id}>
                                        <td>
                                            <div className="text-[13px] font-medium text-[#0f172a]">{asset.name}</div>
                                            {asset.price ? (
                                                <div className="text-[11.5px] text-[#64748b] tabular-nums">{asset.currency || 'INR'} {asset.price}</div>
                                            ) : null}
                                        </td>
                                        <td className="text-[12.5px] text-[#475569]">
                                            {asset.type}
                                        </td>
                                        <td className="text-[12.5px] font-mono text-[#475569]">
                                            {asset.serialNumber || '—'}
                                        </td>
                                        <td>
                                            <span className={`ent-badge ${statusBadge(asset.status)}`}>
                                                {asset.status}
                                            </span>
                                        </td>
                                        <td>
                                            {asset.employee ? (
                                                <div className="flex flex-col">
                                                    <span className="text-[13px] font-medium text-[#0f172a]">
                                                        {asset.employee.firstName} {asset.employee.lastName}
                                                    </span>
                                                    <span className="text-[11px] text-[#64748b]">
                                                        Since {asset.assignedDate ? formatDate(asset.assignedDate) : '—'}
                                                    </span>
                                                </div>
                                            ) : (
                                                <span className="text-[12px] text-[#94a3b8]">Unassigned</span>
                                            )}
                                        </td>
                                        <td className="text-right">
                                            <div className="inline-flex items-center gap-1">
                                                <button
                                                    onClick={() => handleEdit(asset)}
                                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-white transition-colors"
                                                    title="Edit asset"
                                                    aria-label={`Edit ${asset.name}`}
                                                >
                                                    <Edit2 size={14} />
                                                </button>
                                                <button
                                                    onClick={() => handleDelete(asset.id)}
                                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                                    title="Delete asset"
                                                    aria-label={`Delete ${asset.name}`}
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                                {assets.length === 0 && (
                                    <tr>
                                        <td colSpan={6} className="px-6 py-12 text-center text-[12.5px] text-[#64748b]">
                                            No assets found. Add items to track your inventory.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            <Dialog
                isOpen={showModal}
                onClose={() => setShowModal(false)}
                title={isEditing ? 'Edit asset' : 'Add asset'}
                maxWidth="md"
            >
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label">Asset name <span className="text-[#e11d48]">*</span></label>
                        <input
                            type="text"
                            required
                            placeholder="e.g. MacBook Pro M1 2021"
                            value={currentAsset.name}
                            onChange={(e) => setCurrentAsset({ ...currentAsset, name: e.target.value })}
                            className="ent-input h-10"
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-3.5">
                        <div className="ent-form-group">
                            <label className="ent-label">Type <span className="text-[#e11d48]">*</span></label>
                            <CustomSelect
                                value={currentAsset.type}
                                onChange={(val) => setCurrentAsset({ ...currentAsset, type: val })}
                                options={[
                                    { label: 'Laptop', value: 'Laptop' },
                                    { label: 'Desktop', value: 'Desktop' },
                                    { label: 'Peripherals', value: 'Peripherals' },
                                    { label: 'Phone', value: 'Phone' },
                                    { label: 'Software license', value: 'License' },
                                    { label: 'Furniture', value: 'Furniture' },
                                    { label: 'Others', value: 'Others' }
                                ]}
                                className="w-full"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Serial number</label>
                            <input
                                type="text"
                                value={currentAsset.serialNumber || ''}
                                onChange={(e) => setCurrentAsset({ ...currentAsset, serialNumber: e.target.value })}
                                className="ent-input h-10"
                            />
                        </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3.5">
                        <div className="ent-form-group">
                            <label className="ent-label">Purchase date</label>
                            <input
                                type="date"
                                value={currentAsset.purchaseDate}
                                onChange={(e) => setCurrentAsset({ ...currentAsset, purchaseDate: e.target.value })}
                                className="ent-input h-10"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Price</label>
                            <div className="flex gap-2">
                                <CurrencySelect
                                    value={currentAsset.currency || 'INR'}
                                    onChange={(val) => setCurrentAsset({ ...currentAsset, currency: val })}
                                    className="w-24"
                                />
                                <input
                                    type="number"
                                    min="0"
                                    value={currentAsset.price}
                                    onChange={(e) => setCurrentAsset({ ...currentAsset, price: parseFloat(e.target.value) })}
                                    className="ent-input h-10 flex-1"
                                />
                            </div>
                        </div>
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Status</label>
                        <CustomSelect
                            value={currentAsset.status}
                            onChange={(val) => setCurrentAsset({ ...currentAsset, status: val })}
                            options={[
                                { label: 'Available', value: 'Available' },
                                { label: 'Assigned', value: 'Assigned' },
                                { label: 'Maintenance', value: 'Maintenance' },
                                { label: 'Retired', value: 'Retired' },
                                { label: 'Lost', value: 'Lost' }
                            ]}
                            className="w-full"
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Assign to employee</label>
                        <CustomSelect
                            value={currentAsset.employeeId || ''}
                            onChange={(val) => setCurrentAsset({ ...currentAsset, employeeId: val })}
                            options={[
                                { label: 'Unassigned', value: '' },
                                ...employees.map(emp => ({ label: `${emp.firstName} ${emp.lastName} (${emp.employeeId})`, value: emp.id }))
                            ]}
                            placeholder="Unassigned"
                            className="w-full"
                        />
                        <p className="text-[11px] text-[#64748b]">Selecting an employee updates status to Assigned.</p>
                    </div>

                    <div className="flex justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
                        <button
                            type="button"
                            onClick={() => setShowModal(false)}
                            className="btn-secondary"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            className="btn-primary"
                        >
                            {isEditing ? 'Save changes' : 'Add asset'}
                        </button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}
