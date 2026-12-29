import type { Metadata } from 'next'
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

export const metadata: Metadata = {
  title: 'Applizor ERP',
  description: 'Complete ERP/CRM/HRMS Solution',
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
