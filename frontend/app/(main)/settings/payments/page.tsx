'use client';

import { useState, useEffect } from 'react';
import { useToast } from '@/hooks/useToast';
import PageHeader from '@/components/ui/PageHeader';
import api from '@/lib/api';
import { CreditCard, Save, Loader2, Check, Eye, EyeOff } from 'lucide-react';

export default function PaymentSettingsPage() {
    const toast = useToast();
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [showSecrets, setShowSecrets] = useState(false);
    const [config, setConfig] = useState({
        razorpayKeyId: '', razorpayKeySecret: '',
        cashfreeAppId: '', cashfreeSecretKey: '',
        paypalClientId: '', paypalClientSecret: '',
        preferredGateway: 'razorpay',
        allowPartialPayments: true,
    });

    useEffect(() => { loadConfig(); }, []);

    const loadConfig = async () => {
        try {
            setLoading(true);
            const res = await api.get('/settings/payments');
            if (res.data) {
                setConfig({
                    razorpayKeyId: res.data.razorpayKeyId || '',
                    razorpayKeySecret: '',
                    cashfreeAppId: res.data.cashfreeAppId || '',
                    cashfreeSecretKey: '',
                    paypalClientId: res.data.paypalClientId || '',
                    paypalClientSecret: '',
                    preferredGateway: res.data.preferredGateway || 'razorpay',
                    allowPartialPayments: res.data.allowPartialPayments !== false,
                });
            }
        } catch { /* use defaults */ }
        finally { setLoading(false); }
    };

    const handleSave = async () => {
        try {
            setSaving(true);
            await api.post('/settings/payments', config);
            toast.success('Payment configuration saved');
        } catch { toast.error('Failed to save payment config'); }
        finally { setSaving(false); }
    };

    if (loading) return (
        <div className="flex flex-col items-center justify-center min-h-[50vh]">
            <Loader2 size={32} className="animate-spin text-[#111827] mb-4" />
            <p className="text-[12.5px] font-medium text-[#64748b]">Loading payment settings…</p>
        </div>
    );

    const gateways = [
        { key: 'razorpay', name: 'Razorpay', fields: ['razorpayKeyId', 'razorpayKeySecret'] },
        { key: 'cashfree', name: 'Cashfree', fields: ['cashfreeAppId', 'cashfreeSecretKey'] },
        { key: 'paypal', name: 'PayPal', fields: ['paypalClientId', 'paypalClientSecret'] },
    ];

    return (
        <div className="max-w-2xl space-y-5 pb-6">
            <PageHeader
                title="Payment gateways"
                subtitle="Razorpay, Cashfree, and PayPal configuration"
                icon={CreditCard}
                actions={
                    <button
                        type="button"
                        onClick={() => setShowSecrets(!showSecrets)}
                        className="btn-secondary gap-1.5 whitespace-nowrap"
                    >
                        {showSecrets ? <EyeOff size={14} /> : <Eye size={14} />}
                        {showSecrets ? 'Hide secrets' : 'Show secrets'}
                    </button>
                }
            />

            <div className="space-y-4">
                {gateways.map(gw => {
                    const isActive = config.preferredGateway === gw.key;
                    return (
                        <div key={gw.key} className={`ent-card p-5 transition-shadow ${isActive ? 'ring-2 ring-[#111827]' : ''}`}>
                            <div className="flex items-center justify-between mb-4">
                                <div className="flex items-center gap-3">
                                    <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${isActive ? 'bg-[#111827] text-white' : 'bg-[#eef2f6] text-[#475569]'}`}>
                                        <CreditCard size={16} />
                                    </div>
                                    <h3 className="text-[14.5px] font-semibold text-[#0f172a]">{gw.name}</h3>
                                    {isActive && <span className="ent-badge ent-badge-success">Active</span>}
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setConfig({ ...config, preferredGateway: gw.key })}
                                    aria-label={`Select ${gw.name} as preferred gateway`}
                                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors ${isActive ? 'border-[#111827] bg-[#111827]' : 'border-slate-300 bg-white'}`}
                                >
                                    {isActive && <Check size={12} className="text-white" />}
                                </button>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                {gw.fields.map(field => (
                                    <div key={field} className="ent-form-group">
                                        <label className="ent-label">
                                            {field.replace(/([A-Z])/g, ' $1').replace(/^./, s => s.toUpperCase())}
                                        </label>
                                        <input type={showSecrets ? 'text' : 'password'} className="ent-input font-mono"
                                            placeholder={`Enter ${gw.name} ${field.includes('Secret') ? 'Secret' : 'Key ID'}`}
                                            value={(config as any)[field] || ''}
                                            onChange={e => setConfig({ ...config, [field]: e.target.value })} />
                                    </div>
                                ))}
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Partial Payments Toggle */}
            <div className="ent-card p-5">
                <div className="flex items-center justify-between gap-4">
                    <div>
                        <h3 className="text-[14.5px] font-semibold text-[#0f172a]">Allow partial payments</h3>
                        <p className="text-[12px] text-[#64748b] mt-0.5">When enabled, clients can pay a portion of the invoice amount</p>
                    </div>
                    <button
                        type="button"
                        onClick={() => setConfig({ ...config, allowPartialPayments: !config.allowPartialPayments })}
                        aria-label="Allow partial payments"
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                            config.allowPartialPayments ? 'bg-[#111827]' : 'bg-slate-300'
                        }`}
                    >
                        <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform shadow-sm ${
                            config.allowPartialPayments ? 'translate-x-6' : 'translate-x-1'
                        }`} />
                    </button>
                </div>
            </div>

            <div className="flex justify-end pt-2">
                <button onClick={handleSave} disabled={saving}
                    className="btn-primary gap-2 whitespace-nowrap">
                    {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                    Save configurations
                </button>
            </div>
        </div>
    );
}
