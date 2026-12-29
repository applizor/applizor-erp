'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import AccessDenied from '@/components/AccessDenied';
import { useSuperAdminAccess } from '@/hooks/useSuperAdminAccess';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Pagination } from '@/components/ui/Pagination';
import { EmptyState } from '@/components/ui/EmptyState';
import { Plus, Search, Edit2, Trash2, Ban, Check, Activity, UserPlus, Copy, KeyRound, Building2 } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { formatDate } from '@/lib/format';

interface Tenant {
  id: string;
  name: string;
  legalName: string;
  email: string;
  phone: string | null;
  address: string | null;
  city: string | null;
  isActive: boolean;
  timezone: string;
  locale: string;
  currency: string;
  countryId: string | null;
  stateId: string | null;
  createdAt: string;
  _count: {
    users: number;
    employees: number;
  };
  tenantSubscription: {
    status: string;
    trialEndsAt: string | null;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    autoRenew?: boolean;
    notes?: string | null;
    plan: {
      id: string;
      name: string;
      code: string;
    };
  } | null;
  countryData: { name: string } | null;
  stateData: { name: string } | null;
}

export default function TenantsPage() {
  const hasAccess = useSuperAdminAccess();
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [countries, setCountries] = useState<any[]>([]);
  const [states, setStates] = useState<any[]>([]);
  const [currencies, setCurrencies] = useState<any[]>([]);
  const [timezones, setTimezones] = useState<string[]>([]);
  const [locales, setLocales] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [planFilter, setPlanFilter] = useState('');

  // Modals state
  const [isOnboardOpen, setIsOnboardOpen] = useState(false);
  const [isSubOpen, setIsSubOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [selectedTenant, setSelectedTenant] = useState<Tenant | null>(null);

  // Onboarding form state
  const [name, setName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [countryId, setCountryId] = useState('');
  const [stateId, setStateId] = useState('');
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [locale, setLocale] = useState('en-IN');
  const [currency, setCurrency] = useState('INR');
  const [planCode, setPlanCode] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminFirstName, setAdminFirstName] = useState('');
  const [adminLastName, setAdminLastName] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [sendWelcomeEmail, setSendWelcomeEmail] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Credentials reveal after onboard / provision
  const [credentials, setCredentials] = useState<{
    email: string;
    temporaryPassword: string;
    passwordWasGenerated?: boolean;
    welcomeEmailSent?: boolean;
    companyName?: string;
  } | null>(null);

  // Provision admin for orphan tenants
  const [isProvisionOpen, setIsProvisionOpen] = useState(false);

  // Subscription edit form state
  const [subPlanId, setSubPlanId] = useState('');
  const [subStatus, setSubStatus] = useState('active');
  const [subAutoRenew, setSubAutoRenew] = useState(true);
  const [subNotes, setSubNotes] = useState('');

  const toast = useToast();

  const fetchTenants = async () => {
    try {
      setLoading(true);
      const res = await api.get('/platform/tenants', {
        params: {
          page,
          limit: 10,
          search,
          status: statusFilter,
          planId: planFilter,
        },
      });
      setTenants(res.data.tenants || []);
      setTotalPages(res.data.pagination.totalPages || 1);
      setTotal(res.data.pagination.total || 0);
    } catch (error) {
      toast.error('Failed to load tenants');
    } finally {
      setLoading(false);
    }
  };

  const fetchReferenceData = async () => {
    try {
      const [plansRes, countriesRes, currenciesRes, localesRes, timezonesRes] = await Promise.all([
        api.get('/platform/plans'),
        api.get('/platform/countries'),
        api.get('/platform/currencies'),
        api.get('/platform/locales'),
        api.get('/platform/timezones'),
      ]);
      setPlans(plansRes.data || []);
      setCountries(countriesRes.data || []);
      setCurrencies(currenciesRes.data || []);
      setLocales(localesRes.data || []);
      setTimezones(timezonesRes.data || []);
    } catch (error) {
      console.error('Failed to load reference data:', error);
    }
  };

  useEffect(() => {
    if (!hasAccess) return;
    fetchTenants();
  }, [hasAccess, page, statusFilter, planFilter]);

  useEffect(() => {
    if (!hasAccess) return;
    fetchReferenceData();
  }, [hasAccess]);

  useEffect(() => {
    if (!hasAccess) return;
    const fetchStates = async () => {
      if (!countryId) {
        setStates([]);
        return;
      }
      try {
        const res = await api.get(`/platform/states?countryId=${countryId}`);
        setStates(res.data || []);
      } catch (error) {
        console.error('Failed to load states:', error);
      }
    };
    fetchStates();
  }, [hasAccess, countryId]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    fetchTenants();
  };

  const handleOnboard = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSubmitting(true);
      const res = await api.post('/platform/tenants', {
        name,
        legalName,
        email,
        phone,
        address,
        city,
        countryId: countryId || null,
        stateId: stateId || null,
        timezone,
        locale,
        currency,
        planCode: planCode || null,
        adminEmail: adminEmail || email,
        adminFirstName: adminFirstName || undefined,
        adminLastName: adminLastName || undefined,
        adminPassword: adminPassword || undefined,
        sendWelcomeEmail,
      });
      toast.success('Tenant onboarded with admin user!');
      setIsOnboardOpen(false);
      if (res.data?.credentials) {
        setCredentials({
          ...res.data.credentials,
          companyName: res.data.name || name,
        });
      }
      resetOnboardForm();
      fetchTenants();
    } catch (error: any) {
      const data = error.response?.data;
      const msg = [data?.error, data?.details].filter(Boolean).join(' — ') || 'Failed to onboard tenant';
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const resetOnboardForm = () => {
    setName('');
    setLegalName('');
    setEmail('');
    setPhone('');
    setAddress('');
    setCity('');
    setCountryId('');
    setStateId('');
    setTimezone('Asia/Kolkata');
    setLocale('en-IN');
    setCurrency('INR');
    setPlanCode('');
    setAdminEmail('');
    setAdminFirstName('');
    setAdminLastName('');
    setAdminPassword('');
    setSendWelcomeEmail(true);
  };

  const openProvisionModal = (tenant: Tenant) => {
    setSelectedTenant(tenant);
    setAdminEmail(tenant.email || '');
    setAdminFirstName('');
    setAdminLastName('Admin');
    setAdminPassword('');
    setSendWelcomeEmail(true);
    setIsProvisionOpen(true);
  };

  const handleProvisionAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTenant) return;
    try {
      setSubmitting(true);
      const res = await api.post(`/platform/tenants/${selectedTenant.id}/provision-admin`, {
        adminEmail: adminEmail || selectedTenant.email,
        adminFirstName: adminFirstName || undefined,
        adminLastName: adminLastName || undefined,
        adminPassword: adminPassword || undefined,
        sendWelcomeEmail,
      });
      toast.success('Admin user provisioned for tenant');
      setIsProvisionOpen(false);
      if (res.data?.credentials) {
        setCredentials({
          ...res.data.credentials,
          companyName: selectedTenant.name,
        });
      }
      setSelectedTenant(null);
      resetOnboardForm();
      fetchTenants();
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to provision admin');
    } finally {
      setSubmitting(false);
    }
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied to clipboard');
    } catch {
      toast.error('Could not copy');
    }
  };

  const handleSuspend = async (id: string) => {
    if (!confirm('Are you sure you want to suspend this tenant?')) return;
    try {
      await api.put(`/platform/tenants/${id}/suspend`);
      toast.success('Tenant suspended successfully');
      fetchTenants();
    } catch (error) {
      toast.error('Failed to suspend tenant');
    }
  };

  const handleActivate = async (id: string) => {
    try {
      await api.put(`/platform/tenants/${id}/activate`);
      toast.success('Tenant activated successfully');
      fetchTenants();
    } catch (error) {
      toast.error('Failed to activate tenant');
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('WARNING: Deleting a tenant will remove all related company data permanently. Are you sure?')) return;
    try {
      await api.delete(`/platform/tenants/${id}`);
      toast.success('Tenant deleted successfully');
      fetchTenants();
    } catch (error) {
      toast.error('Failed to delete tenant');
    }
  };

  const openSubModal = (tenant: Tenant) => {
    setSelectedTenant(tenant);
    setSubPlanId(tenant.tenantSubscription?.plan?.id || '');
    setSubStatus(tenant.tenantSubscription?.status || 'active');
    setSubAutoRenew(tenant.tenantSubscription?.autoRenew ?? true);
    setSubNotes(tenant.tenantSubscription?.notes || '');
    setIsSubOpen(true);
  };

  const openEditModal = (tenant: Tenant) => {
    setSelectedTenant(tenant);
    setName(tenant.name || '');
    setLegalName(tenant.legalName || '');
    setEmail(tenant.email || '');
    setPhone(tenant.phone || '');
    setAddress(tenant.address || '');
    setCity(tenant.city || '');
    setCountryId(tenant.countryId || '');
    setStateId(tenant.stateId || '');
    setTimezone(tenant.timezone || 'Asia/Kolkata');
    setLocale(tenant.locale || 'en-IN');
    setCurrency(tenant.currency || 'INR');
    setIsEditOpen(true);
  };

  const handleEditUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTenant) return;
    try {
      await api.put(`/platform/tenants/${selectedTenant.id}`, {
        name,
        legalName,
        email,
        phone,
        address,
        city,
        countryId,
        stateId: stateId || null,
        timezone,
        locale,
        currency,
      });
      toast.success('Tenant details updated successfully!');
      setIsEditOpen(false);
      setSelectedTenant(null);
      resetOnboardForm();
      fetchTenants();
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to update tenant details');
    }
  };

  const handleSubUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTenant) return;
    try {
      await api.put(`/platform/tenants/${selectedTenant.id}/subscription`, {
        planId: subPlanId,
        status: subStatus,
        autoRenew: subAutoRenew,
        notes: subNotes,
      });
      toast.success('Tenant subscription updated successfully');
      setIsSubOpen(false);
      fetchTenants();
    } catch (error: any) {
      const data = error.response?.data;
      toast.error([data?.error, data?.details].filter(Boolean).join(' — ') || 'Failed to update subscription');
    }
  };

  if (!hasAccess) {
    return <AccessDenied />;
  }

  return (
    <div className="space-y-5 pb-12 animate-fade-in">
      <PageHeader
        title="Tenant management"
        subtitle="Monitor, onboard, and edit company subscription profiles"
        icon={Building2}
        actions={
          <button
            type="button"
            onClick={() => setIsOnboardOpen(true)}
            className="btn-primary gap-1.5 whitespace-nowrap"
          >
            <Plus size={14} aria-hidden="true" /> Onboard company
          </button>
        }
      />

      {/* Filter and Search */}
      <div className="ent-card p-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <form onSubmit={handleSearchSubmit} className="relative flex-1 max-w-md w-full">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" size={15} aria-hidden="true" />
          <input
            type="text"
            placeholder="Search company by name or email…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="ent-input pl-9 h-9"
          />
        </form>

        <div className="flex flex-wrap gap-3 items-center w-full md:w-auto">
          <div className="w-full sm:w-44">
            <CustomSelect
              searchable={false}
              ariaLabel="Filter by tenant status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { label: 'All statuses', value: '' },
                { label: 'Active only', value: 'active' },
                { label: 'Suspended only', value: 'suspended' },
              ]}
            />
          </div>
          <div className="w-full sm:w-52">
            <CustomSelect
              ariaLabel="Filter by subscription plan"
              value={planFilter}
              onChange={setPlanFilter}
              options={[
                { label: 'All plans', value: '' },
                ...plans.map((p) => ({ label: p.name, value: p.id })),
              ]}
            />
          </div>
        </div>
      </div>

      {/* Tenants Table */}
      {loading ? (
        <div className="ent-card flex justify-center p-12">
          <LoadingSpinner />
        </div>
      ) : tenants.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="No tenants found"
          description={search || statusFilter || planFilter ? 'Try adjusting your search or filter selections.' : 'Onboard your first tenant company to get started.'}
          action={!search && !statusFilter && !planFilter ? (
            <button
              type="button"
              onClick={() => setIsOnboardOpen(true)}
              className="btn-primary gap-1.5 whitespace-nowrap"
            >
              <Plus size={14} aria-hidden="true" /> Onboard company
            </button>
          ) : undefined}
        />
      ) : (
        <div className="ent-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="ent-table">
              <thead>
                <tr>
                  <th className="text-left">Company</th>
                  <th className="text-left">Contact details</th>
                  <th className="text-left">Plan &amp; subscription</th>
                  <th className="text-left">Usage</th>
                  <th className="text-left">Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {tenants.map((tenant) => (
                  <tr key={tenant.id}>
                    <td>
                      <div className="font-semibold text-[#0f172a] text-[13px]">{tenant.name}</div>
                      <div className="text-[11px] text-[#64748b] font-mono mt-0.5">{tenant.id}</div>
                      {tenant.countryData && (
                        <div className="text-[11.5px] font-medium text-[#1d4ed8] mt-1">
                          {tenant.countryData.name} {tenant.stateData ? `— ${tenant.stateData.name}` : ''}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="text-[#334155] text-[13px]">{tenant.email}</div>
                      {tenant.phone && <div className="text-[11.5px] text-[#64748b] font-mono mt-0.5">{tenant.phone}</div>}
                    </td>
                    <td>
                      {tenant.tenantSubscription ? (
                        <div>
                          <div className="font-medium text-[13px] text-[#0f172a]">
                            {tenant.tenantSubscription.plan.name}
                          </div>
                          <div className="flex flex-wrap gap-1.5 items-center mt-1">
                            <span className={`ent-badge capitalize ${
                              tenant.tenantSubscription.status === 'active'
                                ? 'ent-badge-success'
                                : tenant.tenantSubscription.status === 'trial'
                                  ? 'ent-badge-info'
                                  : 'ent-badge-warning'
                            }`}>
                              {tenant.tenantSubscription.status}
                            </span>
                            {tenant.tenantSubscription.currentPeriodEnd && (
                              <span className="text-[11px] text-[#64748b]">
                                Ends {formatDate(tenant.tenantSubscription.currentPeriodEnd)}
                              </span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="ent-badge ent-badge-neutral">No active plan</span>
                      )}
                    </td>
                    <td>
                      <div className="flex gap-1.5 flex-wrap">
                        <span className={`ent-badge tabular-nums ${
                          (tenant._count?.users || 0) === 0
                            ? 'ent-badge-warning'
                            : 'ent-badge-neutral'
                        }`}>
                          {tenant._count.users} users
                          {(tenant._count?.users || 0) === 0 ? ' · orphan' : ''}
                        </span>
                        <span className="ent-badge ent-badge-neutral tabular-nums">
                          {tenant._count.employees} employees
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className={`ent-badge ${
                        tenant.isActive ? 'ent-badge-success' : 'ent-badge-danger'
                      }`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${tenant.isActive ? 'bg-[#16a34a]' : 'bg-[#e11d48]'}`} aria-hidden="true" />
                        {tenant.isActive ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="text-right">
                      <div className="flex justify-end gap-1">
                        {(tenant._count?.users || 0) === 0 && (
                          <button
                            type="button"
                            onClick={() => openProvisionModal(tenant)}
                            title="Provision admin user"
                            aria-label={`Provision admin for ${tenant.name}`}
                            className="w-8 h-8 rounded-lg text-[#c2410c] hover:bg-[#fff2e5] inline-flex items-center justify-center transition-colors"
                          >
                            <UserPlus size={14} aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(tenant)}
                          title="Edit tenant details"
                          aria-label={`Edit ${tenant.name}`}
                          className="w-8 h-8 rounded-lg text-[#64748b] hover:text-[#1d4ed8] hover:bg-[#e8f2ff]/60 inline-flex items-center justify-center transition-colors"
                        >
                          <Edit2 size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openSubModal(tenant)}
                          title="Edit subscription plan"
                          aria-label={`Manage subscription for ${tenant.name}`}
                          className="w-8 h-8 rounded-lg text-[#64748b] hover:text-[#6d28d9] hover:bg-[#f1ebff]/70 inline-flex items-center justify-center transition-colors"
                        >
                          <Activity size={14} aria-hidden="true" />
                        </button>
                        {tenant.isActive ? (
                          <button
                            type="button"
                            onClick={() => handleSuspend(tenant.id)}
                            title="Suspend tenant"
                            aria-label={`Suspend ${tenant.name}`}
                            className="w-8 h-8 rounded-lg text-[#64748b] hover:text-[#c2410c] hover:bg-[#fff2e5]/70 inline-flex items-center justify-center transition-colors"
                          >
                            <Ban size={14} aria-hidden="true" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleActivate(tenant.id)}
                            title="Activate tenant"
                            aria-label={`Activate ${tenant.name}`}
                            className="w-8 h-8 rounded-lg text-[#64748b] hover:text-[#15803d] hover:bg-[#e6f7ee]/70 inline-flex items-center justify-center transition-colors"
                          >
                            <Check size={14} aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDelete(tenant.id)}
                          title="Delete company data"
                          aria-label={`Delete ${tenant.name}`}
                          className="w-8 h-8 rounded-lg text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] inline-flex items-center justify-center transition-colors"
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <Pagination
              page={page}
              pageSize={10}
              total={total}
              onPageChange={setPage}
            />
          )}
        </div>
      )}

      {/* Onboard Modal */}
      {isOnboardOpen && (
        <Dialog
          isOpen={true}
          onClose={() => setIsOnboardOpen(false)}
          title="Onboard new tenant company"
          subtitle="Create company workspace, subscription, and initial admin user"
          icon={<Building2 size={16} />}
          maxWidth="lg"
        >
          <form onSubmit={handleOnboard} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">Company name</label>
                <input type="text" className="ent-input" value={name} onChange={(e) => setName(e.target.value)} required placeholder="e.g. Acme Corporation" />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Legal name</label>
                <input type="text" className="ent-input" value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="e.g. Acme Corp Private Ltd" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">Corporate email</label>
                <input type="email" className="ent-input" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="admin@acme.com" />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Phone contact</label>
                <input type="text" className="ent-input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 9988776655" />
              </div>
            </div>

            <div className="ent-form-group">
              <label className="ent-label">Headquarters address</label>
              <textarea className="ent-textarea min-h-[60px]" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Suite 404, Tech Park" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="ent-form-group">
                <CustomSelect
                  label="Country"
                  value={countryId}
                  onChange={setCountryId}
                  options={[
                    { label: 'Select country', value: '' },
                    ...countries.map((c) => ({ label: `${c.name} (${c.code})`, value: c.id })),
                  ]}
                />
              </div>
              <div className="ent-form-group">
                <CustomSelect
                  label="State / province"
                  value={stateId}
                  onChange={setStateId}
                  options={[
                    { label: 'Select state', value: '' },
                    ...states.map((s) => ({ label: s.name, value: s.id })),
                  ]}
                  disabled={!countryId}
                />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">City</label>
                <input type="text" className="ent-input" value={city} onChange={(e) => setCity(e.target.value)} placeholder="Mumbai" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="ent-form-group">
                <CustomSelect
                  label="Locale"
                  value={locale}
                  onChange={setLocale}
                  options={locales.map((l) => ({ label: l.label, value: l.code }))}
                />
              </div>
              <div className="ent-form-group">
                <CustomSelect
                  label="Currency"
                  value={currency}
                  onChange={setCurrency}
                  options={currencies.map((c) => ({ label: `${c.code} (${c.symbol})`, value: c.code }))}
                />
              </div>
              <div className="ent-form-group">
                <CustomSelect
                  label="Default timezone"
                  value={timezone}
                  onChange={setTimezone}
                  options={timezones.map((tz) => ({ label: tz, value: tz }))}
                />
              </div>
            </div>

            <div className="ent-form-group">
              <CustomSelect
                label="Initial plan assignment"
                value={planCode}
                onChange={setPlanCode}
                options={[
                  { label: 'Starter — Free trial (default)', value: '' },
                  ...plans.map((p) => ({ label: `${p.name} ($${p.price}) · ${p.code}`, value: p.code })),
                ]}
              />
            </div>

            <div className="border-t border-slate-900/[0.06] pt-4 space-y-4">
              <h4 className="text-[12.5px] font-semibold text-[#0f172a] flex items-center gap-2">
                <KeyRound size={13} aria-hidden="true" /> Tenant admin login
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="ent-form-group">
                  <label className="ent-label">Admin email</label>
                  <input
                    type="email"
                    className="ent-input"
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder="Defaults to corporate email"
                  />
                </div>
                <div className="ent-form-group">
                  <label className="ent-label">Temp password (optional)</label>
                  <input
                    type="text"
                    className="ent-input"
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Auto-generated if blank"
                    minLength={6}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="ent-form-group">
                  <label className="ent-label">Admin first name</label>
                  <input type="text" className="ent-input" value={adminFirstName} onChange={(e) => setAdminFirstName(e.target.value)} placeholder="Optional" />
                </div>
                <div className="ent-form-group">
                  <label className="ent-label">Admin last name</label>
                  <input type="text" className="ent-input" value={adminLastName} onChange={(e) => setAdminLastName(e.target.value)} placeholder="Optional" />
                </div>
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  id="sendWelcomeEmail"
                  checked={sendWelcomeEmail}
                  onChange={(e) => setSendWelcomeEmail(e.target.checked)}
                  className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20 h-4 w-4"
                />
                <span className="text-[12.5px] font-medium text-[#334155]">
                  Send welcome email with credentials
                </span>
              </label>
            </div>

            <div className="pt-4 border-t border-slate-900/[0.06] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsOnboardOpen(false)}
                className="btn-secondary whitespace-nowrap"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary whitespace-nowrap" disabled={submitting}>
                {submitting ? 'Onboarding…' : 'Onboard & launch tenant'}
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {/* Edit Profile Modal */}
      {isEditOpen && selectedTenant && (
        <Dialog
          isOpen={true}
          onClose={() => { setIsEditOpen(false); resetOnboardForm(); }}
          title="Edit tenant company profile"
          subtitle={selectedTenant.name}
          icon={<Building2 size={16} />}
          maxWidth="lg"
        >
          <form onSubmit={handleEditUpdate} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">Company name</label>
                <input type="text" className="ent-input" value={name} onChange={(e) => setName(e.target.value)} required placeholder="e.g. Acme Corporation" />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Legal name</label>
                <input type="text" className="ent-input" value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="e.g. Acme Corp Private Ltd" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">Corporate email</label>
                <input type="email" className="ent-input" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="admin@acme.com" />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Phone contact</label>
                <input type="text" className="ent-input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 9988776655" />
              </div>
            </div>

            <div className="ent-form-group">
              <label className="ent-label">Headquarters address</label>
              <textarea className="ent-textarea min-h-[60px]" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Suite 404, Tech Park" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="ent-form-group">
                <CustomSelect
                  label="Country"
                  value={countryId}
                  onChange={setCountryId}
                  options={[
                    { label: 'Select country', value: '' },
                    ...countries.map((c) => ({ label: `${c.name} (${c.code})`, value: c.id })),
                  ]}
                />
              </div>
              <div className="ent-form-group">
                <CustomSelect
                  label="State / province"
                  value={stateId}
                  onChange={setStateId}
                  options={[
                    { label: 'Select state', value: '' },
                    ...states.map((s) => ({ label: s.name, value: s.id })),
                  ]}
                  disabled={!countryId}
                />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">City</label>
                <input type="text" className="ent-input" value={city} onChange={(e) => setCity(e.target.value)} placeholder="Mumbai" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="ent-form-group">
                <CustomSelect
                  label="Locale"
                  value={locale}
                  onChange={setLocale}
                  options={locales.map((l) => ({ label: l.label, value: l.code }))}
                />
              </div>
              <div className="ent-form-group">
                <CustomSelect
                  label="Currency"
                  value={currency}
                  onChange={setCurrency}
                  options={currencies.map((c) => ({ label: `${c.code} (${c.symbol})`, value: c.code }))}
                />
              </div>
              <div className="ent-form-group">
                <CustomSelect
                  label="Default timezone"
                  value={timezone}
                  onChange={setTimezone}
                  options={timezones.map((tz) => ({ label: tz, value: tz }))}
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-900/[0.06] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { setIsEditOpen(false); resetOnboardForm(); }}
                className="btn-secondary whitespace-nowrap"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary whitespace-nowrap">
                Save profile settings
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {/* Subscription Update Modal */}
      {isSubOpen && selectedTenant && (
        <Dialog
          isOpen={true}
          onClose={() => setIsSubOpen(false)}
          title={`Subscription: ${selectedTenant.name}`}
          subtitle="Update assigned plan, status, and billing preferences"
          icon={<Activity size={16} />}
          maxWidth="md"
        >
          <form onSubmit={handleSubUpdate} className="space-y-4">
            <div className="ent-form-group">
              <CustomSelect
                label="Assigned service plan"
                value={subPlanId}
                onChange={setSubPlanId}
                options={[
                  { label: 'Select plan', value: '' },
                  ...plans.map((p) => ({ label: `${p.name} ($${p.price}/${p.interval})`, value: p.id })),
                ]}
              />
            </div>

            <div className="ent-form-group">
              <CustomSelect
                label="Subscription status"
                searchable={false}
                value={subStatus}
                onChange={setSubStatus}
                options={[
                  { label: 'Active', value: 'active' },
                  { label: 'Trial', value: 'trial' },
                  { label: 'Paused', value: 'paused' },
                  { label: 'Cancelled', value: 'cancelled' },
                  { label: 'Expired', value: 'expired' },
                ]}
              />
            </div>

            <label className="flex items-center gap-2 pt-1 cursor-pointer">
              <input
                type="checkbox"
                id="autoRenew"
                checked={subAutoRenew}
                onChange={(e) => setSubAutoRenew(e.target.checked)}
                className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20 h-4 w-4"
              />
              <span className="text-[12.5px] font-medium text-[#334155]">
                Enable auto-renew billing
              </span>
            </label>

            <div className="ent-form-group">
              <label className="ent-label">Subscription admin notes</label>
              <textarea
                className="ent-textarea min-h-[80px]"
                value={subNotes}
                onChange={(e) => setSubNotes(e.target.value)}
                placeholder="e.g. Manually extended trial period by 2 weeks."
              />
            </div>

            <div className="pt-4 border-t border-slate-900/[0.06] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsSubOpen(false)}
                className="btn-secondary whitespace-nowrap"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary whitespace-nowrap">
                Save subscription settings
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {/* Provision Admin Modal (orphans) */}
      {isProvisionOpen && selectedTenant && (
        <Dialog
          isOpen={true}
          onClose={() => { setIsProvisionOpen(false); resetOnboardForm(); }}
          title={`Provision admin: ${selectedTenant.name}`}
          subtitle="Create an initial administrator user for this workspace"
          icon={<UserPlus size={16} />}
          maxWidth="md"
        >
          <form onSubmit={handleProvisionAdmin} className="space-y-4">
            <p className="text-[12px] text-[#64748b]">
              This company has no login users. Create an Admin account so the client can sign in.
            </p>
            <div className="ent-form-group">
              <label className="ent-label">Admin email</label>
              <input type="email" className="ent-input" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} required />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">First name</label>
                <input type="text" className="ent-input" value={adminFirstName} onChange={(e) => setAdminFirstName(e.target.value)} />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Last name</label>
                <input type="text" className="ent-input" value={adminLastName} onChange={(e) => setAdminLastName(e.target.value)} />
              </div>
            </div>
            <div className="ent-form-group">
              <label className="ent-label">Temp password (optional)</label>
              <input type="text" className="ent-input" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} placeholder="Auto-generated if blank" minLength={6} />
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                id="provisionWelcomeEmail"
                checked={sendWelcomeEmail}
                onChange={(e) => setSendWelcomeEmail(e.target.checked)}
                className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20 h-4 w-4"
              />
              <span className="text-[12.5px] font-medium text-[#334155]">
                Send welcome email
              </span>
            </label>
            <div className="pt-4 border-t border-slate-900/[0.06] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { setIsProvisionOpen(false); resetOnboardForm(); }}
                className="btn-secondary whitespace-nowrap"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary whitespace-nowrap" disabled={submitting}>
                {submitting ? 'Creating…' : 'Create admin user'}
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {/* Credentials reveal */}
      {credentials && (
        <Dialog
          isOpen={true}
          onClose={() => setCredentials(null)}
          title="Admin credentials ready"
          subtitle={credentials.companyName}
          icon={<KeyRound size={16} />}
          maxWidth="md"
        >
          <div className="space-y-4">
            <div className="bg-white/75 border border-slate-900/[0.08] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[11px] font-medium text-[#64748b] block">Login email</span>
                  <span className="text-[13.5px] font-semibold text-[#0f172a] break-all">{credentials.email}</span>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(credentials.email)}
                  aria-label="Copy login email"
                  className="w-8 h-8 rounded-lg text-[#64748b] hover:text-[#0f172a] hover:bg-white inline-flex items-center justify-center shrink-0 transition-colors"
                >
                  <Copy size={14} aria-hidden="true" />
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[11px] font-medium text-[#64748b] block">Temporary password</span>
                  <span className="text-[13.5px] font-mono font-semibold text-[#0f172a]">{credentials.temporaryPassword}</span>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(credentials.temporaryPassword)}
                  aria-label="Copy temporary password"
                  className="w-8 h-8 rounded-lg text-[#64748b] hover:text-[#0f172a] hover:bg-white inline-flex items-center justify-center shrink-0 transition-colors"
                >
                  <Copy size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
            <p className="text-[12px] text-[#9a3412] bg-[#fff2e5]/75 border border-[#fed7aa]/60 rounded-lg px-3.5 py-2.5 leading-relaxed">
              {credentials.passwordWasGenerated !== false
                ? 'Copy these credentials now — the temporary password is shown only once.'
                : 'Share these login details with the client admin securely.'}
              {credentials.welcomeEmailSent ? ' A welcome email was also sent.' : ' Welcome email was not sent.'}
            </p>
            <div className="pt-2 flex justify-end">
              <button type="button" onClick={() => setCredentials(null)} className="btn-primary whitespace-nowrap">
                Done
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
