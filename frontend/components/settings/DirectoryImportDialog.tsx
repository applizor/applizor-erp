'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw, Search, UserPlus, Users } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';

/**
 * Microsoft 365 directory import (Wave 4).
 *
 * Contracts (backend/src/controllers/directory.controller.ts):
 *   GET  /company/directory/preview?search= → { users: [{ id, name, email, jobTitle?, department? }] }
 *   POST /company/directory/import { userIds } → { imported, skipped, failed: [{ email, reason }] }
 *
 * Only existing Employees/Users are skipped server-side; this dialog keeps the
 * preview list deduplicated by email so one person never appears twice.
 */

interface DirectoryUser {
  id: string;
  name: string;
  email: string;
  jobTitle: string | null;
  department: string | null;
}

interface DirectoryImportResult {
  imported: number;
  skipped: number;
  failed: { email: string; reason: string }[];
}

interface DirectoryImportDialogProps {
  isOpen: boolean;
  onClose: () => void;
}

const SEARCH_DEBOUNCE_MS = 300;

function errorMessage(err: any, fallback: string): string {
  return err?.response?.data?.error || fallback;
}

/** Tolerate `{ users }` or a bare array; dedupe by email so no row appears twice. */
function normalizeUsers(payload: any): DirectoryUser[] {
  const raw = Array.isArray(payload) ? payload : Array.isArray(payload?.users) ? payload.users : [];
  const seenEmails = new Set<string>();
  const users: DirectoryUser[] = [];

  for (const item of raw) {
    const id = typeof item?.id === 'string' ? item.id.trim() : '';
    const email = typeof item?.email === 'string' ? item.email.trim().toLowerCase() : '';
    if (!id || !email || seenEmails.has(email)) continue;
    seenEmails.add(email);
    users.push({
      id,
      email,
      name: typeof item?.name === 'string' && item.name.trim() ? item.name.trim() : email,
      jobTitle: typeof item?.jobTitle === 'string' && item.jobTitle.trim() ? item.jobTitle.trim() : null,
      department:
        typeof item?.department === 'string' && item.department.trim() ? item.department.trim() : null,
    });
  }

  return users;
}

export function DirectoryImportDialog({ isOpen, onClose }: DirectoryImportDialogProps) {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const [result, setResult] = useState<DirectoryImportResult | null>(null);
  // Monotonic request id: a slow response for an old search never overwrites a newer one.
  const requestRef = useRef(0);

  // 300ms debounce (same pattern as TaskFilterBar): typing does not spam Graph.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  // Reset on close so reopening always starts from an empty search (the
  // debounce effect is re-armed by the search reset, so no stale query fires).
  useEffect(() => {
    if (isOpen) return;
    setSearch('');
    setDebouncedSearch('');
    setSelected(new Set());
    setResult(null);
    setImportError('');
  }, [isOpen]);

  const loadUsers = useCallback(async (query: string) => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const res = await api.get('/company/directory/preview', {
        params: query ? { search: query } : undefined,
      });
      if (requestRef.current !== requestId) return;
      const next = normalizeUsers(res.data);
      setUsers(next);
      // Drop selections that are no longer visible (search narrowed the list).
      setSelected((prev) => new Set([...prev].filter((id) => next.some((user) => user.id === id))));
    } catch (err: any) {
      if (requestRef.current !== requestId) return;
      setUsers([]);
      setLoadError(errorMessage(err, 'Failed to load Microsoft 365 directory users'));
    } finally {
      if (requestRef.current === requestId) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    loadUsers(debouncedSearch);
  }, [isOpen, debouncedSearch, loadUsers]);

  const allVisibleSelected = users.length > 0 && users.every((user) => selected.has(user.id));

  const toggleAll = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) users.forEach((user) => next.delete(user.id));
      else users.forEach((user) => next.add(user.id));
      return next;
    });
  };

  const toggleUser = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleImport = async () => {
    if (selected.size === 0 || importing) return;
    setImporting(true);
    setImportError('');
    setResult(null);
    try {
      const res = await api.post('/company/directory/import', { userIds: [...selected] });
      const data = res.data || {};
      setResult({
        imported: Number.isFinite(Number(data.imported)) ? Number(data.imported) : 0,
        skipped: Number.isFinite(Number(data.skipped)) ? Number(data.skipped) : 0,
        failed: Array.isArray(data.failed) ? data.failed : [],
      });
      setSelected(new Set());
      toast.success('Directory import finished');
      await loadUsers(debouncedSearch);
    } catch (err: any) {
      const message = errorMessage(err, 'Failed to import Microsoft 365 directory users');
      setImportError(message);
      toast.error(message);
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog isOpen={isOpen} onClose={onClose} title="Import users from Microsoft 365" maxWidth="4xl">
      <div className="space-y-4">
        {/* Search + manual refresh */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748b]"
              aria-hidden="true"
            />
            <input
              id="directory-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="ent-input w-full pl-9"
              placeholder="Search by name, email, job title or department"
              aria-label="Search Microsoft 365 users"
            />
          </div>
          <button
            type="button"
            onClick={() => loadUsers(debouncedSearch)}
            disabled={loading}
            className="btn-secondary gap-1.5 whitespace-nowrap"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            Refresh
          </button>
        </div>

        {/* Preview list: loading / error / empty / table */}
        {loading ? (
          <div role="status" aria-live="polite" className="space-y-2.5 rounded-xl border border-slate-900/[0.08] bg-white/75 p-4">
            <span className="sr-only">Loading Microsoft 365 directory users…</span>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton className="h-4 w-4 rounded" />
                <Skeleton className="h-3 w-32" />
                <Skeleton className="h-3 flex-1" />
                <Skeleton className="h-3 w-20" />
              </div>
            ))}
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200/80 bg-[#fdecec] px-4 py-3 text-[12.5px] font-medium text-[#be123c] flex flex-wrap items-center justify-between gap-3"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle size={15} aria-hidden="true" />
              {loadError}
            </span>
            <button
              type="button"
              onClick={() => loadUsers(debouncedSearch)}
              className="btn-secondary !py-1.5 !px-3 !text-[12px] whitespace-nowrap"
            >
              Retry
            </button>
          </div>
        ) : users.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-900/[0.12] bg-white/50 px-4 py-8 text-center">
            <div className="w-10 h-10 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mx-auto">
              <Users size={18} aria-hidden="true" />
            </div>
            <p className="mt-2.5 text-[13px] font-semibold text-[#0f172a]">
              {debouncedSearch ? 'No users match this search' : 'No Microsoft 365 users found'}
            </p>
            <p className="mt-1 text-[12px] text-[#64748b]">
              {debouncedSearch
                ? 'Try a different name, email, job title or department.'
                : 'The connected Microsoft 365 tenant returned no users with an email address.'}
            </p>
          </div>
        ) : (
          <div className="ent-card overflow-hidden max-h-[340px] overflow-y-auto">
            {/* ent-table carries the sticky header + glass-theme contrast overrides */}
            <table className="ent-table">
              <caption className="sr-only">
                Microsoft 365 directory users available for import as employees
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="w-10">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleAll}
                      aria-label={allVisibleSelected ? 'Deselect all listed users' : 'Select all listed users'}
                      className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20 w-3.5 h-3.5"
                    />
                  </th>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Job title</th>
                  <th scope="col">Department</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <input
                        type="checkbox"
                        checked={selected.has(user.id)}
                        onChange={() => toggleUser(user.id)}
                        aria-label={`Select ${user.name}`}
                        className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20 w-3.5 h-3.5"
                      />
                    </td>
                    <td>{user.name}</td>
                    <td>
                      <span className="font-mono break-all">{user.email}</span>
                    </td>
                    <td>
                      <span className="text-slate-500">{user.jobTitle || '—'}</span>
                    </td>
                    <td>
                      <span className="text-slate-500">{user.department || '—'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Import result summary */}
        {result && (
          <div role="status" aria-live="polite" className="rounded-xl border border-slate-900/[0.08] bg-white/75 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="ent-badge ent-badge-success">{result.imported} imported</span>
              <span className="ent-badge ent-badge-neutral">{result.skipped} skipped</span>
              {result.failed.length > 0 && (
                <span className="ent-badge ent-badge-danger">{result.failed.length} failed</span>
              )}
            </div>
            {result.failed.length > 0 && (
              <ul
                className="space-y-1.5 rounded-xl border border-rose-200/80 bg-[#fdecec] p-3 text-[12px] text-[#be123c] font-medium"
                aria-label="Failed imports"
              >
                {result.failed.map((failure, index) => (
                  <li key={`${failure.email}-${index}`} className="flex gap-1.5">
                    <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                    <span>
                      <span className="font-semibold">{failure.email || 'Unknown user'}</span> —{' '}
                      {failure.reason}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {importError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200/80 bg-[#fdecec] px-4 py-3 text-[12.5px] font-medium text-[#be123c]"
          >
            {importError}
          </div>
        )}

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-900/[0.06] pt-4">
          <p className="text-[12px] font-medium text-[#64748b] tabular-nums">
            {selected.size} selected{users.length > 0 ? ` · ${users.length} shown` : ''}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-secondary whitespace-nowrap"
              disabled={importing}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleImport}
              disabled={selected.size === 0 || importing}
              className="btn-primary gap-1.5 whitespace-nowrap"
            >
              {importing ? (
                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
              ) : (
                <UserPlus size={13} aria-hidden="true" />
              )}
              {importing ? 'Importing…' : `Import selected${selected.size ? ` (${selected.size})` : ''}`}
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
