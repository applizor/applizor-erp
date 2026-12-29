'use client';

import { useEffect, useState, useRef } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { ArrowLeft, Plus, Users } from 'lucide-react';
import { z } from 'zod';
import { getBaseUrl } from '@/lib/utils/url';
import { clientsApi } from '@/lib/api/clients';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';
import PageHeader from '@/components/ui/PageHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { QuickAddModal } from '@/components/ui/QuickAddModal';
import { CustomSelect } from '@/components/ui/CustomSelect';

const SERVER_URL = getBaseUrl();

const clientSchema = z.object({
    salutation: z.string().optional(),
    name: z.string().min(2, "Client/Company name is required"),
    email: z.string().email("Invalid email address").optional().or(z.literal('')),
    phone: z.string().min(10, "Phone number must be at least 10 digits").optional().or(z.literal('')),
    mobile: z.string().optional(),
    password: z.string().optional(),
    country: z.string().default('India'),
    currency: z.string().default('INR'),
    gender: z.enum(['male', 'female', 'other']).optional(),
    language: z.string().default('English'),
    categoryId: z.string().optional(),
    subCategoryId: z.string().optional(),
    receiveNotifications: z.boolean().default(true),
    portalAccess: z.boolean().default(false),

    companyName: z.string().optional(),
    website: z.string().optional(),
    taxName: z.string().optional(),
    gstin: z.string().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, "Invalid GSTIN format").optional().or(z.literal('')),
    pan: z.string().regex(/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/, "Invalid PAN format").optional().or(z.literal('')),
    tan: z.string().regex(/^[A-Z]{4}[0-9]{5}[A-Z]{1}$/, "Invalid TAN format").optional().or(z.literal('')),
    address: z.string().optional(),
    shippingAddress: z.string().optional(),
    city: z.string().optional(),
    state: z.string().optional(),
    pincode: z.string().optional(),
    notes: z.string().optional(),
    clientType: z.enum(['customer', 'vendor', 'partner']).default('customer'),
    status: z.enum(['active', 'inactive']).default('active'),
    profilePicture: z.string().optional(),
    companyLogo: z.string().optional(),
});

type ClientFormData = z.infer<typeof clientSchema>;

export default function EditClientPage() {
    const { can, user } = usePermission();

    if (user && !can('Client', 'update')) {
        return <AccessDenied />;
    }

    return <EditClientForm />;
}

function EditClientForm() {
    const router = useRouter();
    const params = useParams();
    const toast = useToast();
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [errors, setErrors] = useState<Partial<Record<keyof ClientFormData, string>>>({});
    const [categories, setCategories] = useState<any[]>([]);
    const [subCategories, setSubCategories] = useState<any[]>([]);
    const [catModal, setCatModal] = useState(false);
    const [subCatModal, setSubCatModal] = useState(false);

    const [uploadingProfile, setUploadingProfile] = useState(false);
    const [uploadingLogo, setUploadingLogo] = useState(false);

    const profileInputRef = useRef<HTMLInputElement>(null);
    const logoInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        loadCategories();
    }, []);

    const loadCategories = async () => {
        try {
            const response = await clientsApi.getCategories();
            setCategories(response.data?.categories || []);
        } catch (error) {
            console.error('Failed to load categories', error);
        }
    };

    const loadSubCategories = async (catId: string) => {
        if (!catId) {
            setSubCategories([]);
            return;
        }
        try {
            const response = await clientsApi.getSubCategories(catId);
            setSubCategories(response.data?.subCategories || []);
        } catch (error) {
            console.error('Failed to load sub-categories', error);
        }
    };

    const handleAddCategory = async (name: string) => {
        try {
            await clientsApi.createCategory({ name });
            toast.success('Category added');
            loadCategories();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to create category');
            throw error;
        }
    };

    const handleAddSubCategory = async (name: string) => {
        if (!formData.categoryId) {
            toast.error('Select a primary category first');
            return;
        }
        try {
            await clientsApi.createSubCategory({ categoryId: formData.categoryId, name });
            toast.success('Sub-category added');
            loadSubCategories(formData.categoryId);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to create sub-category');
            throw error;
        }
    };

    const [formData, setFormData] = useState<ClientFormData>({
        salutation: '',
        name: '',
        email: '',
        phone: '',
        mobile: '',
        password: '',
        country: 'India',
        currency: 'INR',
        gender: 'male',
        language: 'English',
        categoryId: '',
        subCategoryId: '',
        receiveNotifications: true,
        portalAccess: false,
        website: '',
        taxName: '',
        gstin: '',
        pan: '',
        tan: '',
        address: '',
        shippingAddress: '',
        city: '',
        state: '',
        pincode: '',
        notes: '',
        clientType: 'customer',
        status: 'active',
        profilePicture: '',
        companyLogo: '',
    });

    useEffect(() => {
        if (params.id) {
            loadClient(params.id as string);
        }
    }, [params.id]);

    const loadClient = async (id: string) => {
        try {
            const response = await clientsApi.getById(id);
            const data = response.client || response;
            setFormData({
                salutation: data.salutation || '',
                name: data.name || '',
                email: data.email || '',
                phone: data.phone || '',
                mobile: data.mobile || '',
                password: '',
                country: data.country || 'India',
                currency: data.currency || 'INR',
                gender: data.gender || 'male',
                language: data.language || 'English',
                categoryId: data.categoryId || '',
                subCategoryId: data.subCategoryId || '',
                receiveNotifications: data.receiveNotifications ?? true,
                portalAccess: data.portalAccess || false,
                companyName: data.companyName || '',
                website: data.website || '',
                taxName: data.taxName || '',
                gstin: data.gstin || '',
                pan: data.pan || '',
                tan: data.tan || '',
                address: data.address || '',
                shippingAddress: data.shippingAddress || '',
                city: data.city || '',
                state: data.state || '',
                pincode: data.pincode || '',
                notes: data.notes || '',
                clientType: data.clientType || 'customer',
                status: data.status || 'active',
                profilePicture: data.profilePicture || '',
                companyLogo: data.companyLogo || '',
            });
            if (data.categoryId) {
                loadSubCategories(data.categoryId);
            }
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to load client');
            router.push('/clients');
        } finally {
            setLoading(false);
        }
    };

    const validateField = (field: keyof ClientFormData, value: any) => {
        try {
            // @ts-ignore
            clientSchema.pick({ [field]: true }).parse({ [field]: value });
            setErrors({ ...errors, [field]: undefined });
            return true;
        } catch (error) {
            if (error instanceof z.ZodError) {
                setErrors({ ...errors, [field]: error.errors[0].message });
            }
            return false;
        }
    };

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>, type: 'profile' | 'logo') => {
        const file = e.target.files?.[0];
        if (!file) return;

        const uploadBody = new FormData();
        uploadBody.append('image', file);

        if (type === 'profile') setUploadingProfile(true);
        else setUploadingLogo(true);

        try {
            const res = type === 'profile'
                ? await clientsApi.uploadProfile(uploadBody)
                : await clientsApi.uploadLogo(uploadBody);

            setFormData(prev => ({
                ...prev,
                [type === 'profile' ? 'profilePicture' : 'companyLogo']: res.data.filePath
            }));
            toast.success(`${type === 'profile' ? 'Profile photo' : 'Company logo'} uploaded`);
        } catch (error: any) {
            toast.error('Upload failed: ' + (error.response?.data?.error || 'Unknown error'));
        } finally {
            if (type === 'profile') setUploadingProfile(false);
            else setUploadingLogo(false);
        }
    };

    const handleChange = (field: keyof ClientFormData, value: any) => {
        setFormData({ ...formData, [field]: value });
        if (field === 'categoryId') {
            loadSubCategories(value);
            setFormData(prev => ({ ...prev, categoryId: value, subCategoryId: '' }));
        }
        if (errors[field]) {
            validateField(field, value);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        try {
            clientSchema.parse(formData);
            setErrors({});
        } catch (error) {
            if (error instanceof z.ZodError) {
                const formattedErrors: any = {};
                error.errors.forEach(err => {
                    formattedErrors[err.path[0]] = err.message;
                });
                setErrors(formattedErrors);
                toast.error("Please fix the errors in the form");
                return;
            }
        }

        setSaving(true);
        try {
            await clientsApi.update(params.id as string, formData);
            toast.success('Client profile updated');
            router.push(`/clients/${params.id}`);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to update client');
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-[360px]">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    return (
        <div className="max-w-6xl mx-auto pb-24 space-y-5">
            <PageHeader
                title="Edit client"
                subtitle="Update contact details, portal access, and billing information"
                icon={Users}
                actions={
                    <>
                        <button type="button" onClick={() => router.back()} className="btn-secondary gap-1.5 whitespace-nowrap">
                            <ArrowLeft size={14} aria-hidden="true" />
                            Back
                        </button>
                        <button type="button" onClick={handleSubmit} disabled={saving} className="btn-primary whitespace-nowrap">
                            {saving && <LoadingSpinner size="sm" className="mr-2" />}
                            {saving ? 'Saving...' : 'Save changes'}
                        </button>
                    </>
                }
            />

            <form onSubmit={handleSubmit} className="space-y-6">
                {/* Account Details Section */}
                <div className="ent-card overflow-hidden">
                    <div className="px-6 py-4 bg-white/40 border-b border-slate-900/[0.06]">
                        <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Account details</h2>
                    </div>
                    <div className="p-6 md:p-8 grid grid-cols-1 md:grid-cols-4 gap-x-5 gap-y-6">
                        <div className="ent-form-group">
                            <CustomSelect
                                label="Salutation"
                                searchable={false}
                                options={[
                                    { label: 'None', value: '' },
                                    { label: 'Mr.', value: 'Mr.' },
                                    { label: 'Mrs.', value: 'Mrs.' },
                                    { label: 'Ms.', value: 'Ms.' },
                                    { label: 'Dr.', value: 'Dr.' }
                                ]}
                                value={formData.salutation || ''}
                                onChange={val => handleChange('salutation', val)}
                                className="w-full"
                            />
                        </div>
                        <div className="md:col-span-2 ent-form-group">
                            <label className="ent-label">Client name <span className="text-rose-500">*</span></label>
                            <input type="text" value={formData.name} onChange={e => handleChange('name', e.target.value)} className="ent-input" placeholder="e.g. John Doe" />
                            {errors.name && <p className="text-[11.5px] font-medium text-[#be123c] mt-1">{errors.name}</p>}
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Email</label>
                            <input type="email" value={formData.email} onChange={e => handleChange('email', e.target.value)} className="ent-input" placeholder="e.g. johndoe@example.com" />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Update password</label>
                            <input type="password" value={formData.password} onChange={e => handleChange('password', e.target.value)} className="ent-input" placeholder="••••••••" />
                            <p className="text-[11px] text-[#64748b] mt-1">Leave blank to keep existing password</p>
                        </div>

                        <div className="ent-form-group">
                            <CustomSelect
                                label="Country"
                                options={[
                                    { label: 'India', value: 'India' },
                                    { label: 'United States', value: 'United States' },
                                    { label: 'United Kingdom', value: 'United Kingdom' },
                                    { label: 'Australia', value: 'Australia' },
                                    { label: 'Canada', value: 'Canada' },
                                    { label: 'Germany', value: 'Germany' },
                                    { label: 'France', value: 'France' },
                                    { label: 'UAE', value: 'UAE' },
                                    { label: 'Singapore', value: 'Singapore' }
                                ]}
                                value={formData.country}
                                onChange={val => handleChange('country', val)}
                                className="w-full"
                            />
                        </div>

                        <div className="ent-form-group">
                            <CustomSelect
                                label="Currency"
                                searchable={false}
                                options={[
                                    { label: 'INR - Indian Rupee', value: 'INR' },
                                    { label: 'USD - US Dollar', value: 'USD' },
                                    { label: 'EUR - Euro', value: 'EUR' },
                                    { label: 'GBP - British Pound', value: 'GBP' },
                                    { label: 'AUD - Australian Dollar', value: 'AUD' },
                                    { label: 'CAD - Canadian Dollar', value: 'CAD' },
                                    { label: 'SGD - Singapore Dollar', value: 'SGD' },
                                    { label: 'AED - UAE Dirham', value: 'AED' }
                                ]}
                                value={formData.currency}
                                onChange={val => handleChange('currency', val)}
                                className="w-full"
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Mobile</label>
                            <div className="flex gap-2">
                                <div className="w-16"><input type="text" value="+91" readOnly className="ent-input text-center" /></div>
                                <input type="text" value={formData.mobile} onChange={e => handleChange('mobile', e.target.value)} className="ent-input flex-1" placeholder="e.g. 9876543210" />
                            </div>
                        </div>

                        <div
                            onClick={() => profileInputRef.current?.click()}
                            className="row-span-2 border border-dashed border-slate-900/[0.14] rounded-xl flex flex-col items-center justify-center p-4 bg-white/60 hover:bg-white transition-colors cursor-pointer group relative overflow-hidden min-h-[130px]"
                        >
                            {formData.profilePicture ? (
                                <img src={`${SERVER_URL}${formData.profilePicture}`} className="absolute inset-0 w-full h-full object-cover" alt="Profile" />
                            ) : uploadingProfile ? (
                                <LoadingSpinner />
                            ) : (
                                <>
                                    <div className="w-11 h-11 rounded-full bg-white shadow-sm flex items-center justify-center mb-2 group-hover:scale-105 transition-transform">
                                        <Plus size={20} className="text-[#475569]" aria-hidden="true" />
                                    </div>
                                    <p className="text-[12px] font-medium text-[#475569]">Profile photo</p>
                                </>
                            )}
                            <input type="file" ref={profileInputRef} className="hidden" accept="image/*" onChange={(e) => handleFileUpload(e, 'profile')} />
                        </div>

                        <div className="ent-form-group">
                            <CustomSelect
                                label="Gender"
                                searchable={false}
                                options={[
                                    { label: 'Male', value: 'male' },
                                    { label: 'Female', value: 'female' },
                                    { label: 'Other', value: 'other' }
                                ]}
                                value={formData.gender || 'male'}
                                onChange={val => handleChange('gender', val)}
                                className="w-full"
                            />
                        </div>

                        <div className="ent-form-group">
                            <CustomSelect
                                label="Language"
                                searchable={false}
                                options={[
                                    { label: 'English', value: 'English' },
                                    { label: 'Hindi', value: 'Hindi' }
                                ]}
                                value={formData.language}
                                onChange={val => handleChange('language', val)}
                                className="w-full"
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Client category</label>
                            <div className="flex gap-2">
                                <CustomSelect
                                    options={[
                                        { label: 'Select category', value: '' },
                                        ...categories.map(cat => ({ label: cat.name, value: cat.id }))
                                    ]}
                                    value={formData.categoryId || ''}
                                    onChange={val => handleChange('categoryId', val)}
                                    className="flex-1"
                                />
                                <button type="button" onClick={() => setCatModal(true)} className="btn-secondary h-9 px-3 text-[12px]">Add</button>
                            </div>
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Client sub-category</label>
                            <div className="flex gap-2">
                                <CustomSelect
                                    options={[
                                        { label: 'Select sub-category', value: '' },
                                        ...subCategories.map(sub => ({ label: sub.name, value: sub.id }))
                                    ]}
                                    value={formData.subCategoryId || ''}
                                    onChange={val => handleChange('subCategoryId', val)}
                                    className="flex-1"
                                />
                                <button type="button" onClick={() => setSubCatModal(true)} className="btn-secondary h-9 px-3 text-[12px]">Add</button>
                            </div>
                        </div>

                        <div className="md:col-span-2 ent-form-group">
                            <label className="ent-label">Portal login allowed?</label>
                            <div className="flex gap-6 mt-2">
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input type="radio" checked={formData.portalAccess === true} onChange={() => handleChange('portalAccess', true)} className="w-4 h-4 text-[#111827]" />
                                    <span className="text-[13px] font-medium text-[#334155]">Yes</span>
                                </label>
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input type="radio" checked={formData.portalAccess === false} onChange={() => handleChange('portalAccess', false)} className="w-4 h-4 text-[#111827]" />
                                    <span className="text-[13px] font-medium text-[#334155]">No</span>
                                </label>
                            </div>
                        </div>

                        <div className="md:col-span-2 ent-form-group">
                            <label className="ent-label">Receive email notifications?</label>
                            <div className="flex gap-6 mt-2">
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input type="radio" checked={formData.receiveNotifications === true} onChange={() => handleChange('receiveNotifications', true)} className="w-4 h-4 text-[#111827]" />
                                    <span className="text-[13px] font-medium text-[#334155]">Yes</span>
                                </label>
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input type="radio" checked={formData.receiveNotifications === false} onChange={() => handleChange('receiveNotifications', false)} className="w-4 h-4 text-[#111827]" />
                                    <span className="text-[13px] font-medium text-[#334155]">No</span>
                                </label>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Company Details Section */}
                <div className="ent-card overflow-hidden">
                    <div className="px-6 py-4 bg-white/40 border-b border-slate-900/[0.06]">
                        <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Company &amp; billing details</h2>
                    </div>
                    <div className="p-6 md:p-8 grid grid-cols-1 md:grid-cols-4 gap-x-5 gap-y-6">
                        <div className="ent-form-group">
                            <label className="ent-label">Company name</label>
                            <input type="text" value={formData.companyName} onChange={e => handleChange('companyName', e.target.value)} className="ent-input" placeholder="e.g. Acme Corporation" />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Website</label>
                            <input type="text" value={formData.website} onChange={e => handleChange('website', e.target.value)} className="ent-input" placeholder="https://www.example.com" />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Tax name</label>
                            <input type="text" value={formData.taxName} onChange={e => handleChange('taxName', e.target.value)} className="ent-input" placeholder="GST/VAT" />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">GST / VAT number</label>
                            <input type="text" value={formData.gstin} onChange={e => handleChange('gstin', e.target.value.toUpperCase())} className="ent-input font-mono" placeholder="18AABCU960XXXXX" />
                            {errors.gstin && <p className="text-[11.5px] font-medium text-[#be123c] mt-1">{errors.gstin}</p>}
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">PAN number</label>
                            <input type="text" value={formData.pan} onChange={e => handleChange('pan', e.target.value.toUpperCase())} className="ent-input font-mono" placeholder="ABCDE1234F" maxLength={10} />
                            {errors.pan && <p className="text-[11.5px] font-medium text-[#be123c] mt-1">{errors.pan}</p>}
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">TAN number</label>
                            <input type="text" value={formData.tan} onChange={e => handleChange('tan', e.target.value.toUpperCase())} className="ent-input font-mono" placeholder="ABCD12345E" maxLength={10} />
                            {errors.tan && <p className="text-[11.5px] font-medium text-[#be123c] mt-1">{errors.tan}</p>}
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Postal code</label>
                            <input type="text" value={formData.pincode} onChange={e => handleChange('pincode', e.target.value)} className="ent-input" placeholder="90250" />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">City</label>
                            <input type="text" value={formData.city} onChange={e => handleChange('city', e.target.value)} className="ent-input" />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">State</label>
                            <input type="text" value={formData.state} onChange={e => handleChange('state', e.target.value)} className="ent-input" />
                        </div>

                        <div className="md:col-span-2 ent-form-group">
                            <label className="ent-label">Billing address</label>
                            <textarea rows={3} value={formData.address} onChange={e => handleChange('address', e.target.value)} className="ent-textarea resize-none" />
                        </div>
                        <div className="md:col-span-2 ent-form-group">
                            <label className="ent-label">Shipping address</label>
                            <textarea rows={3} value={formData.shippingAddress} onChange={e => handleChange('shippingAddress', e.target.value)} className="ent-textarea resize-none" />
                        </div>

                        <div className="md:col-span-3 ent-form-group">
                            <label className="ent-label">Notes</label>
                            <textarea rows={4} value={formData.notes} onChange={e => handleChange('notes', e.target.value)} className="ent-textarea resize-none" />
                        </div>

                        <div
                            onClick={() => logoInputRef.current?.click()}
                            className="md:col-span-1 border border-dashed border-slate-900/[0.14] rounded-xl flex flex-col items-center justify-center p-6 bg-white/60 hover:bg-white transition-colors cursor-pointer group relative overflow-hidden min-h-[120px]"
                        >
                            {formData.companyLogo ? (
                                <img src={`${SERVER_URL}${formData.companyLogo}`} className="absolute inset-0 w-full h-full object-contain p-2" alt="Logo" />
                            ) : uploadingLogo ? (
                                <LoadingSpinner />
                            ) : (
                                <>
                                    <div className="w-11 h-11 rounded-full bg-white shadow-sm flex items-center justify-center mb-2 group-hover:scale-105 transition-transform">
                                        <Plus size={20} className="text-[#475569]" aria-hidden="true" />
                                    </div>
                                    <p className="text-[12px] font-medium text-[#475569] text-center">Company logo</p>
                                </>
                            )}
                            <input type="file" ref={logoInputRef} className="hidden" accept="image/*" onChange={(e) => handleFileUpload(e, 'logo')} />
                        </div>
                    </div>
                </div>
            </form>

            <QuickAddModal
                isOpen={catModal}
                onClose={() => setCatModal(false)}
                onAdd={handleAddCategory}
                title="Add client category"
                label="Category name"
                placeholder="e.g. Strategic Partner, Vendor..."
            />

            <QuickAddModal
                isOpen={subCatModal}
                onClose={() => setSubCatModal(false)}
                onAdd={handleAddSubCategory}
                title="Add client sub-category"
                label="Sub-category name"
                placeholder="e.g. Infrastructure, Consultancy..."
            />
        </div>
    );
}
