'use client';

import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/context/ConfirmationContext';
import PageHeader from '@/components/ui/PageHeader';
import api from '@/lib/api';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import {
    MapPin,
    Building2,
    Phone,
    Mail,
    Plus,
    Trash2,
    Edit,
    Map
} from 'lucide-react';

export default function LocationsPage() {
    const toast = useToast();
    const [locations, setLocations] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        fetchLocations();
    }, []);

    const fetchLocations = async () => {
        try {
            const res = await api.get('/branches');
            setLocations(res.data);
        } catch (error) {
            console.error('Failed to fetch locations');
        } finally {
            setLoading(false);
        }
    };

    const { confirm } = useConfirm();

    const handleDelete = async (id: string) => {
        if (!await confirm({ message: 'Are you sure you want to delete this location?', type: 'danger' })) return;
        try {
            await api.delete(`/branches/${id}`);
            fetchLocations();
        } catch (error) {
            console.error(error);
            toast.error('Failed to delete location');
        }
    };

    return (
        <div className="animate-fade-in pb-12">
            <div className="max-w-7xl mx-auto space-y-5">
                <PageHeader
                    title="Locations"
                    subtitle={locations.length > 0 ? `Manage corporate offices and branches · ${locations.length} branches` : 'Manage corporate offices and work locations'}
                    icon={MapPin}
                    actions={
                        <Link
                            href="/settings/locations/create"
                            className="btn-primary gap-2 whitespace-nowrap"
                        >
                            <Plus size={14} /> Add location
                        </Link>
                    }
                />

                <div className="ent-card overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-900/[0.06] bg-slate-50/60 flex items-center justify-between">
                        <h3 className="text-[14px] font-semibold text-[#0f172a]">Company branches</h3>
                        <span className="ent-badge ent-badge-neutral tabular-nums">{locations.length} total</span>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">Branch</th>
                                    <th className="text-left">Address</th>
                                    <th className="text-left">Contact</th>
                                    <th className="text-left">Status</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr>
                                        <td colSpan={5} className="px-6 py-12 text-center text-[#64748b] text-[13px]">Loading locations…</td>
                                    </tr>
                                ) : locations.length === 0 ? (
                                    <tr>
                                        <td colSpan={5} className="px-6 py-12 text-center">
                                            <div className="flex flex-col items-center">
                                                <div className="w-11 h-11 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mb-2.5">
                                                    <MapPin size={18} />
                                                </div>
                                                <p className="text-[13px] font-medium text-[#64748b]">No branches configured yet</p>
                                            </div>
                                        </td>
                                    </tr>
                                ) : (
                                    locations.map((location) => (
                                        <tr key={location.id} className="group">
                                            <td className="whitespace-nowrap">
                                                <div className="flex items-center gap-3">
                                                    <div className="w-9 h-9 rounded-full bg-[#eef2f6] text-[#111827] flex items-center justify-center shrink-0">
                                                        <Building2 size={15} />
                                                    </div>
                                                    <div>
                                                        <div className="text-[13.5px] font-semibold text-[#0f172a]">{location.name}</div>
                                                        <div className="text-[11.5px] font-mono text-[#64748b]">{location.code || 'LOC-GENERIC'}</div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="whitespace-nowrap">
                                                <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#334155]">
                                                    <Map size={12} className="text-[#64748b]" />
                                                    {location.city}, {location.state}
                                                </div>
                                                <div className="text-[11.5px] text-[#64748b] ml-4">
                                                    {location.country || 'India'}
                                                </div>
                                            </td>
                                            <td className="whitespace-nowrap">
                                                <div className="space-y-0.5">
                                                    <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#334155]">
                                                        <Phone size={11} className="text-[#64748b]" />
                                                        {location.phone || '—'}
                                                    </div>
                                                    <div className="flex items-center gap-1.5 text-[11.5px] text-[#64748b]">
                                                        <Mail size={11} className="text-[#94a3b8]" />
                                                        {location.email || '—'}
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="whitespace-nowrap">
                                                <span className={`ent-badge ${location.isActive ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                                    <span className={`w-1.5 h-1.5 rounded-full ${location.isActive ? 'bg-[#16a34a]' : 'bg-[#e11d48]'}`} />
                                                    {location.isActive ? 'Active' : 'Inactive'}
                                                </span>
                                            </td>
                                            <td className="whitespace-nowrap text-right">
                                                <div className="flex justify-end gap-1">
                                                    <button className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] inline-flex items-center justify-center transition-colors" aria-label={`Edit ${location.name}`}>
                                                        <Edit size={14} />
                                                    </button>
                                                    <button onClick={() => handleDelete(location.id)} className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] inline-flex items-center justify-center transition-colors" aria-label={`Delete ${location.name}`}>
                                                        <Trash2 size={14} />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    );
}
