import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive, Building2, Pencil, Plus, RotateCcw } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import type { Property } from '../types'

const emptyForm = {
  name: '',
  property_type: 'hotel' as 'hotel' | 'apartment' | 'pg',
  address: '',
  city: '',
  state: '',
  country: '',
  postal_code: '',
  contact_number: '',
  email: '',
  description: '',
}

export function PropertiesPage() {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [includeArchived, setIncludeArchived] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [error, setError] = useState('')
  const [propertyActionError, setPropertyActionError] = useState('')
  const [editingPropertyId, setEditingPropertyId] = useState<string | null>(null)
  const [editedName, setEditedName] = useState('')
  const [editError, setEditError] = useState('')
  const queryClient = useQueryClient()
  const { data = [], isLoading } = useQuery({
    queryKey: ['properties', includeArchived],
    queryFn: () => api<Property[]>(`/properties?include_archived=${includeArchived}`),
  })

  const mutation = useMutation({
    mutationFn: () => api<Property>('/properties', {
      method: 'POST',
      body: JSON.stringify({
        ...form,
        email: form.email || null,
        description: form.description || null,
      }),
    }),
    onSuccess: (property) => {
      queryClient.invalidateQueries({ queryKey: ['properties'] })
      setOpen(false)
      setForm(emptyForm)
      localStorage.setItem('selected_property_id', property.id)
      navigate(`/properties/${property.id}/dashboard`)
    },
  })

  const archiveMutation = useMutation({
    mutationFn: (propertyId: string) =>
      api<Property>(`/properties/${propertyId}/archive`, { method: 'POST' }),
    onSuccess: (_, propertyId) => {
      const remainingProperties = data.filter((property) => property.id !== propertyId && property.is_active)
      const wasSelected = localStorage.getItem('selected_property_id') === propertyId
      if (wasSelected) {
        const nextPropertyId = remainingProperties[0]?.id
        if (nextPropertyId) localStorage.setItem('selected_property_id', nextPropertyId)
        else localStorage.removeItem('selected_property_id')
        window.dispatchEvent(new Event('property-selection-changed'))
      }
      setPropertyActionError('')
      queryClient.invalidateQueries({ queryKey: ['properties'] })
    },
    onError: (err) => setPropertyActionError(err instanceof Error ? err.message : 'Unable to archive property'),
  })

  const restoreMutation = useMutation({
    mutationFn: (propertyId: string) =>
      api<Property>(`/properties/${propertyId}/restore`, { method: 'POST' }),
    onSuccess: () => {
      setPropertyActionError('')
      queryClient.invalidateQueries({ queryKey: ['properties'] })
    },
    onError: (err) => setPropertyActionError(err instanceof Error ? err.message : 'Unable to restore property'),
  })

  const renameMutation = useMutation({
    mutationFn: ({ propertyId, name }: { propertyId: string; name: string }) =>
      api<Property>(`/properties/${propertyId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      }),
    onSuccess: (property) => {
      setEditingPropertyId(null)
      setEditError('')
      queryClient.invalidateQueries({ queryKey: ['properties'] })
      queryClient.invalidateQueries({ queryKey: ['property', property.id] })
    },
    onError: (err) => setEditError(err instanceof Error ? err.message : 'Unable to rename property'),
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setError('')
    mutation.mutate(undefined, {
      onError: (err) => setError(err instanceof Error ? err.message : 'Unable to create property'),
    })
  }

  const update = (field: keyof typeof emptyForm, value: string) => {
    setForm((current) => ({ ...current, [field]: value }))
  }
  const visibleProperties = includeArchived
    ? data.filter((property) => !property.is_active)
    : data.filter((property) => property.is_active)

  return (
    <div>
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Properties</h1>
          <p className="mt-1 text-sm text-slate-500">Create and manage all your locations.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIncludeArchived((current) => !current)}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium"
          >
            {includeArchived ? 'Show active properties' : 'Show archived'}
          </button>
          <button onClick={() => setOpen(true)} className="flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700">
            <Plus className="mr-2 h-4 w-4" /> Add property
          </button>
        </div>
      </div>

      {propertyActionError && <div role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{propertyActionError}</div>}

      {isLoading ? (
        <div className="mt-6 text-sm text-slate-500">Loading properties...</div>
      ) : visibleProperties.length === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <Building2 className="mx-auto h-8 w-8 text-slate-400" />
          <h2 className="mt-3 font-medium">{includeArchived ? 'No archived properties' : 'No properties yet'}</h2>
          <p className="mt-1 text-sm text-slate-500">{includeArchived ? 'Archived properties will appear here.' : 'Add your first hotel, apartment, or PG.'}</p>
          {!includeArchived && <button onClick={() => setOpen(true)} className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white">Add property</button>}
        </div>
      ) : (
        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visibleProperties.map((property) => (
            <article
              key={property.id}
              role={property.is_active ? 'link' : undefined}
              tabIndex={property.is_active ? 0 : -1}
              onClick={() => {
                if (!property.is_active) return
                localStorage.setItem('selected_property_id', property.id)
                window.dispatchEvent(new Event('property-selection-changed'))
                navigate(`/properties/${property.id}/dashboard`)
              }}
              onKeyDown={(event) => {
                if (property.is_active && event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                  localStorage.setItem('selected_property_id', property.id)
                  window.dispatchEvent(new Event('property-selection-changed'))
                  navigate(`/properties/${property.id}/dashboard`)
                }
              }}
              className={`rounded-xl border border-slate-200 bg-white p-5 transition ${property.is_active ? 'cursor-pointer hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-md' : ''}`}
            >
              <div className="flex items-start justify-between">
                <div className="min-w-0 flex-1">
                  {editingPropertyId === property.id ? (
                    <form
                      onSubmit={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        const name = editedName.trim()
                        if (!name) {
                          setEditError('Property name cannot be empty.')
                          return
                        }
                        renameMutation.mutate({ propertyId: property.id, name })
                      }}
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => event.stopPropagation()}
                    >
                      <div className="flex min-w-0 max-w-full items-center gap-1">
                        <input
                          autoFocus
                          aria-label="Property name"
                          maxLength={255}
                          value={editedName}
                          onChange={(event) => {
                            setEditedName(event.target.value)
                            setEditError('')
                          }}
                          className="w-0 min-w-0 max-w-full flex-1 rounded-md border border-slate-300 px-2 py-1 font-semibold"
                        />
                        <button
                          type="submit"
                          disabled={renameMutation.isPending}
                          className="shrink-0 text-sm font-medium text-indigo-600 disabled:opacity-50"
                        >
                          {renameMutation.isPending ? 'Saving…' : 'Save'}
                        </button>
                        <button
                          type="button"
                          disabled={renameMutation.isPending}
                          onClick={() => {
                            setEditingPropertyId(null)
                            setEditError('')
                          }}
                          className="shrink-0 text-sm text-slate-500 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                      {editError && <p role="alert" className="mt-1 text-xs text-red-600">{editError}</p>}
                    </form>
                  ) : (
                    <div className="flex items-center gap-2">
                      <h2 className="font-semibold">{property.name}</h2>
                      <button
                        type="button"
                        aria-label={`Edit ${property.name}`}
                        title="Edit property name"
                        onClick={(event) => {
                          event.stopPropagation()
                          setEditingPropertyId(property.id)
                          setEditedName(property.name)
                          setEditError('')
                        }}
                        onKeyDown={(event) => event.stopPropagation()}
                        className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-indigo-600"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                  <p className="mt-1 text-xs font-medium uppercase tracking-wide text-indigo-600">{property.property_type}</p>
                </div>
                <span className={`rounded-full px-2 py-1 text-xs ${property.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                  {property.is_active ? 'Active' : 'Archived'}
                </span>
              </div>
              <p className="mt-4 text-sm text-slate-600">{property.address}</p>
              <p className="mt-1 text-sm text-slate-500">{property.city}, {property.state} {property.postal_code}</p>
              {property.is_active ? (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    if (window.confirm(`Archive "${property.name}"? Its rooms and history will be kept, but it will no longer accept new bookings or resident allocations.`)) {
                      archiveMutation.mutate(property.id)
                    }
                  }}
                  onKeyDown={(event) => event.stopPropagation()}
                  disabled={archiveMutation.isPending}
                  className="mt-5 flex items-center text-sm font-medium text-amber-700 hover:text-amber-800 disabled:opacity-50"
                >
                  <Archive className="mr-2 h-4 w-4" />
                  Archive property
                </button>
              ) : (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    restoreMutation.mutate(property.id)
                  }}
                  onKeyDown={(event) => event.stopPropagation()}
                  disabled={restoreMutation.isPending}
                  className="mt-5 flex items-center text-sm font-medium text-indigo-600 hover:text-indigo-700 disabled:opacity-50"
                >
                  <RotateCcw className="mr-2 h-4 w-4" />
                  Restore property
                </button>
              )}
            </article>
          ))}
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/30" onMouseDown={() => setOpen(false)}>
          <aside className="h-full w-full max-w-lg overflow-y-auto bg-white p-6 shadow-xl" onMouseDown={(event) => event.stopPropagation()}>
            <h2 className="text-xl font-semibold">Add property</h2>
            {error && <div className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
            <form onSubmit={submit} className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-medium sm:col-span-2">Property name
                <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" required value={form.name} onChange={(e) => update('name', e.target.value)} />
              </label>
              <label className="text-sm font-medium sm:col-span-2">Property type
                <select className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" value={form.property_type} onChange={(e) => update('property_type', e.target.value)}>
                  <option value="hotel">Hotel</option>
                  <option value="apartment">Apartment</option>
                  <option value="pg">PG / Paying Guest</option>
                </select>
              </label>
              {([
                ['address', 'Address'],
                ['city', 'City'],
                ['state', 'State'],
                ['country', 'Country'],
                ['postal_code', 'Postal code'],
                ['contact_number', 'Contact number'],
                ['email', 'Email'],
              ] as const).map(([field, label]) => (
                <label key={field} className="text-sm font-medium">
                  {label}
                  <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" type={field === 'email' ? 'email' : 'text'} required={field !== 'email'} value={form[field]} onChange={(e) => update(field, e.target.value)} />
                </label>
              ))}
              <label className="text-sm font-medium sm:col-span-2">Description
                <textarea className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" rows={3} value={form.description} onChange={(e) => update('description', e.target.value)} />
              </label>
              <div className="flex gap-3 sm:col-span-2">
                <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium">Cancel</button>
                <button disabled={mutation.isPending} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
                  {mutation.isPending ? 'Saving...' : 'Save property'}
                </button>
              </div>
            </form>
          </aside>
        </div>
      )}
    </div>
  )
}
