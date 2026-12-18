'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';

import { useCallback, useEffect, useState } from 'react';
import api from '@/lib/api';
import { Save, MapPin, Globe, Crosshair, AlertTriangle, RefreshCw } from 'lucide-react';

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
                <p className="mt-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Loading attendance settings…</p>
            </div>
        );
    }

    if (loadError) {
        return (
            <div className="p-6 max-w-4xl mx-auto">
                <div role="alert" className="ent-card p-10 flex flex-col items-center text-center gap-4">
                    <AlertTriangle className="w-8 h-8 text-amber-500" aria-hidden="true" />
                    <p className="text-[11px] font-bold text-gray-500">{loadError}</p>
                    <button type="button" onClick={loadSettings} className="btn-secondary flex items-center gap-2">
                        <RefreshCw size={12} aria-hidden="true" /> Retry
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="p-6 max-w-4xl mx-auto">
            <h2 className="text-2xl font-bold text-gray-800 mb-6">Attendance Settings</h2>

            <div className="ent-card p-6">
                <form onSubmit={handleSave} className="space-y-8" noValidate>

                    {/* IP Restrictions */}
                    <div className="border-b border-slate-100 pb-6">
                        <div className="flex items-center mb-4">
                            <Globe className="text-primary-600 mr-2" size={24} aria-hidden="true" />
                            <h3 className="text-lg font-medium text-gray-900">IP Restrictions</h3>
                        </div>
                        <p className="text-sm text-gray-500 mb-4">
                            Restrict check-in/out to specific IP addresses (e.g., Office WiFi). Leave blank to allow all.
                        </p>
                        <div>
                            <label htmlFor="allowed-ips" className="block text-sm font-medium text-gray-700">Allowed IPs (Comma separated)</label>
                            <input
                                id="allowed-ips"
                                type="text"
                                value={formData.allowedIPs}
                                onChange={(e) => setFormData({ ...formData, allowedIPs: e.target.value })}
                                className="ent-input mt-1 w-full"
                                placeholder="192.168.1.1, 203.0.113.5"
                            />
                        </div>
                    </div>

                    {/* Geofencing */}
                    <div>
                        <div className="flex items-center mb-4">
                            <MapPin className="text-primary-600 mr-2" size={24} aria-hidden="true" />
                            <h3 className="text-lg font-medium text-gray-900">Geofencing</h3>
                        </div>
                        <p className="text-sm text-gray-500 mb-4">
                            Restrict check-in/out to a specific geographic location. Clear the coordinates and save to disable.
                        </p>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div>
                                <label htmlFor="office-latitude" className="block text-sm font-medium text-gray-700">Latitude</label>
                                <input
                                    id="office-latitude"
                                    type="number"
                                    min={-90}
                                    max={90}
                                    step="any"
                                    value={formData.latitude}
                                    onChange={(e) => setFormData({ ...formData, latitude: e.target.value })}
                                    className="ent-input mt-1 w-full"
                                    placeholder="e.g. 28.6139"
                                />
                            </div>
                            <div>
                                <label htmlFor="office-longitude" className="block text-sm font-medium text-gray-700">Longitude</label>
                                <input
                                    id="office-longitude"
                                    type="number"
                                    min={-180}
                                    max={180}
                                    step="any"
                                    value={formData.longitude}
                                    onChange={(e) => setFormData({ ...formData, longitude: e.target.value })}
                                    className="ent-input mt-1 w-full"
                                    placeholder="e.g. 77.2090"
                                />
                            </div>
                        </div>

                        <div className="mt-2">
                            <button
                                type="button"
                                onClick={getCurrentLocation}
                                className="text-sm text-primary-600 hover:text-primary-800 font-medium flex items-center gap-1.5"
                            >
                                <Crosshair size={14} aria-hidden="true" /> Use Current Location
                            </button>
                        </div>

                        <div className="mt-4">
                            <label htmlFor="allowed-radius" className="block text-sm font-medium text-gray-700">Allowed Radius (metres)</label>
                            <input
                                id="allowed-radius"
                                type="number"
                                min={0}
                                max={100000}
                                step={1}
                                value={formData.radius}
                                onChange={(e) => setFormData({ ...formData, radius: e.target.value })}
                                className="ent-input mt-1 w-40"
                                placeholder="100"
                            />
                            <span className="text-[10px] text-gray-400 font-bold block mt-1">Empty resets to the default of 100 m.</span>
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
