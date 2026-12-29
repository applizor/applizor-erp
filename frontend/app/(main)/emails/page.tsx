'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { Pagination } from '@/components/ui/Pagination';
import { Mail, Send, History, RefreshCw, AlertTriangle, CheckCircle, Clock, Search, Users, Plus, ShieldCheck, Scale } from 'lucide-react';

import dynamic from 'next/dynamic';
import { formatDateTime } from '@/lib/format';

// Heavy component — lazy-loaded client-side (bundle + first paint).
const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
  ssr: false,
  loading: () => <div className="h-48 w-full animate-pulse rounded-md bg-slate-100" />,
});

interface EmailLog {
  id: string;
  recipient: string;
  sender: string;
  subject: string;
  department: string;
  status: 'pending' | 'sent' | 'failed';
  errorMessage: string | null;
  sentAt: string;
  attempts: number;
}

interface Stats {
  totalSent: number;
  totalFailed: number;
  totalPending: number;
  total: number;
}

export default function EmailCenterPage() {
  const [activeTab, setActiveTab] = useState<'compose' | 'history'>('compose');
  const [logs, setLogs] = useState<EmailLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [stats, setStats] = useState<Stats>({ totalSent: 0, totalFailed: 0, totalPending: 0, total: 0 });
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  
  const toast = useToast();

  // Directory Data
  const [employees, setEmployees] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [searchEmployee, setSearchEmployee] = useState('');
  const [selectedDeptId, setSelectedDeptId] = useState('');

  // Form State
  const [department, setDepartment] = useState('info');
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [bcc, setBcc] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);

  const fetchLogs = async () => {
    try {
      setLoadingLogs(true);
      const res = await api.get('/settings/email/logs', {
        params: {
          page,
          limit: 10,
          status: statusFilter,
          department: deptFilter,
          search: searchTerm,
        }
      });
      setLogs(res.data?.logs || []);
      setStats(res.data?.stats || { totalSent: 0, totalFailed: 0, totalPending: 0, total: 0 });
      setTotalPages(res.data?.pagination?.totalPages || 1);
      setTotal(res.data?.pagination?.total || 0);
    } catch {
      toast.error('Failed to load email outbox logs');
    } finally {
      setLoadingLogs(false);
    }
  };

  const loadDirectory = async () => {
    try {
      const [empRes, deptRes] = await Promise.all([
        api.get('/employees'),
        api.get('/departments')
      ]);
      setEmployees(empRes.data || []);
      setDepartments(deptRes.data || []);
    } catch (error) {
      console.error('Failed to load directory:', error);
    }
  };

  useEffect(() => {
    loadDirectory();
  }, []);

  useEffect(() => {
    if (activeTab === 'history') {
      fetchLogs();
    }
  }, [activeTab, page, statusFilter, deptFilter]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    fetchLogs();
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body || body.trim() === '' || body === '<p><br></p>') {
      toast.error('Email body is required');
      return;
    }
    try {
      setSending(true);
      await api.post('/emails/send', {
        to,
        cc: cc ? cc : undefined,
        bcc: bcc ? bcc : undefined,
        subject,
        body,
        department,
        isHtml: true,
      });

      toast.success('Email dispatched and queued successfully');
      // Reset form
      setTo('');
      setCc('');
      setBcc('');
      setSubject('');
      setBody('');
      setActiveTab('history');
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to dispatch email');
    } finally {
      setSending(false);
    }
  };

  const handleRetry = async (logId: string) => {
    try {
      await api.post(`/settings/email/logs/${logId}/retry`);
      toast.success('Email queued for retry');
      fetchLogs();
    } catch {
      toast.error('Failed to retry email dispatch');
    }
  };

  // Recipient Helpers
  const toggleEmailInField = (email: string, field: 'to' | 'cc' | 'bcc') => {
    const currentVal = field === 'to' ? to : (field === 'cc' ? cc : bcc);
    const setVal = field === 'to' ? setTo : (field === 'cc' ? setCc : setBcc);

    let emails = currentVal.split(/[,;]/).map(s => s.trim()).filter(Boolean);
    if (emails.includes(email)) {
      emails = emails.filter(e => e !== email);
    } else {
      emails.push(email);
    }
    setVal(emails.join(', '));
  };

  const addDepartmentEmails = (deptId: string, field: 'to' | 'cc' | 'bcc') => {
    const currentVal = field === 'to' ? to : (field === 'cc' ? cc : bcc);
    const setVal = field === 'to' ? setTo : (field === 'cc' ? setCc : setBcc);

    let emails = currentVal.split(/[,;]/).map(s => s.trim()).filter(Boolean);
    
    const deptEmails = employees
      .filter(emp => emp.departmentId === deptId && emp.email)
      .map(emp => emp.email);

    if (deptEmails.length === 0) {
      toast.error('No employees found in this department');
      return;
    }

    const merged = Array.from(new Set([...emails, ...deptEmails]));
    setVal(merged.join(', '));
    toast.success(`Added ${deptEmails.length} department emails to ${field.toUpperCase()}`);
  };

  const addAllEmployees = (field: 'to' | 'cc' | 'bcc') => {
    const currentVal = field === 'to' ? to : (field === 'cc' ? cc : bcc);
    const setVal = field === 'to' ? setTo : (field === 'cc' ? setCc : setBcc);

    let emails = currentVal.split(/[,;]/).map(s => s.trim()).filter(Boolean);
    const allEmails = employees.map(emp => emp.email).filter(Boolean);

    if (allEmails.length === 0) {
      toast.error('No employee emails found');
      return;
    }

    const merged = Array.from(new Set([...emails, ...allEmails]));
    setVal(merged.join(', '));
    toast.success(`Added all ${allEmails.length} employees to ${field.toUpperCase()}`);
  };

  const clearField = (field: 'to' | 'cc' | 'bcc') => {
    const setVal = field === 'to' ? setTo : (field === 'cc' ? setCc : setBcc);
    setVal('');
  };

  const isEmailInField = (email: string, field: 'to' | 'cc' | 'bcc') => {
    const currentVal = field === 'to' ? to : (field === 'cc' ? cc : bcc);
    const emails = currentVal.split(/[,;]/).map(s => s.trim()).filter(Boolean);
    return emails.includes(email);
  };

  const filteredEmployees = employees.filter(emp => {
    const matchesSearch = 
      (emp.firstName || '').toLowerCase().includes(searchEmployee.toLowerCase()) ||
      (emp.lastName || '').toLowerCase().includes(searchEmployee.toLowerCase()) ||
      (emp.email || '').toLowerCase().includes(searchEmployee.toLowerCase());
    const matchesDept = !selectedDeptId || emp.departmentId === selectedDeptId;
    return matchesSearch && matchesDept;
  });

  return (
    <div className="pb-16">
      <div className="space-y-5">
        {/* Page Header + Segmented Navigation */}
        <div className="ent-page-header-container">
          <div className="flex items-center gap-3.5">
            <div className="ent-icon-box">
              <Mail size={18} aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="ent-page-title">Email center</h1>
                <span className="ent-badge ent-badge-success">Transactional</span>
              </div>
              <p className="ent-page-subtitle">
                Compose, route, and monitor outbound messages from integrated mailboxes.
              </p>
            </div>
          </div>
          <div className="ent-seg-tabs">
            <button
              type="button"
              onClick={() => setActiveTab('compose')}
              data-active={activeTab === 'compose' ? 'true' : 'false'}
              className="ent-seg-tab inline-flex items-center gap-1.5"
            >
              <Send size={13} /> Compose
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              data-active={activeTab === 'history' ? 'true' : 'false'}
              className="ent-seg-tab inline-flex items-center gap-1.5"
            >
              <History size={13} /> Outbox &amp; stats
            </button>
          </div>
        </div>

        {activeTab === 'compose' ? (
          /* COMPOSE EMAIL FORM */
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 ent-card p-6">
              <form onSubmit={handleSend} className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="ent-form-group col-span-2">
                    <label className="ent-label">From department</label>
                    <CustomSelect
                      options={[
                        { label: 'Accounts Department (accounts@)', value: 'accounts' },
                        { label: 'Billing Desk (billing@)', value: 'billing' },
                        { label: 'Business Connect (connect@)', value: 'connect' },
                        { label: 'DL - Direct Link (dl@)', value: 'dl' },
                        { label: 'Information Desk (info@)', value: 'info' },
                        { label: 'Careers Team (careers@)', value: 'careers' },
                        { label: 'Human Resources (hr@)', value: 'hr' },
                        { label: 'Sales Team (sales@)', value: 'sales' },
                        { label: 'Customer Support (support@)', value: 'support' },
                        { label: 'Marketing Team (marketing@)', value: 'marketing' },
                        { label: 'Project Management Office (projects@)', value: 'projects' },
                        { label: 'Legal Department (legal@)', value: 'legal' }
                      ]}
                      value={department}
                      onChange={setDepartment}
                    />
                  </div>

                  <div className="ent-form-group col-span-2">
                    <div className="flex justify-between items-center mb-1">
                      <label className="ent-label !mb-0">To (comma separated) *</label>
                      <button
                        type="button"
                        onClick={() => clearField('to')}
                        className="text-[11px] font-medium text-slate-400 hover:text-slate-700"
                      >
                        Clear field
                      </button>
                    </div>
                    <input
                      type="text"
                      required
                      placeholder="e.g. client@example.com, user@example.com"
                      className="ent-input"
                      value={to}
                      onChange={e => setTo(e.target.value)}
                    />
                  </div>

                  <div className="ent-form-group">
                    <div className="flex justify-between items-center mb-1">
                      <label className="ent-label !mb-0">Cc</label>
                      <button
                        type="button"
                        onClick={() => clearField('cc')}
                        className="text-[11px] font-medium text-slate-400 hover:text-slate-700"
                      >
                        Clear
                      </button>
                    </div>
                    <input
                      type="text"
                      placeholder="cc@example.com, another@example.com"
                      className="ent-input"
                      value={cc}
                      onChange={e => setCc(e.target.value)}
                    />
                  </div>
                  <div className="ent-form-group">
                    <div className="flex justify-between items-center mb-1">
                      <label className="ent-label !mb-0">Bcc</label>
                      <button
                        type="button"
                        onClick={() => clearField('bcc')}
                        className="text-[11px] font-medium text-slate-400 hover:text-slate-700"
                      >
                        Clear
                      </button>
                    </div>
                    <input
                      type="text"
                      placeholder="bcc@example.com, hidden@example.com"
                      className="ent-input"
                      value={bcc}
                      onChange={e => setBcc(e.target.value)}
                    />
                  </div>

                  <div className="ent-form-group col-span-2">
                    <label className="ent-label">Subject *</label>
                    <input
                      type="text"
                      required
                      placeholder="Enter subject"
                      className="ent-input"
                      value={subject}
                      onChange={e => setSubject(e.target.value)}
                    />
                  </div>

                  <div className="ent-form-group col-span-2">
                    <label className="ent-label">Message body</label>
                    <RichTextEditor
                      value={body}
                      onChange={setBody}
                      placeholder="Write your email here..."
                      className="min-h-[250px]"
                    />
                  </div>
                </div>

                <div className="pt-4 flex justify-end">
                  <button
                    type="submit"
                    disabled={sending}
                    className="btn-primary flex items-center gap-2 whitespace-nowrap"
                  >
                    {sending ? (
                      <>
                        <LoadingSpinner /> Sending...
                      </>
                    ) : (
                      <>
                        <Send size={14} /> Send message
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>

            {/* COMPOSE SIDEBAR NOTES & DIRECTORY */}
            <div className="space-y-5">
              {/* Recipient Directory panel */}
              <div className="ent-card p-5 flex flex-col max-h-[600px]">
                <h4 className="text-xs font-semibold text-slate-900 mb-3 flex items-center gap-2">
                  <Users size={14} className="text-slate-500" />
                  Recipient directory
                </h4>

                {/* Send to all buttons */}
                <div className="space-y-2 mb-3.5 bg-white/70 border border-slate-900/[0.08] p-3 rounded-xl">
                  <span className="text-[11px] font-medium text-slate-500 block">Quick add all</span>
                  <div className="flex gap-1.5 justify-between">
                    <button
                      type="button"
                      onClick={() => addAllEmployees('to')}
                      className="flex-1 py-1.5 px-2 bg-[#111827] text-white text-[11px] font-medium rounded-lg hover:bg-slate-800 transition-colors text-center"
                    >
                      + To all
                    </button>
                    <button
                      type="button"
                      onClick={() => addAllEmployees('cc')}
                      className="flex-1 py-1.5 px-2 bg-white text-slate-700 text-[11px] font-medium rounded-lg border border-slate-900/[0.08] hover:bg-slate-100 transition-colors text-center"
                    >
                      + Cc all
                    </button>
                    <button
                      type="button"
                      onClick={() => addAllEmployees('bcc')}
                      className="flex-1 py-1.5 px-2 bg-white text-slate-700 text-[11px] font-medium rounded-lg border border-slate-900/[0.08] hover:bg-slate-100 transition-colors text-center"
                    >
                      + Bcc all
                    </button>
                  </div>
                </div>

                {/* Department quick add */}
                <div className="space-y-2 mb-3.5 bg-white/70 border border-slate-900/[0.08] p-3 rounded-xl">
                  <span className="text-[11px] font-medium text-slate-500 block">By department</span>
                  <CustomSelect
                    options={[
                      { label: 'All departments', value: '' },
                      ...departments.map(d => ({ label: d.name, value: d.id }))
                    ]}
                    value={selectedDeptId}
                    onChange={setSelectedDeptId}
                    placeholder="Select department"
                    className="w-full"
                  />
                  {selectedDeptId && (
                    <div className="flex gap-1.5 justify-between pt-1">
                      <button
                        type="button"
                        onClick={() => addDepartmentEmails(selectedDeptId, 'to')}
                        className="flex-1 py-1 px-2 bg-[#111827] text-white text-[11px] font-medium rounded-lg hover:bg-slate-800 transition-colors text-center"
                      >
                        + To dept
                      </button>
                      <button
                        type="button"
                        onClick={() => addDepartmentEmails(selectedDeptId, 'cc')}
                        className="flex-1 py-1 px-2 bg-white text-slate-700 text-[11px] font-medium rounded-lg border border-slate-900/[0.08] hover:bg-slate-100 transition-colors text-center"
                      >
                        + Cc dept
                      </button>
                      <button
                        type="button"
                        onClick={() => addDepartmentEmails(selectedDeptId, 'bcc')}
                        className="flex-1 py-1 px-2 bg-white text-slate-700 text-[11px] font-medium rounded-lg border border-slate-900/[0.08] hover:bg-slate-100 transition-colors text-center"
                      >
                        + Bcc dept
                      </button>
                    </div>
                  )}
                </div>

                {/* Employee Directory List */}
                <div className="flex-1 overflow-hidden flex flex-col">
                  <span className="text-[11px] font-medium text-slate-500 block mb-1.5">Employees</span>
                  <div className="relative mb-2">
                    <Search size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Search employee..."
                      className="ent-input pl-8 py-1.5 text-xs w-full"
                      value={searchEmployee}
                      onChange={e => setSearchEmployee(e.target.value)}
                    />
                  </div>

                  <div className="flex-1 overflow-y-auto divide-y divide-slate-100 bg-white/80 border border-slate-200/70 rounded-xl max-h-[250px] scrollbar-thin">
                    {filteredEmployees.length === 0 ? (
                      <div className="py-8 text-center text-xs text-slate-400">
                        No employees found
                      </div>
                    ) : (
                      filteredEmployees.map(emp => {
                        const inTo = isEmailInField(emp.email, 'to');
                        const inCc = isEmailInField(emp.email, 'cc');
                        const inBcc = isEmailInField(emp.email, 'bcc');

                        return (
                          <div key={emp.id} className="p-2.5 flex items-center justify-between hover:bg-slate-50 transition-colors">
                            <div className="min-w-0 pr-2">
                              <div className="text-xs font-medium text-slate-900 truncate">
                                {emp.firstName} {emp.lastName}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">{emp.email}</div>
                              {emp.department && (
                                <span className="inline-block text-[10px] font-medium text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded mt-0.5">
                                  {emp.department.name}
                                </span>
                              )}
                            </div>
                            <div className="flex gap-1 flex-shrink-0">
                              <button
                                type="button"
                                onClick={() => toggleEmailInField(emp.email, 'to')}
                                className={`px-2 py-0.5 rounded-lg text-[11px] font-medium border transition-colors ${
                                  inTo
                                    ? 'bg-[#111827] border-[#111827] text-white'
                                    : 'bg-white border-slate-900/[0.08] text-slate-600 hover:bg-slate-100'
                                }`}
                              >
                                To
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleEmailInField(emp.email, 'cc')}
                                className={`px-2 py-0.5 rounded-lg text-[11px] font-medium border transition-colors ${
                                  inCc
                                    ? 'bg-[#1d4ed8] border-[#1d4ed8] text-white'
                                    : 'bg-white border-slate-900/[0.08] text-slate-600 hover:bg-slate-100'
                                }`}
                              >
                                Cc
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleEmailInField(emp.email, 'bcc')}
                                className={`px-2 py-0.5 rounded-lg text-[11px] font-medium border transition-colors ${
                                  inBcc
                                    ? 'bg-[#15803d] border-[#15803d] text-white'
                                    : 'bg-white border-slate-900/[0.08] text-slate-600 hover:bg-slate-100'
                                }`}
                              >
                                Bcc
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* OUTBOX LOGS & STATS */
          <div className="space-y-5">
            {/* Stats Dashboard */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <MicroBentoCard
                label="Total sent & queued"
                value={stats.total}
                sublabel="All outbox records"
                highlight
                visual="bars"
              />
              <MicroBentoCard
                label="Delivered"
                value={stats.totalSent}
                sublabel={`${stats.total > 0 ? Math.round((stats.totalSent / stats.total) * 100) : 0}% delivery rate`}
                badge={stats.totalSent > 0 ? 'Healthy' : undefined}
                badgeTone="success"
                visual="ring"
                progress={stats.total > 0 ? Math.round((stats.totalSent / stats.total) * 100) : 0}
              />
              <MicroBentoCard
                label="Failed"
                value={stats.totalFailed}
                sublabel={stats.totalFailed > 0 ? 'Needs retry' : 'No failures'}
                badge={stats.totalFailed > 0 ? 'Attention' : undefined}
                badgeTone="danger"
              />
              <MicroBentoCard
                label="Pending queue"
                value={stats.totalPending}
                sublabel="Awaiting dispatch"
                badgeTone="warning"
              />
            </div>

            {/* Filter controls */}
            <div className="ent-card p-4 flex flex-col md:flex-row gap-3 items-center justify-between">
              <form onSubmit={handleSearch} className="relative w-full md:w-80">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search by recipient or subject..."
                  className="ent-input pl-9 w-full"
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                />
              </form>

              <div className="flex items-center gap-3 w-full md:w-auto">
                <CustomSelect
                  options={[
                    { label: 'All statuses', value: 'all' },
                    { label: 'Sent', value: 'sent' },
                    { label: 'Failed', value: 'failed' },
                    { label: 'Pending', value: 'pending' }
                  ]}
                  value={statusFilter}
                  onChange={setStatusFilter}
                  className="w-full md:w-36"
                />
                <CustomSelect
                  options={[
                    { label: 'All departments', value: 'all' },
                    { label: 'Accounts', value: 'accounts' },
                    { label: 'Billing', value: 'billing' },
                    { label: 'Connect', value: 'connect' },
                    { label: 'DL', value: 'dl' },
                    { label: 'Info', value: 'info' },
                    { label: 'Careers', value: 'careers' },
                    { label: 'HR', value: 'hr' },
                    { label: 'Sales', value: 'sales' },
                    { label: 'Support', value: 'support' },
                    { label: 'Marketing', value: 'marketing' },
                    { label: 'Projects', value: 'projects' },
                    { label: 'Legal', value: 'legal' }
                  ]}
                  value={deptFilter}
                  onChange={setDeptFilter}
                  className="w-full md:w-40"
                />
              </div>
            </div>

            {/* Outbox Table */}
            <div className="ent-card overflow-hidden">
              <div className="overflow-x-auto">
                {loadingLogs ? (
                  <div className="py-20 flex justify-center"><LoadingSpinner /></div>
                ) : logs.length === 0 ? (
                  <div className="py-20 text-center text-slate-500 text-xs font-medium">
                    No email logs found.
                  </div>
                ) : (
                  <table className="ent-table w-full text-left">
                    <thead>
                      <tr>
                        <th>Recipient</th>
                        <th>Subject</th>
                        <th>Department</th>
                        <th>Sent at</th>
                        <th>Status</th>
                        <th className="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {logs.map(log => (
                        <tr key={log.id}>
                          <td>
                            <div className="text-[13px] font-semibold text-slate-900">{log.recipient}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">From: {log.sender}</div>
                          </td>
                          <td className="text-[13px] font-medium text-slate-700 max-w-[260px] truncate">
                            {log.subject}
                          </td>
                          <td className="whitespace-nowrap">
                            <span className="ent-badge ent-badge-neutral capitalize">
                              {log.department}
                            </span>
                          </td>
                          <td className="whitespace-nowrap text-xs text-slate-500 tabular-nums">
                            {formatDateTime(log.sentAt)}
                          </td>
                          <td className="whitespace-nowrap">
                            {log.status === 'sent' ? (
                              <span className="ent-badge ent-badge-success">
                                <CheckCircle size={10} /> Sent
                              </span>
                            ) : log.status === 'failed' ? (
                              <span
                                className="ent-badge ent-badge-danger cursor-pointer"
                                title={log.errorMessage || 'Unknown delivery failure'}
                              >
                                <AlertTriangle size={10} /> Failed
                              </span>
                            ) : (
                              <span className="ent-badge ent-badge-warning">
                                <Clock size={10} /> Pending
                              </span>
                            )}
                          </td>
                          <td className="text-right whitespace-nowrap">
                            {log.status === 'failed' && (
                              <button
                                type="button"
                                onClick={() => handleRetry(log.id)}
                                className="btn-primary !py-1 !px-3 text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
                              >
                                <RefreshCw size={11} /> Retry send
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Pagination controls */}
              {totalPages > 1 && (
                <Pagination
                  page={page}
                  pageSize={10}
                  total={total}
                  onPageChange={setPage}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
