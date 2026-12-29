'use client';

import Link from 'next/link';
import { useState, useEffect } from 'react';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { Settings, Building2, MapPin, CreditCard, Wrench, FileText, Shield, Layers, Activity, Mail, Database, Plug, Bell, Rocket } from 'lucide-react';

const allSettingsItems = [
    { href: '/setup', label: 'Setup guide', desc: 'Company, first project and team onboarding', icon: Rocket },
    { href: '/settings/company', label: 'Company profile', desc: 'Logo, letterhead, tax info, units', icon: Building2 },
    { href: '/settings/security', label: 'Security', desc: 'Account access, password and sessions', icon: Shield },
    { href: '/settings/roles', label: 'Roles & permissions', desc: 'Manage user roles and access', icon: Shield },
    { href: '/settings/locations', label: 'Locations', desc: 'Branches and work locations', icon: MapPin },
    { href: '/settings/leave-types', label: 'Leave types', desc: 'Configure leave policies', icon: Layers },
    { href: '/settings/subscription-plans', label: 'Subscription plans', desc: 'Pricing and plan management', icon: CreditCard },
    { href: '/settings/services', label: 'Services', desc: 'Manage service offerings', icon: Wrench },
    { href: '/settings/certificate-templates', label: 'Certificate templates', desc: 'HR certificate designs', icon: FileText },
    { href: '/settings/audit-logs', label: 'Audit logs', desc: 'System activity monitoring', icon: Activity },
    { href: '/settings/email', label: 'Email configuration', desc: 'SMTP and email notification settings', icon: Mail },
    { href: '/settings/notifications', label: 'Notifications', desc: 'Email and in-app alert preferences', icon: Bell },
    { href: '/settings/integrations', label: 'Integrations', desc: 'Microsoft 365, Teams, Slack connections', icon: Plug },
    { href: '/settings/payments', label: 'Payments', desc: 'Payment gateway configuration', icon: CreditCard, feature: 'whiteLabel' },
    { href: '/settings/storage', label: 'S3 cloud storage', desc: 'Configure AWS S3 and private storage credentials', icon: Database },
    { href: '/settings/billing', label: 'SaaS subscription', desc: 'Manage your ERP plan, limits, and invoices', icon: CreditCard },
];

export default function SettingsPage() {
    const [features, setFeatures] = useState<Record<string, boolean>>({});

    useEffect(() => {
        api.get('/settings/plan-features')
            .then((res: any) => setFeatures(res.data.features || {}))
            .catch(() => {});
    }, []);

    const settingsItems = allSettingsItems.filter(item => !item.feature || features[item.feature]);

    return (
        <div className="space-y-5 pb-6">
            <PageHeader
                title="Settings"
                subtitle="System configuration and workspace preferences"
                icon={Settings}
            />

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {settingsItems.map(item => (
                    <Link key={item.href} href={item.href} className="ent-card ent-card-interactive p-5 group">
                        <div className="flex items-start gap-4">
                            <div className="w-10 h-10 rounded-full bg-[#eef2f6] text-[#111827] group-hover:bg-[#111827] group-hover:text-white transition-colors flex items-center justify-center shrink-0">
                                <item.icon size={18} />
                            </div>
                            <div className="min-w-0">
                                <h3 className="text-[14.5px] font-semibold text-[#0f172a]">{item.label}</h3>
                                <p className="text-[12px] text-[#64748b] mt-1 leading-snug">{item.desc}</p>
                            </div>
                        </div>
                    </Link>
                ))}
            </div>

            {settingsItems.length === 0 && (
                <div className="ent-card p-12 flex flex-col items-center justify-center text-center">
                    <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mb-3">
                        <Settings size={20} />
                    </div>
                    <p className="text-[13.5px] font-semibold text-[#0f172a]">No settings available</p>
                </div>
            )}
        </div>
    );
}
