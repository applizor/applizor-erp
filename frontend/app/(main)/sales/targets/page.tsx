'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { Target, Plus, Calendar, User } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useCurrency } from '@/context/CurrencyContext';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { formatDate } from '@/lib/format';

export default function SalesTargetsPage() {
    const [targets, setTargets] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const toast = useToast();
    const { formatCurrency } = useCurrency();
    const [isModalOpen, setIsModalOpen] = useState(false);

    const [formData, setFormData] = useState({
        employeeId: '',
        period: 'monthly',
        targetAmount: '',
        startDate: new Date().toISOString().split('T')[0],
        endDate: new Date(new Date().setMonth(new Date().getMonth() + 1)).toISOString().split('T')[0]
    });

    const [employees, setEmployees] = useState<any[]>([]);

    useEffect(() => {
        fetchTargets();
        fetchEmployees();
    }, []);

    const fetchTargets = async () => {
        try {
            setLoading(true);
            const res = await api.get('/sales/targets');
            setTargets(res.data);
        } catch (error) {
            console.error(error);
            toast.error('Failed to load sales targets');
        } finally {
            setLoading(false);
        }
    };

    const fetchEmployees = async () => {
        try {
            const res = await api.get('/employees?status=active');
            setEmployees(res.data.employees || res.data || []);
        } catch (error) {
            console.error('Failed to load employees for dropdown');
        }
    };

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!formData.employeeId) {
            toast.error('Please select an employee');
            return;
        }
        try {
            await api.post('/sales/targets', formData);
            toast.success('Sales target created successfully');
            setIsModalOpen(false);
            fetchTargets();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to create target');
        }
    };

    if (loading) {
        return (
            <div className="flex justify-center items-center h-96">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    const totalTargetAmount = targets.reduce((sum, t: any) => sum + (Number(t.targetAmount) || 0), 0);
    const totalAchievedAmount = targets.reduce((sum, t: any) => sum + (Number(t.achievedAmount) || 0), 0);
    const overallProgress = totalTargetAmount > 0 ? Math.min(100, Math.round((totalAchievedAmount / totalTargetAmount) * 100)) : 0;
    const activeGoalsCount = targets.filter((t: any) => t.status === 'active').length;

    return (
        <div className="space-y-5 animate-fade-in">
            <PageHeader
                title="Sales targets"
                subtitle="Track revenue goals and team performance"
                icon={Target}
                actions={
                    <button
                        type="button"
                        onClick={() => setIsModalOpen(true)}
                        className="btn-primary gap-1.5 whitespace-nowrap"
                    >
                        <Plus size={14} aria-hidden="true" />
                        Set target
                    </button>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Active goals"
                    value={activeGoalsCount}
                    sublabel={`${targets.length} total quotas`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Target revenue"
                    value={formatCurrency(totalTargetAmount)}
                    sublabel="Combined period goal"
                />
                <MicroBentoCard
                    label="Achieved revenue"
                    value={formatCurrency(totalAchievedAmount)}
                    sublabel="Closed revenue toward target"
                    highlight
                />
                <MicroBentoCard
                    label="Attainment rate"
                    value={`${overallProgress}%`}
                    sublabel="Overall quota completion"
                    visual="ring"
                    progress={overallProgress}
                />
            </div>

            {/* Target List */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {targets.length === 0 ? (
                    <div className="col-span-full ent-card border-dashed py-14 text-center text-[#64748b] text-[13px]">
                        No sales targets set for this period.
                    </div>
                ) : (
                    targets.map((target: any) => {
                        const achieved = target.achievedAmount || 0;
                        const total = target.targetAmount || 1;
                        const progress = Math.min(100, (achieved / total) * 100);
                        const fullName = `${target.employee?.user?.firstName || ''} ${target.employee?.user?.lastName || ''}`.trim();
                        const initials = fullName
                            ? fullName.split(/\s+/).slice(0, 2).map((p: string) => p[0]).join('').toUpperCase()
                            : '';

                        return (
                            <div key={target.id} className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-4">
                                <div className="flex justify-between items-start gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="h-10 w-10 rounded-full bg-[#111827] text-white flex items-center justify-center text-[12px] font-medium shrink-0">
                                            {initials || <User size={16} aria-hidden="true" />}
                                        </div>
                                        <div className="min-w-0">
                                            <h3 className="font-semibold text-[14px] text-[#0f172a] truncate">
                                                {fullName || 'Team member'}
                                            </h3>
                                            <p className="text-[11.5px] text-[#64748b] capitalize">
                                                {target.period} goal
                                            </p>
                                        </div>
                                    </div>
                                    <span className={`ent-badge capitalize shrink-0 ${target.status === 'active' ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                                        <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden="true" />
                                        {target.status}
                                    </span>
                                </div>

                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <p className="text-[11.5px] font-medium text-[#64748b] mb-0.5">Target</p>
                                        <p className="text-[18px] font-semibold text-[#0f172a] tabular-nums">
                                            {formatCurrency(target.targetAmount)}
                                        </p>
                                    </div>
                                    <div className="text-right">
                                        <p className="text-[11.5px] font-medium text-[#64748b] mb-0.5">Achieved</p>
                                        <p className={`text-[18px] font-semibold tabular-nums ${progress >= 100 ? 'text-[#15803d]' : 'text-[#0f172a]'}`}>
                                            {formatCurrency(achieved)}
                                        </p>
                                    </div>
                                </div>

                                <div className="space-y-1.5">
                                    <div className="flex justify-between items-center text-[11.5px]">
                                        <span className="text-[#64748b]">Progress</span>
                                        <span className="font-medium text-[#0f172a] tabular-nums">{progress.toFixed(0)}%</span>
                                    </div>
                                    <div className="relative h-2 bg-slate-900/[0.06] rounded-full overflow-hidden">
                                        <div
                                            className={`absolute top-0 left-0 h-full rounded-full transition-all duration-700 ${progress >= 100 ? 'bg-[#16a34a]' : 'bg-[#111827]'}`}
                                            style={{ width: `${progress}%` }}
                                        />
                                    </div>
                                </div>

                                <div className="flex items-center justify-between text-[11.5px] text-[#64748b] border-t border-slate-900/[0.06] pt-3">
                                    <div className="flex items-center gap-1.5">
                                        <Calendar size={12} className="text-[#94a3b8]" aria-hidden="true" />
                                        <span>{formatDate(target.startDate)}</span>
                                    </div>
                                    <span>to</span>
                                    <span>{formatDate(target.endDate)}</span>
                                </div>
                            </div>
                        );
                    })
                )}
            </div>

            {/* Modal */}
            <Dialog
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title="Set sales target"
                maxWidth="md"
            >
                <form onSubmit={handleCreate} className="space-y-4">
                    <div>
                        <CustomSelect
                            label="Employee"
                            value={formData.employeeId}
                            onChange={(val) => setFormData({ ...formData, employeeId: val })}
                            placeholder="Select employee"
                            searchable
                            options={[
                                { label: 'Select employee', value: '' },
                                ...employees.map((emp: any) => ({
                                    label: `${emp.user?.firstName || ''} ${emp.user?.lastName || ''}`.trim() + ` (${emp.department?.name || 'No dept'})`,
                                    value: emp.id
                                }))
                            ]}
                        />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                        <div>
                            <CustomSelect
                                label="Period"
                                value={formData.period}
                                onChange={(val) => setFormData({ ...formData, period: val })}
                                searchable={false}
                                options={[
                                    { label: 'Monthly', value: 'monthly' },
                                    { label: 'Quarterly', value: 'quarterly' },
                                    { label: 'Annual', value: 'annual' },
                                ]}
                            />
                        </div>
                        <div>
                            <label className="ent-label mb-1.5">Target amount</label>
                            <input
                                type="number"
                                className="ent-input"
                                placeholder="0.00"
                                value={formData.targetAmount}
                                onChange={(e) => setFormData({ ...formData, targetAmount: e.target.value })}
                                required
                            />
                        </div>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                        <div>
                            <label className="ent-label mb-1.5">Start date</label>
                            <input
                                type="date"
                                className="ent-input"
                                value={formData.startDate}
                                onChange={(e) => setFormData({ ...formData, startDate: e.target.value })}
                                required
                            />
                        </div>
                        <div>
                            <label className="ent-label mb-1.5">End date</label>
                            <input
                                type="date"
                                className="ent-input"
                                value={formData.endDate}
                                onChange={(e) => setFormData({ ...formData, endDate: e.target.value })}
                                required
                            />
                        </div>
                    </div>

                    <div className="pt-2 flex justify-end gap-2">
                        <button
                            type="button"
                            onClick={() => setIsModalOpen(false)}
                            className="btn-secondary"
                        >
                            Cancel
                        </button>
                        <button type="submit" className="btn-primary">
                            Save target
                        </button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}
