import { useQuery } from '@tanstack/react-query'
import { Building2 } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import type { Property } from '../types'

export function DashboardPage() {
  const navigate = useNavigate()
  const { data = [], isLoading } = useQuery({
    queryKey: ['properties'],
    queryFn: () => api<Property[]>('/properties'),
  })

  return (
    <div>
      <h1 className="text-2xl font-semibold">Dashboard</h1>
      <p className="mt-1 text-sm text-slate-500">Global overview of all your properties.</p>
      {isLoading ? (
        <div className="mt-6 text-sm text-slate-500">Loading properties...</div>
      ) : (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <button
            type="button"
            onClick={() => navigate('/properties')}
            className="w-full cursor-pointer rounded-xl border border-slate-200 bg-white p-5 text-left transition hover:border-indigo-200 hover:shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-500">Total properties</span>
              <Building2 className="h-5 w-5 text-indigo-600" />
            </div>
            <p className="mt-3 text-3xl font-semibold">{data.length}</p>
          </button>
        </div>
      )}
    </div>
  )
}
