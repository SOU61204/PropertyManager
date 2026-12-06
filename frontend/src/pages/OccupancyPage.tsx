import { useEffect, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useOutletContext, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { BookingForm, type BookingFormPayload } from '../components/BookingForm'
import { ResidentRentPaymentsPanel } from '../components/ResidentRentPaymentsPanel'
import type { Booking, Guest, Property, Resident, Room } from '../types'

export function OccupancyPage() {
  const { selectedProperty: propertyId } = useOutletContext<{ selectedProperty: string }>()
  const today = localDateKey(new Date())
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedAction = searchParams.get('action')
  const requestedRoomId = searchParams.get('roomId') ?? undefined
  const [tab, setTab] = useState<'bookings' | 'residents'>('bookings')
  const [modal, setModal] = useState<'guest' | 'booking' | 'resident' | null>(null)
  const [selectedRentResident, setSelectedRentResident] = useState<Resident | null>(null)
  const [error, setError] = useState('')
  const [bookingActionError, setBookingActionError] = useState('')
  const [residentActionError, setResidentActionError] = useState('')
  const queryClient = useQueryClient()

  useEffect(() => {
    setSelectedRentResident(null)
  }, [propertyId])

  const propertyQuery = useQuery({
    queryKey: ['property', propertyId],
    queryFn: () => api<Property>(`/properties/${propertyId}`),
    enabled: Boolean(propertyId),
  })

  useEffect(() => {
    const propertyType = propertyQuery.data?.property_type
    if (!propertyType) return

    setTab(propertyType === 'hotel' ? 'bookings' : 'residents')
    if (requestedAction === 'booking' && propertyType === 'hotel') {
      setTab('bookings')
      setModal('booking')
    } else if (requestedAction === 'resident' && propertyType !== 'hotel') {
      setTab('residents')
      setModal('resident')
    }
  }, [propertyQuery.data, requestedAction, requestedRoomId])

  const closeModal = () => {
    setModal(null)
    setError('')
    if (requestedAction) setSearchParams({}, { replace: true })
  }

  const guestsQuery = useQuery({
    queryKey: ['guests', propertyId],
    queryFn: () => api<Guest[]>(`/properties/${propertyId}/guests`),
    enabled: Boolean(propertyId),
  })
  const roomsQuery = useQuery({
    queryKey: ['rooms', propertyId],
    queryFn: () => api<Room[]>(`/properties/${propertyId}/rooms?include_archived=false`),
    enabled: Boolean(propertyId),
  })
  const bookingsQuery = useQuery({
    queryKey: ['bookings', propertyId],
    queryFn: () => api<Booking[]>(`/properties/${propertyId}/bookings`),
    enabled: Boolean(propertyId),
    refetchInterval: 60_000,
  })
  const residentsQuery = useQuery({
    queryKey: ['residents', propertyId],
    queryFn: () => api<Resident[]>(`/properties/${propertyId}/residents`),
    enabled: Boolean(propertyId),
    refetchInterval: 60_000,
  })

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['guests', propertyId] })
    queryClient.invalidateQueries({ queryKey: ['bookings', propertyId] })
    queryClient.invalidateQueries({ queryKey: ['residents', propertyId] })
    queryClient.invalidateQueries({ queryKey: ['revenue', propertyId] })
  }

  const createGuest = useMutation({
    mutationFn: (payload: Record<string, unknown>) => api<Guest>(`/properties/${propertyId}/guests`, { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => { invalidate(); setModal(null); setError('') },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to create guest'),
  })
  const createBooking = useMutation({
    mutationFn: (payload: BookingFormPayload) => api<Booking>(`/properties/${propertyId}/bookings`, { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => { invalidate(); setModal(null); setError('') },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to create booking'),
  })
  const bookingAction = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'cancel' | 'check-in' | 'check-out' }) =>
      api<Booking>(`/properties/${propertyId}/bookings/${id}/${action}`, { method: 'POST' }),
    onSuccess: () => {
      setBookingActionError('')
      invalidate()
    },
    onError: (err) => setBookingActionError(err instanceof Error ? err.message : 'Unable to update booking'),
  })
  const createResident = useMutation({
    mutationFn: (payload: Record<string, unknown>) => api<Resident>(`/properties/${propertyId}/residents`, { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => { invalidate(); setModal(null); setError('') },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to assign resident'),
  })
  const moveOut = useMutation({
    mutationFn: (residentId: string) => api<Resident>(`/properties/${propertyId}/residents/${residentId}/move-out`, { method: 'POST' }),
    onSuccess: () => { setResidentActionError(''); invalidate() },
    onError: (err) => setResidentActionError(err instanceof Error ? err.message : 'Unable to move out resident'),
  })
  const moveIn = useMutation({
    mutationFn: (residentId: string) => api<Resident>(`/properties/${propertyId}/residents/${residentId}/move-in`, { method: 'POST' }),
    onSuccess: () => { setResidentActionError(''); invalidate() },
    onError: (err) => setResidentActionError(err instanceof Error ? err.message : 'Unable to move in resident'),
  })
  const cancelResident = useMutation({
    mutationFn: (residentId: string) => api<Resident>(`/properties/${propertyId}/residents/${residentId}/cancel`, { method: 'POST' }),
    onSuccess: () => { setResidentActionError(''); invalidate() },
    onError: (err) => setResidentActionError(err instanceof Error ? err.message : 'Unable to cancel resident'),
  })

  if (!propertyId) {
    return <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">Select a property to manage occupancy.</div>
  }

  const propertyType = propertyQuery.data?.property_type
  const supportsBookings = propertyType === 'hotel'

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{tab === 'bookings' ? 'Hotel bookings' : 'Residents'}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {tab === 'bookings'
              ? 'View reservations, guest details, and check-in status.'
              : 'Manage residents and move-outs.'}
          </p>
        </div>
        <button
          onClick={() => setModal(supportsBookings && tab === 'bookings' ? 'booking' : 'resident')}
          className="flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white"
        >
          <Plus className="mr-2 h-4 w-4" /> {supportsBookings && tab === 'bookings' ? 'New booking' : 'Add resident'}
        </button>
      </div>

      <div className="mt-6 flex gap-2 border-b border-slate-200">
        {propertyType === 'hotel' && (
          <button onClick={() => setTab('bookings')} className={`px-4 py-2 text-sm font-medium ${tab === 'bookings' ? 'border-b-2 border-indigo-600 text-indigo-700' : 'text-slate-500'}`}>
            Hotel bookings
          </button>
        )}
        {propertyType === 'pg' && (
          <button onClick={() => setTab('residents')} className={`px-4 py-2 text-sm font-medium ${tab === 'residents' ? 'border-b-2 border-indigo-600 text-indigo-700' : 'text-slate-500'}`}>Residents</button>
        )}
      </div>

      {bookingActionError && <div role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{bookingActionError}</div>}
      {residentActionError && <div role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{residentActionError}</div>}

      {tab === 'bookings' ? (
        <BookingList
          bookings={bookingsQuery.data ?? []}
          guests={guestsQuery.data ?? []}
          rooms={roomsQuery.data ?? []}
          today={today}
          pending={bookingAction.isPending}
          onAction={(id, action) => bookingAction.mutate({ id, action })}
        />
      ) : (
        propertyType === 'pg' ? (
          <ResidentList
            residents={residentsQuery.data ?? []}
            rooms={roomsQuery.data ?? []}
            pending={moveIn.isPending || moveOut.isPending || cancelResident.isPending}
            onMoveIn={(residentId) => moveIn.mutate(residentId)}
            onMoveOut={(residentId) => moveOut.mutate(residentId)}
            onCancel={(residentId) => cancelResident.mutate(residentId)}
            onRentClick={setSelectedRentResident}
          />
        ) : (
        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {(residentsQuery.data ?? []).map((resident) => {
            const room = (roomsQuery.data ?? []).find((item) => item.id === resident.room_id)
            return (
              <article key={resident.id} className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex items-start justify-between">
                  <div>
                    <h2 className="font-semibold">
                      <button
                        type="button"
                        onClick={() => setSelectedRentResident(resident)}
                        className="text-left text-indigo-700 hover:underline"
                      >
                        {resident.full_name}
                      </button>
                    </h2>
                    <p className="mt-1 text-sm text-slate-500">{room ? `Room ${room.identifier} · ` : ''}{resident.phone_number}</p>
                  </div>
                  <span className={`rounded-full px-2 py-1 text-xs ${resident.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{resident.is_active ? 'Active' : 'Moved out'}</span>
                </div>
                <p className="mt-4 text-sm text-slate-600">{resident.occupancy_start} → {resident.occupancy_end ?? 'Ongoing'}</p>
                {resident.is_active && <button onClick={() => moveOut.mutate(resident.id)} className="mt-4 text-xs font-medium text-red-600">Record move-out</button>}
              </article>
            )
          })}
          {(residentsQuery.data ?? []).length === 0 && <div className="col-span-full rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">No residents yet.</div>}
        </div>
        )
      )}

      {modal && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/30" onMouseDown={closeModal}>
          <aside className="h-full w-full max-w-lg overflow-y-auto bg-white p-6 shadow-xl" onMouseDown={(event) => event.stopPropagation()}>
            {modal === 'guest' && <GuestForm onSubmit={(payload) => createGuest.mutate(payload)} pending={createGuest.isPending} error={error} />}
            {modal === 'booking' && (
              <BookingForm
                rooms={roomsQuery.data ?? []}
                bookings={bookingsQuery.data ?? []}
                preferredRoomId={requestedRoomId}
                onSubmit={(payload) => createBooking.mutate(payload)}
                pending={createBooking.isPending}
                error={error}
              />
            )}
            {modal === 'resident' && <ResidentForm rooms={roomsQuery.data ?? []} preferredRoomId={requestedRoomId} propertyType={propertyQuery.data?.property_type ?? 'pg'} onSubmit={(payload) => createResident.mutate(payload)} pending={createResident.isPending} error={error} />}
          </aside>
        </div>
      )}
      {selectedRentResident && (
        <ResidentRentPaymentsPanel
          propertyId={propertyId}
          resident={selectedRentResident}
          onClose={() => setSelectedRentResident(null)}
        />
      )}
    </div>
  )
}

function BookingList({
  bookings,
  guests,
  rooms,
  today,
  pending,
  onAction,
}: {
  bookings: Booking[]
  guests: Guest[]
  rooms: Room[]
  today: string
  pending: boolean
  onAction: (id: string, action: 'cancel' | 'check-in' | 'check-out') => void
}) {
  const [search, setSearch] = useState('')
  const normalizedSearch = search.trim().toLowerCase()
  const filteredBookings = bookings.filter((booking) => {
    const guest = guests.find((item) => item.id === booking.guest_id)
    const roomNumber = rooms.find((room) => room.id === booking.room_id)?.identifier ?? ''
    const searchableValues = [
      guest?.full_name ?? '',
      roomNumber,
      booking.check_in,
      booking.check_out,
    ]
    const phoneSearch = normalizedSearch.replace(/\D/g, '')
    const contactNumber = guest?.phone_number.replace(/\D/g, '') ?? ''
    return !normalizedSearch ||
      searchableValues.some((value) => value.toLowerCase().includes(normalizedSearch)) ||
      (phoneSearch.length > 0 && contactNumber.includes(phoneSearch))
  })

  return (
    <>
      <div className="mt-5">
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search guest, room, contact, check-in or checkout date"
          aria-label="Search hotel bookings by guest name, room number, contact number, check-in date, or checkout date"
          className="w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        />
      </div>
      {filteredBookings.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          {bookings.length === 0 ? 'No bookings yet.' : 'No bookings match your search.'}
        </div>
      ) : (
        <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Guest name</th>
                  <th className="px-5 py-3 font-medium">Room no.</th>
                  <th className="px-5 py-3 font-medium">Contact no.</th>
                  <th className="px-5 py-3 font-medium">Check-in → Checkout</th>
                  <th className="px-5 py-3 font-medium">Total room amount</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredBookings.map((booking) => {
                  const guest = guests.find((item) => item.id === booking.guest_id)
                  const room = rooms.find((item) => item.id === booking.room_id)
                  const canCheckIn = ['pending', 'confirmed'].includes(booking.status) && booking.check_in <= today
                  const canCheckOut = booking.status === 'checked_in'
                  const canCancel = !['cancelled', 'checked_out'].includes(booking.status)
                  const statusColor = booking.status === 'checked_in'
                    ? 'bg-amber-50 text-amber-700'
                    : booking.status === 'cancelled'
                      ? 'bg-red-50 text-red-700'
                      : booking.status === 'checked_out'
                        ? 'bg-slate-100 text-slate-600'
                        : 'bg-indigo-50 text-indigo-700'

                  return (
                    <tr key={booking.id} className="hover:bg-slate-50">
                      <td className="whitespace-nowrap px-5 py-4 font-medium text-slate-900">{guest?.full_name ?? 'Guest'}</td>
                      <td className="whitespace-nowrap px-5 py-4 text-slate-600">{room?.identifier ?? '—'}</td>
                      <td className="whitespace-nowrap px-5 py-4 text-slate-600">{guest?.phone_number ?? '—'}</td>
                      <td className="whitespace-nowrap px-5 py-4 text-slate-600">{booking.check_in} → {booking.check_out}</td>
                      <td className="whitespace-nowrap px-5 py-4 text-slate-600">{formatAmount(booking.total_amount)}</td>
                      <td className="whitespace-nowrap px-5 py-4">
                        <span className={`rounded-full px-2.5 py-1 text-xs font-medium capitalize ${statusColor}`}>
                          {booking.status.replaceAll('_', ' ')}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-5 py-4">
                        <div className="flex items-center gap-3 text-xs font-medium">
                          {canCheckIn && (
                            <button disabled={pending} onClick={() => onAction(booking.id, 'check-in')} className="text-emerald-700 disabled:opacity-50">
                              Check in
                            </button>
                          )}
                          {canCheckOut && (
                            <button disabled={pending} onClick={() => onAction(booking.id, 'check-out')} className="text-indigo-700 disabled:opacity-50">
                              Check out
                            </button>
                          )}
                          {canCancel && (
                            <button disabled={pending} onClick={() => onAction(booking.id, 'cancel')} className="text-red-600 disabled:opacity-50">
                              Cancel
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  )
}

function GuestForm({
  onSubmit,
  pending,
  error,
}: {
  onSubmit: (payload: Record<string, unknown>) => void
  pending: boolean
  error: string
}) {
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit({ full_name: fullName, phone_number: phone, email: email || null })
  }
  return (
    <>
      <h2 className="text-xl font-semibold">Register guest</h2>
      {error && <div className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <form onSubmit={submit} className="mt-5 space-y-4">
        <label className="block text-sm font-medium">Full name
          <input required value={fullName} onChange={(event) => setFullName(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Phone number
          <input required value={phone} onChange={(event) => setPhone(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Email
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <button disabled={pending} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{pending ? 'Saving...' : 'Register guest'}</button>
      </form>
    </>
  )
}

function localDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function formatAmount(amount: number) {
  return new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)
}

function ResidentList({
  residents,
  rooms,
  pending,
  onMoveIn,
  onMoveOut,
  onCancel,
  onRentClick,
}: {
  residents: Resident[]
  rooms: Room[]
  pending: boolean
  onMoveIn: (id: string) => void
  onMoveOut: (id: string) => void
  onCancel: (id: string) => void
  onRentClick: (resident: Resident) => void
}) {
  const [search, setSearch] = useState('')
  const normalizedSearch = search.trim().toLowerCase()
  const filteredResidents = residents.filter((resident) => {
    const roomNumber = rooms.find((room) => room.id === resident.room_id)?.identifier ?? ''
    const searchableValues = [
      resident.full_name,
      roomNumber,
      resident.occupancy_start,
      resident.occupancy_end ?? '',
    ]
    const phoneSearch = normalizedSearch.replace(/\D/g, '')
    const contactNumber = resident.phone_number.replace(/\D/g, '')
    return !normalizedSearch ||
      searchableValues.some((value) => value.toLowerCase().includes(normalizedSearch)) ||
      (phoneSearch.length > 0 && contactNumber.includes(phoneSearch))
  })

  return (
    <>
      <div className="mt-5">
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search resident, room, contact, move-in or move-out date"
          aria-label="Search PG residents by name, room number, contact number, move-in date, or move-out date"
          className="w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        />
      </div>
      {filteredResidents.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          {residents.length === 0 ? 'No residents yet.' : 'No residents match your search.'}
        </div>
      ) : (
        <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Resident name</th>
                  <th className="px-5 py-3 font-medium">Room no.</th>
                  <th className="px-5 py-3 font-medium">Contact no.</th>
                  <th className="px-5 py-3 font-medium">Move-in → Move-out</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredResidents.map((resident) => {
                  const status = resident.agreement_status
                  const room = rooms.find((item) => item.id === resident.room_id)
                  const eligibleToMoveIn = resident.is_active && (status === 'draft' || status === 'confirmed')
                  const eligibleToMoveOut = resident.is_active && status === 'moved_in'
                  const eligibleToCancel = status === 'draft' || status === 'confirmed'
                  return (
                    <tr key={resident.id}>
                      <td className="px-5 py-4 font-medium text-slate-900">
                        <button
                          type="button"
                          onClick={() => onRentClick(resident)}
                          className="text-left text-indigo-700 hover:underline"
                        >
                          {resident.full_name}
                        </button>
                      </td>
                      <td className="px-5 py-4 text-slate-600">{room?.identifier ?? '—'}</td>
                      <td className="px-5 py-4 text-slate-600">{resident.phone_number}</td>
                      <td className="px-5 py-4 text-slate-600">{resident.occupancy_start} → {resident.occupancy_end ?? 'Ongoing'}</td>
                      <td className="px-5 py-4">
                        <span className="rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-700">{status.replace(/_/g, ' ')}</span>
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex flex-wrap gap-2">
                          {eligibleToMoveIn && <button disabled={pending} onClick={() => onMoveIn(resident.id)} className="font-medium text-emerald-700 disabled:opacity-50">Move in</button>}
                          {eligibleToMoveOut && <button disabled={pending} onClick={() => onMoveOut(resident.id)} className="font-medium text-amber-700 disabled:opacity-50">Move out</button>}
                          {eligibleToCancel && (
                            <button
                              disabled={pending}
                              onClick={() => {
                                if (window.confirm(`Cancel ${resident.full_name}'s resident agreement?`)) onCancel(resident.id)
                              }}
                              className="font-medium text-red-600 disabled:opacity-50"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  )
}

function ResidentForm({
  rooms,
  preferredRoomId,
  propertyType,
  onSubmit,
  pending,
  error,
}: {
  rooms: Room[]
  preferredRoomId?: string
  propertyType: Property['property_type']
  onSubmit: (payload: Record<string, unknown>) => void
  pending: boolean
  error: string
}) {
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [roomId, setRoomId] = useState(preferredRoomId ?? rooms[0]?.id ?? '')
  const [start, setStart] = useState('')
  useEffect(() => {
    if (preferredRoomId && rooms.some((room) => room.id === preferredRoomId)) {
      setRoomId(preferredRoomId)
    } else if (!roomId && rooms.length > 0) {
      setRoomId(rooms[0].id)
    }
  }, [preferredRoomId, roomId, rooms])
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit({
      full_name: fullName,
      phone_number: phone,
      email: email || null,
      ...(propertyType !== 'apartment' ? { room_id: roomId } : {}),
      occupancy_start: start,
    })
  }
  return (
    <>
      <h2 className="text-xl font-semibold">{propertyType === 'pg' ? 'Add resident' : 'Assign resident'}</h2>
      {error && <div className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <form onSubmit={submit} className="mt-5 space-y-4">
        <label className="block text-sm font-medium">Full name
          <input required value={fullName} onChange={(event) => setFullName(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Phone number
          <input required value={phone} onChange={(event) => setPhone(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Email
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        {propertyType !== 'apartment' && (
          <label className="block text-sm font-medium">Room
            <select required value={roomId} onChange={(event) => setRoomId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
              {rooms.map((room) => <option key={room.id} value={room.id}>{room.identifier} · Capacity {room.capacity}</option>)}
            </select>
          </label>
        )}
        <label className="block text-sm font-medium">Occupancy start
          <input required type="date" value={start} onChange={(event) => setStart(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <button disabled={pending || (propertyType !== 'apartment' && rooms.length === 0)} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{pending ? 'Saving...' : propertyType === 'apartment' ? 'Add resident' : 'Assign resident'}</button>
      </form>
    </>
  )
}
