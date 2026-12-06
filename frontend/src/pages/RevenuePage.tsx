import { useQuery } from '@tanstack/react-query'
import { useOutletContext } from 'react-router-dom'
import { api } from '../api/client'
import { RevenueDashboard } from '../components/RevenueDashboard'
import type { Property } from '../types'

export function RevenuePage() {
  const { selectedProperty: propertyId } = useOutletContext<{ selectedProperty: string }>()

  const propertyQuery = useQuery({
    queryKey: ['property', propertyId],
    queryFn: () => api<Property>(`/properties/${propertyId}`),
    enabled: Boolean(propertyId),
  })
  const property = propertyQuery.data

  if (!propertyId) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
        Select a property to view its revenue.
      </div>
    )
  }

  if (propertyQuery.isLoading) {
    return <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500">Loading property...</div>
  }

  if (propertyQuery.isError || !property) {
    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
        {propertyQuery.error instanceof Error ? propertyQuery.error.message : 'Unable to load the selected property.'}
      </div>
    )
  }

  return (
    <div>
      <div className="mb-5">
        <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">
          {property.property_type === 'pg' ? 'PG / Paying Guest' : property.property_type}
        </p>
        <h1 className="mt-1 text-2xl font-semibold">{property.name}</h1>
      </div>
      <RevenueDashboard
        propertyId={property.id}
        propertyType={property.property_type}
      />
    </div>
  )
}
