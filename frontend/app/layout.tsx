import type { Metadata } from 'next'
import './globals.css'
import { AlertProvider } from '@/context/AlertContext'
import { ToastProvider } from '@/contexts/ToastContext'
import { ConfirmationProvider } from '@/context/ConfirmationContext'
import { SocketProvider } from '@/contexts/SocketContext'
import { ThemeProvider } from '@/context/ThemeContext'
import { AuthProvider } from '@/contexts/AuthContext'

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
    <html lang="en" suppressHydrationWarning>
      <body>
        <ThemeProvider>
          <AuthProvider>
            <ToastProvider>
              <AlertProvider>
                <ConfirmationProvider>
                  <SocketProvider>
                    {children}
                  </SocketProvider>
                </ConfirmationProvider>
              </AlertProvider>
            </ToastProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
