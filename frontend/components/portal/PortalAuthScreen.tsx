'use client';

interface PortalAuthScreenProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

/**
 * Shared shell for portal auth screens (login-style, portal gate ke bahar).
 *
 * Glass compatibility: poora content `.ent-card` ke andar rakha jata hai kyunki
 * `[data-theme]` text/border overrides `.ent-card` ke descendants par scoped hain
 * (globals.css). Isliye default theme par wahi classic auth-card look rehta hai
 * aur liquid-glass / liquid-glass-dark me text contrast AA ban jata hai.
 */
export default function PortalAuthScreen({ title, subtitle, children }: PortalAuthScreenProps) {
  return (
    <div className="min-h-screen flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md px-4 sm:px-0">
        <div className="ent-card py-8 px-6 sm:px-9">
          <div className="flex items-center justify-center gap-2.5">
            <div className="w-9 h-9 bg-[#111827] rounded-[10px] flex items-center justify-center shadow-[0_6px_14px_-4px_rgba(17,24,39,0.42)] flex-shrink-0">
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

          <h1 className="mt-6 text-center text-[22px] font-semibold tracking-[-0.025em] text-[#0f172a]">{title}</h1>
          {subtitle && (
            <p className="mt-1.5 text-center text-[13px] text-[#64748b]">{subtitle}</p>
          )}

          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}
