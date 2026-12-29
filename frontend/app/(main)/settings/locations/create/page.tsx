'use client';

import { useToast } from '@/hooks/useToast';
import PageHeader from '@/components/ui/PageHeader';
import api from '@/lib/api';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
    Building2,
    MapPin,
    Phone,
    Mail,
    ChevronLeft,
    Save,
    Hash,
    Globe,
    Map
} from 'lucide-react';

export default function CreateLocationPage() {
    const toast = useToast();
    const router = useRouter();
    const [formData, setFormData] = useState({
        name: '',
        code: '',
        address: '',
        city: '',
        state: '',
        country: 'India',
        pincode: '',
        phone: '',
        email: ''
    });
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        try {
            await api.post('/branches', formData);
            router.push('/settings/locations');
        } catch (error: any) {
            console.error('Error creating location', error);
            toast.error(error.response?.data?.error || 'Failed to create location');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="animate-fade-in pb-12">
            <div className="max-w-4xl mx-auto space-y-5">
                <PageHeader
                    title="Add location"
                    subtitle="Configure a new physical branch or corporate office"
                    icon={MapPin}
                    actions={
                        <button
                            onClick={() => router.back()}
                            className="btn-secondary gap-1.5 whitespace-nowrap"
                        >
                            <ChevronLeft size={15} /> Back to locations
                        </button>
                    }
                />

                <div className="ent-card overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-900/[0.06] bg-slate-50/60">
                        <h3 className="text-[14px] font-semibold text-[#0f172a]">Location details</h3>
                    </div>

                    <form onSubmit={handleSubmit} className="p-6">
                        <div className="grid grid-cols-1 md:grid-cols-6 gap-x-5 gap-y-4">
                            {/* Primary Identity Section */}
                            <div className="md:col-span-4 ent-form-group">
                                <label className="ent-label">Branch name <span className="text-[#be123c]">*</span></label>
                                <div className="relative">
                                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#94a3b8]">
                                        <Building2 size={14} />
                                    </div>
                                    <input
                                        type="text"
                                        required
                                        value={formData.name}
                                        onChange={e => setFormData({ ...formData, name: e.target.value })}
                                        className="ent-input pl-9"
                                        placeholder="e.g. Bangalore Headquarters"
                                    />
                                </div>
                            </div>

                            <div className="md:col-span-2 ent-form-group">
                                <label className="ent-label">Branch code</label>
                                <div className="relative">
                                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#94a3b8]">
                                        <Hash size={14} />
                                    </div>
                                    <input
                                        type="text"
                                        value={formData.code}
                                        onChange={e => setFormData({ ...formData, code: e.target.value })}
                                        className="ent-input pl-9"
                                        placeholder="BH-001"
                                    />
                                </div>
                            </div>

                            {/* Contact Section */}
                            <div className="md:col-span-3 ent-form-group">
                                <label className="ent-label">Phone</label>
                                <div className="relative">
                                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#94a3b8]">
                                        <Phone size={14} />
                                    </div>
                                    <input
                                        type="text"
                                        value={formData.phone}
                                        onChange={e => setFormData({ ...formData, phone: e.target.value })}
                                        className="ent-input pl-9"
                                        placeholder="+91 XXX-XXXXXXX"
                                    />
                                </div>
                            </div>

                            <div className="md:col-span-3 ent-form-group">
                                <label className="ent-label">Email</label>
                                <div className="relative">
                                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#94a3b8]">
                                        <Mail size={14} />
                                    </div>
                                    <input
                                        type="email"
                                        value={formData.email}
                                        onChange={e => setFormData({ ...formData, email: e.target.value })}
                                        className="ent-input pl-9"
                                        placeholder="branch@company.com"
                                    />
                                </div>
                            </div>

                            {/* Geography Section */}
                            <div className="md:col-span-6 ent-form-group">
                                <label className="ent-label">Street address</label>
                                <div className="relative">
                                    <div className="absolute top-2.5 left-3 text-[#94a3b8]">
                                        <MapPin size={14} />
                                    </div>
                                    <textarea
                                        value={formData.address}
                                        onChange={e => setFormData({ ...formData, address: e.target.value })}
                                        rows={2}
                                        className="ent-textarea pl-9 py-2 resize-none"
                                        placeholder="Building name, street, area…"
                                    />
                                </div>
                            </div>

                            <div className="md:col-span-2 ent-form-group">
                                <label className="ent-label">City</label>
                                <input
                                    type="text"
                                    value={formData.city}
                                    onChange={e => setFormData({ ...formData, city: e.target.value })}
                                    className="ent-input"
                                    placeholder="City"
                                />
                            </div>

                            <div className="md:col-span-2 ent-form-group">
                                <label className="ent-label">State / province</label>
                                <div className="relative">
                                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#94a3b8]">
                                        <Map size={14} />
                                    </div>
                                    <input
                                        type="text"
                                        value={formData.state}
                                        onChange={e => setFormData({ ...formData, state: e.target.value })}
                                        className="ent-input pl-9"
                                        placeholder="State"
                                    />
                                </div>
                            </div>

                            <div className="md:col-span-2 ent-form-group">
                                <label className="ent-label">Postal code</label>
                                <input
                                    type="text"
                                    value={formData.pincode}
                                    onChange={e => setFormData({ ...formData, pincode: e.target.value })}
                                    className="ent-input"
                                    placeholder="XXXXXX"
                                />
                            </div>

                            <div className="md:col-span-3 ent-form-group">
                                <label className="ent-label">Country</label>
                                <div className="relative">
                                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#94a3b8]">
                                        <Globe size={14} />
                                    </div>
                                    <input
                                        type="text"
                                        value={formData.country}
                                        onChange={e => setFormData({ ...formData, country: e.target.value })}
                                        className="ent-input pl-9"
                                        placeholder="Country"
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="flex justify-end items-center gap-3 mt-7 pt-5 border-t border-slate-900/[0.06]">
                            <button
                                type="button"
                                onClick={() => router.back()}
                                className="btn-secondary whitespace-nowrap"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={loading}
                                className="btn-primary gap-2 whitespace-nowrap"
                            >
                                {loading ? (
                                    <>
                                        <div className="h-3.5 w-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                        Saving…
                                    </>
                                ) : (
                                    <>
                                        <Save size={15} /> Create location
                                    </>
                                )}
                            </button>
                        </div>
                    </form>
                </div>
            </div>
        </div>
    );
}
