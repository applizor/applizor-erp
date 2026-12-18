import api from '../api';

/**
 * Onboarding checklist contract (backend routes `/api/onboarding/*`).
 * - GET  /onboarding/checklist
 * - POST /onboarding/dismiss
 * - POST /onboarding/reset
 */
export interface OnboardingStep {
    key: string;
    title: string;
    description: string;
    done: boolean;
    /** In-app destination for the step (e.g. `/settings/company`). */
    href: string;
}

export interface OnboardingChecklist {
    steps: OnboardingStep[];
    completed: number;
    total: number;
    dismissed: boolean;
}

export const onboardingApi = {
    getChecklist: async (): Promise<OnboardingChecklist> => {
        const response = await api.get('/onboarding/checklist');
        return response.data;
    },
    dismiss: async (): Promise<void> => {
        await api.post('/onboarding/dismiss');
    },
    reset: async (): Promise<void> => {
        await api.post('/onboarding/reset');
    },
};
