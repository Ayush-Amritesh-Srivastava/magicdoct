import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '@/features/auth/AuthProvider'
import { RequireAuth } from '@/features/auth/RequireAuth'
import { PracticeProvider } from '@/features/practice/PracticeProvider'
import { RequirePractice } from '@/features/practice/RequirePractice'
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
import SetupPage from '@/pages/SetupPage'
import AppointmentsPage from '@/pages/AppointmentsPage'
import ConnectDatabasePage from '@/pages/ConnectDatabasePage'
import InvitePage from '@/pages/InvitePage'
import DoctorLoginPage from '@/pages/DoctorLoginPage'
import DoctorPage from '@/pages/DoctorPage'
import { routes } from '@/lib/routes'

/** Protected page wrapped in the authenticated app shell. */
function Protected({ children }: { children: React.ReactNode }) {
  return (
    <RequireAuth>
      <AppShell>{children}</AppShell>
    </RequireAuth>
  )
}

/** A section that also needs the practice (organisation) account to exist. */
function ProtectedPractice({ children }: { children: React.ReactNode }) {
  return (
    <Protected>
      <RequirePractice>{children}</RequirePractice>
    </Protected>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <PracticeProvider>
          <Routes>
            {/* Public */}
            <Route path={routes.home} element={<LandingPage />} />
            <Route path={routes.signIn} element={<SignInPage />} />
            <Route path={routes.signUp} element={<SignUpPage />} />
            <Route path={routes.authCallback} element={<AuthCallbackPage />} />
            <Route path={routes.resetPassword} element={<ResetPasswordPage />} />

            {/* Authenticated — open before the practice account exists */}
            <Route
              path={routes.dashboard}
              element={
                <Protected>
                  <DashboardPage />
                </Protected>
              }
            />
            <Route
              path={routes.setup}
              element={
                <Protected>
                  <SetupPage />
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
              path={routes.settings}
              element={
                <Protected>
                  <SettingsPage />
                </Protected>
              }
            />
            {/* Chat — reachable from an invite link or a report; the
                organisation's sidebar has no "new assessment" entry. */}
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

            {/* Doctor sign-in — CSV credentials, no Supabase account, so it
                sits outside RequireAuth and renders its own shell. */}
            <Route path={routes.doctorLogin} element={<DoctorLoginPage />} />
            <Route path={routes.doctor} element={<DoctorPage />} />

            {/* Public — the emailed invite link, openable before sign-in */}
            <Route path={routes.inviteRaw} element={<InvitePage />} />

            {/* Practice-scoped — locked until the account is created */}
            <Route
              path={routes.appointments}
              element={
                <ProtectedPractice>
                  <AppointmentsPage />
                </ProtectedPractice>
              }
            />
            <Route
              path={routes.connect}
              element={
                <ProtectedPractice>
                  <ConnectDatabasePage />
                </ProtectedPractice>
              }
            />

            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </PracticeProvider>
      </AuthProvider>
    </BrowserRouter>
  )
}
