import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AuthLayout } from '@/features/auth/AuthLayout'
import { loginDoctor } from '@/features/doctors/doctorsApi'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/errors'
import { routes } from '@/lib/routes'

/**
 * Doctor sign-in.
 *
 * Doctors have no email/password account here: the organisation generates a
 * `DOC-XXXXXX` id and a password when the doctor is added (Account settings
 * shows both), and the doctor types those two values in. The server checks
 * them against the organisation's stored credentials and returns a signed
 * token for the schedule view.
 */
export default function DoctorLoginPage() {
  const navigate = useNavigate()

  const [doctorId, setDoctorId] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)

    if (!doctorId.trim() || !password) {
      setError('Enter your doctor id and password.')
      return
    }

    setLoading(true)
    try {
      await loginDoctor(doctorId.trim(), password)
      navigate(routes.doctor, { replace: true })
    } catch (e) {
      const message = getErrorMessage(e)
      setError(
        /sign in|unauthorized|401/i.test(message)
          ? "That doctor id and password combination didn't match. Check them in your organisation's account settings."
          : message,
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthLayout
      title="Doctor sign in"
      description="Use the id and password your organisation generated for you."
      error={error}
      footer={
        <>
          Not a doctor?{' '}
          <Link className="font-medium text-primary underline-offset-4 hover:underline" to={routes.signIn}>
            Sign in to your account
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <div className="space-y-2">
          <Label htmlFor="doctorId">Doctor id</Label>
          <Input
            id="doctorId"
            required
            autoComplete="username"
            autoCapitalize="characters"
            spellCheck={false}
            value={doctorId}
            onChange={(e) => setDoctorId(e.target.value)}
            placeholder="DOC-A7K2M9"
            className="font-mono uppercase tracking-widest"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="doctor-password">Password</Label>
          <Input
            id="doctor-password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <Button type="submit" className="w-full" loading={loading}>
          Sign in as doctor
        </Button>
      </form>
    </AuthLayout>
  )
}
