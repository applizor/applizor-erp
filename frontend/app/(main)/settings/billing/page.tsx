'use client';

import { useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import api from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';
import { CreditCard, Users, Database, Building, CheckCircle2, ChevronRight, AlertTriangle } from 'lucide-react';
import { formatDate } from '@/lib/format';
import { Dialog } from '@/components/ui/Dialog';

interface TenantPlan {
  id: string;
  name: string;
  code: string;
  description: string | null;
  price: string;
  currency: string;
  billingInterval: string;
  maxUsers: number;
  maxStorageGb: number;
  maxCompanies: number;
  enabledModules: Record<string, boolean> | null;
  features: Record<string, boolean> | null;
}

interface SubscriptionDetails {
  id: string;
  companyId: string;
  planId: string;
  status: string;
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  autoRenew: boolean;
  paymentMethod: string | null;
  plan: TenantPlan;
}

interface UsageStats {
  usersCount: number;
  employeesCount: number;
  companiesCount: number;
  storageGbUsed: number;
}

export default function SaaSBillingPage() {
  const [plans, setPlans] = useState<TenantPlan[]>([]);
  const [subDetails, setSubDetails] = useState<SubscriptionDetails | null>(null);
  const [usage, setUsage] = useState<UsageStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<TenantPlan | null>(null);
  const [isPayModalOpen, setIsPayModalOpen] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);

  const toast = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user: sessionUser } = useAuth();

  // Load plans, subscription status and usage
  const loadData = async () => {
    try {
      setLoading(true);
      const plansRes = await api.get('/platform/plans');

      setPlans(plansRes.data || []);

      const compId = sessionUser?.companyId;
      if (compId) {
        const tenantRes = await api.get(`/platform/tenants/${compId}`);
        const tenantData = tenantRes.data;

        setSubDetails(tenantData.tenantSubscription);

        setUsage({
          usersCount: tenantData._count?.users || 1,
          employeesCount: tenantData._count?.employees || 0,
          companiesCount: 1,
          storageGbUsed: 0.1,
        });
      }
    } catch (error) {
      toast.error('Failed to load subscription details');
    } finally {
      setLoading(false);
    }
  };

  // Check query params for payment callbacks
  useEffect(() => {
    if (!sessionUser) return;

    const status = searchParams.get('status');
    const gateway = searchParams.get('gateway');
    const orderId = searchParams.get('order_id');

    if (status === 'success' && gateway && orderId) {
      const verifyPayment = async () => {
        try {
          setVerifying(true);
          await api.post('/platform/subscribe/verify', { gateway, orderId });
          toast.success('Your subscription was successfully activated!');
          router.replace('/settings/billing');
          loadData();
        } catch (error: any) {
          toast.error(error.response?.data?.error || 'Failed to verify subscription payment');
        } finally {
          setVerifying(false);
        }
      };
      verifyPayment();
    } else {
      loadData();
    }
  }, [searchParams, sessionUser]);

  const handleCheckout = async (gateway: 'cashfree' | 'paypal') => {
    if (!selectedPlan) return;
    try {
      setCheckoutLoading(true);
      const res = await api.post('/platform/subscribe/checkout', {
        planId: selectedPlan.id,
        gateway,
      });
      if (res.data?.checkoutUrl) {
        window.location.href = res.data.checkoutUrl;
      } else {
        toast.error('Failed to get checkout payment URL');
      }
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Checkout initiation failed');
    } finally {
      setCheckoutLoading(false);
    }
  };

  const getStatusBadge = (status: string) => {
    const badges: Record<string, string> = {
      active: 'ent-badge-success',
      trial: 'ent-badge-info',
      paused: 'ent-badge-warning',
      expired: 'ent-badge-danger',
      pending_payment: 'ent-badge-neutral animate-pulse',
    };
    return badges[status?.toLowerCase()] || 'ent-badge-neutral';
  };

  if (verifying) {
    return (
      <div className="ent-card flex flex-col justify-center items-center min-h-[360px] space-y-3 p-8 text-center">
        <LoadingSpinner />
        <h3 className="text-[15px] font-semibold text-[#0f172a]">Verifying subscription payment</h3>
        <p className="text-[12.5px] text-[#64748b]">Please do not refresh or close this tab…</p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-[360px]">
        <LoadingSpinner />
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12 animate-fade-in">
      <PageHeader
        title="SaaS subscription & billing"
        subtitle="Review your plan usage, billing cycle, or upgrade to a higher service tier"
        icon={CreditCard}
      />

      {/* Subscription Status Dashboard */}
      {subDetails ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Current plan details (focal hero card) */}
          <div className="ent-card ent-hero-tint p-5 lg:col-span-1 flex flex-col justify-between gap-4">
            <div>
              <p className="text-[12px] font-medium text-[#64748b]">Current plan</p>
              <h2 className="text-[18px] font-semibold text-[#0f172a] tracking-[-0.02em] mt-1">
                {subDetails.plan?.name || 'Unassigned'}
              </h2>
              <p className="text-[11.5px] font-mono text-[#64748b] mt-0.5">
                Code: {subDetails.plan?.code || '—'}
              </p>

              <div className="flex flex-wrap gap-2 items-center mt-3">
                <span className={`ent-badge capitalize ${getStatusBadge(subDetails.status)}`}>
                  {subDetails.status.replace(/_/g, ' ')}
                </span>
                {subDetails.currentPeriodEnd && (
                  <span className="text-[12px] text-[#475569] font-medium">
                    Valid till {formatDate(subDetails.currentPeriodEnd)}
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-xl bg-white/75 border border-white px-4 py-3">
              <span className="text-[12px] text-[#64748b] font-medium mr-1">{subDetails.plan?.currency}</span>
              <span className="text-[26px] font-semibold text-[#0f172a] tracking-[-0.03em] tabular-nums">
                {parseFloat(subDetails.plan?.price || '0').toFixed(2)}
              </span>
              <span className="text-[12px] text-[#64748b] font-medium ml-1">/ {subDetails.plan?.billingInterval}</span>
            </div>
          </div>

          {/* Usage quotas */}
          {usage && (
            <div className="ent-card p-5 lg:col-span-2 flex flex-col justify-between gap-4">
              <div>
                <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Usage quotas</h2>
                <p className="text-[12px] text-[#64748b] mt-0.5">Current consumption against your plan limits</p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Users limit */}
                <div className="space-y-2.5 p-4 rounded-xl bg-white/60 border border-slate-900/[0.06]">
                  <div className="flex items-center gap-2 text-[12px] font-medium text-[#64748b]">
                    <span className="w-7 h-7 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                      <Users size={13} aria-hidden="true" />
                    </span>
                    Team seats
                  </div>
                  <div className="text-[18px] font-semibold text-[#0f172a] tabular-nums">
                    {usage.usersCount}{' '}
                    <span className="text-[#64748b] text-[12px] font-normal">/ {subDetails.plan?.maxUsers || '—'} seats</span>
                  </div>
                  <div className="w-full bg-slate-900/[0.08] rounded-full h-1.5 overflow-hidden">
                    <div
                      className="bg-[#111827] h-1.5 rounded-full transition-all duration-500"
                      style={{ width: `${Math.min(100, (usage.usersCount / (subDetails.plan?.maxUsers || 1)) * 100)}%` }}
                    />
                  </div>
                </div>

                {/* Storage limit */}
                <div className="space-y-2.5 p-4 rounded-xl bg-white/60 border border-slate-900/[0.06]">
                  <div className="flex items-center gap-2 text-[12px] font-medium text-[#64748b]">
                    <span className="w-7 h-7 rounded-full bg-[#f1ebff] text-[#6d28d9] flex items-center justify-center shrink-0">
                      <Database size={13} aria-hidden="true" />
                    </span>
                    Cloud storage
                  </div>
                  <div className="text-[18px] font-semibold text-[#0f172a] tabular-nums">
                    {usage.storageGbUsed.toFixed(1)}{' '}
                    <span className="text-[#64748b] text-[12px] font-normal">/ {subDetails.plan?.maxStorageGb || '—'} GB</span>
                  </div>
                  <div className="w-full bg-slate-900/[0.08] rounded-full h-1.5 overflow-hidden">
                    <div
                      className="bg-[#111827] h-1.5 rounded-full transition-all duration-500"
                      style={{ width: `${Math.min(100, (usage.storageGbUsed / (subDetails.plan?.maxStorageGb || 1)) * 100)}%` }}
                    />
                  </div>
                </div>

                {/* Entity limit */}
                <div className="space-y-2.5 p-4 rounded-xl bg-white/60 border border-slate-900/[0.06]">
                  <div className="flex items-center gap-2 text-[12px] font-medium text-[#64748b]">
                    <span className="w-7 h-7 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                      <Building size={13} aria-hidden="true" />
                    </span>
                    Entities
                  </div>
                  <div className="text-[18px] font-semibold text-[#0f172a] tabular-nums">
                    {usage.companiesCount}{' '}
                    <span className="text-[#64748b] text-[12px] font-normal">/ {subDetails.plan?.maxCompanies || '—'} limit</span>
                  </div>
                  <div className="w-full bg-slate-900/[0.08] rounded-full h-1.5 overflow-hidden">
                    <div
                      className="bg-[#111827] h-1.5 rounded-full transition-all duration-500"
                      style={{ width: `${Math.min(100, (usage.companiesCount / (subDetails.plan?.maxCompanies || 1)) * 100)}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="ent-card p-5 flex items-start gap-3.5">
          <span className="w-9 h-9 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
            <AlertTriangle size={17} aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-[14.5px] font-semibold text-[#0f172a]">No active subscription</h3>
            <p className="text-[12.5px] text-[#64748b] mt-0.5">
              Choose a plan below to start billing, or ask your platform administrator to assign a plan manually.
            </p>
          </div>
        </div>
      )}

      {/* Available Plans Catalog */}
      <div className="space-y-4">
        <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Available subscription tiers</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {plans.map((plan) => {
            const isActivePlan = subDetails?.planId === plan.id;
            return (
              <div
                key={plan.id}
                className={`ent-card ent-card-interactive flex flex-col justify-between p-5 ${
                  isActivePlan ? 'ent-hero-tint ring-1 ring-[#111827]/20' : ''
                }`}
              >
                <div>
                  <div className="flex justify-between items-start gap-2 mb-3">
                    <div>
                      <h3 className="text-[15px] font-semibold text-[#0f172a]">{plan.name}</h3>
                      <span className="text-[11px] font-mono text-[#64748b] block mt-0.5">{plan.code}</span>
                    </div>
                    {isActivePlan && (
                      <span className="ent-badge ent-badge-info">Active tier</span>
                    )}
                  </div>

                  {plan.description && (
                    <p className="text-[12px] text-[#64748b] mb-4 leading-relaxed">
                      {plan.description}
                    </p>
                  )}

                  <div className="mb-5 rounded-xl bg-white/75 border border-white px-4 py-3">
                    <span className="text-[12px] text-[#64748b] font-medium mr-1">{plan.currency}</span>
                    <span className="text-[28px] font-semibold text-[#0f172a] tracking-[-0.03em] tabular-nums">
                      {parseFloat(plan.price).toFixed(2)}
                    </span>
                    <span className="text-[12px] text-[#64748b] font-medium ml-1">/ {plan.billingInterval}</span>
                  </div>

                  {/* Plan limits */}
                  <div className="space-y-2.5 border-b border-slate-900/[0.06] pb-4 mb-4">
                    <div className="flex justify-between items-center text-[12px] text-[#64748b]">
                      <span>Max users</span>
                      <span className="text-[#0f172a] font-semibold tabular-nums">{plan.maxUsers} users</span>
                    </div>
                    <div className="flex justify-between items-center text-[12px] text-[#64748b]">
                      <span>Cloud storage</span>
                      <span className="text-[#0f172a] font-semibold tabular-nums">{plan.maxStorageGb} GB</span>
                    </div>
                    <div className="flex justify-between items-center text-[12px] text-[#64748b]">
                      <span>Subsidiary entities</span>
                      <span className="text-[#0f172a] font-semibold tabular-nums">{plan.maxCompanies}</span>
                    </div>
                  </div>

                  {/* Feature checkboxes */}
                  <div className="space-y-2 mb-6">
                    {Object.entries(plan.features || {}).map(([key, val]) => {
                      if (!val) return null;
                      return (
                        <div key={key} className="flex items-center gap-2 text-[12px] font-medium text-[#334155] capitalize">
                          <CheckCircle2 size={14} className="text-[#16a34a] shrink-0" aria-hidden="true" />
                          {key.replace(/([A-Z])/g, ' $1').trim()}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-900/[0.06]">
                  {isActivePlan ? (
                    <button type="button" disabled className="btn-secondary w-full whitespace-nowrap">
                      Currently subscribed
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPlan(plan);
                        setIsPayModalOpen(true);
                      }}
                      className="btn-primary w-full gap-1.5 whitespace-nowrap"
                    >
                      Subscribe &amp; checkout <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Checkout Gateway selector modal */}
      <Dialog
        isOpen={isPayModalOpen && !!selectedPlan}
        onClose={() => setIsPayModalOpen(false)}
        title="Select payment gateway"
        subtitle="Choose how you would like to complete checkout"
        icon={<CreditCard size={16} />}
        maxWidth="md"
      >
        <div className="space-y-4">
          <div className="ent-hero-tint rounded-xl border border-white/80 p-4">
            <span className="text-[11.5px] font-medium text-[#64748b] block mb-0.5">Selected plan</span>
            <span className="text-[14.5px] font-semibold text-[#0f172a]">{selectedPlan?.name}</span>
            <span className="text-[14px] font-semibold text-[#1d4ed8] block mt-1 tabular-nums">
              {selectedPlan?.currency} {parseFloat(selectedPlan?.price || '0').toFixed(2)} / {selectedPlan?.billingInterval}
            </span>
          </div>

          {checkoutLoading ? (
            <div className="flex flex-col justify-center items-center py-6 space-y-2">
              <LoadingSpinner />
              <span className="text-[12px] text-[#64748b]">Connecting to payment gateway…</span>
            </div>
          ) : (
            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                onClick={() => handleCheckout('cashfree')}
                className="w-full flex items-center justify-between p-4 bg-white/85 border border-slate-900/[0.08] rounded-xl hover:border-[#111827] hover:bg-white transition-all text-left"
              >
                <div>
                  <span className="text-[13.5px] font-semibold text-[#0f172a] block">Cashfree checkout</span>
                  <span className="text-[12px] text-[#64748b] block mt-0.5">UPI, NetBanking, Domestic Cards (INR)</span>
                </div>
                <ChevronRight size={15} className="text-[#64748b]" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => handleCheckout('paypal')}
                className="w-full flex items-center justify-between p-4 bg-white/85 border border-slate-900/[0.08] rounded-xl hover:border-[#111827] hover:bg-white transition-all text-left"
              >
                <div>
                  <span className="text-[13.5px] font-semibold text-[#0f172a] block">PayPal checkout</span>
                  <span className="text-[12px] text-[#64748b] block mt-0.5">International Cards, PayPal Wallets (USD)</span>
                </div>
                <ChevronRight size={15} className="text-[#64748b]" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}
