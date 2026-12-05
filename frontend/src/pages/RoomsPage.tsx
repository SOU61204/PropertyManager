import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive, BedDouble, Plus, Trash2 } from 'lucide-react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import { api } from '../api/client'
import type { Property, Room, RoomType } from '../types'

export function RoomsPage() {
  const { selectedProperty: propertyId } = useOutletContext<{ selectedProperty: string }>()
  const navigate = useNavigate()
  const [tab, setTab] = useState<'rooms' | 'types'>('rooms')
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [modal, setModal] = useState<'room' | 'bulk' | 'type' | null>(null)
  const [error, setError] = useState('')
  const queryClient = useQueryClient()

  const propertyQuery = useQuery({
    queryKey: ['property', propertyId],
    queryFn: () => api<Property>(`/properties/${propertyId}`),
    enabled: Boolean(propertyId),
  })
  const typesQuery = useQuery({
    queryKey: ['room-types', propertyId],
    queryFn: () => api<RoomType[]>(`/properties/${propertyId}/room-types?include_archived=true`),
    enabled: Boolean(propertyId),
  })
  const roomsQuery = useQuery({
    queryKey: ['rooms', propertyId],
    queryFn: () => api<Room[]>(`/properties/${propertyId}/rooms?include_archived=true`),
    enabled: Boolean(propertyId),
  })

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['room-types', propertyId] })
    queryClient.invalidateQueries({ queryKey: ['rooms', propertyId] })
  }

  const filteredRooms = useMemo(() => {
    return (roomsQuery.data ?? []).filter((room) =>
      (!search || room.identifier.toLowerCase().includes(search.toLowerCase())) &&
      (!typeFilter || room.room_type_id === typeFilter),
    )
  }, [roomsQuery.data, search, typeFilter])

  const createType = useMutation({
    mutationFn: (payload: {
      name: string
      max_occupancy: number
      default_price?: number
      description?: string
      amenities?: string
    }) => api<RoomType>(`/properties/${propertyId}/room-types`, { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => { invalidate(); setModal(null); setError('') },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to create room type'),
  })

  const createRoom = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const { new_room_type_name, ...roomPayload } = payload
      let roomTypeId = roomPayload.room_type_id
      if (typeof new_room_type_name === 'string') {
        const roomType = await api<RoomType>(`/properties/${propertyId}/room-types`, {
          method: 'POST',
          body: JSON.stringify({
            name: new_room_type_name,
            max_occupancy: roomPayload.capacity,
          }),
        })
        roomTypeId = roomType.id
      }
      return api<Room>(`/properties/${propertyId}/rooms`, {
        method: 'POST',
        body: JSON.stringify({ ...roomPayload, room_type_id: roomTypeId }),
      })
    },
    onSuccess: () => { invalidate(); setModal(null) },
  })

  const bulkRoom = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const { new_room_type_name, ...roomPayload } = payload
      let roomTypeId = roomPayload.room_type_id
      if (typeof new_room_type_name === 'string') {
        const roomType = await api<RoomType>(`/properties/${propertyId}/room-types`, {
          method: 'POST',
          body: JSON.stringify({
            name: new_room_type_name,
            max_occupancy: roomPayload.capacity,
          }),
        })
        roomTypeId = roomType.id
      }
      return api<Room[]>(`/properties/${propertyId}/rooms/bulk`, {
        method: 'POST',
        body: JSON.stringify({ ...roomPayload, room_type_id: roomTypeId }),
      })
    },
    onSuccess: () => { invalidate(); setModal(null) },
  })

  const archiveRoom = useMutation({
    mutationFn: (roomId: string) => api<Room>(`/properties/${propertyId}/rooms/${roomId}/archive`, { method: 'POST' }),
    onSuccess: invalidate,
  })

  const archiveType = useMutation({
    mutationFn: (typeId: string) => api<RoomType>(`/properties/${propertyId}/room-types/${typeId}/archive`, { method: 'POST' }),
    onSuccess: invalidate,
  })

  const deleteType = useMutation({
    mutationFn: (typeId: string) => api<void>(`/properties/${propertyId}/room-types/${typeId}`, { method: 'DELETE' }),
    onSuccess: invalidate,
  })

  if (!propertyId) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
        <BedDouble className="mx-auto h-8 w-8 text-slate-400" />
        <h1 className="mt-3 font-semibold">Select a property</h1>
        <p className="mt-1 text-sm text-slate-500">Add or select a property to manage rooms.</p>
      </div>
    )
  }

  if (propertyQuery.isLoading) {
    return <div className="text-sm text-slate-500">Loading property...</div>
  }

  if (propertyQuery.data?.property_type === 'apartment') {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <h1 className="font-semibold">Room management is unavailable</h1>
        <p className="mt-2 text-sm text-slate-500">Apartment properties manage residents directly without room assignments.</p>
        <button onClick={() => navigate('/occupancy?action=resident')} className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white">
          Manage residents
        </button>
      </div>
    )
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Rooms</h1>
          <p className="mt-1 text-sm text-slate-500">Manage room types and physical rooms.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {tab === 'rooms' && (
            <button
              onClick={() => setModal('bulk')}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium"
            >
              Bulk add rooms
            </button>
          )}
          <button
            onClick={() => setModal(tab === 'types' ? 'type' : 'room')}
            className="flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white"
          >
            <Plus className="mr-2 h-4 w-4" /> {tab === 'types' ? 'Add room type' : 'Add room'}
          </button>
        </div>
      </div>

      <div className="mt-6 flex gap-2 border-b border-slate-200">
        <button onClick={() => setTab('rooms')} className={`px-4 py-2 text-sm font-medium ${tab === 'rooms' ? 'border-b-2 border-indigo-600 text-indigo-700' : 'text-slate-500'}`}>Rooms</button>
        <button onClick={() => setTab('types')} className={`px-4 py-2 text-sm font-medium ${tab === 'types' ? 'border-b-2 border-indigo-600 text-indigo-700' : 'text-slate-500'}`}>Room types</button>
      </div>

      {tab === 'rooms' ? (
        <>
          <div className="mt-5 flex flex-wrap gap-3">
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search room number" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
            <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">All room types</option>
              {(typesQuery.data ?? []).map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
            </select>
          </div>
          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredRooms.map((room) => {
              const type = (typesQuery.data ?? []).find((item) => item.id === room.room_type_id)
              return (
                <article key={room.id} className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="flex items-start justify-between">
                    <div>
                      <h2 className="text-lg font-semibold">{room.identifier}</h2>
                      <p className="mt-1 text-sm text-slate-500">{type?.name ?? 'Room type'} · Capacity {room.capacity}</p>
                    </div>
                    <span className={`rounded-full px-2 py-1 text-xs ${room.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{room.is_active ? 'Active' : 'Archived'}</span>
                  </div>
                  {room.floor_or_building && <p className="mt-3 text-sm text-slate-600">{room.floor_or_building}</p>}
                  {room.is_active && (
                    <button onClick={() => archiveRoom.mutate(room.id)} className="mt-4 flex items-center text-xs font-medium text-slate-500 hover:text-red-600">
                      <Archive className="mr-1 h-3.5 w-3.5" /> Archive
                    </button>
                  )}
                </article>
              )
            })}
          </div>
          {filteredRooms.length === 0 && <div className="mt-8 rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">No rooms found.</div>}
        </>
      ) : (
        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {(typesQuery.data ?? []).map((type) => (
            <article key={type.id} className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex justify-between">
                <h2 className="font-semibold">{type.name}</h2>
                <span className={`text-xs ${type.is_active ? 'text-emerald-700' : 'text-slate-500'}`}>{type.is_active ? 'Active' : 'Archived'}</span>
              </div>
              <p className="mt-2 text-sm text-slate-500">Maximum occupancy: {type.max_occupancy}</p>
              {type.description && <p className="mt-2 text-sm text-slate-600">{type.description}</p>}
              {type.amenities && <p className="mt-2 text-xs text-slate-500">{type.amenities}</p>}
              <div className="mt-4 flex gap-3">
                {type.is_active && <button onClick={() => archiveType.mutate(type.id)} className="text-xs font-medium text-slate-500">Archive</button>}
                <button onClick={() => deleteType.mutate(type.id)} className="flex items-center text-xs font-medium text-slate-500 hover:text-red-600"><Trash2 className="mr-1 h-3.5 w-3.5" /> Delete</button>
              </div>
            </article>
          ))}
        </div>
      )}

      {modal && (
        <Modal onClose={() => { setModal(null); setError('') }}>
          {modal === 'type' && <RoomTypeForm onSubmit={(payload) => createType.mutate(payload)} pending={createType.isPending} error={error} />}
          {modal === 'room' && <RoomForm types={typesQuery.data ?? []} onSubmit={(payload) => createRoom.mutate(payload, { onError: (err) => setError(err instanceof Error ? err.message : 'Unable to create room') })} pending={createRoom.isPending} error={error} />}
          {modal === 'bulk' && <BulkRoomForm types={typesQuery.data ?? []} onSubmit={(payload) => bulkRoom.mutate(payload, { onError: (err) => setError(err instanceof Error ? err.message : 'Unable to create rooms') })} pending={bulkRoom.isPending} error={error} />}
        </Modal>
      )}
    </div>
  )
}

function Modal({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/30" onMouseDown={onClose}>
      <aside className="h-full w-full max-w-lg overflow-y-auto bg-white p-6 shadow-xl" onMouseDown={(event) => event.stopPropagation()}>{children}</aside>
    </div>
  )
}

function RoomTypeForm({
  onSubmit,
  pending,
  error,
}: {
  onSubmit: (payload: { name: string; max_occupancy: number; default_price?: number; description?: string; amenities?: string }) => void
  pending: boolean
  error: string
}) {
  const [name, setName] = useState('')
  const [capacity, setCapacity] = useState('1')
  const [price, setPrice] = useState('')
  const [description, setDescription] = useState('')
  const [amenities, setAmenities] = useState('')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit({
      name,
      max_occupancy: Number(capacity),
      default_price: price ? Number(price) : undefined,
      description: description || undefined,
      amenities: amenities || undefined,
    })
  }

  return (
    <>
      <h2 className="text-xl font-semibold">Add room type</h2>
      {error && <div className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <form onSubmit={submit} className="mt-5 space-y-4">
        <label className="block text-sm font-medium">Name
          <input required value={name} onChange={(event) => setName(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Maximum occupancy
          <input required min="1" type="number" value={capacity} onChange={(event) => setCapacity(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Default price (optional)
          <input min="0" step="0.01" type="number" value={price} onChange={(event) => setPrice(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Description
          <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Amenities
          <input value={amenities} onChange={(event) => setAmenities(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <button disabled={pending} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{pending ? 'Saving...' : 'Save room type'}</button>
      </form>
    </>
  )
}

function RoomForm({
  types,
  onSubmit,
  pending,
  error,
}: {
  types: RoomType[]
  onSubmit: (payload: Record<string, unknown>) => void
  pending: boolean
  error: string
}) {
  const ADD_NEW = '__add_new__'
  const [identifier, setIdentifier] = useState('')
  const [roomTypeId, setRoomTypeId] = useState(types.find((type) => type.is_active)?.id ?? ADD_NEW)
  const [newRoomTypeName, setNewRoomTypeName] = useState('')
  const [capacity, setCapacity] = useState('1')
  const [floor, setFloor] = useState('')
  const [price, setPrice] = useState('')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit({
      identifier,
      ...(roomTypeId === ADD_NEW
        ? { new_room_type_name: newRoomTypeName.trim() }
        : { room_type_id: roomTypeId }),
      capacity: Number(capacity),
      floor_or_building: floor || null,
      custom_price: price ? Number(price) : null,
    })
  }

  return (
    <>
      <h2 className="text-xl font-semibold">Add room</h2>
      {error && <div className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <form onSubmit={submit} className="mt-5 space-y-4">
        <label className="block text-sm font-medium">Room number or identifier
          <input required value={identifier} onChange={(event) => setIdentifier(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Room type
          <select required value={roomTypeId} onChange={(event) => setRoomTypeId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
            {types.filter((type) => type.is_active).map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
            <option value={ADD_NEW}>+ Add a new room type</option>
          </select>
        </label>
        {roomTypeId === ADD_NEW && (
          <label className="block text-sm font-medium">New room type name
            <input required value={newRoomTypeName} onChange={(event) => setNewRoomTypeName(event.target.value)} placeholder="e.g. Deluxe, AC Double Sharing" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
          </label>
        )}
        <label className="block text-sm font-medium">Capacity
          <input required min="1" type="number" value={capacity} onChange={(event) => setCapacity(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Floor or building
          <input value={floor} onChange={(event) => setFloor(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Custom price
          <input min="0" step="0.01" type="number" value={price} onChange={(event) => setPrice(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <button disabled={pending} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{pending ? 'Saving...' : 'Save room'}</button>
      </form>
    </>
  )
}

function BulkRoomForm({
  types,
  onSubmit,
  pending,
  error,
}: {
  types: RoomType[]
  onSubmit: (payload: Record<string, unknown>) => void
  pending: boolean
  error: string
}) {
  const ADD_NEW = '__add_new__'
  const [identifiers, setIdentifiers] = useState('')
  const [roomTypeId, setRoomTypeId] = useState(types.find((type) => type.is_active)?.id ?? ADD_NEW)
  const [newRoomTypeName, setNewRoomTypeName] = useState('')
  const [capacity, setCapacity] = useState('1')
  const [floor, setFloor] = useState('')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit({
      identifiers: identifiers.split(/[\n,]+/).map((value) => value.trim()).filter(Boolean),
      ...(roomTypeId === ADD_NEW
        ? { new_room_type_name: newRoomTypeName.trim() }
        : { room_type_id: roomTypeId }),
      capacity: Number(capacity),
      floor_or_building: floor || null,
    })
  }

  return (
    <>
      <h2 className="text-xl font-semibold">Bulk add rooms</h2>
      {error && <div className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <form onSubmit={submit} className="mt-5 space-y-4">
        <label className="block text-sm font-medium">Room identifiers
          <textarea required value={identifiers} onChange={(event) => setIdentifiers(event.target.value)} placeholder={'101\n102\n103'} rows={6} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Room type
          <select required value={roomTypeId} onChange={(event) => setRoomTypeId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
            {types.filter((type) => type.is_active).map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
            <option value={ADD_NEW}>+ Add a new room type</option>
          </select>
        </label>
        {roomTypeId === ADD_NEW && (
          <label className="block text-sm font-medium">New room type name
            <input required value={newRoomTypeName} onChange={(event) => setNewRoomTypeName(event.target.value)} placeholder="e.g. Deluxe, AC Double Sharing" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
          </label>
        )}
        <label className="block text-sm font-medium">Capacity
          <input required min="1" type="number" value={capacity} onChange={(event) => setCapacity(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Floor or building
          <input value={floor} onChange={(event) => setFloor(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <button disabled={pending} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{pending ? 'Saving...' : 'Create rooms'}</button>
      </form>
    </>
  )
}
