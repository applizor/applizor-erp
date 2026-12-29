'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';
import { Plus, Edit2, Trash2, Search, Mail, Receipt, CheckCircle, Clock } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import {
    MobileCardList,
    MobileCard,
    MobileCardHeader,
    MobileCardFields,
    MobileCardField,
    MobileCardActions,
} from '@/components/ui/MobileCardList';
import { useCurrency } from '@/context/CurrencyContext';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';
import { useConfirm } from '@/context/ConfirmationContext';
import { formatDate } from '@/lib/format';

export default function MembershipsPage() {
    const { can, user } = usePermission();

    if (user && !can('Subscription', 'read')) {
        return <AccessDenied />;
    }

    return <MembershipsContent />;
}

function MembershipsContent() {
    const { formatCurrency } = useCurrency();
    const toast = useToast();
    const { can } = usePermission();
    const { confirm } = useConfirm();

    // Data lists
    const [memberships, setMemberships] = useState<any[]>([]);
    const [clients, setClients] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);

    // Filter/Search states
    const [searchQuery, setSearchQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState('');

    // Modal state
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingMembership, setEditingMembership] = useState<any>(null);

    // Form inputs state
    const [clientId, setClientId] = useState('');
    const [planId, setPlanId] = useState('');
    const [plansList, setPlansList] = useState<any[]>([]);
    const [name, setName] = useState('');
    const [plan, setPlan] = useState('');
    const [amount, setAmount] = useState('');
    const [billingCycle, setBillingCycle] = useState('monthly');
    const [startDate, setStartDate] = useState(new Date().toISOString().split('T')[0]);
    const [endDate, setEndDate] = useState('');
    const [status, setStatus] = useState('active');
    const [currency, setCurrency] = useState('INR');

    const loadData = async () => {
        try {
            setLoading(true);
            const [memRes, clientRes, planRes] = await Promise.all([
                api.get('/subscriptions'),
                api.get('/clients'),
                api.get('/subscription-plans')
            ]);

            setMemberships(memRes.data?.subscriptions || []);
            setClients(Array.isArray(clientRes.data) ? clientRes.data : (clientRes.data?.clients || []));
            setPlansList(planRes.data || []);
        } catch (error) {
            toast.error('Failed to load memberships, clients, or plans database');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadData();
    }, []);

    const resetForm = () => {
        setClientId('');
        setPlanId('');
        setName('');
        setPlan('');
        setAmount('');
        setBillingCycle('monthly');
        setStartDate(new Date().toISOString().split('T')[0]);
        setEndDate('');
        setStatus('active');
        setCurrency('INR');
        setEditingMembership(null);
    };

    const handleEdit = (mem: any) => {
        setEditingMembership(mem);
        setClientId(mem.clientId);
        setPlanId(mem.planId || '');
        setName(mem.name);
        setPlan(mem.plan);
        setAmount(String(mem.amount));
        setBillingCycle(mem.billingCycle || 'monthly');
        setStartDate(mem.startDate ? new Date(mem.startDate).toISOString().split('T')[0] : '');
        setEndDate(mem.endDate ? new Date(mem.endDate).toISOString().split('T')[0] : '');
        setStatus(mem.status || 'active');
        setCurrency(mem.currency || 'INR');
        setIsModalOpen(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!clientId) {
            toast.error('Please select a client');
            return;
        }

        try {
            const payload = {
                clientId,
                name,
                plan,
                planId: planId || null,
                amount: Number(amount),
                billingCycle,
                startDate,
                endDate: endDate || null,
                status,
                currency
            };

            if (editingMembership) {
                await api.put(`/subscriptions/${editingMembership.id}`, payload);
                toast.success('Membership updated successfully');
            } else {
                await api.post('/subscriptions', payload);
                toast.success('Client enrolled in membership successfully');
            }

            setIsModalOpen(false);
            resetForm();
            loadData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to register membership');
        }
    };

    const handleDelete = async (id: string) => {
        if (!await confirm({ message: 'Are you sure you want to delete/cancel this membership?', type: 'danger' })) return;
        try {
            await api.delete(`/subscriptions/${id}`);
            toast.success('Membership cancelled');
            loadData();
        } catch (error) {
            toast.error('Failed to cancel membership');
        }
    };

    const handleQuickInvoice = async (mem: any) => {
        try {
            const invoicePayload = {
                clientId: mem.clientId,
                invoiceDate: new Date().toISOString().split('T')[0],
                dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
                currency: mem.currency || 'INR',
                items: [
                    {
                        description: `Renewal Fee for ${mem.name} (${mem.plan})`,
                        quantity: 1,
                        rate: Number(mem.amount),
                        discount: 0,
                        taxRateIds: []
                    }
                ],
                notes: `Automatically generated billing cycle invoice for client membership plan: ${mem.name}.`
            };

            const response = await api.post('/invoices', invoicePayload);
            toast.success(`Quick invoice ${response.data.invoice?.invoiceNumber || ''} created successfully!`);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to generate quick invoice');
        }
    };

    const handleNotifyClient = async (mem: any) => {
        if (!mem.client?.email) {
            toast.error('This client does not have a registered email address');
            return;
        }

        try {
            const body = {
                to: mem.client.email,
                subject: `Membership Renewal Notice: ${mem.name}`,
                body: `Dear ${mem.client.name},\n\nThis is a notification regarding your membership "${mem.name}" (${mem.plan}). Your next billing cycle renewal of ${formatCurrency(mem.amount)} is scheduled on ${mem.nextBillingDate ? formatDate(mem.nextBillingDate) : 'N/A'}.\n\nIf you have any questions, please reach out to our team.\n\nBest Regards.`
            };

            await api.post('/emails/send-raw', body);
            toast.success('Reminder notification sent successfully!');
        } catch (error: any) {
            toast.error('Send failed or email server integration is not set up');
        }
    };

    // Filters
    const filteredMemberships = memberships.filter(m => {
        const matchesSearch =
            (m.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
            (m.plan || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
            (m.client?.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
            (m.client?.companyName || '').toLowerCase().includes(searchQuery.toLowerCase());

        const matchesStatus = statusFilter === '' || m.status === statusFilter;

        return matchesSearch && matchesStatus;
    });

    // Statistics
    const activeCount = memberships.filter(m => m.status === 'active').length;
    const expiredCount = memberships.filter(m => m.status === 'expired' || (m.endDate && new Date(m.endDate) < new Date())).length;
    const totalRevenue = memberships.reduce((acc, curr) => acc + (curr.status === 'active' ? Number(curr.amount) : 0), 0);

    return (
        <div className="space-y-5 pb-12 animate-fade-in">
            <PageHeader
                title="Client memberships"
                subtitle="Enroll clients, manage billing cycles, and track subscription renewals"
                icon={Receipt}
                actions={
                    can('Subscription', 'create') ? (
                        <button
                            type="button"
                            onClick={() => { resetForm(); setIsModalOpen(true); }}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Plus size={14} aria-hidden="true" /> Enroll client
                        </button>
                    ) : null
                }
            />

            {/* KPI Strip */}
            <div className="ent-kpi-strip grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-900/[0.06]">
                <div className="ent-kpi-cell flex items-center justify-between gap-4">
                    <div>
                        <p className="text-[12px] font-medium text-[#64748b]">Active enrollments</p>
                        <p className="text-[24px] font-semibold text-[#0f172a] tracking-[-0.025em] tabular-nums mt-0.5">{activeCount}</p>
                    </div>
                    <span className="w-9 h-9 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
                        <CheckCircle size={17} aria-hidden="true" />
                    </span>
                </div>

                <div className="ent-kpi-cell flex items-center justify-between gap-4">
                    <div>
                        <p className="text-[12px] font-medium text-[#64748b]">Expired / ending soon</p>
                        <p className="text-[24px] font-semibold text-[#be123c] tracking-[-0.025em] tabular-nums mt-0.5">{expiredCount}</p>
                    </div>
                    <span className="w-9 h-9 rounded-full bg-[#fdecec] text-[#be123c] flex items-center justify-center shrink-0">
                        <Clock size={17} aria-hidden="true" />
                    </span>
                </div>

                <div className="ent-kpi-cell flex items-center justify-between gap-4">
                    <div>
                        <p className="text-[12px] font-medium text-[#64748b]">Active monthly value</p>
                        <p className="text-[24px] font-semibold text-[#0f172a] tracking-[-0.025em] tabular-nums mt-0.5">{formatCurrency(totalRevenue)}</p>
                    </div>
                    <span className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                        <Receipt size={17} aria-hidden="true" />
                    </span>
                </div>
            </div>

            {/* Filter bar */}
            <div className="ent-card p-3 flex flex-col md:flex-row items-center gap-3">
                <div className="relative flex-1 w-full">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b] w-4 h-4" aria-hidden="true" />
                    <input
                        type="text"
                        placeholder="Search by client name, membership, or plan…"
                        className="ent-input pl-9 h-9"
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                    />
                </div>
                <div className="w-full md:w-48">
                    <CustomSelect
                        placeholder="All statuses"
                        searchable={false}
                        ariaLabel="Filter by membership status"
                        value={statusFilter}
                        onChange={setStatusFilter}
                        options={[
                            { label: 'All statuses', value: '' },
                            { label: 'Active', value: 'active' },
                            { label: 'Cancelled', value: 'cancelled' },
                            { label: 'Expired', value: 'expired' }
                        ]}
                    />
                </div>
            </div>

            {/* Table layout */}
            {loading ? (
                <div className="ent-card flex justify-center p-12">
                    <LoadingSpinner />
                </div>
            ) : filteredMemberships.length === 0 ? (
                <EmptyState
                    icon={Receipt}
                    title="No client memberships found"
                    description={searchQuery || statusFilter ? 'Try adjusting your search or status filter.' : 'Enroll a client in a subscription plan to start tracking renewals.'}
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="hidden md:block overflow-x-auto">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">Client</th>
                                    <th className="text-left">Plan &amp; membership</th>
                                    <th className="text-right">Amount</th>
                                    <th className="text-center">Billing cycle</th>
                                    <th className="text-center">Next billing</th>
                                    <th className="text-center">Status</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredMemberships.map((mem) => {
                                    const isExpired = mem.status === 'expired' || (mem.endDate && new Date(mem.endDate) < new Date());
                                    const statusBadge = isExpired
                                        ? 'ent-badge-danger'
                                        : mem.status === 'active'
                                            ? 'ent-badge-success'
                                            : 'ent-badge-warning';

                                    return (
                                        <tr key={mem.id}>
                                            <td>
                                                <p className="text-[13px] font-medium text-[#0f172a]">{mem.client?.name}</p>
                                                <p className="text-[11.5px] text-[#64748b] mt-0.5">{mem.client?.companyName || 'Individual'}</p>
                                            </td>
                                            <td>
                                                <p className="text-[13px] font-medium text-[#0f172a]">{mem.name}</p>
                                                <p className="text-[11.5px] text-[#64748b] font-mono">{mem.plan}</p>
                                            </td>
                                            <td className="text-right font-mono font-semibold text-[#0f172a] tabular-nums">
                                                {formatCurrency(mem.amount)}
                                            </td>
                                            <td className="text-center">
                                                <span className="ent-badge ent-badge-neutral capitalize">
                                                    {mem.billingCycle}
                                                </span>
                                            </td>
                                            <td className="text-center text-[12.5px] text-[#475569] tabular-nums">
                                                {mem.nextBillingDate ? formatDate(mem.nextBillingDate) : '—'}
                                            </td>
                                            <td className="text-center">
                                                <span className={`ent-badge capitalize ${statusBadge}`}>
                                                    <span className={`w-1.5 h-1.5 rounded-full ${
                                                        isExpired ? 'bg-[#e11d48]' : mem.status === 'active' ? 'bg-[#16a34a]' : 'bg-[#ea580c]'
                                                    }`} aria-hidden="true" />
                                                    {isExpired ? 'Expired' : mem.status}
                                                </span>
                                            </td>
                                            <td className="text-right">
                                                <div className="flex justify-end gap-1">
                                                    {can('Invoice', 'create') && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleQuickInvoice(mem)}
                                                            title="Quick generate renewal invoice"
                                                            aria-label={`Generate invoice for ${mem.client?.name}`}
                                                            className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] inline-flex items-center justify-center transition-colors"
                                                        >
                                                            <Receipt size={14} aria-hidden="true" />
                                                        </button>
                                                    )}
                                                    {can('Subscription', 'update') && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleNotifyClient(mem)}
                                                            title="Send renewal follow-up reminder email"
                                                            aria-label={`Send reminder to ${mem.client?.name}`}
                                                            className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] inline-flex items-center justify-center transition-colors"
                                                        >
                                                            <Mail size={14} aria-hidden="true" />
                                                        </button>
                                                    )}
                                                    {can('Subscription', 'update') && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleEdit(mem)}
                                                            title="Edit membership details"
                                                            aria-label={`Edit membership for ${mem.client?.name}`}
                                                            className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] inline-flex items-center justify-center transition-colors"
                                                        >
                                                            <Edit2 size={14} aria-hidden="true" />
                                                        </button>
                                                    )}
                                                    {can('Subscription', 'delete') && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDelete(mem.id)}
                                                            title="Delete membership"
                                                            aria-label={`Delete membership for ${mem.client?.name}`}
                                                            className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] inline-flex items-center justify-center transition-colors"
                                                        >
                                                            <Trash2 size={14} aria-hidden="true" />
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile card layout (< md) */}
                    <MobileCardList label="Client memberships">
                        {filteredMemberships.map((mem) => {
                            const isExpired = mem.status === 'expired' || (mem.endDate && new Date(mem.endDate) < new Date());
                            const statusBadge = isExpired
                                ? 'ent-badge-danger'
                                : mem.status === 'active'
                                    ? 'ent-badge-success'
                                    : 'ent-badge-warning';

                            return (
                                <MobileCard key={mem.id}>
                                    <MobileCardHeader
                                        primary={mem.client?.name}
                                        secondary={mem.client?.companyName || 'Individual'}
                                        right={
                                            <span className={`ent-badge capitalize ${statusBadge}`}>
                                                {isExpired ? 'Expired' : mem.status}
                                            </span>
                                        }
                                    />
                                    <div className="min-w-0">
                                        <p className="text-[12.5px] font-medium text-[#0f172a] truncate">{mem.name}</p>
                                        <p className="text-[11.5px] font-mono text-[#64748b]">{mem.plan}</p>
                                    </div>
                                    <MobileCardFields className="grid-cols-3">
                                        <MobileCardField label="Amount" value={formatCurrency(mem.amount)} mono />
                                        <MobileCardField label="Cycle" value={mem.billingCycle} />
                                        <MobileCardField
                                            label="Next run"
                                            value={mem.nextBillingDate ? formatDate(mem.nextBillingDate) : '—'}
                                        />
                                    </MobileCardFields>
                                    <MobileCardActions>
                                        {can('Invoice', 'create') && (
                                            <button
                                                type="button"
                                                onClick={() => handleQuickInvoice(mem)}
                                                aria-label="Quick generate renewal invoice"
                                                className="btn-secondary h-7 px-2.5 text-[11.5px]"
                                            >
                                                Invoice
                                            </button>
                                        )}
                                        {can('Subscription', 'update') && (
                                            <button
                                                type="button"
                                                onClick={() => handleNotifyClient(mem)}
                                                aria-label="Send renewal follow-up reminder email"
                                                className="btn-secondary h-7 px-2.5 text-[11.5px]"
                                            >
                                                Remind
                                            </button>
                                        )}
                                        {can('Subscription', 'update') && (
                                            <button
                                                type="button"
                                                onClick={() => handleEdit(mem)}
                                                aria-label="Edit membership details"
                                                className="btn-secondary h-7 px-2.5 text-[11.5px]"
                                            >
                                                Edit
                                            </button>
                                        )}
                                        {can('Subscription', 'delete') && (
                                            <button
                                                type="button"
                                                onClick={() => handleDelete(mem.id)}
                                                aria-label="Delete membership"
                                                className="ent-button-danger h-7 px-2.5 text-[11.5px]"
                                            >
                                                Delete
                                            </button>
                                        )}
                                    </MobileCardActions>
                                </MobileCard>
                            );
                        })}
                    </MobileCardList>
                </div>
            )}

            {/* Add / Edit Enrollment Modal */}
            <Dialog
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title={editingMembership ? 'Modify membership details' : 'Enroll client in membership'}
                subtitle="Link a client to a recurring subscription plan"
                icon={<Receipt size={16} />}
                maxWidth="lg"
            >
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="ent-form-group sm:col-span-2">
                            <CustomSelect
                                label="Target client"
                                placeholder="Choose a client…"
                                value={clientId}
                                onChange={setClientId}
                                options={clients.map(c => ({ label: `${c.name} (${c.companyName || 'Individual'})`, value: c.id }))}
                            />
                        </div>

                        <div className="ent-form-group sm:col-span-2">
                            <CustomSelect
                                label="Subscription plan *"
                                placeholder="Choose a subscription plan…"
                                value={planId}
                                onChange={(val) => {
                                    setPlanId(val);
                                    const selectedPlan = plansList.find(p => p.id === val);
                                    if (selectedPlan) {
                                        setName(selectedPlan.name);
                                        setPlan(selectedPlan.code);
                                        setAmount(String(selectedPlan.price));
                                        setBillingCycle(selectedPlan.interval);
                                        setCurrency(selectedPlan.currency || 'INR');
                                    } else {
                                        setName('');
                                        setPlan('');
                                        setAmount('');
                                        setBillingCycle('monthly');
                                        setCurrency('INR');
                                    }
                                }}
                                options={plansList.map(p => ({
                                    label: `${p.name} (${p.currency || 'INR'} ${p.price}/${p.interval})`,
                                    value: p.id
                                }))}
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Membership title (auto-filled)</label>
                            <input
                                type="text"
                                className="ent-input"
                                value={name}
                                disabled
                                required
                                placeholder="Select a plan above"
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Plan code (auto-filled)</label>
                            <input
                                type="text"
                                className="ent-input font-mono"
                                value={plan}
                                disabled
                                required
                                placeholder="Select a plan above"
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Billing amount (auto-filled)</label>
                            <input
                                type="number"
                                className="ent-input"
                                value={amount}
                                disabled
                                required
                                placeholder="Select a plan above"
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Billing cycle (auto-filled)</label>
                            <input
                                type="text"
                                className="ent-input capitalize"
                                value={billingCycle}
                                disabled
                                required
                                placeholder="Select a plan above"
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Start date</label>
                            <input
                                type="date"
                                className="ent-input"
                                value={startDate}
                                onChange={e => setStartDate(e.target.value)}
                                required
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">End date (optional)</label>
                            <input
                                type="date"
                                className="ent-input"
                                value={endDate}
                                onChange={e => setEndDate(e.target.value)}
                            />
                        </div>

                        <div className="ent-form-group sm:col-span-2">
                            <CustomSelect
                                label="Membership status"
                                searchable={false}
                                value={status}
                                onChange={setStatus}
                                options={[
                                    { label: 'Active', value: 'active' },
                                    { label: 'Cancelled', value: 'cancelled' },
                                    { label: 'Expired', value: 'expired' }
                                ]}
                            />
                        </div>
                    </div>

                    <div className="pt-4 border-t border-slate-900/[0.06] flex justify-end gap-2">
                        <button
                            type="button"
                            onClick={() => setIsModalOpen(false)}
                            className="btn-secondary whitespace-nowrap"
                        >
                            Cancel
                        </button>
                        <button type="submit" className="btn-primary whitespace-nowrap">
                            {editingMembership ? 'Save changes' : 'Confirm enrollment'}
                        </button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}
