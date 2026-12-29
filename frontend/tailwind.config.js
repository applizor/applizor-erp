/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        primary: {
          50: '#f8fafc',
          100: '#f1f5f9',
          200: '#e2e8f0',
          300: '#cbd5e1',
          400: '#94a3b8',
          500: '#64748b',
          600: '#111827',
          700: '#1f2937',
          800: '#0f172a',
          900: '#09090b',
          950: '#030712',
        },
        brand: {
          dark: '#0f172a',
          teal: '#00d2ff',
          blue: '#3a7bd5',
        },
        // Liquid Glass semantic tokens (CSS variables set per data-theme).
        glass: {
          bg: 'var(--glass-bg)',
          'bg-strong': 'var(--glass-bg-strong)',
          border: 'var(--glass-border)',
          highlight: 'var(--glass-highlight)',
          text: 'var(--glass-text)',
          muted: 'var(--glass-text-muted)',
          accent: 'var(--glass-accent)',
        },
      },
      fontFamily: {
        sans: [
          'var(--font-inter)',
          'Inter',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          '"Helvetica Neue"',
          'Arial',
          'sans-serif',
        ],
      },
      transitionTimingFunction: {
        soft: 'cubic-bezier(0.16, 1, 0.3, 1)',
        fluent: 'cubic-bezier(0.16, 1, 0.3, 1)',
        'fluent-exit': 'cubic-bezier(0.7, 0, 0.84, 0)',
      },
      transitionDuration: {
        soft: '160ms',
        'soft-slow': '260ms',
      },
      boxShadow: {
        soft: '0 1px 2px 0 rgb(15 23 42 / 0.04), 0 0 0 1px rgb(15 23 42 / 0.02)',
        'soft-md': '0 8px 20px -4px rgb(15 23 42 / 0.08), 0 2px 6px -2px rgb(15 23 42 / 0.04)',
        overlay: '0 24px 48px -12px rgb(15 23 42 / 0.18), 0 8px 18px -6px rgb(15 23 42 / 0.08)',
        glass: 'var(--glass-shadow, 0 14px 40px -18px rgb(15 42 66 / 0.28))',
      },
      backdropBlur: {
        glass: 'var(--glass-blur, 18px)',
      },
      borderRadius: {
        glass: 'var(--glass-radius, 1rem)',
      },
    },
  },
  plugins: [],
}
