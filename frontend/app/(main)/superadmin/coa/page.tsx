'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { EmptyState } from '@/components/ui/EmptyState';
import { Plus, Trash2, FolderMinus, CheckCircle2, ChevronRight, BookOpen, AlertTriangle } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import AccessDenied from '@/components/AccessDenied';
import { useSuperAdminAccess } from '@/hooks/useSuperAdminAccess';

interface Country {
  id: string;
  name: string;
  code: string;
}

interface CoaTemplate {
  id: string;
  countryId: string;
  name: string;
  version: string;
  isActive: boolean;
  country: {
    name: string;
    code: string;
  };
  entries?: CoaTemplateEntry[];
}

interface CoaTemplateEntry {
  id: string;
  templateId: string;
  code: string;
  name: string;
  type: string;
  parentCode: string | null;
  description: string | null;
}

interface Tenant {
  id: string;
  name: string;
}

const ACCOUNT_TYPE_BADGES: Record<string, string> = {
  asset: 'ent-badge-success',
  liability: 'ent-badge-warning',
  equity: 'ent-badge-info',
  income: 'ent-badge-lavender',
  expense: 'ent-badge-danger',
};

export default function CoaPage() {
  const hasAccess = useSuperAdminAccess();
  const [templates, setTemplates] = useState<CoaTemplate[]>([]);
  const [countries, setCountries] = useState<Country[]>([]);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<CoaTemplate | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);

  // Modals state
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
  const [isEntryModalOpen, setIsEntryModalOpen] = useState(false);
  const [isApplyModalOpen, setIsApplyModalOpen] = useState(false);

  // Create Template form state
  const [countryId, setCountryId] = useState('');
  const [templateName, setTemplateName] = useState('');
  const [version, setVersion] = useState('1.0');

  // Add Entry form state
  const [entryCode, setEntryCode] = useState('');
  const [entryName, setEntryName] = useState('');
  const [entryType, setEntryType] = useState('asset');
  const [parentCode, setParentCode] = useState('');
  const [entryDescription, setEntryDescription] = useState('');

  // Apply template form state
  const [targetCompanyId, setTargetCompanyId] = useState('');
  const [applyTemplateId, setApplyTemplateId] = useState('');

  const toast = useToast();

  const fetchCountries = async () => {
    try {
      const res = await api.get('/platform/countries');
      setCountries(res.data || []);
    } catch (error) {
      console.error('Failed to load countries:', error);
    }
  };

  const fetchTenants = async () => {
    try {
      const res = await api.get('/platform/tenants', { params: { limit: 100 } });
      setTenants(res.data.tenants || []);
    } catch (error) {
      console.error('Failed to load tenants:', error);
    }
  };

  const fetchTemplates = async () => {
    try {
      setLoading(true);
      const res = await api.get('/platform/coa/templates');
      setTemplates(res.data || []);
      if (res.data && res.data.length > 0 && !selectedTemplate) {
        fetchTemplateDetails(res.data[0].id);
      }
    } catch (error) {
      toast.error('Failed to load Chart of Accounts templates');
    } finally {
      setLoading(false);
    }
  };

  const fetchTemplateDetails = async (id: string) => {
    try {
      setDetailsLoading(true);
      const res = await api.get(`/platform/coa/templates/${id}`);
      setSelectedTemplate(res.data);
    } catch (error) {
      toast.error('Failed to load template account entries');
    } finally {
      setDetailsLoading(false);
    }
  };

  useEffect(() => {
    if (!hasAccess) return;
    fetchCountries();
    fetchTenants();
    fetchTemplates();
  }, [hasAccess]);

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.post('/platform/coa/templates', {
        countryId,
        name: templateName,
        version,
      });
      toast.success('COA template created successfully');
      setIsTemplateModalOpen(false);
      setTemplateName('');
      setCountryId('');
      setVersion('1.0');
      fetchTemplates();
      if (res.data) fetchTemplateDetails(res.data.id);
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to create template');
    }
  };

  const handleAddEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTemplate) return;
    try {
      await api.post(`/platform/coa/templates/${selectedTemplate.id}/entries`, {
        code: entryCode,
        name: entryName,
        type: entryType,
        parentCode: parentCode || null,
        description: entryDescription || null,
      });
      toast.success('Account entry added to template');
      setIsEntryModalOpen(false);
      setEntryCode('');
      setEntryName('');
      setEntryType('asset');
      setParentCode('');
      setEntryDescription('');
      fetchTemplateDetails(selectedTemplate.id);
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to add entry');
    }
  };

  const handleDeleteEntry = async (entryId: string) => {
    if (!selectedTemplate) return;
    if (!confirm('Are you sure you want to delete this account entry from the template?')) return;
    try {
      await api.delete(`/platform/coa/entries/${entryId}`);
      toast.success('Account entry deleted');
      fetchTemplateDetails(selectedTemplate.id);
    } catch (error) {
      toast.error('Failed to delete entry');
    }
  };

  const handleDeactivateTemplate = async (id: string) => {
    if (!confirm('Are you sure you want to deactivate this template?')) return;
    try {
      await api.delete(`/platform/coa/templates/${id}`);
      toast.success('COA template deactivated');
      setSelectedTemplate(null);
      fetchTemplates();
    } catch (error) {
      toast.error('Failed to deactivate template');
    }
  };

  const handleApplyTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post(`/platform/coa/apply/${targetCompanyId}`, {
        templateId: applyTemplateId,
      });
      toast.success('COA template applied to tenant ledger accounts successfully!');
      setIsApplyModalOpen(false);
      setTargetCompanyId('');
      setApplyTemplateId('');
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to apply template to tenant');
    }
  };

  const getSortedEntries = () => {
    if (!selectedTemplate?.entries) return [];
    return [...selectedTemplate.entries].sort((a, b) => a.code.localeCompare(b.code));
  };

  if (!hasAccess) {
    return <AccessDenied />;
  }

  return (
    <div className="space-y-5 pb-12 animate-fade-in">
      <PageHeader
        title="COA templates"
        subtitle="Country Chart of Accounts templates for tenant ledgers — separate from Applizor platform SaaS books"
        icon={BookOpen}
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                if (selectedTemplate) setApplyTemplateId(selectedTemplate.id);
                setIsApplyModalOpen(true);
              }}
              className="btn-secondary gap-1.5 whitespace-nowrap"
            >
              <CheckCircle2 size={14} aria-hidden="true" /> Apply to company
            </button>
            <button
              type="button"
              onClick={() => setIsTemplateModalOpen(true)}
              className="btn-primary gap-1.5 whitespace-nowrap"
            >
              <Plus size={14} aria-hidden="true" /> Create template
            </button>
          </>
        }
      />

      <div className="ent-card px-4 py-3 text-[12.5px] text-[#475569] flex items-center justify-between gap-3">
        <span>
          Platform subscription revenue is tracked under{' '}
          <Link href="/superadmin/accounting" className="underline font-medium text-[#0f172a]">
            Platform accounting
          </Link>
          .
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
        {/* Left Column: Templates List */}
        <div className="lg:col-span-1">
          <div className="ent-card overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-900/[0.06] flex items-center justify-between">
              <span className="text-[13px] font-semibold text-[#0f172a]">Templates</span>
              <span className="ent-badge ent-badge-neutral tabular-nums">{templates.length}</span>
            </div>
            {loading ? (
              <div className="p-6 flex justify-center"><LoadingSpinner /></div>
            ) : (
              <div className="divide-y divide-slate-900/[0.05]">
                {templates.map((tpl) => {
                  const isSelected = selectedTemplate?.id === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => fetchTemplateDetails(tpl.id)}
                      className={`w-full text-left p-3.5 flex items-center justify-between gap-2 transition-colors hover:bg-white/70 ${
                        isSelected ? 'bg-[#eef2f6]/90 border-l-2 border-l-[#111827]' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <h4 className="text-[13px] font-semibold text-[#0f172a] leading-snug truncate">
                          {tpl.name}
                        </h4>
                        <div className="flex gap-1.5 items-center mt-1">
                          <span className="text-[11px] font-mono text-[#64748b]">
                            v{tpl.version}
                          </span>
                          <span className="ent-badge ent-badge-neutral">
                            {tpl.country.code}
                          </span>
                        </div>
                      </div>
                      <ChevronRight size={14} className="text-[#94a3b8] shrink-0" aria-hidden="true" />
                    </button>
                  );
                })}

                {templates.length === 0 && (
                  <p className="text-[12px] text-[#64748b] text-center py-8 px-4">
                    No templates found
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Template details / accounts list */}
        <div className="lg:col-span-3">
          {selectedTemplate ? (
            <div className="ent-card overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-900/[0.06] flex flex-wrap justify-between items-center gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold text-[#0f172a]">
                    {selectedTemplate.name}{' '}
                    <span className="text-[12.5px] font-normal text-[#64748b]">(Version {selectedTemplate.version})</span>
                  </h2>
                  <p className="text-[12px] text-[#64748b] mt-0.5">
                    Standard Chart of Accounts for {selectedTemplate.country.name}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleDeactivateTemplate(selectedTemplate.id)}
                    className="ent-button-danger h-8 px-3 text-[12px] whitespace-nowrap"
                  >
                    Delete template
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEntryModalOpen(true)}
                    className="btn-primary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                  >
                    <Plus size={13} aria-hidden="true" /> Add account
                  </button>
                </div>
              </div>

              {detailsLoading ? (
                <div className="flex justify-center p-12"><LoadingSpinner /></div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="ent-table">
                    <thead>
                      <tr>
                        <th className="text-left">Account code</th>
                        <th className="text-left">Account name</th>
                        <th className="text-left">Type</th>
                        <th className="text-left">Parent code</th>
                        <th className="text-left">Description</th>
                        <th className="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {getSortedEntries().map((entry) => (
                        <tr key={entry.id}>
                          <td className="font-mono font-medium text-[#0f172a]">{entry.code}</td>
                          <td className="font-medium text-[#0f172a]">{entry.name}</td>
                          <td>
                            <span className={`ent-badge capitalize ${ACCOUNT_TYPE_BADGES[entry.type] || 'ent-badge-neutral'}`}>
                              {entry.type}
                            </span>
                          </td>
                          <td className="font-mono text-[#64748b]">{entry.parentCode || '—'}</td>
                          <td className="text-[#64748b] truncate max-w-[220px]" title={entry.description || ''}>
                            {entry.description || '—'}
                          </td>
                          <td className="text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteEntry(entry.id)}
                              aria-label={`Delete account ${entry.name}`}
                              className="w-8 h-8 rounded-lg text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] inline-flex items-center justify-center transition-colors"
                            >
                              <Trash2 size={14} aria-hidden="true" />
                            </button>
                          </td>
                        </tr>
                      ))}

                      {(!selectedTemplate.entries || selectedTemplate.entries.length === 0) && (
                        <tr>
                          <td colSpan={6} className="text-center py-12 text-[#64748b] text-[12.5px]">
                            No accounts defined for this template
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <EmptyState
              icon={FolderMinus}
              title="No template selected"
              description="Select or create a Chart of Accounts template to manage account entries."
            />
          )}
        </div>
      </div>

      {/* Template Modal */}
      {isTemplateModalOpen && (
        <Dialog
          isOpen={true}
          onClose={() => setIsTemplateModalOpen(false)}
          title="New Chart of Accounts template"
          subtitle="Create a country-specific COA blueprint"
          icon={<BookOpen size={16} />}
          maxWidth="md"
        >
          <form onSubmit={handleCreateTemplate} className="space-y-4">
            <div className="ent-form-group">
              <CustomSelect
                label="Target country"
                value={countryId}
                onChange={setCountryId}
                options={[
                  { label: 'Select country', value: '' },
                  ...countries.map(c => ({ label: `${c.name} (${c.code})`, value: c.id })),
                ]}
              />
            </div>

            <div className="ent-form-group">
              <label className="ent-label">Template title</label>
              <input
                type="text"
                className="ent-input"
                value={templateName}
                onChange={e => setTemplateName(e.target.value)}
                required
                placeholder="e.g. India GAAP Schedule III"
              />
            </div>

            <div className="ent-form-group">
              <label className="ent-label">Template version</label>
              <input
                type="text"
                className="ent-input font-mono"
                value={version}
                onChange={e => setVersion(e.target.value)}
                required
                placeholder="1.0"
              />
            </div>

            <div className="pt-4 border-t border-slate-900/[0.06] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsTemplateModalOpen(false)}
                className="btn-secondary whitespace-nowrap"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary whitespace-nowrap">
                Create template
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {/* Entry Modal */}
      {isEntryModalOpen && selectedTemplate && (
        <Dialog
          isOpen={true}
          onClose={() => setIsEntryModalOpen(false)}
          title={`Add account: ${selectedTemplate.name}`}
          subtitle="Define a ledger account entry in this template"
          icon={<Plus size={16} />}
          maxWidth="md"
        >
          <form onSubmit={handleAddEntry} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">Account code</label>
                <input
                  type="text"
                  className="ent-input font-mono"
                  value={entryCode}
                  onChange={e => setEntryCode(e.target.value)}
                  required
                  placeholder="e.g. 1200"
                />
              </div>
              <div className="ent-form-group">
                <CustomSelect
                  label="Account type"
                  searchable={false}
                  value={entryType}
                  onChange={setEntryType}
                  options={[
                    { label: 'Asset', value: 'asset' },
                    { label: 'Liability', value: 'liability' },
                    { label: 'Equity', value: 'equity' },
                    { label: 'Revenue / Income', value: 'income' },
                    { label: 'Operating Expense', value: 'expense' },
                  ]}
                />
              </div>
            </div>

            <div className="ent-form-group">
              <label className="ent-label">Account name</label>
              <input
                type="text"
                className="ent-input"
                value={entryName}
                onChange={e => setEntryName(e.target.value)}
                required
                placeholder="e.g. Accounts Receivable"
              />
            </div>

            <div className="ent-form-group">
              <label className="ent-label">Parent account code (optional)</label>
              <input
                type="text"
                className="ent-input font-mono"
                value={parentCode}
                onChange={e => setParentCode(e.target.value)}
                placeholder="e.g. 1000"
              />
            </div>

            <div className="ent-form-group">
              <label className="ent-label">Account description</label>
              <textarea
                className="ent-textarea min-h-[60px]"
                value={entryDescription}
                onChange={e => setEntryDescription(e.target.value)}
                placeholder="Used to track money owed by customers."
              />
            </div>

            <div className="pt-4 border-t border-slate-900/[0.06] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsEntryModalOpen(false)}
                className="btn-secondary whitespace-nowrap"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary whitespace-nowrap">
                Add account to template
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {/* Apply Template Modal */}
      {isApplyModalOpen && (
        <Dialog
          isOpen={true}
          onClose={() => setIsApplyModalOpen(false)}
          title="Apply COA to tenant"
          subtitle="Initialize ledger accounts for a tenant company"
          icon={<CheckCircle2 size={16} />}
          maxWidth="md"
        >
          <form onSubmit={handleApplyTemplate} className="space-y-4">
            <div className="bg-[#fff2e5]/80 border border-[#fed7aa]/60 text-[#9a3412] p-3.5 rounded-lg text-[12px] leading-relaxed flex items-start gap-2.5">
              <AlertTriangle size={15} className="text-[#c2410c] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Applying a Chart of Accounts template constructs ledger accounts for the selected tenant company. Confirm the target company before proceeding.
              </span>
            </div>

            <div className="ent-form-group">
              <CustomSelect
                label="Select COA template"
                value={applyTemplateId}
                onChange={setApplyTemplateId}
                options={templates.map(t => ({ label: `${t.name} (v${t.version})`, value: t.id }))}
              />
            </div>

            <div className="ent-form-group">
              <CustomSelect
                label="Select target tenant company"
                value={targetCompanyId}
                onChange={setTargetCompanyId}
                options={[
                  { label: 'Select tenant', value: '' },
                  ...tenants.map(t => ({ label: t.name, value: t.id })),
                ]}
              />
            </div>

            <div className="pt-4 border-t border-slate-900/[0.06] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsApplyModalOpen(false)}
                className="btn-secondary whitespace-nowrap"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary whitespace-nowrap" disabled={!targetCompanyId || !applyTemplateId}>
                Initialize company accounts
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
