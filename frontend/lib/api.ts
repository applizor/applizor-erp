import axios from 'axios';
import { getBaseUrl } from './utils/url';

const api = axios.create({
  baseURL: typeof window !== 'undefined' ? `${getBaseUrl()}/api` : (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api'),
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add token to requests
api.interceptors.request.use(
  (config) => {
    if (typeof window !== 'undefined') {
      const token = localStorage.getItem('token');
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    }

    // If uploading files (FormData), let browser set Content-Type with boundary
    if (config.data instanceof FormData) {
      delete config.headers['Content-Type'];
    }

    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Handle response errors
api.interceptors.response.use(
  (response) => {
    return response;
  },
  (error) => {
    if (error.response?.status === 401) {
      const isLoginRequest = error.config?.url?.includes('/auth/login') || error.config?.url?.includes('/portal/login');
      
      if (!isLoginRequest && typeof window !== 'undefined') {
        // Token expired or invalid
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('portalType');

        // Context-aware redirection
        if (window.location.pathname.startsWith('/portal')) {
          const isPortalAuthPage =
            window.location.pathname === '/portal/login' ||
            window.location.pathname === '/portal/forgot-password' ||
            window.location.pathname === '/portal/reset-password' ||
            window.location.pathname === '/portal/set-password';
          const target = `${window.location.pathname}${window.location.search || ''}`;
          window.location.href = isPortalAuthPage
            ? '/portal/login'
            : `/portal/login?redirect=${encodeURIComponent(target)}`;
        } else {
          window.location.href = '/login';
        }
      }
    }
    return Promise.reject(error);
  }
);

export default api;
