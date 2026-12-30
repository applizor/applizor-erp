import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import '../design/tokens.css'
import './globals.css'
import { AlertProvider } from '@/context/AlertContext'
import { ToastProvider } from '@/context/ToastContext'
import { ConfirmationProvider } from '@/context/ConfirmationContext'
import { SocketProvider } from '@/context/SocketContext'
import { ThemeProvider } from '@/context/ThemeContext'
import { AuthProvider } from '@/context/AuthContext'
import QueryProvider from '@/components/providers/QueryProvider'
import { RouteProgressBar } from '@/components/ui/RouteProgressBar'

const inter = localFont({
  src: './fonts/inter-latin.woff2',
  weight: '100 900',
  style: 'normal',
  variable: '--font-inter',
  display: 'swap',
})

export const viewport: Viewport = {
  themeColor: '#0f172a',
}

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://iam.applizor.com'),
  title: {
    default: 'Applizor ERP',
    template: '%s · Applizor ERP',
  },
  description: 'Complete Enterprise ERP, CRM, HRMS, Projects & Client Portal by Applizor Softech.',
  applicationName: 'Applizor ERP',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    shortcut: '/favicon.ico',
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    type: 'website',
    siteName: 'Applizor ERP',
    title: 'Applizor ERP — Enterprise Business Workspace',
    description: 'Projects, HRMS, Payroll, Accounting, CRM & Client Portal by Applizor Softech.',
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Applizor Softech ERP',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Applizor ERP',
    description: 'Complete Enterprise ERP, CRM, HRMS, Projects & Client Portal by Applizor Softech.',
    images: ['/og-image.png'],
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <body>
        <QueryProvider>
          <ThemeProvider>
            <AuthProvider>
              <ToastProvider>
                <AlertProvider>
                  <ConfirmationProvider>
                    <SocketProvider>
                      <RouteProgressBar />
                      {children}
                    </SocketProvider>
                  </ConfirmationProvider>
                </AlertProvider>
              </ToastProvider>
            </AuthProvider>
          </ThemeProvider>
        </QueryProvider>
      </body>
    </html>
  )
}
