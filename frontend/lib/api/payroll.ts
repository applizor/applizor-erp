import type { AxiosResponse } from 'axios';
import api from '../api';

export interface SalaryComponent {
    id: string;
    name: string;
    type: 'earning' | 'deduction';
    calculationType: 'flat' | 'percentage_basic';
    defaultValue: number;
    isActive: boolean;
    ledgerAccountId?: string;
    createdAt?: string;
    updatedAt?: string;
}

export interface Payroll {
    id: string;
    employee: {
        firstName: string;
        lastName: string;
        employeeId: string;
        department?: { name: string };
    };
    month: number;
    year: number;
    grossSalary: number;
    deductions: number;
    totalDeductions?: number; // backwards compat
    netSalary: number;
    status: 'draft' | 'processed' | 'paid';
    processedAt: string;
    earningsBreakdown?: Record<string, number>;
    deductionsBreakdown?: Record<string, number>;
}

export interface EmployeeSalaryStructure {
    employeeId: string;
    ctc: number;
    breakdown: Record<string, number>;
}

export interface SalaryTemplate {
    id: string;
    name: string;
    description?: string;
}

/** Payroll register export status filter (the backend default is `all`). */
export type PayrollRegisterStatus = 'draft' | 'processed' | 'paid' | 'all';

/** GET /payroll/compliance/preflight?type&month&year */
export interface CompliancePreflightResult {
    country: string;
    exporterType: string;
    /** Company-level fields needed by the exporter but missing (e.g. company tax ids). */
    companyMissing: string[];
    /** All active employees; `missing` may be empty when nothing is missing for that employee. */
    employees: Array<{ id: string; name: string; missing: string[] }>;
}

export const payrollApi = {
    // ... items ...
    getList: async (month: number, year: number) => {
        const response = await api.get<Payroll[]>(`/payroll/list?month=${month}&year=${year}`);
        return response.data;
    },

    getTemplates: async () => {
        const response = await api.get<SalaryTemplate[]>('/payroll/templates');
        return response.data;
    },

    previewTemplate: async (templateId: string, ctc: number) => {
        const response = await api.post<Record<string, number>>('/payroll/templates/preview', { templateId, ctc });
        return response.data;
    },

    getMine: async () => {
        const response = await api.get<Payroll[]>('/payroll/mine');
        return response.data;
    },

    approve: async (id: string) => {
        const response = await api.post(`/payroll/${id}/approve`);
        return response.data;
    },

    downloadPayslip: async (id: string) => {
        const response = await api.get(`/payroll/${id}/payslip`, { responseType: 'blob' });
        return response.data;
    },

    emailPayslip: async (id: string) => {
        const response = await api.post(`/payroll/${id}/email-payslip`);
        return response.data;
    },

    // Structure
    getStructure: async (employeeId: string) => {
        const response = await api.get(`/payroll/structure/${employeeId}`);
        return response.data;
    },

    saveStructure: async (employeeId: string, data: any) => {
        const response = await api.post(`/payroll/structure/${employeeId}`, data);
        return response.data;
    },

    getComponents: async () => {
        const response = await api.get<SalaryComponent[]>('/payroll/components');
        return response.data;
    },

    createComponent: async (data: Partial<SalaryComponent>) => {
        const response = await api.post<SalaryComponent>('/payroll/components', data);
        return response.data;
    },

    updateComponent: async (id: string, data: Partial<SalaryComponent>) => {
        const response = await api.put<SalaryComponent>(`/payroll/components/${id}`, data);
        return response.data;
    },

    deleteComponent: async (id: string) => {
        const response = await api.delete(`/payroll/components/${id}`);
        return response.data;
    },

    // Process
    process: async (data: { month: number; year: number; departmentId?: string }) => {
        const response = await api.post('/payroll/process', data);
        return response.data;
    },
    postToAccounting: async (data: { month: number; year: number }) => {
        const response = await api.post('/payroll/run/post-to-accounting', data);
        return response.data;
    },
    // GET /payroll/compliance/export?month&year&type=epfo|esic (text/plain | text/csv)
    exportCompliance: async (month: number, year: number, type: 'epfo' | 'esic') => {
        const response = await api.get('/payroll/compliance/export', {
            params: { month, year, type },
            responseType: 'blob'
        });
        return response.data as Blob;
    },
    // GET /payroll/compliance/preflight?type&month&year → missing-field report before exporting
    preflightCompliance: async (type: 'epfo' | 'esic', month: number, year: number) => {
        const response = await api.get<CompliancePreflightResult>('/payroll/compliance/preflight', {
            params: { type, month, year }
        });
        return response.data;
    },
    // GET /payroll/reports/register?month&year&departmentId&status → payroll register CSV (capped at 5000 rows)
    downloadRegisterCsv: (
        month: number,
        year: number,
        departmentId?: string,
        status?: PayrollRegisterStatus
    ): Promise<AxiosResponse<Blob>> =>
        api.get('/payroll/reports/register', {
            params: {
                month,
                year,
                ...(departmentId && departmentId !== 'all' ? { departmentId } : {}),
                ...(status ? { status } : {})
            },
            responseType: 'blob'
        })
};
