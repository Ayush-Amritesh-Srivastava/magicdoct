import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '@/features/auth/AuthProvider'
import { RequireAuth } from '@/features/auth/RequireAuth'
import { AppShell } from '@/components/layout/AppShell'
import LandingPage from '@/pages/LandingPage'
import NotFoundPage from '@/pages/NotFoundPage'
import SignInPage from '@/pages/auth/SignInPage'
import SignUpPage from '@/pages/auth/SignUpPage'
import AuthCallbackPage from '@/pages/auth/AuthCallbackPage'
import ResetPasswordPage from '@/pages/auth/ResetPasswordPage'
import DashboardPage from '@/pages/DashboardPage'
import PrivacyPage from '@/pages/PrivacyPage'
import SettingsPage from '@/pages/SettingsPage'
import ChatPage from '@/pages/ChatPage'
import ReportPage from '@/pages/ReportPage'
import { routes } from '@/lib/routes'

/** Protected page wrapped in the authenticated app shell. */
function Protected({ children }: { children: React.ReactNode }) {
  return (
    <RequireAuth>
      <AppShell>{children}</AppShell>
    </RequireAuth>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          {/* Public */}
          <Route path={routes.home} element={<LandingPage />} />
          <Route path={routes.signIn} element={<SignInPage />} />
          <Route path={routes.signUp} element={<SignUpPage />} />
          <Route path={routes.authCallback} element={<AuthCallbackPage />} />
          <Route path={routes.resetPassword} element={<ResetPasswordPage />} />

          {/* Protected */}
          <Route
            path={routes.dashboard}
            element={
              <Protected>
                <DashboardPage />
              </Protected>
            }
          />
          <Route
            path={routes.privacy}
            element={
              <Protected>
                <PrivacyPage />
              </Protected>
            }
          />
          <Route
            path={routes.chat}
            element={
              <Protected>
                <ChatPage />
              </Protected>
            }
          />
          <Route
            path={routes.reportRaw}
            element={
              <Protected>
                <ReportPage />
              </Protected>
            }
          />
          <Route
            path={routes.settings}
            element={
              <Protected>
                <SettingsPage />
              </Protected>
            }
          />

          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  )
}
