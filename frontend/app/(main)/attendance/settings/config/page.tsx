'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorState } from '@/components/ui/ErrorState';

import { useCallback, useEffect, useState } from 'react';
import api from '@/lib/api';
import { Save, MapPin, Globe, Crosshair, AlertTriangle } from 'lucide-react';

// Backend contract (verified):
//   GET /api/company → { company: { allowedIPs, latitude, longitude, radius, … } }
//   PUT /api/company → accepts allowedIPs, latitude, longitude, radius
//   (null/'' clears coordinates; empty radius resets to the 100 m default).
export default function AttendanceConfigPage() {
    const toast = useToast();
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [saving, setSaving] = useState(false);
    const [formData, setFormData] = useState({
        allowedIPs: '',
        latitude: '',
        longitude: '',
        radius: '100',
    });
    const [formError, setFormError] = useState('');

    const loadSettings = useCallback(async () => {
        setLoading(true);
        setLoadError('');
        try {
            const res = await api.get('/company');
            const data = res.data?.company || {};
            setFormData({
                allowedIPs: data.allowedIPs || '',
                latitude: data.latitude ?? '',
                longitude: data.longitude ?? '',
                radius: data.radius ?? '100',
            });
        } catch (error: any) {
            setLoadError(error?.response?.data?.error || 'Failed to load attendance settings');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadSettings();
    }, [loadSettings]);

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        const latitude = formData.latitude === '' ? null : Number(formData.latitude);
        const longitude = formData.longitude === '' ? null : Number(formData.longitude);
        const radius = formData.radius === '' ? null : Number(formData.radius);

        if (latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) {
            setFormError('Latitude must be a number between -90 and 90.');
            return;
        }
        if (longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) {
            setFormError('Longitude must be a number between -180 and 180.');
            return;
        }
        if (radius !== null && (!Number.isInteger(radius) || radius < 0 || radius > 100000)) {
            setFormError('Radius must be a whole number between 0 and 100000 metres.');
            return;
        }
        setFormError('');
        setSaving(true);
        try {
            await api.put('/company', {
                allowedIPs: formData.allowedIPs,
                latitude,
                longitude,
                radius,
            });
            toast.success('Settings saved successfully');
            await loadSettings();
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to save settings');
        } finally {
            setSaving(false);
        }
    };

    const getCurrentLocation = () => {
        if (!navigator.geolocation) {
            toast.info('Geolocation is not supported in this browser');
            return;
        }
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                setFormData((prev) => ({
                    ...prev,
                    latitude: pos.coords.latitude.toFixed(6),
                    longitude: pos.coords.longitude.toFixed(6),
                }));
            },
            () => toast.info('Location access denied')
        );
    };

    if (loading) {
        return (
            <div className="p-6 max-w-4xl mx-auto flex flex-col items-center justify-center py-24" role="status">
                <LoadingSpinner size="lg" />
                <p className="mt-4 text-[12px] font-medium text-[#64748b]">Loading attendance settings…</p>
            </div>
        );
    }

    if (loadError) {
        return (
            <div className="p-6 max-w-4xl mx-auto">
                <ErrorState
                    title="Couldn't load attendance settings"
                    message={loadError}
                    onRetry={loadSettings}
                />
            </div>
        );
    }

    return (
        <div className="space-y-6 max-w-4xl mx-auto">
            <div>
                <h1 className="ent-page-title">Attendance settings</h1>
                <p className="ent-page-subtitle">Configure office IP allowlists and geofencing coordinates</p>
            </div>

            <div className="ent-card p-6">
                <form onSubmit={handleSave} className="space-y-8" noValidate>

                    {/* IP Restrictions */}
                    <div className="border-b border-slate-900/[0.06] pb-6">
                        <div className="flex items-center gap-2.5 mb-2">
                            <span className="w-8 h-8 rounded-lg bg-[#e8f2ff] text-[#1d4ed8] inline-flex items-center justify-center">
                                <Globe size={16} aria-hidden="true" />
                            </span>
                            <h2 className="text-[15px] font-semibold text-[#0f172a]">IP restrictions</h2>
                        </div>
                        <p className="text-[12.5px] text-[#64748b] mb-4">
                            Restrict check-in and check-out to specific IP addresses (e.g. office WiFi). Leave blank to allow all.
                        </p>
                        <div className="ent-form-group">
                            <label htmlFor="allowed-ips" className="ent-label">Allowed IPs (comma separated)</label>
                            <input
                                id="allowed-ips"
                                type="text"
                                value={formData.allowedIPs}
                                onChange={(e) => setFormData({ ...formData, allowedIPs: e.target.value })}
                                className="ent-input w-full"
                                placeholder="192.168.1.1, 203.0.113.5"
                            />
                        </div>
                    </div>

                    {/* Geofencing */}
                    <div>
                        <div className="flex items-center gap-2.5 mb-2">
                            <span className="w-8 h-8 rounded-lg bg-[#e6f7ee] text-[#15803d] inline-flex items-center justify-center">
                                <MapPin size={16} aria-hidden="true" />
                            </span>
                            <h2 className="text-[15px] font-semibold text-[#0f172a]">Geofencing</h2>
                        </div>
                        <p className="text-[12.5px] text-[#64748b] mb-4">
                            Restrict attendance check-in/out to a geographic radius. Clear the coordinates and save to disable.
                        </p>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                            <div className="ent-form-group">
                                <label htmlFor="office-latitude" className="ent-label">Latitude</label>
                                <input
                                    id="office-latitude"
                                    type="number"
                                    min={-90}
                                    max={90}
                                    step="any"
                                    value={formData.latitude}
                                    onChange={(e) => setFormData({ ...formData, latitude: e.target.value })}
                                    className="ent-input w-full tabular-nums"
                                    placeholder="e.g. 28.6139"
                                />
                            </div>
                            <div className="ent-form-group">
                                <label htmlFor="office-longitude" className="ent-label">Longitude</label>
                                <input
                                    id="office-longitude"
                                    type="number"
                                    min={-180}
                                    max={180}
                                    step="any"
                                    value={formData.longitude}
                                    onChange={(e) => setFormData({ ...formData, longitude: e.target.value })}
                                    className="ent-input w-full tabular-nums"
                                    placeholder="e.g. 77.2090"
                                />
                            </div>
                        </div>

                        <div className="mt-3">
                            <button
                                type="button"
                                onClick={getCurrentLocation}
                                className="btn-secondary !py-1.5 !px-3 text-xs inline-flex items-center gap-1.5"
                            >
                                <Crosshair size={13.5} aria-hidden="true" /> Use current location
                            </button>
                        </div>

                        <div className="mt-4 ent-form-group">
                            <label htmlFor="allowed-radius" className="ent-label">Allowed radius (metres)</label>
                            <input
                                id="allowed-radius"
                                type="number"
                                min={0}
                                max={100000}
                                step={1}
                                value={formData.radius}
                                onChange={(e) => setFormData({ ...formData, radius: e.target.value })}
                                className="ent-input w-44 tabular-nums"
                                placeholder="100"
                            />
                            <span className="text-[11.5px] text-[#64748b] block mt-1">Empty resets to the default of 100 m.</span>
                        </div>
                    </div>

                    {formError && (
                        <p role="alert" className="flex items-center gap-2 text-[11px] font-bold text-rose-700">
                            <AlertTriangle size={13} aria-hidden="true" />
                            {formError}
                        </p>
                    )}

                    <div className="flex justify-end pt-4">
                        <button
                            type="submit"
                            disabled={saving}
                            className="btn-primary flex items-center space-x-2 disabled:opacity-50 disabled:pointer-events-none"
                        >
                            {saving ? <LoadingSpinner size="sm" /> : <Save size={18} aria-hidden="true" />}
                            <span>{saving ? 'Saving…' : 'Save Settings'}</span>
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
