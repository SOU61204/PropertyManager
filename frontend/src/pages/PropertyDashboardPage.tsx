import { useEffect, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  BedDouble,
  CalendarDays,
  FolderOpen,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  UserRound,
} from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import { api } from '../api/client'
import { useAuth } from '../context/AuthContext'
import { hasLocalDocumentFolder, saveOccupantDocuments, selectLocalDocumentFolder } from '../services/localDocuments'
import { BookingForm, type BookingFormDates, type BookingFormPayload } from '../components/BookingForm'
import { HotelRoomPricingPanel } from '../components/HotelRoomPricingPanel'
import { RentalAgreementPanel } from '../components/RentalAgreementPanel'
import type { Booking, Guest, Property, Resident, Room, RoomType } from '../types'

export function PropertyDashboardPage() {
  const { propertyId = '' } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const ownerId = user?.id ?? ''
  const queryClient = useQueryClient()
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null)
  const [selectedCalendarDate, setSelectedCalendarDate] = useState(() => localDateKey(new Date()))
  const [bookingOpen, setBookingOpen] = useState(false)
  const [bookingDates, setBookingDates] = useState<BookingFormDates>({ checkIn: '', checkOut: '' })
  const [bookingError, setBookingError] = useState('')
  const [documentFolderReady, setDocumentFolderReady] = useState(false)
  const [documentUploadMessage, setDocumentUploadMessage] = useState('')
  const [roomSearch, setRoomSearch] = useState('')
  const [roomTypeFilter, setRoomTypeFilter] = useState('')
  const [roomSort, setRoomSort] = useState<'identifier-asc' | 'identifier-desc' | 'type-asc'>('identifier-asc')
  const [showRentalAgreement, setShowRentalAgreement] = useState(false)
  const [showHotelRoomPricing, setShowHotelRoomPricing] = useState(false)

  useEffect(() => {
    if (propertyId) {
      localStorage.setItem('selected_property_id', propertyId)
      window.dispatchEvent(new Event('property-selection-changed'))
      setRoomSearch('')
      setRoomTypeFilter('')
      setRoomSort('identifier-asc')
      setShowHotelRoomPricing(false)
    }
  }, [propertyId])

  useEffect(() => {
    if (!ownerId) return
    hasLocalDocumentFolder(ownerId).then(setDocumentFolderReady).catch(() => setDocumentFolderReady(false))
  }, [ownerId])

  const propertyQuery = useQuery({
    queryKey: ['property', propertyId],
    queryFn: () => api<Property>(`/properties/${propertyId}`),
  })
  const roomsQuery = useQuery({
    queryKey: ['rooms', propertyId],
    queryFn: () => api<Room[]>(`/properties/${propertyId}/rooms?include_archived=true`),
    refetchInterval: 60_000,
  })
  const typesQuery = useQuery({
    queryKey: ['room-types', propertyId],
    queryFn: () => api<RoomType[]>(`/properties/${propertyId}/room-types?include_archived=true`),
  })
  const bookingsQuery = useQuery({
    queryKey: ['bookings', propertyId],
    queryFn: () => api<Booking[]>(`/properties/${propertyId}/bookings`),
    refetchInterval: 60_000,
  })
  const residentsQuery = useQuery({
    queryKey: ['residents', propertyId],
    queryFn: () => api<Resident[]>(`/properties/${propertyId}/residents`),
    refetchInterval: 60_000,
  })
  const guestsQuery = useQuery({
    queryKey: ['guests', propertyId],
    queryFn: () => api<Guest[]>(`/properties/${propertyId}/guests`),
    enabled: Boolean(propertyId),
  })

  const deleteRoom = useMutation({
    mutationFn: (roomId: string) =>
      api<void>(`/properties/${propertyId}/rooms/${roomId}`, { method: 'DELETE' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['rooms', propertyId] })
      queryClient.invalidateQueries({ queryKey: ['bookings', propertyId] })
      queryClient.invalidateQueries({ queryKey: ['residents', propertyId] })
    },
  })
  const moveOutResident = useMutation({
    mutationFn: (residentId: string) =>
      api<Resident>(`/properties/${propertyId}/residents/${residentId}/move-out`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['residents', propertyId] }),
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
        } catch (error) {
          documentError = error instanceof Error ? `Booking saved, but document upload failed: ${error.message}` : 'Booking saved, but document upload failed.'
        }
      }
      return { booking, documentError }
    },
    onSuccess: async ({ booking, documentError }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['bookings', propertyId] }),
        queryClient.invalidateQueries({ queryKey: ['rooms', propertyId] }),
        queryClient.invalidateQueries({ queryKey: ['guests', propertyId] }),
        queryClient.invalidateQueries({ queryKey: ['revenue', propertyId] }),
        queryClient.invalidateQueries({ queryKey: ['occupant-documents', ownerId] }),
      ])
      setSelectedCalendarDate(booking.check_in)
      setBookingDates({ checkIn: booking.check_in, checkOut: booking.check_out })
      setBookingError('')
      setDocumentUploadMessage(documentError ?? '')
      setBookingOpen(false)
    },
    onError: (error) => setBookingError(error instanceof Error ? error.message : 'Unable to create booking'),
  })

  const chooseDocumentFolder = async () => {
    try {
      await selectLocalDocumentFolder(ownerId)
      setDocumentFolderReady(true)
      setDocumentUploadMessage('Local document folder connected.')
    } catch (error) {
      setDocumentUploadMessage(error instanceof Error ? error.message : 'Unable to select the local document folder')
    }
  }

  const property = propertyQuery.data
  const rooms = (roomsQuery.data ?? []).filter((room) => room.is_active)
  const types = typesQuery.data ?? []
  const visibleRooms = rooms
    .filter((room) =>
      (!roomSearch || room.identifier.toLowerCase().includes(roomSearch.trim().toLowerCase())) &&
      (!roomTypeFilter || room.room_type_id === roomTypeFilter),
    )
    .sort((roomA, roomB) => {
      const roomNumberOrder = roomA.identifier.localeCompare(roomB.identifier, undefined, { numeric: true, sensitivity: 'base' })
      if (roomSort === 'identifier-desc') return -roomNumberOrder
      if (roomSort === 'type-asc') {
        const typeA = types.find((type) => type.id === roomA.room_type_id)?.name ?? ''
        const typeB = types.find((type) => type.id === roomB.room_type_id)?.name ?? ''
        const typeOrder = typeA.localeCompare(typeB, undefined, { sensitivity: 'base' })
        return typeOrder || roomNumberOrder
      }
      return roomNumberOrder
    })
  const bookings = bookingsQuery.data ?? []
  const residents = residentsQuery.data ?? []
  const guests = guestsQuery.data ?? []
  const [currentDate, setCurrentDate] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentDate(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const today = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}-${String(currentDate.getDate()).padStart(2, '0')}`
  const isCurrentResident = (resident: Resident) =>
    resident.is_active &&
    resident.occupancy_start <= today &&
    (!resident.occupancy_end || resident.occupancy_end >= today) &&
    (property?.property_type !== 'pg' || resident.agreement_status === 'moved_in')
  const currentResidents = residents.filter((resident) =>
    isCurrentResident(resident),
  )

  const isCurrentBooking = (booking: Booking) =>
    ['pending', 'confirmed', 'checked_in'].includes(booking.status) &&
    booking.check_in <= today &&
    booking.check_out > today

  const currentResidentsForRoom = (roomId: string) => residents.filter((resident) =>
    resident.room_id === roomId &&
    isCurrentResident(resident),
  )
  const assignedResidentsForRoom = (roomId: string) => residents.filter((resident) =>
    resident.room_id === roomId &&
    resident.is_active &&
    (!resident.occupancy_end || resident.occupancy_end >= today) &&
    !['cancelled', 'moved_out'].includes(resident.agreement_status),
  )

  const currentBookingForRoom = (roomId: string) =>
    bookings.find((booking) => booking.room_id === roomId && isCurrentBooking(booking))

  const occupiedRoomIds = new Set<string>()
  if (property?.property_type === 'hotel') {
    bookings.filter(isCurrentBooking).forEach((booking) => occupiedRoomIds.add(booking.room_id))
  } else {
    residents
      .filter((resident) =>
        isCurrentResident(resident) &&
        resident.room_id !== null,
      )
      .forEach((resident) => {
        if (resident.room_id) occupiedRoomIds.add(resident.room_id)
      })
  }

  const occupiedCount = rooms.filter((room) => occupiedRoomIds.has(room.id)).length
  const availableCount = rooms.filter((room) => !occupiedRoomIds.has(room.id)).length

  const upcomingBookings = property?.property_type === 'hotel'
    ? bookings.filter((booking) =>
        ['pending', 'confirmed'].includes(booking.status) && booking.check_in >= today,
      ).length
    : residents.filter((resident) =>
        resident.agreement_status === 'moved_in' &&
        resident.is_active &&
        resident.occupancy_end &&
        resident.occupancy_end >= today,
      ).length

  if (propertyQuery.isLoading) {
    return <div className="text-sm text-slate-500">Loading property dashboard...</div>
  }

  if (!property) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <h1 className="font-semibold">Property not found</h1>
        <button onClick={() => navigate('/properties')} className="mt-4 text-sm font-medium text-indigo-600">
          Back to properties
        </button>
      </div>
    )
  }

  const handleDelete = (room: Room) => {
    if (!window.confirm(`Delete room ${room.identifier}? This cannot be undone.`)) return
    deleteRoom.mutate(room.id, {
      onError: (error) => {
        window.alert(error instanceof Error ? error.message : 'Unable to delete room')
      },
    })
  }

  const openRoomDetails = (roomId: string) => {
    setSelectedRoomId(roomId)
    setSelectedCalendarDate(today)
    setBookingOpen(false)
    setBookingError('')
  }

  const openRoomBooking = (roomId: string, preferredDate = today) => {
    const checkIn = preferredDate >= today ? preferredDate : today
    setSelectedRoomId(roomId)
    setSelectedCalendarDate(checkIn)
    setBookingDates({ checkIn, checkOut: addDays(checkIn, 1) })
    setBookingError('')
    setBookingOpen(true)
  }

  const selectCalendarDate = (date: string) => {
    setSelectedCalendarDate(date)
    if (!bookingOpen) return
    setBookingDates((current) => {
      if (!current.checkIn || current.checkOut || date <= current.checkIn) {
        return { checkIn: date, checkOut: '' }
      }
      return { checkIn: current.checkIn, checkOut: date }
    })
  }

  const updateBookingDates = (dates: BookingFormDates) => {
    setBookingDates(dates)
    if (dates.checkIn) setSelectedCalendarDate(dates.checkIn)
  }

  const selectedRoom = rooms.find((room) => room.id === selectedRoomId)
  const selectedBooking = selectedRoom && property.property_type === 'hotel'
    ? currentBookingForRoom(selectedRoom.id)
    : undefined
  const selectedResidents = selectedRoom && property.property_type !== 'hotel'
    ? currentResidentsForRoom(selectedRoom.id)
    : []
  const selectedAssignedResidents = selectedRoom && property.property_type === 'pg'
    ? assignedResidentsForRoom(selectedRoom.id)
    : selectedResidents
  const selectedGuest = selectedBooking
    ? guests.find((guest) => guest.id === selectedBooking.guest_id)
    : undefined
  const selectedDateBooking = selectedRoom && property.property_type === 'hotel'
    ? bookings.find((booking) =>
        booking.room_id === selectedRoom.id &&
        booking.status !== 'cancelled' &&
        booking.check_in <= selectedCalendarDate &&
        booking.check_out > selectedCalendarDate,
      )
    : undefined
  const selectedDateGuest = selectedDateBooking
    ? guests.find((guest) => guest.id === selectedDateBooking.guest_id)
    : undefined
  const selectedRoomOccupied = Boolean(selectedBooking || selectedResidents.length > 0)
  const selectedRoomAssigned = selectedAssignedResidents.length > 0
  const selectedDateOccupied = property.property_type === 'hotel'
    ? Boolean(selectedDateBooking)
    : selectedRoomOccupied
  const selectedRoomStatus = property.property_type === 'hotel'
    ? selectedDateOccupied ? 'Occupied' : 'Vacant'
    : selectedRoomOccupied ? 'Occupied' : selectedRoomAssigned ? 'Confirmed' : 'Available'
  const selectedRoomStatusTone = property.property_type === 'hotel'
    ? selectedDateOccupied ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'
    : selectedRoomOccupied
      ? 'bg-amber-50 text-amber-700'
      : selectedRoomAssigned
        ? 'bg-indigo-50 text-indigo-700'
        : 'bg-emerald-50 text-emerald-700'

  const assignRoom = () => {
    if (!selectedRoom) return
    if (property.property_type === 'hotel') {
      openRoomBooking(selectedRoom.id, selectedCalendarDate)
      return
    }
    navigate(`/occupancy?action=resident&roomId=${selectedRoom.id}`)
  }

  return (
    <div>
      <button
        onClick={() => navigate('/properties')}
        className="mb-5 flex items-center text-sm font-medium text-slate-500 hover:text-slate-900"
      >
        <ArrowLeft className="mr-2 h-4 w-4" /> All properties
      </button>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">
            {property.property_type === 'pg' ? 'PG / Paying Guest' : property.property_type}
          </p>
          <h1 className="mt-1 text-2xl font-semibold">{property.name}</h1>
          <p className="mt-1 text-sm text-slate-500">{property.address}, {property.city}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {property.property_type !== 'apartment' && (
            <button
              onClick={() => navigate('/rooms')}
              className="flex items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium"
            >
              <Plus className="mr-2 h-4 w-4" /> Add room
            </button>
          )}
          {property.property_type === 'hotel' && (
            <button
              onClick={() => setShowHotelRoomPricing(true)}
              disabled={typesQuery.isLoading || typesQuery.isError}
              title={typesQuery.isError ? 'Unable to load room types' : undefined}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60"
            >
              Set room prices
            </button>
          )}
          <button
            onClick={() => navigate(property.property_type === 'hotel' ? '/occupancy?action=booking' : '/occupancy?action=resident')}
            className="flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white"
          >
            <UserRound className="mr-2 h-4 w-4" />
            {property.property_type === 'hotel' ? 'Create booking' : 'Add resident'}
          </button>
          {property.property_type !== 'hotel' && (
            <button
              onClick={() => setShowRentalAgreement(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Rental Agreement
            </button>
          )}
        </div>
      </div>
      {documentUploadMessage && <p role="status" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{documentUploadMessage}</p>}
      {property.property_type === 'hotel' && typesQuery.isError && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {typesQuery.error instanceof Error ? typesQuery.error.message : 'Unable to load room types for pricing.'}
        </p>
      )}

      <>
      {property.property_type === 'apartment' ? (
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <MetricCard label="Current residents" value={currentResidents.length} icon={<UserRound className="h-5 w-5" />} tone="amber" />
          <MetricCard
            label="Upcoming move-outs"
            value={residents.filter((resident) => resident.is_active && resident.occupancy_end && resident.occupancy_end >= today).length}
            icon={<CalendarDays className="h-5 w-5" />}
            tone="indigo"
          />
        </div>
      ) : (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard label="Total rooms" value={rooms.length} icon={<BedDouble className="h-5 w-5" />} />
          <MetricCard label="Occupied" value={occupiedCount} icon={<UserRound className="h-5 w-5" />} tone="amber" />
          <MetricCard label="Available" value={availableCount} icon={<BedDouble className="h-5 w-5" />} tone="green" />
          <MetricCard
            label={property.property_type === 'hotel' ? 'Upcoming bookings' : 'Upcoming move-outs'}
            value={upcomingBookings}
            icon={<CalendarDays className="h-5 w-5" />}
            tone="indigo"
          />
        </div>
      )}

      {property.property_type === 'apartment' ? (
        <>
          <div className="mt-8 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold">Residents</h2>
              <p className="mt-1 text-sm text-slate-500">Current apartment occupants and their move-out dates</p>
            </div>
            <button onClick={() => navigate('/occupancy?action=resident')} className="flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white">
              <Plus className="mr-2 h-4 w-4" /> Add resident
            </button>
          </div>
          {currentResidents.length === 0 ? (
            <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
              <UserRound className="mx-auto h-8 w-8 text-slate-400" />
              <h3 className="mt-3 font-medium">No current residents</h3>
              <p className="mt-1 text-sm text-slate-500">Add a resident to this apartment property.</p>
            </div>
          ) : (
            <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {currentResidents.map((resident) => (
                <article key={resident.id} className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="font-semibold">{resident.full_name}</h3>
                  <p className="mt-1 text-sm text-slate-500">{resident.phone_number}</p>
                  {resident.email && <p className="mt-1 text-sm text-slate-500">{resident.email}</p>}
                  <p className="mt-3 text-sm text-slate-600">
                    Since {resident.occupancy_start}
                    {resident.occupancy_end ? ` · Moves out ${resident.occupancy_end}` : ''}
                  </p>
                  <button
                    onClick={() => {
                      if (window.confirm(`Record move-out for ${resident.full_name}?`)) {
                        moveOutResident.mutate(resident.id)
                      }
                    }}
                    className="mt-4 text-xs font-medium text-red-600"
                  >
                    Remove resident
                  </button>
                </article>
              ))}
            </div>
          )}
        </>
      ) : (
      <>
      <div className="mt-8 flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold">Rooms</h2>
          <p className="mt-1 text-sm text-slate-500">Live availability and occupancy overview</p>
        </div>
        <button onClick={() => navigate('/rooms')} className="text-sm font-medium text-indigo-600">
          Manage all rooms
        </button>
      </div>

      {rooms.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-3">
          <input
            value={roomSearch}
            onChange={(event) => setRoomSearch(event.target.value)}
            placeholder="Search room number"
            aria-label="Search room number"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          />
          <select
            value={roomTypeFilter}
            onChange={(event) => setRoomTypeFilter(event.target.value)}
            aria-label="Filter by room type"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All room types</option>
            {types.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
          </select>
          <select
            value={roomSort}
            onChange={(event) => {
              const value = event.target.value
              if (value === 'identifier-asc' || value === 'identifier-desc' || value === 'type-asc') {
                setRoomSort(value)
              }
            }}
            aria-label="Sort rooms"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="identifier-asc">Room number (ascending)</option>
            <option value="identifier-desc">Room number (descending)</option>
            <option value="type-asc">Room type (A–Z)</option>
          </select>
        </div>
      )}

      {rooms.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <BedDouble className="mx-auto h-8 w-8 text-slate-400" />
          <h3 className="mt-3 font-medium">No rooms yet</h3>
          <p className="mt-1 text-sm text-slate-500">Add your first room to start managing occupancy.</p>
          <button onClick={() => navigate('/rooms')} className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white">
            Add room
          </button>
        </div>
      ) : (
        visibleRooms.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
            No rooms match your search and filters.
          </div>
        ) : (
        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visibleRooms.map((room) => {
            const currentBooking = property.property_type === 'hotel' ? currentBookingForRoom(room.id) : undefined
            const currentResidents = property.property_type === 'hotel' ? [] : currentResidentsForRoom(room.id)
            const assignedResidents = property.property_type === 'pg' ? assignedResidentsForRoom(room.id) : currentResidents
            const confirmedResidents = assignedResidents.filter((resident) => resident.agreement_status !== 'moved_in')
            const occupantCount = property.property_type === 'hotel'
              ? (currentBooking?.number_of_guests ?? 0)
              : currentResidents.length
            const isOccupied = occupantCount > 0
            const isAssigned = assignedResidents.length > 0
            const guestName = currentBooking
              ? guests.find((guest) => guest.id === currentBooking.guest_id)?.full_name
              : undefined
            const roomType = types.find((type) => type.id === room.room_type_id)
            return (
              <article
                key={room.id}
                role="button"
                tabIndex={0}
                onClick={() => openRoomDetails(room.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') openRoomDetails(room.id)
                }}
                className="cursor-pointer rounded-xl border border-slate-200 bg-white p-5 transition hover:border-indigo-200 hover:shadow-sm"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-xs font-medium text-slate-500">{roomType?.name ?? 'Room type'}</p>
                    <h3 className="mt-1 text-lg font-semibold">Room {room.identifier}</h3>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                    isOccupied
                      ? 'bg-amber-50 text-amber-700'
                      : confirmedResidents.length > 0
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'bg-emerald-50 text-emerald-700'
                  }`}>
                    {isOccupied ? 'Occupied' : confirmedResidents.length > 0 ? 'Confirmed' : 'Available'}
                  </span>
                </div>
                <p className="mt-4 text-sm text-slate-500">
                  Capacity {room.capacity}
                  {room.floor_or_building ? ` · ${room.floor_or_building}` : ''}
                </p>
                <p className="mt-2 text-sm font-medium text-slate-700">
                  Occupancy {occupantCount} / {room.capacity}
                </p>
                {guestName && <p className="mt-1 text-sm text-slate-500">Guest: {guestName}</p>}
                {currentResidents.length > 0 && (
                  <p className="mt-1 truncate text-sm text-slate-500">
                    Residents: {currentResidents.map((resident) => resident.full_name).join(', ')}
                  </p>
                )}
                {confirmedResidents.length > 0 && (
                  <p className="mt-1 truncate text-sm text-indigo-700">
                    Confirmed: {confirmedResidents.map((resident) => resident.full_name).join(', ')}
                  </p>
                )}
                <div className="mt-5 flex items-center gap-3">
                  <button
                    onClick={(event) => {
                      event.stopPropagation()
                      openRoomDetails(room.id)
                    }}
                    className="text-xs font-medium text-indigo-600"
                  >
                    {isOccupied || isAssigned ? 'View assignment' : property.property_type === 'hotel' ? 'View room' : 'Assign room'}
                  </button>
                  {property.property_type === 'hotel' && (
                    <button
                      onClick={(event) => {
                        event.stopPropagation()
                        openRoomBooking(room.id)
                      }}
                      className="text-xs font-medium text-emerald-700"
                    >
                      Book Room
                    </button>
                  )}
                  <button
                    onClick={(event) => {
                      event.stopPropagation()
                      handleDelete(room)
                    }}
                    disabled={deleteRoom.isPending}
                    className="ml-auto flex items-center text-xs font-medium text-slate-500 hover:text-red-600"
                  >
                    <Trash2 className="mr-1 h-3.5 w-3.5" /> Delete
                  </button>
                </div>
              </article>
            )
          })}
        </div>
        )
      )}
      </>
      )}

      {property.property_type !== 'apartment' && selectedRoom && (
        <div
          className={`fixed inset-0 z-40 bg-slate-950/30 ${
            property.property_type === 'hotel'
              ? 'flex items-center justify-center p-2 sm:p-4'
              : 'flex justify-end'
          }`}
          onMouseDown={() => {
            setSelectedRoomId(null)
            setBookingOpen(false)
            setBookingError('')
          }}
        >
          <aside
            className={`h-full w-full bg-white shadow-xl ${
              property.property_type === 'hotel'
                ? 'max-w-6xl overflow-hidden p-3 sm:p-5'
                : 'max-w-md overflow-y-auto p-6'
            }`}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className={property.property_type === 'hotel' ? 'grid h-full min-h-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3 sm:gap-6' : ''}>
              {property.property_type === 'hotel' && (
                <RoomMonthCalendar
                  key={selectedRoom.id}
                  roomId={selectedRoom.id}
                  bookings={bookings}
                  selectedDate={selectedCalendarDate}
                  bookingMode={bookingOpen}
                  bookingDates={bookingDates}
                  onSelectDate={selectCalendarDate}
                />
              )}
              <div className={property.property_type === 'hotel' ? 'flex min-h-0 flex-col overflow-hidden' : ''}>
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500">{types.find((type) => type.id === selectedRoom.room_type_id)?.name ?? 'Room type'}</p>
                <h2 className="mt-1 text-xl font-semibold">Room {selectedRoom.identifier}</h2>
              </div>
              <div className="flex items-center gap-2">
                {property.property_type === 'hotel' && (
                  <button
                    type="button"
                    onClick={() => openRoomBooking(selectedRoom.id, selectedCalendarDate)}
                    className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white"
                  >
                    Book Room
                  </button>
                )}
                <button
                  onClick={() => {
                    setSelectedRoomId(null)
                    setBookingOpen(false)
                    setBookingError('')
                  }}
                  className="rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100"
                  aria-label="Close room details"
                >
                  ×
                </button>
              </div>
            </div>
            <div className="mt-5 rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{property.property_type === 'hotel' ? `Status on ${selectedCalendarDate}` : 'Current status'}</span>
                <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${selectedRoomStatusTone}`}>
                  {selectedRoomStatus}
                </span>
              </div>
              <p className="mt-3 text-sm text-slate-500">
                Capacity {selectedRoom.capacity}
                {selectedRoom.floor_or_building ? ` · ${selectedRoom.floor_or_building}` : ''}
              </p>
            </div>

            {property.property_type === 'hotel' && bookingOpen ? (
              <section className="mt-4 min-h-0 flex-1 overflow-y-auto rounded-xl border border-slate-200 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <p className="text-xs text-slate-500">Choose check-in and checkout dates on the calendar or in the form.</p>
                    {documentUploadMessage && <p role="status" className="mt-1 text-xs text-amber-700">{documentUploadMessage}</p>}
                    <button type="button" onClick={chooseDocumentFolder} className="mt-2 flex items-center gap-1 text-xs font-medium text-indigo-700"><FolderOpen className="h-3 w-3" /> {documentFolderReady ? 'Change local document folder' : 'Select local document folder'}</button>
                  </div>
                  <button type="button" onClick={() => { setBookingOpen(false); setBookingError('') }} className="text-xs font-medium text-slate-500">
                    Cancel
                  </button>
                </div>
                <BookingForm
                  rooms={[selectedRoom]}
                  bookings={bookings}
                  preferredRoomId={selectedRoom.id}
                  dates={bookingDates}
                  onDatesChange={updateBookingDates}
                  onSubmit={(payload) => createBooking.mutate(payload)}
                  pending={createBooking.isPending}
                  error={bookingError}
                  documentFolderReady={documentFolderReady}
                />
              </section>
            ) : (
            <section className="mt-6">
              <h3 className="font-semibold">{property.property_type === 'hotel' ? 'Occupant on selected date' : 'Current residents'}</h3>
              {property.property_type === 'hotel' ? (
                selectedDateBooking ? (
                  <div className="mt-3 rounded-xl bg-slate-50 p-4">
                    <p className="font-medium">{selectedDateGuest?.full_name ?? 'Guest details unavailable'}</p>
                    {selectedDateGuest?.phone_number && <p className="mt-1 text-sm text-slate-500">{selectedDateGuest.phone_number}</p>}
                    {selectedDateGuest?.email && <p className="mt-1 text-sm text-slate-500">{selectedDateGuest.email}</p>}
                    <p className="mt-3 text-sm text-slate-600">{selectedDateBooking.check_in} → {selectedDateBooking.check_out}</p>
                    <p className="mt-1 text-sm text-slate-600">Total room amount: {formatAmount(selectedDateBooking.total_amount)}</p>
                    <p className="mt-1 text-xs capitalize text-slate-500">Booking: {selectedDateBooking.status.replace(/_/g, ' ')}</p>
                  </div>
                ) : (
                  <div className="mt-3 rounded-xl border border-dashed border-slate-300 p-4">
                    <p className="text-sm font-medium">Room is vacant on this date</p>
                    <p className="mt-1 text-sm text-slate-500">Select another date or use Book Room to check a date range.</p>
                  </div>
                )
              ) : selectedBooking && selectedGuest ? (
                <div className="mt-3 rounded-xl bg-slate-50 p-4">
                  <p className="font-medium">{selectedGuest.full_name}</p>
                  <p className="mt-1 text-sm text-slate-500">{selectedGuest.phone_number}</p>
                  {selectedGuest.email && <p className="mt-1 text-sm text-slate-500">{selectedGuest.email}</p>}
                  <p className="mt-3 text-sm text-slate-600">{selectedBooking.check_in} → {selectedBooking.check_out}</p>
                  <p className="mt-1 text-xs capitalize text-slate-500">Booking: {selectedBooking.status.replace('_', ' ')}</p>
                </div>
              ) : selectedAssignedResidents.length ? (
                <div className="mt-3 space-y-3">
                  {selectedAssignedResidents.map((resident) => (
                    <div key={resident.id} className="rounded-xl bg-slate-50 p-4">
                      <p className="font-medium">{resident.full_name}</p>
                      <p className="mt-1 text-sm text-slate-500">{resident.phone_number}</p>
                      {resident.email && <p className="mt-1 text-sm text-slate-500">{resident.email}</p>}
                      <p className="mt-3 text-sm text-slate-600">{resident.occupancy_start} → {resident.occupancy_end ?? 'Ongoing'}</p>
                      {property.property_type === 'pg' && <p className="mt-1 text-xs capitalize text-slate-500">Status: {resident.agreement_status.replace(/_/g, ' ')}</p>}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mt-3 rounded-xl border border-dashed border-slate-300 p-4">
                  <p className="text-sm font-medium">Room is currently vacant</p>
                  <p className="mt-1 text-sm text-slate-500">
                    Add a resident to this room.
                  </p>
                </div>
              )}
              {property.property_type === 'pg' && selectedResidents.length < selectedRoom.capacity && (
                <button onClick={assignRoom} className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white">
                  Add resident
                </button>
              )}
            </section>
            )}

            {!bookingOpen && (property.property_type === 'hotel' ? selectedDateOccupied : selectedRoomAssigned) && (
              <button onClick={() => navigate('/occupancy')} className="mt-5 text-sm font-medium text-indigo-600">
                Manage booking and occupancy
              </button>
            )}
              </div>
            </div>
          </aside>
        </div>
      )}
      </>

      {showRentalAgreement && (
        <RentalAgreementPanel
          propertyId={property.id}
          onClose={() => setShowRentalAgreement(false)}
        />
      )}
      {showHotelRoomPricing && property.property_type === 'hotel' && (
        <HotelRoomPricingPanel
          propertyId={property.id}
          roomTypes={types}
          onClose={() => setShowHotelRoomPricing(false)}
        />
      )}
    </div>
  )
}

function RoomMonthCalendar({
  roomId,
  bookings,
  selectedDate,
  bookingMode,
  bookingDates,
  onSelectDate,
}: {
  roomId: string
  bookings: Booking[]
  selectedDate: string
  bookingMode: boolean
  bookingDates: BookingFormDates
  onSelectDate: (date: string) => void
}) {
  const [month, setMonth] = useState(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), 1)
  })

  useEffect(() => {
    if (!bookingMode || !bookingDates.checkIn) return
    const date = new Date(`${bookingDates.checkIn}T00:00:00`)
    setMonth(new Date(date.getFullYear(), date.getMonth(), 1))
  }, [bookingMode, bookingDates.checkIn])

  const year = month.getFullYear()
  const monthIndex = month.getMonth()
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate()
  const leadingDays = (new Date(year, monthIndex, 1).getDay() + 6) % 7
  const cellCount = Math.ceil((leadingDays + daysInMonth) / 7) * 7
  const today = new Date()
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`

  const dayKey = (day: number) =>
    `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`

  const isBooked = (key: string) =>
    bookings.some((booking) =>
      booking.room_id === roomId &&
      booking.status !== 'cancelled' &&
      booking.check_in <= key &&
      booking.check_out > key,
    )

  const changeMonth = (amount: number) => {
    const nextMonth = new Date(month.getFullYear(), month.getMonth() + amount, 1)
    setMonth(nextMonth)
    if (!bookingMode) onSelectDate(localDateKey(nextMonth))
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-col">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-semibold sm:text-lg">Room calendar</h3>
          <p className="mt-1 text-xs text-slate-500 sm:text-sm">
            {bookingMode ? 'Select check-in, then checkout' : 'Select a day to view occupancy'}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => changeMonth(-1)}
            aria-label="Previous month"
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => changeMonth(1)}
            aria-label="Next month"
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="mt-3 rounded-xl border border-slate-200 p-2 sm:mt-4 sm:p-4">
        <h4 className="mb-2 text-center text-sm font-semibold sm:mb-3">
          {month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </h4>
        <div className="grid grid-cols-7 gap-1 text-center sm:gap-1.5">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => (
            <div key={day} className="pb-1 text-[10px] font-medium text-slate-500 sm:pb-2 sm:text-xs">{day}</div>
          ))}
          {Array.from({ length: cellCount }, (_, index) => {
            const day = index - leadingDays + 1
            if (day < 1 || day > daysInMonth) {
              return <div key={`empty-${index}`} aria-hidden="true" className="aspect-square" />
            }
            const key = dayKey(day)
            const booked = isBooked(key)
            const inBookingRange = bookingMode &&
              Boolean(bookingDates.checkIn) &&
              key >= bookingDates.checkIn &&
              (!bookingDates.checkOut || key < bookingDates.checkOut)
            const isRangeEndpoint = bookingMode &&
              (key === bookingDates.checkIn || key === bookingDates.checkOut)
            const isPastDate = key < todayKey
            return (
              <button
                type="button"
                onClick={() => onSelectDate(key)}
                disabled={bookingMode && isPastDate}
                key={key}
                aria-label={`${key}: ${booked ? 'booked' : 'available'}`}
                aria-pressed={key === selectedDate}
                title={`${key}: ${booked ? 'Booked' : 'Available'}`}
                className={`flex aspect-square items-center justify-center rounded-lg text-xs font-medium sm:text-sm ${
                  booked
                    ? 'bg-red-100 text-red-800'
                    : 'bg-emerald-100 text-emerald-800'
                } ${inBookingRange || isRangeEndpoint || key === selectedDate ? 'ring-2 ring-indigo-600 ring-offset-1' : key === todayKey ? 'ring-2 ring-indigo-300 ring-offset-1' : ''} ${bookingMode && isPastDate ? 'cursor-not-allowed opacity-40' : ''}`}
              >
                {day}
              </button>
            )
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-[10px] text-slate-600 sm:mt-4 sm:gap-4 sm:text-xs">
          <span className="flex items-center gap-2"><i className="h-3 w-3 rounded-sm bg-red-200" /> Booked / occupied</span>
          <span className="flex items-center gap-2"><i className="h-3 w-3 rounded-sm bg-emerald-200" /> Available</span>
        </div>
      </div>
    </section>
  )
}

function localDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00`)
  value.setDate(value.getDate() + days)
  return localDateKey(value)
}

function formatAmount(amount: number) {
  return new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)
}

function MetricCard({
  label,
  value,
  icon,
  tone = 'slate',
}: {
  label: string
  value: number
  icon: ReactNode
  tone?: 'slate' | 'amber' | 'green' | 'indigo'
}) {
  const tones = {
    slate: 'bg-slate-50 text-slate-700',
    amber: 'bg-amber-50 text-amber-700',
    green: 'bg-emerald-50 text-emerald-700',
    indigo: 'bg-indigo-50 text-indigo-700',
  }
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-slate-500">{label}</p>
        <span className={`rounded-lg p-2 ${tones[tone]}`}>{icon}</span>
      </div>
      <p className="mt-3 text-3xl font-semibold">{value}</p>
    </div>
  )
}
