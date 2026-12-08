import { Fragment, useEffect, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FolderOpen, Plus } from 'lucide-react'
import { useOutletContext, useSearchParams } from 'react-router-dom'
import { api } from '../api/client'
import { useAuth } from '../context/AuthContext'
import { DocumentFilePicker } from '../components/DocumentFilePicker'
import { downloadLocalDocument, hasLocalDocumentFolder, saveOccupantDocuments, selectLocalDocumentFolder, validateLocalDocumentFiles, viewLocalDocument, type OccupantDocument } from '../services/localDocuments'
import { BookingForm, type BookingFormPayload } from '../components/BookingForm'
import { ResidentRentPaymentsPanel } from '../components/ResidentRentPaymentsPanel'
import type { Booking, Guest, Property, Resident, Room } from '../types'

export function OccupancyPage() {
  const { selectedProperty: propertyId } = useOutletContext<{ selectedProperty: string }>()
  const { user } = useAuth()
  const ownerId = user?.id ?? ''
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
  const [documentActionError, setDocumentActionError] = useState('')
  const [documentFolderReady, setDocumentFolderReady] = useState(false)
  const queryClient = useQueryClient()

  useEffect(() => {
    setSelectedRentResident(null)
  }, [propertyId])

  useEffect(() => {
    if (!ownerId) return
    hasLocalDocumentFolder(ownerId).then(setDocumentFolderReady).catch(() => setDocumentFolderReady(false))
  }, [ownerId])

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

  const documentsQuery = useQuery({
    queryKey: ['occupant-documents', ownerId],
    queryFn: () => api<OccupantDocument[]>('/documents'),
    enabled: Boolean(ownerId),
  })

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['guests', propertyId] })
    queryClient.invalidateQueries({ queryKey: ['bookings', propertyId] })
    queryClient.invalidateQueries({ queryKey: ['residents', propertyId] })
    queryClient.invalidateQueries({ queryKey: ['revenue', propertyId] })
    queryClient.invalidateQueries({ queryKey: ['occupant-documents', ownerId] })
  }

  const createGuest = useMutation({
    mutationFn: async ({ payload, documents }: { payload: Record<string, unknown>; documents: File[] }) => {
      const guest = await api<Guest>(`/properties/${propertyId}/guests`, { method: 'POST', body: JSON.stringify(payload) })
      let documentError: string | null = null
      if (documents.length > 0 && propertyQuery.data && ownerId) {
        try {
          await saveOccupantDocuments({ ownerId, property: propertyQuery.data, occupantType: 'guest', occupantId: guest.id, occupantName: guest.full_name, files: documents })
        } catch (err) {
          documentError = err instanceof Error ? `Customer saved, but document upload failed: ${err.message}` : 'Customer saved, but document upload failed.'
        }
      }
      return { guest, documentError }
    },
    onSuccess: (result) => { invalidate(); setModal(null); setError(''); setDocumentActionError(result.documentError ?? '') },
    onError: (err) => setError(err instanceof Error ? err.message : 'Unable to create customer'),
  })
  const createBooking = useMutation({
    mutationFn: async (formPayload: BookingFormPayload) => {
      const { documents, ...payload } = formPayload
      const booking = await api<Booking>(`/properties/${propertyId}/bookings`, { method: 'POST', body: JSON.stringify(payload) })
      let documentError: string | null = null
      if (documents.length > 0 && propertyQuery.data && ownerId) {
        try {
          const guest = (guestsQuery.data ?? []).find((item) => item.id === booking.guest_id)
          await saveOccupantDocuments({ ownerId, property: propertyQuery.data, occupantType: 'guest', occupantId: booking.guest_id, occupantName: guest?.full_name ?? payload.guest_name, files: documents })
        } catch (err) {
          documentError = err instanceof Error ? `Booking saved, but document upload failed: ${err.message}` : 'Booking saved, but document upload failed.'
        }
      }
      return { booking, documentError }
    },
    onSuccess: (result) => { invalidate(); setModal(null); setError(''); setDocumentActionError(result.documentError ?? '') },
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
    mutationFn: async ({ payload, documents }: { payload: Record<string, unknown>; documents: File[] }) => {
      const resident = await api<Resident>(`/properties/${propertyId}/residents`, { method: 'POST', body: JSON.stringify(payload) })
      let documentError: string | null = null
      if (documents.length > 0 && propertyQuery.data && ownerId) {
        try {
          await saveOccupantDocuments({ ownerId, property: propertyQuery.data, occupantType: 'resident', occupantId: resident.id, occupantName: resident.full_name, files: documents })
        } catch (err) {
          documentError = err instanceof Error ? `Resident saved, but document upload failed: ${err.message}` : 'Resident saved, but document upload failed.'
        }
      }
      return { resident, documentError }
    },
    onSuccess: (result) => { invalidate(); setModal(null); setError(''); setDocumentActionError(result.documentError ?? '') },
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

  const handleViewDocument = async (document: OccupantDocument) => {
    try {
      await viewLocalDocument(ownerId, document)
      setDocumentActionError('')
    } catch (err) {
      setDocumentActionError(err instanceof Error ? err.message : 'Unable to open this document')
    }
  }

  const handleDownloadDocument = async (document: OccupantDocument) => {
    try {
      await downloadLocalDocument(ownerId, document)
      setDocumentActionError('')
    } catch (err) {
      setDocumentActionError(err instanceof Error ? err.message : 'Unable to download this document')
    }
  }

  const handleChooseDocumentFolder = async () => {
    try {
      await selectLocalDocumentFolder(ownerId)
      setDocumentFolderReady(true)
      setDocumentActionError('Local document folder connected.')
    } catch (err) {
      setDocumentActionError(err instanceof Error ? err.message : 'Unable to select the local document folder')
    }
  }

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
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={handleChooseDocumentFolder} className="flex items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700">
            <FolderOpen className="mr-2 h-4 w-4" /> {documentFolderReady ? 'Change document folder' : 'Select document folder'}
          </button>
          <button
            type="button"
            onClick={() => setModal(supportsBookings ? 'booking' : 'resident')}
            className="flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white"
          >
            <Plus className="mr-2 h-4 w-4" /> {supportsBookings ? 'New booking' : 'Add resident'}
          </button>
        </div>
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
      {documentActionError && <div role="status" className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{documentActionError}</div>}

      {tab === 'bookings' ? (
        <BookingList
          key={`bookings-${propertyId}`}
          bookings={bookingsQuery.data ?? []}
          guests={guestsQuery.data ?? []}
          rooms={roomsQuery.data ?? []}
          today={today}
          pending={bookingAction.isPending}
          documents={documentsQuery.data ?? []}
          onViewDocument={handleViewDocument}
          onDownloadDocument={handleDownloadDocument}
          onAction={(id, action) => bookingAction.mutate({ id, action })}
        />
      ) : (
        propertyType === 'pg' ? (
          <ResidentList
            key={`residents-${propertyId}`}
            residents={residentsQuery.data ?? []}
            rooms={roomsQuery.data ?? []}
            today={today}
            documents={documentsQuery.data ?? []}
            onViewDocument={handleViewDocument}
            onDownloadDocument={handleDownloadDocument}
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
                <DocumentLinks documents={(documentsQuery.data ?? []).filter((item) => item.resident_id === resident.id)} onView={handleViewDocument} onDownload={handleDownloadDocument} />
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
            {modal === 'guest' && <GuestForm documentFolderReady={documentFolderReady} onSubmit={(payload, documents) => createGuest.mutate({ payload, documents })} pending={createGuest.isPending} error={error} />}
            {modal === 'booking' && (
              <BookingForm
                rooms={roomsQuery.data ?? []}
                bookings={bookingsQuery.data ?? []}
                preferredRoomId={requestedRoomId}
                onSubmit={(payload) => createBooking.mutate(payload)}
                pending={createBooking.isPending}
                error={error}
                documentFolderReady={documentFolderReady}
              />
            )}
            {modal === 'resident' && <ResidentForm rooms={roomsQuery.data ?? []} preferredRoomId={requestedRoomId} propertyType={propertyQuery.data?.property_type ?? 'pg'} documentFolderReady={documentFolderReady} onSubmit={(payload, documents) => createResident.mutate({ payload, documents })} pending={createResident.isPending} error={error} />}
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

const monthOptions = Array.from({ length: 12 }, (_, index) => ({
  value: index + 1,
  label: new Date(2024, index, 1).toLocaleDateString(undefined, { month: 'long' }),
}))

function parseYearMonth(dateString: string): { year: number; month: number } | null {
  const [yearPart, monthPart] = dateString.split('-')
  const year = Number(yearPart)
  const month = Number(monthPart)
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null
  return { year, month }
}

function matchesYearMonth(dateString: string, year: number, month: number): boolean {
  const parsed = parseYearMonth(dateString)
  return parsed !== null && parsed.year === year && parsed.month === month
}

function buildYearOptions(dateStrings: string[], selectedYear: number): number[] {
  const currentYear = new Date().getFullYear()
  const years = new Set<number>([selectedYear, currentYear + 1])
  for (let index = 0; index < 11; index += 1) {
    years.add(currentYear - index)
  }
  for (const dateString of dateStrings) {
    const parsed = parseYearMonth(dateString)
    if (parsed) years.add(parsed.year)
  }
  return Array.from(years).sort((a, b) => b - a)
}

type TimelineBucket = 'future' | 'present' | 'past'

const TIMELINE_SECTIONS: { key: TimelineBucket; label: string; badgeClass: string; rowClass: string }[] = [
  {
    key: 'future',
    label: 'Future',
    badgeClass: 'bg-indigo-100 text-indigo-800',
    rowClass: 'bg-indigo-50/60 text-indigo-900',
  },
  {
    key: 'present',
    label: 'Present',
    badgeClass: 'bg-emerald-100 text-emerald-800',
    rowClass: 'bg-emerald-50/60 text-emerald-900',
  },
  {
    key: 'past',
    label: 'Past',
    badgeClass: 'bg-slate-200 text-slate-700',
    rowClass: 'bg-slate-100/80 text-slate-700',
  },
]

function groupByTimeline<T>(
  items: T[],
  getBucket: (item: T) => TimelineBucket,
  getDate: (item: T) => string,
): { section: (typeof TIMELINE_SECTIONS)[number]; items: T[] }[] {
  const buckets: Record<TimelineBucket, T[]> = { future: [], present: [], past: [] }
  for (const item of items) {
    buckets[getBucket(item)].push(item)
  }
  buckets.future.sort((a, b) => getDate(a).localeCompare(getDate(b)))
  buckets.present.sort((a, b) => getDate(a).localeCompare(getDate(b)))
  buckets.past.sort((a, b) => getDate(b).localeCompare(getDate(a)))

  return TIMELINE_SECTIONS
    .map((section) => ({ section, items: buckets[section.key] }))
    .filter((group) => group.items.length > 0)
}

function getBookingTimelineBucket(booking: Booking, today: string): TimelineBucket {
  if (booking.check_in > today) return 'future'
  if (
    booking.check_in === today ||
    (booking.check_out >= today && !['checked_out', 'cancelled'].includes(booking.status))
  ) {
    return 'present'
  }
  return 'past'
}

function getResidentTimelineBucket(resident: Resident, today: string): TimelineBucket {
  if (resident.occupancy_start > today) return 'future'
  if (
    resident.occupancy_start === today ||
    (resident.is_active && !['moved_out', 'cancelled'].includes(resident.agreement_status))
  ) {
    return 'present'
  }
  return 'past'
}

function MonthYearFilter({
  month,
  year,
  yearOptions,
  monthAriaLabel,
  yearAriaLabel,
  onMonthChange,
  onYearChange,
}: {
  month: number
  year: number
  yearOptions: number[]
  monthAriaLabel: string
  yearAriaLabel: string
  onMonthChange: (month: number) => void
  onYearChange: (year: number) => void
}) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-sm font-medium text-slate-600">
        Month
        <select
          value={month}
          onChange={(event) => onMonthChange(Number(event.target.value))}
          aria-label={monthAriaLabel}
          className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          {monthOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      <label className="text-sm font-medium text-slate-600">
        Year
        <select
          value={year}
          onChange={(event) => onYearChange(Number(event.target.value))}
          aria-label={yearAriaLabel}
          className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          {yearOptions.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      </label>
    </div>
  )
}

function BookingList({
  bookings,
  guests,
  rooms,
  today,
  pending,
  documents,
  onViewDocument,
  onDownloadDocument,
  onAction,
}: {
  bookings: Booking[]
  guests: Guest[]
  rooms: Room[]
  today: string
  pending: boolean
  documents: OccupantDocument[]
  onViewDocument: (document: OccupantDocument) => void
  onDownloadDocument: (document: OccupantDocument) => void
  onAction: (id: string, action: 'cancel' | 'check-in' | 'check-out') => void
}) {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [search, setSearch] = useState('')
  const yearOptions = buildYearOptions(bookings.map((booking) => booking.check_in), year)
  const selectedMonthLabel = monthOptions.find((option) => option.value === month)?.label ?? ''
  const bookingsForPeriod = bookings.filter((booking) => matchesYearMonth(booking.check_in, year, month))
  const normalizedSearch = search.trim().toLowerCase()
  const filteredBookings = bookingsForPeriod.filter((booking) => {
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
  const groupedBookings = groupByTimeline(
    filteredBookings,
    (booking) => getBookingTimelineBucket(booking, today),
    (booking) => booking.check_in,
  )

  return (
    <>
      <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search guest, room, contact, check-in or checkout date"
          aria-label="Search hotel bookings by guest name, room number, contact number, check-in date, or checkout date"
          className="w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        />
        <MonthYearFilter
          month={month}
          year={year}
          yearOptions={yearOptions}
          monthAriaLabel="Booking check-in month"
          yearAriaLabel="Booking check-in year"
          onMonthChange={setMonth}
          onYearChange={setYear}
        />
      </div>
      {filteredBookings.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          {bookings.length === 0
            ? 'No bookings yet.'
            : bookingsForPeriod.length === 0
              ? `No bookings with check-in in ${selectedMonthLabel} ${year}.`
              : 'No bookings match your search.'}
        </div>
      ) : (
        <div className="mt-4 w-full overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table className="w-full table-fixed text-left text-xs">
            <colgroup>
              <col style={{ width: '15%' }} />
              <col style={{ width: '7%' }} />
              <col style={{ width: '12%' }} />
              <col style={{ width: '18%' }} />
              <col style={{ width: '11%' }} />
              <col style={{ width: '11%' }} />
              <col style={{ width: '13%' }} />
              <col style={{ width: '13%' }} />
            </colgroup>
            <thead className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wide text-slate-500 sm:text-xs">
              <tr>
                <th className="break-words px-2 py-3 font-medium">Guest name</th>
                <th className="break-words px-1 py-3 font-medium">Room no.</th>
                <th className="break-words px-2 py-3 font-medium">Contact no.</th>
                <th className="break-words px-2 py-3 font-medium">Check-in → Checkout</th>
                <th className="break-words px-2 py-3 font-medium">Total room amount</th>
                <th className="break-words px-2 py-3 font-medium">Status</th>
                <th className="break-words px-2 py-3 font-medium">ID documents</th>
                <th className="break-words px-2 py-3 font-medium">Actions</th>
              </tr>
            </thead>
              <tbody className="divide-y divide-slate-100">
                {groupedBookings.map(({ section, items }) => (
                  <Fragment key={`section-${section.key}`}>
                    <tr className={section.rowClass}>
                      <td colSpan={8} className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide">
                        <span className="inline-flex items-center gap-2">
                          <span>{section.label}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${section.badgeClass}`}>
                            {items.length}
                          </span>
                        </span>
                      </td>
                    </tr>
                    {items.map((booking) => {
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
                          <td className="break-words px-2 py-3 font-medium text-slate-900">{guest?.full_name ?? 'Guest'}</td>
                          <td className="break-words px-1 py-3 text-slate-600">{room?.identifier ?? '—'}</td>
                          <td className="break-all px-2 py-3 text-slate-600">{guest?.phone_number ?? '—'}</td>
                          <td className="break-words px-2 py-3 text-slate-600">{booking.check_in}<span className="px-1">→</span>{booking.check_out}</td>
                          <td className="break-words px-2 py-3 text-slate-600">{formatAmount(booking.total_amount)}</td>
                          <td className="break-words px-2 py-3">
                            <span className={`rounded-full px-2.5 py-1 text-xs font-medium capitalize ${statusColor}`}>
                              {booking.status.replaceAll('_', ' ')}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-5 py-4">
                            <DocumentLinks documents={documents.filter((item) => item.guest_id === booking.guest_id)} onView={onViewDocument} onDownload={onDownloadDocument} />
                          </td>
                          <td className="whitespace-nowrap px-5 py-4">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-medium">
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
                  </Fragment>
                ))}
              </tbody>
          </table>
        </div>
      )}
    </>
  )
}

function GuestForm({
  onSubmit,
  pending,
  error,
  documentFolderReady,
}: {
  onSubmit: (payload: Record<string, unknown>, documents: File[]) => void
  pending: boolean
  error: string
  documentFolderReady: boolean
}) {
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [documents, setDocuments] = useState<File[]>([])
  const [validationError, setValidationError] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setValidationError('')
    if (documents.length > 0 && !documentFolderReady) {
      setValidationError('Select your local document folder before attaching identity documents.')
      return
    }
    try {
      await validateLocalDocumentFiles(documents)
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : 'One or more identity documents are invalid.')
      return
    }
    onSubmit({ full_name: fullName, phone_number: phone, email: email || null }, documents)
  }
  return (
    <>
      <h2 className="text-xl font-semibold">Register customer</h2>
      {error && <div className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      {validationError && <div role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{validationError}</div>}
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
        <DocumentFilePicker files={documents} onChange={setDocuments} />
        <button disabled={pending} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{pending ? 'Saving...' : 'Register customer'}</button>
      </form>
    </>
  )
}

function DocumentLinks({ documents, onView, onDownload }: { documents: OccupantDocument[]; onView: (document: OccupantDocument) => void; onDownload: (document: OccupantDocument) => void }) {
  if (documents.length === 0) return <span className="text-xs text-slate-400">—</span>
  return (
    <div className="flex flex-col items-start gap-1">
      {documents.map((document) => document.status === 'deleted' ? (
        <span key={document.id} className="text-xs text-slate-400">Deleted</span>
      ) : document.status === 'legacy' ? (
        <span key={document.id} className="text-xs text-amber-700">Legacy file unavailable</span>
      ) : (
        <div key={document.id} className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => onView(document)} className="max-w-[180px] truncate text-xs font-medium text-indigo-700 hover:underline" title={document.original_filename}>View ID</button>
          <button type="button" onClick={() => onDownload(document)} className="text-xs font-medium text-slate-600 hover:underline">Download</button>
        </div>
      ))}
    </div>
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
  today,
  pending,
  onMoveIn,
  onMoveOut,
  onCancel,
  onRentClick,
  documents,
  onViewDocument,
  onDownloadDocument,
}: {
  residents: Resident[]
  rooms: Room[]
  today: string
  pending: boolean
  documents: OccupantDocument[]
  onViewDocument: (document: OccupantDocument) => void
  onDownloadDocument: (document: OccupantDocument) => void
  onMoveIn: (id: string) => void
  onMoveOut: (id: string) => void
  onCancel: (id: string) => void
  onRentClick: (resident: Resident) => void
}) {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [search, setSearch] = useState('')
  const yearOptions = buildYearOptions(residents.map((resident) => resident.occupancy_start), year)
  const selectedMonthLabel = monthOptions.find((option) => option.value === month)?.label ?? ''
  const residentsForPeriod = residents.filter((resident) => matchesYearMonth(resident.occupancy_start, year, month))
  const normalizedSearch = search.trim().toLowerCase()
  const filteredResidents = residentsForPeriod.filter((resident) => {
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
  const groupedResidents = groupByTimeline(
    filteredResidents,
    (resident) => getResidentTimelineBucket(resident, today),
    (resident) => resident.occupancy_start,
  )

  return (
    <>
      <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search resident, room, contact, move-in or move-out date"
          aria-label="Search PG residents by name, room number, contact number, move-in date, or move-out date"
          className="w-full max-w-sm rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        />
        <MonthYearFilter
          month={month}
          year={year}
          yearOptions={yearOptions}
          monthAriaLabel="Resident move-in month"
          yearAriaLabel="Resident move-in year"
          onMonthChange={setMonth}
          onYearChange={setYear}
        />
      </div>
      {filteredResidents.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          {residents.length === 0
            ? 'No residents yet.'
            : residentsForPeriod.length === 0
              ? `No residents moved in during ${selectedMonthLabel} ${year}.`
              : 'No residents match your search.'}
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
                  <th className="px-5 py-3 font-medium">ID documents</th>
                  <th className="px-5 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {groupedResidents.map(({ section, items }) => (
                  <Fragment key={`section-${section.key}`}>
                    <tr className={section.rowClass}>
                      <td colSpan={7} className="px-5 py-2 text-xs font-semibold uppercase tracking-wide">
                        <span className="inline-flex items-center gap-2">
                          <span>{section.label}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${section.badgeClass}`}>
                            {items.length}
                          </span>
                        </span>
                      </td>
                    </tr>
                    {items.map((resident) => {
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
                            <DocumentLinks documents={documents.filter((item) => item.resident_id === resident.id)} onView={onViewDocument} onDownload={onDownloadDocument} />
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
                  </Fragment>
                ))}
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
  documentFolderReady,
}: {
  rooms: Room[]
  preferredRoomId?: string
  propertyType: Property['property_type']
  onSubmit: (payload: Record<string, unknown>, documents: File[]) => void
  pending: boolean
  error: string
  documentFolderReady: boolean
}) {
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [roomId, setRoomId] = useState(preferredRoomId ?? rooms[0]?.id ?? '')
  const [start, setStart] = useState('')
  const [documents, setDocuments] = useState<File[]>([])
  const [validationError, setValidationError] = useState('')
  useEffect(() => {
    if (preferredRoomId && rooms.some((room) => room.id === preferredRoomId)) {
      setRoomId(preferredRoomId)
    } else if (!roomId && rooms.length > 0) {
      setRoomId(rooms[0].id)
    }
  }, [preferredRoomId, roomId, rooms])
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setValidationError('')
    if (documents.length > 0 && !documentFolderReady) {
      setValidationError('Select your local document folder before attaching identity documents.')
      return
    }
    try {
      await validateLocalDocumentFiles(documents)
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : 'One or more identity documents are invalid.')
      return
    }
    onSubmit({
      full_name: fullName,
      phone_number: phone,
      email: email || null,
      ...(propertyType !== 'apartment' ? { room_id: roomId } : {}),
      occupancy_start: start,
    }, documents)
  }
  return (
    <>
      <h2 className="text-xl font-semibold">{propertyType === 'pg' ? 'Add resident' : 'Assign resident'}</h2>
      {error && <div className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      {validationError && <div role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{validationError}</div>}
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
        <DocumentFilePicker files={documents} onChange={setDocuments} />
        <button disabled={pending || (propertyType !== 'apartment' && rooms.length === 0)} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{pending ? 'Saving...' : propertyType === 'apartment' ? 'Add resident' : 'Assign resident'}</button>
      </form>
    </>
  )
}
