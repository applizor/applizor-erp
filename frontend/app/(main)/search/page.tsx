'use client';

import { useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';
import { Search, Users, FileText, DollarSign, Building2, UserCheck, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import api from '@/lib/api';

const TYPE_META: Record<string, { icon: any; color: string; label: string }> = {
  employee: { icon: Users, color: 'text-[#1d4ed8] bg-[#e8f2ff]', label: 'Employee' },
  client: { icon: Building2, color: 'text-[#111827] bg-[#eef2f6]', label: 'Client' },
  invoice: { icon: DollarSign, color: 'text-[#15803d] bg-[#e6f7ee]', label: 'Invoice' },
  document: { icon: FileText, color: 'text-[#c2410c] bg-[#fff2e5]', label: 'Document' },
  lead: { icon: UserCheck, color: 'text-[#6d28d9] bg-[#f1ebff]', label: 'Lead' },
};

export default function SearchPage() {
  const searchParams = useSearchParams();
  const query = searchParams.get('q') || '';
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<any[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!query || query.trim().length < 2) {
      setResults([]);
      setLoading(false);
      setError('');
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError('');
      try {
        const res = await api.get('/search', { params: { q: query.trim() } });
        if (!cancelled) {
          const raw = res.data?.results || [];
          setResults(
            raw.map((r: any) => ({
              ...r,
              href: r.type === 'invoice' ? `/invoices/${r.id}` : r.href,
            }))
          );
        }
      } catch (err) {
        if (!cancelled) {
          setResults([]);
          setError('Search failed. Please try again.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const grouped = results.reduce((acc: Record<string, any[]>, r) => {
    const key = r.type || 'other';
    if (!acc[key]) acc[key] = [];
    acc[key].push(r);
    return acc;
  }, {});

  return (
    <div className="max-w-3xl mx-auto space-y-5 pb-6">
      <PageHeader
        title="Search results"
        subtitle={query ? `Showing matches for "${query}"` : 'Enter at least 2 characters in global search'}
        icon={Search}
      />

      {loading ? (
        <div className="flex flex-col items-center py-12">
          <LoadingSpinner size="lg" className="mb-4" />
          <p className="text-[12.5px] font-medium text-[#64748b]">Searching…</p>
        </div>
      ) : error ? (
        <div className="ent-card p-8 text-center text-[13.5px] font-medium text-[#be123c]">{error}</div>
      ) : !query || query.trim().length < 2 ? (
        <div className="ent-card p-12 flex flex-col items-center text-center">
          <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mb-3">
            <Search size={20} />
          </div>
          <p className="text-[14px] font-semibold text-[#0f172a]">Start typing in the header search</p>
          <p className="text-[12.5px] text-[#64748b] mt-1">Search across employees, clients, invoices, documents, and leads</p>
        </div>
      ) : results.length === 0 ? (
        <div className="ent-card p-12 flex flex-col items-center text-center">
          <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mb-3">
            <Search size={20} />
          </div>
          <p className="text-[14px] font-semibold text-[#0f172a]">No results for &ldquo;{query}&rdquo;</p>
          <p className="text-[12.5px] text-[#64748b] mt-1">Try another name, ID, invoice number, or company</p>
        </div>
      ) : (
        <div className="space-y-5">
          <p className="text-[12px] font-medium text-[#64748b]">
            {results.length} match{results.length === 1 ? '' : 'es'}
          </p>
          {Object.entries(grouped).map(([type, items]) => {
            const meta = TYPE_META[type] || TYPE_META.document;
            const Icon = meta.icon;
            return (
              <div key={type} className="space-y-2.5">
                <h3 className="text-[12px] font-semibold text-[#475569] flex items-center gap-2">
                  <span className={`w-6 h-6 rounded-full flex items-center justify-center ${meta.color}`}>
                    <Icon size={12} />
                  </span>
                  {meta.label}s
                </h3>
                <div className="ent-card overflow-hidden divide-y divide-slate-100/80">
                  {(items as any[]).map((r) => (
                    <Link
                      key={`${r.type}-${r.id}`}
                      href={r.href}
                      className="p-4 flex items-center gap-3.5 hover:bg-white/80 transition-colors group"
                    >
                      <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${meta.color}`}>
                        <Icon size={16} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className="text-[14px] font-semibold text-[#0f172a] truncate">{r.label}</h4>
                        <p className="text-[12px] text-[#64748b] mt-0.5 truncate">
                          {[r.subtitle, r.description].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <span className="w-8 h-8 rounded-lg group-hover:bg-slate-100 flex items-center justify-center text-[#94a3b8] group-hover:text-[#0f172a] transition-colors shrink-0">
                        <ArrowRight size={14} />
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
