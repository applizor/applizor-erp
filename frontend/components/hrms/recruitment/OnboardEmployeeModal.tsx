'use client';

import React from 'react';

import { useState, useEffect } from 'react';
import { Candidate, OfferLetter } from '@/lib/api/recruitment';
import { departmentsApi, Department, positionsApi, Position } from '@/lib/api/hrms';
import AlertDialog from '@/components/ui/AlertDialog';
import { User, Briefcase, Calendar, Shield, Lock } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import { InfoGrid, InfoField } from '@/components/ui/DetailBentoPrimitives';

interface OnboardEmployeeModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSubmit: (data: any) => Promise<void>;
    candidate: Candidate;
    offer: OfferLetter | null;
}

export default function OnboardEmployeeModal({ isOpen, onClose, onSubmit, candidate, offer }: OnboardEmployeeModalProps) {
    const [submitting, setSubmitting] = useState(false);
    const [departments, setDepartments] = useState<Department[]>([]);
    const [positions, setPositions] = useState<Position[]>([]);

    // Alert dialog state
    const [alertDialog, setAlertDialog] = useState<{
        isOpen: boolean;
        type: 'success' | 'error' | 'warning' | 'info';
        title?: string;
        message: string;
    }>({ isOpen: false, type: 'info', message: '' });

    const [formData, setFormData] = useState({
        employeeId: '',
        password: '',
        confirmPassword: '',
        firstName: '',
        lastName: '',
        email: '',
        phone: '',
        departmentId: '',
        positionId: '',
        dateOfJoining: '',
        candidateId: ''
    });

    useEffect(() => {
        if (isOpen) {
            loadMetaData();
            // Pre-fill data
            setFormData(prev => ({
                ...prev,
                firstName: candidate.firstName,
                lastName: candidate.lastName,
                email: candidate.email,
                phone: candidate.phone || '',
                candidateId: candidate.id,
                dateOfJoining: offer?.startDate ? new Date(offer.startDate).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]
            }));
        }
    }, [isOpen, candidate, offer]);

    const loadMetaData = async () => {
        try {
            const [depts, pos] = await Promise.all([
                departmentsApi.getAll(),
                positionsApi.getAll()
            ]);
            setDepartments(depts);
            setPositions(pos);

            // smart match department
            if (offer && offer.department) {
                const deptName = offer.department;
                const matchedDept = depts.find((d: Department) => d.name.toLowerCase() === deptName.toLowerCase());
                if (matchedDept) {
                    setFormData(prev => ({ ...prev, departmentId: matchedDept.id }));
                }
            }
        } catch (error) {
            console.error('Failed to load metadata', error);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (formData.password !== formData.confirmPassword) {
            setAlertDialog({
                isOpen: true,
                type: 'error',
                title: 'Password Mismatch',
                message: 'Passwords do not match'
            });
            return;
        }

        try {
            setSubmitting(true);
            await onSubmit({
                ...formData,
                status: 'active'
            });
            onClose();
        } catch (error) {
            console.error('Failed to onboard:', error);
            setAlertDialog({
                isOpen: true,
                type: 'error',
                title: 'Onboarding Failed',
                message: 'Failed to onboard employee. Please check inputs.'
            });
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Dialog isOpen={isOpen} onClose={onClose} title="Onboard employee" subtitle="Create employee profile and login credentials" maxWidth="2xl">
            <form onSubmit={handleSubmit} className="space-y-6">
                <div className="space-y-3.5">
                    <div className="flex items-center gap-3">
                        <span className="h-px bg-slate-900/[0.06] flex-1" />
                        <span className="text-[12px] font-medium text-[#64748b]">Personal details</span>
                        <span className="h-px bg-slate-900/[0.06] flex-1" />
                    </div>
                    <InfoGrid columns={2}>
                        <InfoField label="First name" value={formData.firstName || '—'} />
                        <InfoField label="Last name" value={formData.lastName || '—'} />
                        <InfoField label="Email" value={formData.email || '—'} />
                        <InfoField label="Phone" value={formData.phone || '—'} />
                    </InfoGrid>
                </div>

                <div className="space-y-3.5">
                    <div className="flex items-center gap-3">
                        <span className="h-px bg-slate-900/[0.06] flex-1" />
                        <span className="text-[12px] font-medium text-[#64748b]">Employment details</span>
                        <span className="h-px bg-slate-900/[0.06] flex-1" />
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="ent-form-group">
                            <label className="ent-label">Employee ID <span className="text-[#be123c]">*</span></label>
                            <input
                                type="text"
                                required
                                placeholder="e.g. EMP001"
                                value={formData.employeeId}
                                onChange={e => setFormData({ ...formData, employeeId: e.target.value })}
                                className="ent-input w-full"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Joining date <span className="text-[#be123c]">*</span></label>
                            <input
                                type="date"
                                required
                                value={formData.dateOfJoining}
                                onChange={e => setFormData({ ...formData, dateOfJoining: e.target.value })}
                                className="ent-input w-full"
                            />
                        </div>

                        <div className="ent-form-group">
                            <CustomSelect
                                label="Department"
                                value={formData.departmentId}
                                onChange={(val) => setFormData({ ...formData, departmentId: val })}
                                options={[
                                    { label: 'Select department', value: '' },
                                    ...departments.map(d => ({ label: d.name, value: d.id }))
                                ]}
                                placeholder="Select department"
                                className="w-full"
                            />
                        </div>
                        <div className="ent-form-group">
                            <CustomSelect
                                label="Position"
                                value={formData.positionId}
                                onChange={(val) => setFormData({ ...formData, positionId: val })}
                                options={[
                                    { label: 'Select position', value: '' },
                                    ...positions
                                        .filter(p => !formData.departmentId || p.departmentId === formData.departmentId)
                                        .map(p => ({ label: p.title, value: p.id }))
                                ]}
                                placeholder="Select position"
                                className="w-full"
                            />
                        </div>
                    </div>
                </div>

                <div className="pt-4 border-t border-slate-900/[0.06] space-y-3.5">
                    <h4 className="text-[12.5px] font-semibold text-[#0f172a] flex items-center gap-2">
                        <span className="w-7 h-7 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0" aria-hidden="true">
                            <Shield size={13} />
                        </span>
                        Login credentials
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="ent-form-group">
                            <label className="ent-label">Password <span className="text-[#be123c]">*</span></label>
                            <div className="relative">
                                <Lock size={13} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" />
                                <input
                                    type="password"
                                    required
                                    minLength={6}
                                    value={formData.password}
                                    onChange={e => setFormData({ ...formData, password: e.target.value })}
                                    className="ent-input w-full pl-9"
                                />
                            </div>
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Confirm password <span className="text-[#be123c]">*</span></label>
                            <div className="relative">
                                <Lock size={13} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" />
                                <input
                                    type="password"
                                    required
                                    minLength={6}
                                    value={formData.confirmPassword}
                                    onChange={e => setFormData({ ...formData, confirmPassword: e.target.value })}
                                    className="ent-input w-full pl-9"
                                />
                            </div>
                        </div>
                    </div>
                </div>

                <div className="flex justify-end gap-2.5 pt-4 border-t border-slate-900/[0.06]">
                    <button
                        type="button"
                        onClick={onClose}
                        className="btn-secondary whitespace-nowrap"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        disabled={submitting}
                        className="btn-primary whitespace-nowrap"
                    >
                        {submitting ? 'Onboarding…' : 'Complete onboarding'}
                    </button>
                </div>
            </form>

            {/* Alert Dialog */}
            <AlertDialog
                isOpen={alertDialog.isOpen}
                onClose={() => setAlertDialog({ ...alertDialog, isOpen: false })}
                type={alertDialog.type}
                title={alertDialog.title}
                message={alertDialog.message}
            />
        </Dialog>
    );
}
