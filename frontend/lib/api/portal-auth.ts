import api from '../api';

/**
 * Client Portal auth API (Batch 2: portal identity lifecycle).
 *
 * Contract `backend/src/routes/portal.routes.ts` se hai (backend usi batch me
 * ban raha hai). Saare paths **sirf isi file** ke PORTAL_AUTH_PATHS me hain taaki
 * shape final hone par ek hi jagah adjust karni pade:
 *   POST /portal/forgot-password {email}            → 200 generic message
 *   GET  /portal/set-password?token=                → {valid, email?}
 *   POST /portal/set-password {token, password}     → invite landing
 *   POST /portal/reset-password {token, password}   → forgot-password flow
 *   PUT  /portal/change-password {currentPassword, newPassword}  (auth)
 */

export const PORTAL_AUTH_PATHS = {
  forgotPassword: '/portal/forgot-password',
  setPassword: '/portal/set-password',
  resetPassword: '/portal/reset-password',
  changePassword: '/portal/change-password',
} as const;

export interface PortalAuthMessageResponse {
  message?: string;
}

/** GET /portal/set-password ka validation payload. Invalid/expired token par bhi 200 + valid:false. */
export interface PortalSetPasswordValidation {
  valid: boolean;
  email?: string;
}

/** Password reset email trigger karta hai. Response hamesha generic hota hai (email enumeration se bachne ke liye). */
export const requestPortalPasswordReset = async (
  email: string
): Promise<PortalAuthMessageResponse> => {
  const { data } = await api.post(PORTAL_AUTH_PATHS.forgotPassword, { email });
  return data;
};

/** Invite link ka token check karta hai (koi auth nahi chahiye). */
export const validatePortalSetPasswordToken = async (
  token: string
): Promise<PortalSetPasswordValidation> => {
  const { data } = await api.get(PORTAL_AUTH_PATHS.setPassword, { params: { token } });
  return data;
};

/** Invite landing: pehli baar password set karna. */
export const setPortalPassword = async (
  token: string,
  password: string
): Promise<PortalAuthMessageResponse> => {
  const { data } = await api.post(PORTAL_AUTH_PATHS.setPassword, { token, password });
  return data;
};

/** Forgot-password flow: token ke through naya password. */
export const resetPortalPassword = async (
  token: string,
  password: string
): Promise<PortalAuthMessageResponse> => {
  const { data } = await api.post(PORTAL_AUTH_PATHS.resetPassword, { token, password });
  return data;
};

/** Logged-in portal user apna password badle (main client aur member dono). */
export const changePortalPassword = async (
  currentPassword: string,
  newPassword: string
): Promise<PortalAuthMessageResponse> => {
  const { data } = await api.put(PORTAL_AUTH_PATHS.changePassword, {
    currentPassword,
    newPassword,
  });
  return data;
};
