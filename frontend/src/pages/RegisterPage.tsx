import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'

export function RegisterPage() {
  const { register } = useAuth()
  const navigate = useNavigate()
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    try {
      await register(fullName, email, password)
      navigate('/login')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account')
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <form onSubmit={submit} className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-2xl font-semibold">Create an account</h1>
        {error && <div className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
        <label className="mt-6 block text-sm font-medium">Full name
          <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" required minLength={2} value={fullName} onChange={(event) => setFullName(event.target.value)} />
        </label>
        <label className="mt-4 block text-sm font-medium">Email
          <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label className="mt-4 block text-sm font-medium">Password
          <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" type="password" required minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} />
        </label>
        <button className="mt-6 w-full rounded-lg bg-indigo-600 px-4 py-2.5 font-medium text-white hover:bg-indigo-700">Create account</button>
        <p className="mt-5 text-center text-sm text-slate-600">Already registered? <Link className="font-medium text-indigo-600" to="/login">Sign in</Link></p>
      </form>
    </main>
  )
}
