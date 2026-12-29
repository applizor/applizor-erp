'use client';

import { useState, useEffect } from 'react';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/hooks/useToast';
import PageHeader from '@/components/ui/PageHeader';
import { User, Lock, Save, Loader2 } from 'lucide-react';

export default function ProfilePage() {
    const { user, updateProfile } = useAuth();
    const toast = useToast();
    const [loading, setLoading] = useState(false);
    const [form, setForm] = useState({ name: '', email: '', phone: '' });

    useEffect(() => {
        if (user) {
            setForm({
                name: `${user.firstName} ${user.lastName}` || '',
                email: user.email || '',
                phone: (user as any).phone || '',
            });
        }
    }, [user]);

    const handleSave = async () => {
        try {
            setLoading(true);
            await updateProfile(form);
            toast.success('Profile updated');
        } catch (err) {
            toast.error('Failed to update profile');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="max-w-2xl mx-auto space-y-5 pb-6">
            <PageHeader
                title="My profile"
                subtitle="Manage your personal information and account details"
                icon={User}
            />

            <div className="ent-card p-6 space-y-5">
                <div className="flex items-center gap-3 pb-4 border-b border-slate-900/[0.06]">
                    <div className="w-11 h-11 rounded-full bg-[#111827] text-white flex items-center justify-center text-[14px] font-semibold shrink-0">
                        {(user?.firstName?.[0] || 'U').toUpperCase()}
                        {(user?.lastName?.[0] || '').toUpperCase()}
                    </div>
                    <div className="min-w-0">
                        <h2 className="text-[15px] font-semibold text-[#0f172a] truncate">{form.name || 'Account holder'}</h2>
                        <p className="text-[12px] text-[#64748b] truncate">{form.email}</p>
                    </div>
                </div>

                <div className="ent-form-group">
                    <label className="ent-label">Full name</label>
                    <input className="ent-input" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
                </div>
                <div className="ent-form-group">
                    <label className="ent-label">Email</label>
                    <input className="ent-input" value={form.email} disabled />
                </div>
                <div className="ent-form-group">
                    <label className="ent-label">Phone</label>
                    <input className="ent-input" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} placeholder="Add a phone number" />
                </div>

                <div className="pt-4 border-t border-slate-900/[0.06] flex justify-end">
                    <button onClick={handleSave} disabled={loading} className="btn-primary gap-2 whitespace-nowrap">
                        {loading ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                        Save changes
                    </button>
                </div>
            </div>

            <div className="ent-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-full bg-[#eef2f6] text-[#475569] flex items-center justify-center shrink-0">
                        <Lock size={16} />
                    </div>
                    <div>
                        <h3 className="text-[14px] font-semibold text-[#0f172a]">Password</h3>
                        <p className="text-[12.5px] text-[#64748b]">Reset or update your account password</p>
                    </div>
                </div>
                <a href="/forgot-password" className="btn-secondary whitespace-nowrap">
                    Reset password
                </a>
            </div>
        </div>
    );
}
