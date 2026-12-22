'use client';

import {
    useEffect,
    useMemo,
    useState,
    type FormEvent,
    type KeyboardEvent,
    type ReactNode,
} from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    AlertTriangle,
    Ban,
    Coins,
    Eye,
    Gift,
    History,
    Info,
    Loader2,
    Percent,
    Plus,
    Scale,
} from 'lucide-react';

import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { Dialog } from '@/components/ui/Dialog';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { Switch } from '@/components/ui/Switch';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import {
    MobileCard,
    MobileCardActions,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
    MobileCardSkeleton,
} from '@/components/ui/MobileCardList';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { useCurrency } from '@/context/CurrencyContext';
import { formatDate } from '@/lib/format';
import { employeesApi, type Employee } from '@/lib/api/hrms';
import { payrollApi } from '@/lib/api/payroll';
import {
    payrollAdjustmentsApi,
    type ArrearsRow,
    type BonusRow,
    type BonusType,
    type Money,
    type StatutoryBonusPreview,
} from '@/lib/api/payroll-adjustments';

/**
 * D7-T14: `/payroll/adjustments` (spec §6.2, C5/C7).
 *
 * Two tabs:
 *  - Arrears: salary revisions (apply effective-dated structure change) +
 *    arrears ledger (generated and manual) with cancel.
 *  - Bonuses: bonus entries with the statutory-bonus calculator.
 *
 * Contract: `payroll-adjustment.routes.ts` / `payroll-adjustment.service.ts`.
 * Permissions are `Payroll.read` (view) and `Payroll.update` (mutations).
 */

const MONTH_NAMES = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
];

const MONTH_OPTIONS = MONTH_NAMES.map((name, index) => ({ label: name, value: String(index + 1) }));

const STATUS_OPTIONS = [
    { label: 'All statuses', value: '' },
    { label: 'Pending', value: 'pending' },
    { label: 'Included', value: 'included' },
    { label: 'Settled', value: 'settled' },
    { label: 'Cancelled', value: 'cancelled' },
];

const BONUS_TYPE_VALUES: BonusType[] = ['statutory', 'performance', 'festival', 'referral', 'other'];
const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);
const BONUS_TYPE_FORM_OPTIONS = BONUS_TYPE_VALUES.map((value) => ({ label: capitalize(value), value }));
const BONUS_TYPE_FILTER_OPTIONS = [{ label: 'All types', value: '' }, ...BONUS_TYPE_FORM_OPTIONS];

const CURRENT_YEAR = new Date().getFullYear();
const YEAR_OPTIONS = [
    { label: 'All years', value: '' },
    ...[CURRENT_YEAR, CURRENT_YEAR - 1, CURRENT_YEAR - 2].map((year) => ({
        label: String(year),
        value: String(year),
    })),
];

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];
const REVISIONS_PAGE_SIZE = 5;

const REVISION_FORM_ERROR_ID = 'revision-form-error';
const MANUAL_ARREAR_FORM_ERROR_ID = 'manual-arrear-form-error';
const BONUS_FORM_ERROR_ID = 'bonus-form-error';

/** Decimal fields arrive as strings; normalize before formatting. */
const num = (value: Money | null | undefined): number => {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
};

const employeeName = (employee?: { firstName: string; lastName: string }): string =>
    employee ? `${employee.firstName} ${employee.lastName}`.trim() : 'Unknown employee';

const apiErrorMessage = (error: unknown, fallback: string): string => {
    const message = (error as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
    return typeof message === 'string' && message ? message : fallback;
};

const periodLabel = (month: number, year: number): string =>
    formatDate(new Date(year, month - 1, 1), { month: 'short', year: 'numeric' });

const shortId = (id: string): string => (id.length > 8 ? `${id.slice(0, 8)}…` : id);

const todayIso = (): string => new Date().toISOString().slice(0, 10);

const currentPeriod = (): { month: string; year: string } => {
    const now = new Date();
    return { month: String(now.getMonth() + 1), year: String(now.getFullYear()) };
};

const STATUS_TONES: Record<string, string> = {
    pending: 'ent-badge-warning',
    applied: 'ent-badge-success',
    included: 'ent-badge-info',
    settled: 'ent-badge-success',
    cancelled: 'ent-badge-danger',
};

const ACTION_BUTTON =
    'inline-flex min-h-[28px] items-center gap-1 rounded-md border bg-white px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1';
const ACTION_NEUTRAL = `${ACTION_BUTTON} border-slate-200 text-slate-600 hover:bg-slate-50`;
const ACTION_DANGER = `${ACTION_BUTTON} border-rose-200 text-rose-600 hover:bg-rose-50`;

interface RevisionFormState {
    employeeId: string;
    effectiveDate: string;
    templateId: string;
    ctc: string;
    netSalary: string;
    notes: string;
}

interface ManualArrearFormState {
    employeeId: string;
    month: string;
    year: string;
    amount: string;
    reason: string;
}

interface BonusFormState {
    employeeId: string;
    type: BonusType;
    amount: string;
    month: string;
    year: string;
    taxable: boolean;
    reason: string;
    financialYear: string;
}

const buildEmptyRevisionForm = (): RevisionFormState => ({
    employeeId: '',
    effectiveDate: todayIso(),
    templateId: '',
    ctc: '',
    netSalary: '',
    notes: '',
});

const buildEmptyManualArrearForm = (): ManualArrearFormState => {
    const period = currentPeriod();
    return { employeeId: '', month: period.month, year: period.year, amount: '', reason: '' };
};

const buildEmptyBonusForm = (): BonusFormState => {
    const period = currentPeriod();
    return {
        employeeId: '',
        type: 'performance',
        amount: '',
        month: period.month,
        year: period.year,
        taxable: true,
        reason: '',
        financialYear: '',
    };
};

function StatusBadge({ status }: { status: string }) {
    return (
        <span className={`ent-badge inline-flex items-center gap-1 ${STATUS_TONES[status] ?? 'ent-badge-neutral'}`}>
            <span aria-hidden="true" className="h-1 w-1 rounded-full bg-current" />
            {status}
        </span>
    );
}

function FormError({ id, message }: { id: string; message: string }) {
    if (!message) return null;
    return (
        <div
            id={id}
            role="alert"
            className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-bold text-rose-700"
        >
            <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{message}</span>
        </div>
    );
}

function SummaryItem({ label, value }: { label: string; value: ReactNode }) {
    return (
        <div className="min-w-0">
            <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">{label}</dt>
            <dd className="truncate text-[11px] font-bold text-slate-800">{value}</dd>
        </div>
    );
}

const TAB_IDS = ['arrears', 'bonuses'] as const;
type TabId = (typeof TAB_IDS)[number];

export default function PayrollAdjustmentsPage() {
    const toast = useToast();
    const { confirm } = useConfirm();
    const queryClient = useQueryClient();
    const { can, user } = usePermission();
    const { formatCurrency } = useCurrency();

    const canRead = can('Payroll', 'read');
    const canUpdate = can('Payroll', 'update');

    const [activeTab, setActiveTab] = useState<TabId>('arrears');

    // Revisions
    const [revisionsPage, setRevisionsPage] = useState(1);
    const [revisionDetailId, setRevisionDetailId] = useState<string | null>(null);

    // Arrears
    const [arrearsStatus, setArrearsStatus] = useState('');
    const [arrearsYear, setArrearsYear] = useState('');
    const [arrearsPage, setArrearsPage] = useState(1);
    const [arrearsLimit, setArrearsLimit] = useState(20);

    // Bonuses
    const [bonusType, setBonusType] = useState('');
    const [bonusStatus, setBonusStatus] = useState('');
    const [bonusYear, setBonusYear] = useState('');
    const [bonusPage, setBonusPage] = useState(1);
    const [bonusLimit, setBonusLimit] = useState(20);

    // Dialogs
    const [revisionOpen, setRevisionOpen] = useState(false);
    const [manualArrearOpen, setManualArrearOpen] = useState(false);
    const [bonusOpen, setBonusOpen] = useState(false);

    // Forms
    const [revisionForm, setRevisionForm] = useState<RevisionFormState>(buildEmptyRevisionForm);
    const [revisionError, setRevisionError] = useState('');
    const [manualArrearForm, setManualArrearForm] = useState<ManualArrearFormState>(buildEmptyManualArrearForm);
    const [manualArrearError, setManualArrearError] = useState('');
    const [bonusForm, setBonusForm] = useState<BonusFormState>(buildEmptyBonusForm);
    const [bonusError, setBonusError] = useState('');
    const [statutoryPreview, setStatutoryPreview] = useState<StatutoryBonusPreview | null>(null);
    const [previewError, setPreviewError] = useState('');

    useEffect(() => {
        setArrearsPage(1);
    }, [arrearsStatus, arrearsYear]);

    useEffect(() => {
        setBonusPage(1);
    }, [bonusType, bonusStatus, bonusYear]);

    // ── Queries ──────────────────────────────────────────────────────────────

    const revisionsQuery = useQuery({
        queryKey: ['payroll', 'adjustments', 'revisions', { page: revisionsPage }],
        queryFn: () => payrollAdjustmentsApi.listRevisions({ page: revisionsPage, limit: REVISIONS_PAGE_SIZE }),
        placeholderData: keepPreviousData,
        enabled: canRead && activeTab === 'arrears',
    });

    const arrearsQuery = useQuery({
        queryKey: [
            'payroll',
            'adjustments',
            'arrears',
            { status: arrearsStatus, year: arrearsYear, page: arrearsPage, limit: arrearsLimit },
        ],
        queryFn: () =>
            payrollAdjustmentsApi.listArrears({
                status: arrearsStatus || undefined,
                year: arrearsYear ? Number(arrearsYear) : undefined,
                page: arrearsPage,
                limit: arrearsLimit,
            }),
        placeholderData: keepPreviousData,
        enabled: canRead && activeTab === 'arrears',
    });

    const bonusesQuery = useQuery({
        queryKey: [
            'payroll',
            'adjustments',
            'bonuses',
            { type: bonusType, status: bonusStatus, year: bonusYear, page: bonusPage, limit: bonusLimit },
        ],
        queryFn: () =>
            payrollAdjustmentsApi.listBonuses({
                type: bonusType || undefined,
                status: bonusStatus || undefined,
                year: bonusYear ? Number(bonusYear) : undefined,
                page: bonusPage,
                limit: bonusLimit,
            }),
        placeholderData: keepPreviousData,
        enabled: canRead && activeTab === 'bonuses',
    });

    const revisionDetailQuery = useQuery({
        queryKey: ['payroll', 'adjustments', 'revisions', 'detail', revisionDetailId],
        queryFn: () => payrollAdjustmentsApi.getRevision(revisionDetailId as string),
        enabled: canRead && Boolean(revisionDetailId),
    });

    const employeesQuery = useQuery({
        queryKey: ['employees', 'adjustment-options'],
        queryFn: () => employeesApi.getAll(),
        enabled: (revisionOpen || manualArrearOpen || bonusOpen) && canRead,
        staleTime: 60_000,
    });

    const templatesQuery = useQuery({
        queryKey: ['payroll', 'templates', 'adjustment-options'],
        queryFn: () => payrollApi.getTemplates(),
        enabled: revisionOpen && canRead,
        staleTime: 60_000,
    });

    // Self-heal when a page empties out (e.g. the last row was cancelled on page 2).
    useEffect(() => {
        if (revisionsQuery.data && revisionsQuery.data.data.length === 0 && revisionsPage > 1) {
            setRevisionsPage(1);
        }
    }, [revisionsQuery.data, revisionsPage]);

    useEffect(() => {
        if (arrearsQuery.data && arrearsQuery.data.data.length === 0 && arrearsPage > 1) {
            setArrearsPage(1);
        }
    }, [arrearsQuery.data, arrearsPage]);

    useEffect(() => {
        if (bonusesQuery.data && bonusesQuery.data.data.length === 0 && bonusPage > 1) {
            setBonusPage(1);
        }
    }, [bonusesQuery.data, bonusPage]);

    const employeeOptions = useMemo(() => {
        const employees = (employeesQuery.data as Employee[] | undefined) ?? [];
        return [
            { label: 'Select an employee', value: '' },
            ...employees
                .filter((employee) => employee.status !== 'inactive')
                .map((employee) => ({
                    label: `${employee.firstName} ${employee.lastName}`.trim(),
                    value: employee.id,
                    description: [employee.employeeId, employee.department?.name].filter(Boolean).join(' · '),
                })),
        ];
    }, [employeesQuery.data]);

    const templateOptions = useMemo(() => {
        const templates = templatesQuery.data ?? [];
        return [
            { label: 'Select a template', value: '' },
            ...templates.map((template) => ({
                label: template.name,
                value: template.id,
                description: template.description,
            })),
        ];
    }, [templatesQuery.data]);

    // ── Mutations ────────────────────────────────────────────────────────────

    const invalidateAdjustments = () => {
        queryClient.invalidateQueries({ queryKey: ['payroll', 'adjustments'] });
    };

    const applyRevisionMutation = useMutation({
        mutationFn: () =>
            payrollAdjustmentsApi.applyRevision({
                employeeId: revisionForm.employeeId,
                effectiveDate: revisionForm.effectiveDate,
                ctc: Number(revisionForm.ctc),
                netSalary: Number(revisionForm.netSalary),
                templateId: revisionForm.templateId,
                notes: revisionForm.notes.trim() || undefined,
            }),
        onSuccess: (result) => {
            setRevisionOpen(false);
            toast.success(
                `Revision applied · ${result.arrearsCreated} arrear(s) · ${formatCurrency(result.totalArrears)}`
            );
            invalidateAdjustments();
        },
        onError: (error) => setRevisionError(apiErrorMessage(error, 'Failed to apply salary revision')),
    });

    const manualArrearMutation = useMutation({
        mutationFn: () =>
            payrollAdjustmentsApi.createArrear({
                employeeId: manualArrearForm.employeeId,
                month: Number(manualArrearForm.month),
                year: Number(manualArrearForm.year),
                amount: Number(manualArrearForm.amount),
                reason: manualArrearForm.reason.trim(),
            }),
        onSuccess: () => {
            setManualArrearOpen(false);
            toast.success('Manual arrear created');
            invalidateAdjustments();
        },
        onError: (error) => setManualArrearError(apiErrorMessage(error, 'Failed to create arrear')),
    });

    const cancelArrearMutation = useMutation({
        mutationFn: (id: string) => payrollAdjustmentsApi.cancelArrear(id),
        onSuccess: () => {
            toast.success('Arrear cancelled');
            invalidateAdjustments();
        },
        onError: (error) => toast.error(apiErrorMessage(error, 'Failed to cancel arrear')),
    });

    const bonusMutation = useMutation({
        mutationFn: () =>
            payrollAdjustmentsApi.createBonus({
                employeeId: bonusForm.employeeId,
                type: bonusForm.type,
                amount: Number(bonusForm.amount),
                month: Number(bonusForm.month),
                year: Number(bonusForm.year),
                taxable: bonusForm.taxable,
                reason: bonusForm.reason.trim() || undefined,
            }),
        onSuccess: () => {
            setBonusOpen(false);
            toast.success('Bonus created');
            invalidateAdjustments();
        },
        onError: (error) => setBonusError(apiErrorMessage(error, 'Failed to create bonus')),
    });

    const cancelBonusMutation = useMutation({
        mutationFn: (id: string) => payrollAdjustmentsApi.cancelBonus(id),
        onSuccess: () => {
            toast.success('Bonus cancelled');
            invalidateAdjustments();
        },
        onError: (error) => toast.error(apiErrorMessage(error, 'Failed to cancel bonus')),
    });

    const previewMutation = useMutation({
        mutationFn: () =>
            payrollAdjustmentsApi.statutoryPreview({
                employeeId: bonusForm.employeeId,
                financialYear: bonusForm.financialYear.trim(),
            }),
        onSuccess: (preview) => {
            setStatutoryPreview(preview);
            setPreviewError('');
            if (preview.suggestedAmount > 0) {
                setBonusForm((prev) => ({ ...prev, amount: String(preview.suggestedAmount) }));
                toast.info(`Statutory suggestion applied: ${formatCurrency(preview.suggestedAmount)}`);
            } else {
                toast.info('No statutory bonus is suggested for this employee and financial year.');
            }
        },
        onError: (error) => setPreviewError(apiErrorMessage(error, 'Failed to calculate statutory bonus')),
    });

    // ── Handlers ─────────────────────────────────────────────────────────────

    const openRevisionDialog = () => {
        setRevisionForm(buildEmptyRevisionForm());
        setRevisionError('');
        setRevisionOpen(true);
    };

    const openManualArrearDialog = () => {
        setManualArrearForm(buildEmptyManualArrearForm());
        setManualArrearError('');
        setManualArrearOpen(true);
    };

    const openBonusDialog = () => {
        setBonusForm(buildEmptyBonusForm());
        setBonusError('');
        setStatutoryPreview(null);
        setPreviewError('');
        setBonusOpen(true);
    };

    const handleRevisionSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!revisionForm.employeeId) return setRevisionError('Select an employee.');
        if (!revisionForm.templateId) return setRevisionError('Select a salary template.');
        if (revisionForm.ctc === '' || Number(revisionForm.ctc) < 0) return setRevisionError('Enter a valid CTC.');
        if (revisionForm.netSalary === '' || Number(revisionForm.netSalary) < 0) {
            return setRevisionError('Enter a valid monthly net salary.');
        }
        if (!revisionForm.effectiveDate) return setRevisionError('Select an effective date.');
        setRevisionError('');
        applyRevisionMutation.mutate();
    };

    const handleManualArrearSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!manualArrearForm.employeeId) return setManualArrearError('Select an employee.');
        if (!manualArrearForm.amount || Number(manualArrearForm.amount) === 0) {
            return setManualArrearError('Enter a non-zero amount.');
        }
        if (!manualArrearForm.reason.trim()) return setManualArrearError('A reason is required.');
        setManualArrearError('');
        manualArrearMutation.mutate();
    };

    const handleBonusSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!bonusForm.employeeId) return setBonusError('Select an employee.');
        if (!bonusForm.amount || Number(bonusForm.amount) <= 0) {
            return setBonusError('Enter an amount greater than 0.');
        }
        setBonusError('');
        bonusMutation.mutate();
    };

    const handleStatutoryPreview = () => {
        if (!bonusForm.employeeId) return setPreviewError('Select an employee first.');
        if (!/^\d{4}-\d{2}$/.test(bonusForm.financialYear.trim())) {
            return setPreviewError('Enter a financial year like 2025-26.');
        }
        setPreviewError('');
        previewMutation.mutate();
    };

    const handleCancelArrear = async (row: ArrearsRow) => {
        const ok = await confirm({
            title: 'Cancel arrear?',
            message: `Cancel the ${periodLabel(row.month, row.year)} arrear of ${formatCurrency(num(row.amount))}? Only pending arrears can be cancelled.`,
            type: 'danger',
            confirmText: 'Cancel arrear',
        });
        if (ok) cancelArrearMutation.mutate(row.id);
    };

    const handleCancelBonus = async (row: BonusRow) => {
        const ok = await confirm({
            title: 'Cancel bonus?',
            message: `Cancel the ${periodLabel(row.month, row.year)} bonus of ${formatCurrency(num(row.amount))}? Only pending bonuses can be cancelled.`,
            type: 'danger',
            confirmText: 'Cancel bonus',
        });
        if (ok) cancelBonusMutation.mutate(row.id);
    };

    const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, tabId: TabId) => {
        if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const index = TAB_IDS.indexOf(tabId);
        let nextIndex = index;
        if (event.key === 'ArrowRight') nextIndex = (index + 1) % TAB_IDS.length;
        if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TAB_IDS.length) % TAB_IDS.length;
        if (event.key === 'Home') nextIndex = 0;
        if (event.key === 'End') nextIndex = TAB_IDS.length - 1;
        const nextId = TAB_IDS[nextIndex];
        setActiveTab(nextId);
        document.getElementById(`adjustment-tab-${nextId}`)?.focus();
    };

    const tabClass = (active: boolean): string =>
        `-mb-px inline-flex items-center gap-2 border-b-2 px-1 py-3 text-[10px] font-black uppercase tracking-widest transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 ${
            active
                ? 'border-primary-600 text-primary-700'
                : 'border-transparent text-slate-400 hover:text-slate-600'
        }`;

    /** Signed money with semantic color (arrears can be negative recoveries). */
    const renderSignedMoney = (value: Money) => {
        const amount = num(value);
        const tone = amount > 0 ? 'text-emerald-600' : amount < 0 ? 'text-rose-600' : 'text-slate-600';
        return (
            <span className={`font-mono tabular-nums ${tone}`}>
                {amount > 0 ? '+' : ''}
                {formatCurrency(amount)}
            </span>
        );
    };

    if (user && !canRead) return <AccessDenied />;

    const revisions = revisionsQuery.data?.data ?? [];
    const revisionsPagination = revisionsQuery.data?.pagination;
    const arrears = arrearsQuery.data?.data ?? [];
    const arrearsPagination = arrearsQuery.data?.pagination;
    const bonuses = bonusesQuery.data?.data ?? [];
    const bonusesPagination = bonusesQuery.data?.pagination;
    const revisionDetail = revisionDetailQuery.data;

    return (
        <div className="space-y-6">
            <PageHeader
                title="Adjustments"
                subtitle="Salary revisions, arrears and bonus entries"
                icon={Scale}
            />

            {/* Tabs */}
            <div className="ent-card px-4">
                <div role="tablist" aria-label="Payroll adjustments" className="flex gap-6">
                    <button
                        type="button"
                        role="tab"
                        id="adjustment-tab-arrears"
                        aria-selected={activeTab === 'arrears'}
                        aria-controls="adjustment-panel-arrears"
                        tabIndex={activeTab === 'arrears' ? 0 : -1}
                        onClick={() => setActiveTab('arrears')}
                        onKeyDown={(event) => handleTabKeyDown(event, 'arrears')}
                        className={tabClass(activeTab === 'arrears')}
                    >
                        <History size={12} aria-hidden="true" /> Arrears
                    </button>
                    <button
                        type="button"
                        role="tab"
                        id="adjustment-tab-bonuses"
                        aria-selected={activeTab === 'bonuses'}
                        aria-controls="adjustment-panel-bonuses"
                        tabIndex={activeTab === 'bonuses' ? 0 : -1}
                        onClick={() => setActiveTab('bonuses')}
                        onKeyDown={(event) => handleTabKeyDown(event, 'bonuses')}
                        className={tabClass(activeTab === 'bonuses')}
                    >
                        <Gift size={12} aria-hidden="true" /> Bonuses
                    </button>
                </div>
            </div>

            {/* ── Arrears tab ─────────────────────────────────────────────── */}
            <div
                id="adjustment-panel-arrears"
                role="tabpanel"
                aria-labelledby="adjustment-tab-arrears"
                hidden={activeTab !== 'arrears'}
                className="space-y-8"
            >
                {/* Revisions */}
                <section aria-labelledby="revisions-heading" className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                            <History size={16} className="text-primary-600" aria-hidden="true" />
                            <h2
                                id="revisions-heading"
                                className="text-[11px] font-black uppercase tracking-widest text-slate-700"
                            >
                                Salary Revisions
                            </h2>
                        </div>
                        {canUpdate && (
                            <button type="button" className="ent-button-primary" onClick={openRevisionDialog}>
                                <Plus size={14} className="mr-1.5" aria-hidden="true" /> New Revision
                            </button>
                        )}
                    </div>

                    {revisionsQuery.isPending ? (
                        <>
                            <div className="ent-card hidden overflow-hidden md:block" role="status" aria-label="Loading salary revisions">
                                <div className="ent-table-container">
                                    <table className="ent-table">
                                        <caption className="sr-only">Salary revisions</caption>
                                        <thead>
                                            <tr>
                                                <th scope="col">Employee</th>
                                                <th scope="col">Effective Date</th>
                                                <th scope="col" className="text-right">Previous CTC</th>
                                                <th scope="col" className="text-right">New CTC</th>
                                                <th scope="col">Status</th>
                                                <th scope="col" className="text-right">Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            <TableRowSkeleton columns={6} rows={3} />
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                            <MobileCardSkeleton label="Loading salary revisions" rows={3} />
                        </>
                    ) : revisionsQuery.isError ? (
                        <ErrorState
                            title="Couldn't load revisions"
                            message={apiErrorMessage(revisionsQuery.error, 'Failed to fetch revisions')}
                            onRetry={() => revisionsQuery.refetch()}
                        />
                    ) : revisions.length === 0 ? (
                        <EmptyState
                            icon={History}
                            title="No revisions yet"
                            description="Apply an effective-dated salary revision to regenerate the structure and arrears."
                            action={
                                canUpdate ? (
                                    <button type="button" className="ent-button-primary" onClick={openRevisionDialog}>
                                        New Revision
                                    </button>
                                ) : undefined
                            }
                        />
                    ) : (
                        <div className="ent-card overflow-hidden">
                            <div className="ent-table-container hidden max-h-[50vh] overflow-y-auto md:block">
                                <table className="ent-table">
                                    <caption className="sr-only">Salary revisions</caption>
                                    <thead>
                                        <tr>
                                            <th scope="col">Employee</th>
                                            <th scope="col">Effective Date</th>
                                            <th scope="col" className="text-right">Previous CTC</th>
                                            <th scope="col" className="text-right">New CTC</th>
                                            <th scope="col">Status</th>
                                            <th scope="col" className="text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {revisions.map((revision) => (
                                            <tr key={revision.id}>
                                                <td>
                                                    <div className="text-[11px] font-black uppercase text-slate-900">
                                                        {employeeName(revision.employee)}
                                                    </div>
                                                    <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">
                                                        {revision.employee?.employeeId ?? '—'}
                                                    </div>
                                                </td>
                                                <td>{formatDate(revision.effectiveDate)}</td>
                                                <td className="text-right font-mono tabular-nums">
                                                    {revision.previousCtc === null
                                                        ? '—'
                                                        : formatCurrency(num(revision.previousCtc))}
                                                </td>
                                                <td className="text-right font-mono tabular-nums">
                                                    {formatCurrency(num(revision.newCtc))}
                                                </td>
                                                <td>
                                                    <StatusBadge status={revision.status} />
                                                </td>
                                                <td className="text-right">
                                                    <button
                                                        type="button"
                                                        onClick={() => setRevisionDetailId(revision.id)}
                                                        aria-label={`View revision effective ${formatDate(revision.effectiveDate)}`}
                                                        className={ACTION_NEUTRAL}
                                                    >
                                                        <Eye size={12} aria-hidden="true" /> View
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            <MobileCardList label="Salary revisions">
                                {revisions.map((revision) => (
                                    <MobileCard key={revision.id}>
                                        <MobileCardHeader
                                            primary={employeeName(revision.employee)}
                                            secondary={`Effective ${formatDate(revision.effectiveDate)}`}
                                            right={<StatusBadge status={revision.status} />}
                                        />
                                        <MobileCardFields>
                                            <MobileCardField
                                                label="New CTC"
                                                value={formatCurrency(num(revision.newCtc))}
                                                align="right"
                                                mono
                                            />
                                            <MobileCardField
                                                label="Previous CTC"
                                                value={
                                                    revision.previousCtc === null
                                                        ? '—'
                                                        : formatCurrency(num(revision.previousCtc))
                                                }
                                                align="right"
                                                mono
                                            />
                                        </MobileCardFields>
                                        <MobileCardActions
                                            label={`Actions for revision effective ${formatDate(revision.effectiveDate)}`}
                                        >
                                            <button
                                                type="button"
                                                onClick={() => setRevisionDetailId(revision.id)}
                                                aria-label={`View revision effective ${formatDate(revision.effectiveDate)}`}
                                                className={ACTION_NEUTRAL}
                                            >
                                                <Eye size={12} aria-hidden="true" /> View
                                            </button>
                                        </MobileCardActions>
                                    </MobileCard>
                                ))}
                            </MobileCardList>

                            {revisionsPagination && (
                                <Pagination
                                    page={revisionsPagination.page}
                                    pageSize={revisionsPagination.limit}
                                    total={revisionsPagination.total}
                                    onPageChange={setRevisionsPage}
                                    disabled={revisionsQuery.isFetching}
                                />
                            )}
                        </div>
                    )}
                </section>

                {/* Arrears ledger */}
                <section aria-labelledby="arrears-heading" className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                            <Coins size={16} className="text-primary-600" aria-hidden="true" />
                            <h2
                                id="arrears-heading"
                                className="text-[11px] font-black uppercase tracking-widest text-slate-700"
                            >
                                Arrears
                            </h2>
                        </div>
                        {canUpdate && (
                            <button type="button" className="ent-button-secondary" onClick={openManualArrearDialog}>
                                <Plus size={14} className="mr-1.5" aria-hidden="true" /> Manual Arrear
                            </button>
                        )}
                    </div>

                    <div className="ent-card p-4">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <CustomSelect
                                options={STATUS_OPTIONS}
                                value={arrearsStatus}
                                onChange={setArrearsStatus}
                                ariaLabel="Filter arrears by status"
                                searchable={false}
                                className="w-full"
                            />
                            <CustomSelect
                                options={YEAR_OPTIONS}
                                value={arrearsYear}
                                onChange={setArrearsYear}
                                ariaLabel="Filter arrears by year"
                                searchable={false}
                                className="w-full"
                            />
                        </div>
                    </div>

                    {arrearsQuery.isPending ? (
                        <>
                            <div className="ent-card hidden overflow-hidden md:block" role="status" aria-label="Loading arrears">
                                <div className="ent-table-container">
                                    <table className="ent-table">
                                        <caption className="sr-only">Arrears</caption>
                                        <thead>
                                            <tr>
                                                <th scope="col">Employee</th>
                                                <th scope="col">Period</th>
                                                <th scope="col" className="text-right">Amount</th>
                                                <th scope="col" className="text-right">Adjusted</th>
                                                <th scope="col">Status</th>
                                                <th scope="col">Payroll ref</th>
                                                <th scope="col" className="text-right">Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            <TableRowSkeleton columns={7} rows={4} />
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                            <MobileCardSkeleton label="Loading arrears" rows={4} />
                        </>
                    ) : arrearsQuery.isError ? (
                        <ErrorState
                            title="Couldn't load arrears"
                            message={apiErrorMessage(arrearsQuery.error, 'Failed to fetch arrears')}
                            onRetry={() => arrearsQuery.refetch()}
                        />
                    ) : arrears.length === 0 ? (
                        <EmptyState
                            icon={Coins}
                            title="No arrears"
                            description="Arrears are generated by salary revisions, or added manually."
                        />
                    ) : (
                        <div className="ent-card overflow-hidden">
                            <div className="ent-table-container hidden max-h-[70vh] overflow-y-auto md:block">
                                <table className="ent-table">
                                    <caption className="sr-only">Arrears</caption>
                                    <thead>
                                        <tr>
                                            <th scope="col">Employee</th>
                                            <th scope="col">Period</th>
                                            <th scope="col" className="text-right">Amount</th>
                                            <th scope="col" className="text-right">Adjusted</th>
                                            <th scope="col">Status</th>
                                            <th scope="col">Payroll ref</th>
                                            <th scope="col" className="text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {arrears.map((row) => (
                                            <tr key={row.id}>
                                                <td>
                                                    <div className="text-[11px] font-black uppercase text-slate-900">
                                                        {employeeName(row.employee)}
                                                    </div>
                                                    <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">
                                                        {row.employee?.employeeId ?? '—'}
                                                    </div>
                                                </td>
                                                <td>{periodLabel(row.month, row.year)}</td>
                                                <td className="text-right">{renderSignedMoney(row.amount)}</td>
                                                <td className="text-right font-mono tabular-nums">
                                                    {formatCurrency(num(row.adjustedAmount))}
                                                </td>
                                                <td>
                                                    <StatusBadge status={row.status} />
                                                </td>
                                                <td className="font-mono text-[10px] text-slate-500">
                                                    {row.payrollId ? (
                                                        <span title={row.payrollId}>{shortId(row.payrollId)}</span>
                                                    ) : (
                                                        '—'
                                                    )}
                                                </td>
                                                <td className="text-right">
                                                    {canUpdate && row.status === 'pending' ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleCancelArrear(row)}
                                                            aria-label={`Cancel arrear for ${periodLabel(row.month, row.year)}`}
                                                            disabled={cancelArrearMutation.isPending}
                                                            className={ACTION_DANGER}
                                                        >
                                                            <Ban size={12} aria-hidden="true" /> Cancel
                                                        </button>
                                                    ) : (
                                                        <span className="text-[9px] font-bold uppercase tracking-widest text-slate-300">
                                                            —
                                                        </span>
                                                    )}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            <MobileCardList label="Arrears">
                                {arrears.map((row) => (
                                    <MobileCard key={row.id}>
                                        <MobileCardHeader
                                            primary={employeeName(row.employee)}
                                            secondary={periodLabel(row.month, row.year)}
                                            right={<StatusBadge status={row.status} />}
                                        />
                                        <MobileCardFields>
                                            <MobileCardField
                                                label="Amount"
                                                value={renderSignedMoney(row.amount)}
                                                align="right"
                                            />
                                            <MobileCardField
                                                label="Adjusted"
                                                value={formatCurrency(num(row.adjustedAmount))}
                                                align="right"
                                                mono
                                            />
                                            <MobileCardField
                                                label="Payroll ref"
                                                value={
                                                    row.payrollId ? (
                                                        <span title={row.payrollId}>{shortId(row.payrollId)}</span>
                                                    ) : (
                                                        '—'
                                                    )
                                                }
                                                mono
                                            />
                                            <MobileCardField
                                                label="Reason"
                                                value={row.reason ?? '—'}
                                                className="col-span-2"
                                            />
                                        </MobileCardFields>
                                        {canUpdate && row.status === 'pending' && (
                                            <MobileCardActions
                                                label={`Actions for arrear ${periodLabel(row.month, row.year)}`}
                                            >
                                                <button
                                                    type="button"
                                                    onClick={() => handleCancelArrear(row)}
                                                    aria-label={`Cancel arrear for ${periodLabel(row.month, row.year)}`}
                                                    disabled={cancelArrearMutation.isPending}
                                                    className={ACTION_DANGER}
                                                >
                                                    <Ban size={12} aria-hidden="true" /> Cancel
                                                </button>
                                            </MobileCardActions>
                                        )}
                                    </MobileCard>
                                ))}
                            </MobileCardList>

                            {arrearsPagination && (
                                <Pagination
                                    page={arrearsPagination.page}
                                    pageSize={arrearsPagination.limit}
                                    total={arrearsPagination.total}
                                    onPageChange={setArrearsPage}
                                    onPageSizeChange={(size) => {
                                        setArrearsLimit(size);
                                        setArrearsPage(1);
                                    }}
                                    pageSizeOptions={PAGE_SIZE_OPTIONS}
                                    disabled={arrearsQuery.isFetching}
                                />
                            )}
                        </div>
                    )}
                </section>
            </div>

            {/* ── Bonuses tab ─────────────────────────────────────────────── */}
            <div
                id="adjustment-panel-bonuses"
                role="tabpanel"
                aria-labelledby="adjustment-tab-bonuses"
                hidden={activeTab !== 'bonuses'}
                className="space-y-3"
            >
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                        <Gift size={16} className="text-primary-600" aria-hidden="true" />
                        <h2
                            id="bonuses-heading"
                            className="text-[11px] font-black uppercase tracking-widest text-slate-700"
                        >
                            Bonuses
                        </h2>
                    </div>
                    {canUpdate && (
                        <button type="button" className="ent-button-primary" onClick={openBonusDialog}>
                            <Plus size={14} className="mr-1.5" aria-hidden="true" /> New Bonus
                        </button>
                    )}
                </div>

                <div className="ent-card p-4">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <CustomSelect
                            options={BONUS_TYPE_FILTER_OPTIONS}
                            value={bonusType}
                            onChange={setBonusType}
                            ariaLabel="Filter bonuses by type"
                            searchable={false}
                            className="w-full"
                        />
                        <CustomSelect
                            options={STATUS_OPTIONS}
                            value={bonusStatus}
                            onChange={setBonusStatus}
                            ariaLabel="Filter bonuses by status"
                            searchable={false}
                            className="w-full"
                        />
                        <CustomSelect
                            options={YEAR_OPTIONS}
                            value={bonusYear}
                            onChange={setBonusYear}
                            ariaLabel="Filter bonuses by year"
                            searchable={false}
                            className="w-full"
                        />
                    </div>
                </div>

                {bonusesQuery.isPending ? (
                    <>
                        <div className="ent-card hidden overflow-hidden md:block" role="status" aria-label="Loading bonuses">
                            <div className="ent-table-container">
                                <table className="ent-table">
                                    <caption className="sr-only">Bonuses</caption>
                                    <thead>
                                        <tr>
                                            <th scope="col">Employee</th>
                                            <th scope="col">Type</th>
                                            <th scope="col" className="text-right">Amount</th>
                                            <th scope="col">Period</th>
                                            <th scope="col">Taxable</th>
                                            <th scope="col">Status</th>
                                            <th scope="col" className="text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        <TableRowSkeleton columns={7} rows={4} />
                                    </tbody>
                                </table>
                            </div>
                        </div>
                        <MobileCardSkeleton label="Loading bonuses" rows={4} />
                    </>
                ) : bonusesQuery.isError ? (
                    <ErrorState
                        title="Couldn't load bonuses"
                        message={apiErrorMessage(bonusesQuery.error, 'Failed to fetch bonuses')}
                        onRetry={() => bonusesQuery.refetch()}
                    />
                ) : bonuses.length === 0 ? (
                    <EmptyState
                        icon={Gift}
                        title="No bonuses"
                        description="Create a bonus entry - statutory, performance, festival, referral or other."
                        action={
                            canUpdate ? (
                                <button type="button" className="ent-button-primary" onClick={openBonusDialog}>
                                    New Bonus
                                </button>
                            ) : undefined
                        }
                    />
                ) : (
                    <div className="ent-card overflow-hidden">
                        <div className="ent-table-container hidden max-h-[70vh] overflow-y-auto md:block">
                            <table className="ent-table">
                                <caption className="sr-only">Bonuses</caption>
                                <thead>
                                    <tr>
                                        <th scope="col">Employee</th>
                                        <th scope="col">Type</th>
                                        <th scope="col" className="text-right">Amount</th>
                                        <th scope="col">Period</th>
                                        <th scope="col">Taxable</th>
                                        <th scope="col">Status</th>
                                        <th scope="col" className="text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {bonuses.map((row) => (
                                        <tr key={row.id}>
                                            <td>
                                                <div className="text-[11px] font-black uppercase text-slate-900">
                                                    {employeeName(row.employee)}
                                                </div>
                                                <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">
                                                    {row.employee?.employeeId ?? '—'}
                                                </div>
                                            </td>
                                            <td>
                                                <span className="ent-badge ent-badge-info">{row.type}</span>
                                            </td>
                                            <td className="text-right font-mono tabular-nums">
                                                {formatCurrency(num(row.amount))}
                                            </td>
                                            <td>{periodLabel(row.month, row.year)}</td>
                                            <td>
                                                <span
                                                    className={`ent-badge ${row.taxable ? 'ent-badge-warning' : 'ent-badge-neutral'}`}
                                                >
                                                    {row.taxable ? 'Taxable' : 'Non-taxable'}
                                                </span>
                                            </td>
                                            <td>
                                                <StatusBadge status={row.status} />
                                            </td>
                                            <td className="text-right">
                                                {canUpdate && row.status === 'pending' ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleCancelBonus(row)}
                                                        aria-label={`Cancel bonus for ${periodLabel(row.month, row.year)}`}
                                                        disabled={cancelBonusMutation.isPending}
                                                        className={ACTION_DANGER}
                                                    >
                                                        <Ban size={12} aria-hidden="true" /> Cancel
                                                    </button>
                                                ) : (
                                                    <span className="text-[9px] font-bold uppercase tracking-widest text-slate-300">
                                                        —
                                                    </span>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        <MobileCardList label="Bonuses">
                            {bonuses.map((row) => (
                                <MobileCard key={row.id}>
                                    <MobileCardHeader
                                        primary={employeeName(row.employee)}
                                        secondary={`${row.type} · ${periodLabel(row.month, row.year)}`}
                                        right={<StatusBadge status={row.status} />}
                                    />
                                    <MobileCardFields>
                                        <MobileCardField
                                            label="Amount"
                                            value={formatCurrency(num(row.amount))}
                                            align="right"
                                            mono
                                        />
                                        <MobileCardField
                                            label="Taxable"
                                            value={row.taxable ? 'Yes' : 'No'}
                                        />
                                        <MobileCardField
                                            label="Payroll ref"
                                            value={
                                                row.payrollId ? (
                                                    <span title={row.payrollId}>{shortId(row.payrollId)}</span>
                                                ) : (
                                                    '—'
                                                )
                                            }
                                            mono
                                        />
                                        <MobileCardField label="Reason" value={row.reason ?? '—'} />
                                    </MobileCardFields>
                                    {canUpdate && row.status === 'pending' && (
                                        <MobileCardActions
                                            label={`Actions for bonus ${periodLabel(row.month, row.year)}`}
                                        >
                                            <button
                                                type="button"
                                                onClick={() => handleCancelBonus(row)}
                                                aria-label={`Cancel bonus for ${periodLabel(row.month, row.year)}`}
                                                disabled={cancelBonusMutation.isPending}
                                                className={ACTION_DANGER}
                                            >
                                                <Ban size={12} aria-hidden="true" /> Cancel
                                            </button>
                                        </MobileCardActions>
                                    )}
                                </MobileCard>
                            ))}
                        </MobileCardList>

                        {bonusesPagination && (
                            <Pagination
                                page={bonusesPagination.page}
                                pageSize={bonusesPagination.limit}
                                total={bonusesPagination.total}
                                onPageChange={setBonusPage}
                                onPageSizeChange={(size) => {
                                    setBonusLimit(size);
                                    setBonusPage(1);
                                }}
                                pageSizeOptions={PAGE_SIZE_OPTIONS}
                                disabled={bonusesQuery.isFetching}
                            />
                        )}
                    </div>
                )}
            </div>

            {/* ── Revision detail dialog ──────────────────────────────────── */}
            <Dialog
                isOpen={Boolean(revisionDetailId)}
                onClose={() => setRevisionDetailId(null)}
                title={
                    revisionDetail
                        ? `Revision · ${formatDate(revisionDetail.effectiveDate)}`
                        : 'Revision detail'
                }
                maxWidth="2xl"
            >
                {revisionDetailQuery.isPending ? (
                    <div
                        role="status"
                        className="flex items-center justify-center gap-2 py-12 text-[10px] font-black uppercase tracking-widest text-slate-400"
                    >
                        <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                        Loading revision…
                    </div>
                ) : revisionDetailQuery.isError ? (
                    <ErrorState
                        title="Couldn't load revision"
                        message={apiErrorMessage(revisionDetailQuery.error, 'Failed to fetch revision')}
                        onRetry={() => revisionDetailQuery.refetch()}
                    />
                ) : revisionDetail ? (
                    <div className="space-y-5">
                        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                            <SummaryItem label="Employee" value={employeeName(revisionDetail.employee)} />
                            <SummaryItem label="Status" value={<StatusBadge status={revisionDetail.status} />} />
                            <SummaryItem
                                label="Effective date"
                                value={formatDate(revisionDetail.effectiveDate)}
                            />
                            <SummaryItem
                                label="Previous CTC"
                                value={
                                    revisionDetail.previousCtc === null
                                        ? '—'
                                        : formatCurrency(num(revisionDetail.previousCtc))
                                }
                            />
                            <SummaryItem label="New CTC" value={formatCurrency(num(revisionDetail.newCtc))} />
                            <SummaryItem
                                label="Monthly gross"
                                value={`${formatCurrency(num(revisionDetail.previousMonthlyGross))} → ${formatCurrency(num(revisionDetail.newMonthlyGross))}`}
                            />
                        </dl>

                        {revisionDetail.notes && (
                            <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-medium text-slate-600">
                                <span className="font-black uppercase tracking-widest text-slate-400">Notes: </span>
                                {revisionDetail.notes}
                            </p>
                        )}

                        <section aria-labelledby="revision-arrears-heading" className="space-y-2">
                            <h4
                                id="revision-arrears-heading"
                                className="text-[10px] font-black uppercase tracking-widest text-slate-500"
                            >
                                Generated Arrears
                            </h4>
                            {revisionDetail.arrears.length === 0 ? (
                                <p className="rounded-md border border-dashed border-slate-200 px-4 py-6 text-center text-[10px] font-black uppercase tracking-widest text-slate-400">
                                    No arrears were generated for this revision.
                                </p>
                            ) : (
                                <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
                                    {revisionDetail.arrears.map((row) => (
                                        <li
                                            key={row.id}
                                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                                        >
                                            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">
                                                {periodLabel(row.month, row.year)}
                                            </span>
                                            {renderSignedMoney(row.amount)}
                                            <StatusBadge status={row.status} />
                                            <span className="font-mono text-[10px] text-slate-400">
                                                {row.payrollId ? (
                                                    <span title={row.payrollId}>{shortId(row.payrollId)}</span>
                                                ) : (
                                                    'Not in payroll'
                                                )}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </section>
                    </div>
                ) : null}
            </Dialog>

            {/* ── New revision dialog ────────────────────────────────────── */}
            <Dialog
                isOpen={revisionOpen}
                onClose={() => setRevisionOpen(false)}
                title="New Salary Revision"
                maxWidth="2xl"
            >
                <form onSubmit={handleRevisionSubmit} className="space-y-4" noValidate>
                    <FormError id={REVISION_FORM_ERROR_ID} message={revisionError} />

                    <CustomSelect
                        label="Employee *"
                        options={employeeOptions}
                        value={revisionForm.employeeId}
                        onChange={(value) => setRevisionForm((prev) => ({ ...prev, employeeId: value }))}
                        disabled={employeesQuery.isPending}
                        className="w-full"
                    />
                    {employeesQuery.isError && (
                        <p className="text-[10px] font-bold text-rose-600">
                            Couldn&apos;t load employees.{' '}
                            <button type="button" onClick={() => employeesQuery.refetch()} className="underline">
                                Retry
                            </button>
                        </p>
                    )}

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="ent-form-group">
                            <label htmlFor="revision-effective-date" className="ent-label">
                                Effective Date *
                            </label>
                            <input
                                id="revision-effective-date"
                                type="date"
                                required
                                value={revisionForm.effectiveDate}
                                onChange={(event) =>
                                    setRevisionForm((prev) => ({ ...prev, effectiveDate: event.target.value }))
                                }
                                className="ent-input"
                            />
                        </div>

                        <CustomSelect
                            label="Salary Template *"
                            options={templateOptions}
                            value={revisionForm.templateId}
                            onChange={(value) => setRevisionForm((prev) => ({ ...prev, templateId: value }))}
                            disabled={templatesQuery.isPending}
                            className="w-full"
                        />

                        <div className="ent-form-group">
                            <label htmlFor="revision-ctc" className="ent-label">
                                New CTC *
                            </label>
                            <input
                                id="revision-ctc"
                                type="number"
                                min="0"
                                step="0.01"
                                required
                                value={revisionForm.ctc}
                                onChange={(event) =>
                                    setRevisionForm((prev) => ({ ...prev, ctc: event.target.value }))
                                }
                                className="ent-input"
                            />
                        </div>

                        <div className="ent-form-group">
                            <label htmlFor="revision-net-salary" className="ent-label">
                                Monthly Net Salary *
                            </label>
                            <input
                                id="revision-net-salary"
                                type="number"
                                min="0"
                                step="0.01"
                                required
                                value={revisionForm.netSalary}
                                onChange={(event) =>
                                    setRevisionForm((prev) => ({ ...prev, netSalary: event.target.value }))
                                }
                                className="ent-input"
                            />
                        </div>

                        <div className="ent-form-group sm:col-span-2">
                            <label htmlFor="revision-notes" className="ent-label">
                                Notes
                            </label>
                            <textarea
                                id="revision-notes"
                                rows={2}
                                value={revisionForm.notes}
                                onChange={(event) =>
                                    setRevisionForm((prev) => ({ ...prev, notes: event.target.value }))
                                }
                                placeholder="Appraisal cycle, approver, remarks…"
                                className="ent-textarea"
                            />
                        </div>
                    </div>

                    {templatesQuery.isError && (
                        <p className="text-[10px] font-bold text-rose-600">
                            Couldn&apos;t load salary templates.{' '}
                            <button type="button" onClick={() => templatesQuery.refetch()} className="underline">
                                Retry
                            </button>
                        </p>
                    )}
                    {!templatesQuery.isPending && !templatesQuery.isError && (templatesQuery.data?.length ?? 0) === 0 && (
                        <p className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-bold text-amber-800">
                            <Info size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                            No salary templates found. Create one under Structure Admin before applying a revision.
                        </p>
                    )}

                    <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                        <button type="button" className="ent-button-secondary" onClick={() => setRevisionOpen(false)}>
                            Cancel
                        </button>
                        <button
                            type="submit"
                            className="ent-button-primary"
                            disabled={applyRevisionMutation.isPending}
                            aria-busy={applyRevisionMutation.isPending || undefined}
                        >
                            {applyRevisionMutation.isPending ? (
                                <Loader2
                                    size={14}
                                    className="mr-1.5 animate-spin motion-reduce:animate-none"
                                    aria-hidden="true"
                                />
                            ) : (
                                <Plus size={14} className="mr-1.5" aria-hidden="true" />
                            )}
                            {applyRevisionMutation.isPending ? 'Applying…' : 'Apply Revision'}
                        </button>
                    </div>
                </form>
            </Dialog>

            {/* ── Manual arrear dialog ───────────────────────────────────── */}
            <Dialog
                isOpen={manualArrearOpen}
                onClose={() => setManualArrearOpen(false)}
                title="Manual Arrear"
                maxWidth="lg"
            >
                <form onSubmit={handleManualArrearSubmit} className="space-y-4" noValidate>
                    <FormError id={MANUAL_ARREAR_FORM_ERROR_ID} message={manualArrearError} />

                    <CustomSelect
                        label="Employee *"
                        options={employeeOptions}
                        value={manualArrearForm.employeeId}
                        onChange={(value) => setManualArrearForm((prev) => ({ ...prev, employeeId: value }))}
                        disabled={employeesQuery.isPending}
                        className="w-full"
                    />

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <CustomSelect
                            label="Month *"
                            options={MONTH_OPTIONS}
                            value={manualArrearForm.month}
                            onChange={(value) => setManualArrearForm((prev) => ({ ...prev, month: value }))}
                            searchable={false}
                            className="w-full"
                        />
                        <div className="ent-form-group">
                            <label htmlFor="arrear-year" className="ent-label">
                                Year *
                            </label>
                            <input
                                id="arrear-year"
                                type="number"
                                min="2000"
                                max="2100"
                                step="1"
                                required
                                value={manualArrearForm.year}
                                onChange={(event) =>
                                    setManualArrearForm((prev) => ({ ...prev, year: event.target.value }))
                                }
                                className="ent-input"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label htmlFor="arrear-amount" className="ent-label">
                                Amount *
                            </label>
                            <input
                                id="arrear-amount"
                                type="number"
                                step="0.01"
                                required
                                value={manualArrearForm.amount}
                                onChange={(event) =>
                                    setManualArrearForm((prev) => ({ ...prev, amount: event.target.value }))
                                }
                                aria-describedby="arrear-amount-help"
                                className="ent-input"
                            />
                        </div>
                    </div>
                    <p id="arrear-amount-help" className="text-[10px] font-medium text-slate-500">
                        Positive amount = extra earning, negative amount = recovery.
                    </p>

                    <div className="ent-form-group">
                        <label htmlFor="arrear-reason" className="ent-label">
                            Reason *
                        </label>
                        <textarea
                            id="arrear-reason"
                            rows={2}
                            required
                            value={manualArrearForm.reason}
                            onChange={(event) =>
                                setManualArrearForm((prev) => ({ ...prev, reason: event.target.value }))
                            }
                            placeholder="Why is this arrear being recorded?"
                            className="ent-textarea"
                        />
                    </div>

                    <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                        <button
                            type="button"
                            className="ent-button-secondary"
                            onClick={() => setManualArrearOpen(false)}
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            className="ent-button-primary"
                            disabled={manualArrearMutation.isPending}
                            aria-busy={manualArrearMutation.isPending || undefined}
                        >
                            {manualArrearMutation.isPending ? (
                                <Loader2
                                    size={14}
                                    className="mr-1.5 animate-spin motion-reduce:animate-none"
                                    aria-hidden="true"
                                />
                            ) : (
                                <Plus size={14} className="mr-1.5" aria-hidden="true" />
                            )}
                            {manualArrearMutation.isPending ? 'Creating…' : 'Create Arrear'}
                        </button>
                    </div>
                </form>
            </Dialog>

            {/* ── New bonus dialog ──────────────────────────────────────── */}
            <Dialog isOpen={bonusOpen} onClose={() => setBonusOpen(false)} title="New Bonus" maxWidth="2xl">
                <form onSubmit={handleBonusSubmit} className="space-y-4" noValidate>
                    <FormError id={BONUS_FORM_ERROR_ID} message={bonusError} />

                    <CustomSelect
                        label="Employee *"
                        options={employeeOptions}
                        value={bonusForm.employeeId}
                        onChange={(value) => setBonusForm((prev) => ({ ...prev, employeeId: value }))}
                        disabled={employeesQuery.isPending}
                        className="w-full"
                    />

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <CustomSelect
                            label="Type *"
                            options={BONUS_TYPE_FORM_OPTIONS}
                            value={bonusForm.type}
                            onChange={(value) =>
                                setBonusForm((prev) => ({ ...prev, type: value as BonusType }))
                            }
                            searchable={false}
                            className="w-full"
                        />

                        <div className="ent-form-group">
                            <label htmlFor="bonus-amount" className="ent-label">
                                Amount *
                            </label>
                            <input
                                id="bonus-amount"
                                type="number"
                                min="0.01"
                                step="0.01"
                                required
                                value={bonusForm.amount}
                                onChange={(event) =>
                                    setBonusForm((prev) => ({ ...prev, amount: event.target.value }))
                                }
                                className="ent-input"
                            />
                        </div>

                        <CustomSelect
                            label="Month *"
                            options={MONTH_OPTIONS}
                            value={bonusForm.month}
                            onChange={(value) => setBonusForm((prev) => ({ ...prev, month: value }))}
                            searchable={false}
                            className="w-full"
                        />

                        <div className="ent-form-group">
                            <label htmlFor="bonus-year" className="ent-label">
                                Year *
                            </label>
                            <input
                                id="bonus-year"
                                type="number"
                                min="2000"
                                max="2100"
                                step="1"
                                required
                                value={bonusForm.year}
                                onChange={(event) =>
                                    setBonusForm((prev) => ({ ...prev, year: event.target.value }))
                                }
                                className="ent-input"
                            />
                        </div>

                        <div className="flex items-center justify-between gap-3 rounded-md border border-slate-200 px-3 py-2">
                            <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">
                                Taxable
                            </span>
                            <Switch
                                checked={bonusForm.taxable}
                                onCheckedChange={(checked) =>
                                    setBonusForm((prev) => ({ ...prev, taxable: checked }))
                                }
                                ariaLabel="Taxable bonus"
                            />
                        </div>

                        <div className="ent-form-group">
                            <label htmlFor="bonus-reason" className="ent-label">
                                Reason
                            </label>
                            <input
                                id="bonus-reason"
                                type="text"
                                value={bonusForm.reason}
                                onChange={(event) =>
                                    setBonusForm((prev) => ({ ...prev, reason: event.target.value }))
                                }
                                placeholder="Optional note"
                                className="ent-input"
                            />
                        </div>
                    </div>

                    {/* Statutory bonus calculator (suggestion only) */}
                    <fieldset className="space-y-3 rounded-md border border-slate-200 p-3">
                        <legend className="px-1 text-[9px] font-black uppercase tracking-widest text-slate-500">
                            Statutory Bonus Calculator
                        </legend>
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                            <div className="ent-form-group flex-1">
                                <label htmlFor="bonus-financial-year" className="ent-label">
                                    Financial Year
                                </label>
                                <input
                                    id="bonus-financial-year"
                                    type="text"
                                    inputMode="numeric"
                                    placeholder="2025-26"
                                    pattern="\d{4}-\d{2}"
                                    value={bonusForm.financialYear}
                                    onChange={(event) =>
                                        setBonusForm((prev) => ({
                                            ...prev,
                                            financialYear: event.target.value,
                                        }))
                                    }
                                    aria-describedby="bonus-financial-year-help"
                                    className="ent-input"
                                />
                                <p id="bonus-financial-year-help" className="text-[10px] font-medium text-slate-500">
                                    Format YYYY-YY (e.g. 2025-26).
                                </p>
                            </div>
                            <button
                                type="button"
                                className="ent-button-secondary"
                                onClick={handleStatutoryPreview}
                                disabled={
                                    previewMutation.isPending ||
                                    !bonusForm.employeeId ||
                                    !/^\d{4}-\d{2}$/.test(bonusForm.financialYear.trim())
                                }
                                aria-busy={previewMutation.isPending || undefined}
                            >
                                {previewMutation.isPending ? (
                                    <Loader2
                                        size={14}
                                        className="mr-1.5 animate-spin motion-reduce:animate-none"
                                        aria-hidden="true"
                                    />
                                ) : (
                                    <Percent size={14} className="mr-1.5" aria-hidden="true" />
                                )}
                                Calculate statutory
                            </button>
                        </div>

                        {previewError && (
                            <p role="alert" className="text-[10px] font-bold text-rose-600">
                                {previewError}
                            </p>
                        )}

                        {statutoryPreview && (
                            <dl className="grid grid-cols-2 gap-2 rounded-md bg-slate-50 px-3 py-2 sm:grid-cols-4">
                                <SummaryItem label="Rate" value={`${statutoryPreview.rate}%`} />
                                <SummaryItem label="Eligible months" value={statutoryPreview.eligibleMonths} />
                                <SummaryItem
                                    label="Eligible basic"
                                    value={formatCurrency(statutoryPreview.eligibleBasic)}
                                />
                                <SummaryItem
                                    label="Suggested"
                                    value={formatCurrency(statutoryPreview.suggestedAmount)}
                                />
                            </dl>
                        )}
                    </fieldset>

                    <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                        <button type="button" className="ent-button-secondary" onClick={() => setBonusOpen(false)}>
                            Cancel
                        </button>
                        <button
                            type="submit"
                            className="ent-button-primary"
                            disabled={bonusMutation.isPending}
                            aria-busy={bonusMutation.isPending || undefined}
                        >
                            {bonusMutation.isPending ? (
                                <Loader2
                                    size={14}
                                    className="mr-1.5 animate-spin motion-reduce:animate-none"
                                    aria-hidden="true"
                                />
                            ) : (
                                <Plus size={14} className="mr-1.5" aria-hidden="true" />
                            )}
                            {bonusMutation.isPending ? 'Creating…' : 'Create Bonus'}
                        </button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}
