'use client';

import { Building2 } from 'lucide-react';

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
        <div className="ent-card py-8 px-5 sm:px-10">
          <div className="flex items-center justify-center gap-3">
            <div className="w-10 h-10 bg-primary-600 rounded-md flex items-center justify-center shadow-lg shadow-primary-600/20 flex-shrink-0">
              <Building2 size={20} className="text-white" aria-hidden="true" />
            </div>
            <div className="text-left">
              <p className="text-sm font-black text-gray-900 uppercase tracking-tight leading-none">
                Applizor
              </p>
              <p className="text-[9px] font-black text-primary-600 uppercase tracking-[0.2em] mt-1">
                Client Portal
              </p>
            </div>
          </div>

          <h1 className="mt-6 text-center text-2xl font-extrabold text-gray-900">{title}</h1>
          {subtitle && (
            <p className="mt-2 text-center text-sm text-gray-600">{subtitle}</p>
          )}

          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}
