'use client';

interface PortalAuthScreenProps {
  title: string;
  subtitle?: string;
  layout?: 'card' | 'split';
  children: React.ReactNode;
}

/**
 * Shared shell for Client Portal auth screens.
 * Supports the Slide 02 split Aurora showcase (`layout="split"` on /portal/login)
 * and the focused frosted card (`layout="card"` on forgot/reset/set-password).
 */
export default function PortalAuthScreen({
  title,
  subtitle,
  layout = 'card',
  children,
}: PortalAuthScreenProps) {
  if (layout === 'split') {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 md:p-6">
        <div className="max-w-5xl w-full grid grid-cols-1 md:grid-cols-12 rounded-[14px] overflow-hidden border border-white bg-white/[0.82] shadow-[0_28px_64px_-20px_rgba(15,23,42,0.18),0_4px_16px_-4px_rgba(15,23,42,0.06)]">
          {/* Left Form Panel */}
          <div className="md:col-span-6 p-7 sm:p-10 space-y-6 bg-white/[0.78]">
            <div className="flex items-center gap-2.5 mb-1">
              <div className="w-8 h-8 bg-[#111827] rounded-full flex items-center justify-center shadow-[0_6px_14px_-4px_rgba(17,24,39,0.42)] shrink-0">
                <span className="text-[14px] font-bold text-white leading-none">A</span>
              </div>
              <div>
                <p className="text-[14px] font-semibold tracking-[-0.02em] text-[#0f172a] leading-tight">
                  Applizor
                </p>
                <p className="text-[11px] text-[#64748b] leading-tight">Client Portal</p>
              </div>
            </div>

            <div className="flex flex-col items-start gap-1">
              <h1 className="text-[24px] font-semibold text-[#0f172a] tracking-[-0.03em] leading-tight">
                {title}
              </h1>
              {subtitle && <p className="text-[13px] text-[#64748b] leading-relaxed">{subtitle}</p>}
            </div>

            <div>{children}</div>
          </div>

          {/* Right Slide 02 Pastel Aurora Showcase */}
          <div
            className="hidden md:flex md:col-span-6 p-9 flex-col justify-between relative overflow-hidden"
            style={{
              backgroundImage:
                'radial-gradient(ellipse 70% 60% at 15% 15%, rgba(196,224,255,0.85) 0%, transparent 65%), radial-gradient(ellipse 65% 55% at 85% 20%, rgba(232,214,255,0.8) 0%, transparent 65%), radial-gradient(ellipse 70% 60% at 75% 88%, rgba(255,222,202,0.88) 0%, transparent 65%), linear-gradient(135deg, #eef4ff 0%, #fff2eb 50%, #f3ecff 100%)',
            }}
          >
            <div className="space-y-3">
              <span className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-white/80 border border-white text-[11px] font-medium text-[#0f172a] shadow-[0_4px_12px_-4px_rgba(15,23,42,0.08)]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#16a34a] live-pulse-dot" />
                Client workspace · Real-time sync
              </span>
              <h2 className="text-[25px] font-semibold tracking-[-0.03em] leading-[1.2] text-[#0f172a]">
                Projects, approvals &amp; billing in one clear view.
              </h2>
              <p className="text-[13px] text-[#475569] leading-relaxed max-w-sm">
                Review deliverables, track sprint progress, download GST invoices, and collaborate with your delivery team effortlessly.
              </p>
            </div>

            <div className="ent-card p-5 space-y-3.5 my-6">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-[#64748b]">Portal overview</span>
                <span className="ent-badge ent-badge-success">Live sync</span>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-medium text-[#0f172a]">Sprint milestones</span>
                  <span className="font-semibold text-[#15803d] tabular-nums">On track</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-900/[0.07] overflow-hidden">
                  <div className="h-full w-4/5 rounded-full bg-[#111827]" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-2.5 border-t border-slate-900/[0.06] text-[11.5px]">
                <div>
                  <p className="text-[#64748b]">Deliverables</p>
                  <p className="font-semibold text-[#0f172a] mt-0.5">Live boards</p>
                </div>
                <div>
                  <p className="text-[#64748b]">Documents</p>
                  <p className="font-semibold text-[#0f172a] mt-0.5">PDF &amp; e-sign</p>
                </div>
                <div>
                  <p className="text-[#64748b]">Support</p>
                  <p className="font-semibold text-[#0f172a] mt-0.5">Ticket desk</p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 text-[11.5px] text-[#475569]">
              <span>Dedicated client experience</span>
              <span>·</span>
              <span>Applizor Softech ERP</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 md:p-6">
      <div className="w-full max-w-md rounded-[14px] border border-white bg-white/[0.84] py-8 px-6 sm:px-9 shadow-[0_28px_64px_-20px_rgba(15,23,42,0.16),0_4px_16px_-4px_rgba(15,23,42,0.05)]">
        <div className="flex items-center justify-center gap-2.5">
          <div className="w-9 h-9 bg-[#111827] rounded-full flex items-center justify-center shadow-[0_6px_14px_-4px_rgba(17,24,39,0.42)] shrink-0">
            <span className="text-[15px] font-bold text-white leading-none">A</span>
          </div>
          <div className="text-left">
            <p className="text-[14.5px] font-semibold text-[#0f172a] tracking-[-0.02em] leading-tight">
              Applizor
            </p>
            <p className="text-[11px] font-normal text-[#64748b] leading-tight">
              Client Portal
            </p>
          </div>
        </div>

        <h1 className="mt-6 text-center text-[22px] font-semibold tracking-[-0.025em] text-[#0f172a]">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1.5 text-center text-[13px] text-[#64748b] leading-relaxed">{subtitle}</p>
        )}

        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}
