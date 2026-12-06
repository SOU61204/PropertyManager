import { useEffect, useState, type FormEvent } from 'react'
import type { Booking, Room } from '../types'

export type BookingFormDates = {
  checkIn: string
  checkOut: string
}

export type BookingFormPayload = {
  guest_name: string
  guest_phone_number: string
  room_id: string
  check_in: string
  check_out: string
  number_of_guests: number
  total_amount: number
}

type BookingFormProps = {
  rooms: Room[]
  bookings?: Booking[]
  preferredRoomId?: string
  dates?: BookingFormDates
  onDatesChange?: (dates: BookingFormDates) => void
  onSubmit: (payload: BookingFormPayload, documents: File[]) => void
  pending: boolean
  error: string
}

export function BookingForm({
  rooms,
  bookings = [],
  preferredRoomId,
  dates,
  onDatesChange,
  onSubmit,
  pending,
  error,
}: BookingFormProps) {
  const [guestName, setGuestName] = useState('')
  const [guestPhone, setGuestPhone] = useState('')
  const [roomId, setRoomId] = useState(preferredRoomId ?? rooms[0]?.id ?? '')
  const [localDates, setLocalDates] = useState<BookingFormDates>({ checkIn: '', checkOut: '' })
  const [guestCount, setGuestCount] = useState('1')
  const [amount, setAmount] = useState('0.00')
  const [documents, setDocuments] = useState<File[]>([])
  const [validationError, setValidationError] = useState('')

  const bookingDates = dates ?? localDates
  const selectedRoom = rooms.find((room) => room.id === roomId)
  const today = localDateKey(new Date())
  const checkoutMinimum = bookingDates.checkIn
    ? addDays(bookingDates.checkIn, 1)
    : addDays(today, 1)

  useEffect(() => {
    if (preferredRoomId && rooms.some((room) => room.id === preferredRoomId)) {
      setRoomId(preferredRoomId)
    } else if (!rooms.some((room) => room.id === roomId)) {
      setRoomId(rooms[0]?.id ?? '')
    }
  }, [preferredRoomId, roomId, rooms])

  const updateDates = (nextDates: BookingFormDates) => {
    if (dates) onDatesChange?.(nextDates)
    else setLocalDates(nextDates)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setValidationError('')

    if (!selectedRoom) {
      setValidationError('Select a room before creating a booking.')
      return
    }
    if (!guestName.trim() || !guestPhone.trim()) {
      setValidationError('Enter the guest name and contact number.')
      return
    }
    if (!bookingDates.checkIn || !bookingDates.checkOut || bookingDates.checkOut <= bookingDates.checkIn) {
      setValidationError('Check-out must be after check-in.')
      return
    }
    if (bookingDates.checkIn < today) {
      setValidationError('Check-in cannot be in the past.')
      return
    }
    if (bookings.some((booking) =>
      booking.room_id === roomId &&
      ['pending', 'confirmed', 'checked_in'].includes(booking.status) &&
      booking.check_in < bookingDates.checkOut &&
      booking.check_out > bookingDates.checkIn,
    )) {
      setValidationError('This room already has a booking for the selected dates.')
      return
    }

    const guests = Number(guestCount)
    if (!Number.isInteger(guests) || guests < 1 || guests > selectedRoom.capacity) {
      setValidationError(`Guest count must be between 1 and this room's capacity (${selectedRoom.capacity}).`)
      return
    }
    const totalAmount = Number(amount)
    if (!Number.isFinite(totalAmount) || totalAmount < 0) {
      setValidationError('Enter a valid total room amount.')
      return
    }

    onSubmit({
      guest_name: guestName.trim(),
      guest_phone_number: guestPhone.trim(),
      room_id: roomId,
      check_in: bookingDates.checkIn,
      check_out: bookingDates.checkOut,
      number_of_guests: guests,
      total_amount: totalAmount,
    }, documents)
  }

  return (
    <>
      <h3 className="font-semibold">Book this room</h3>
      {error && <div role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      {validationError && <div role="alert" className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{validationError}</div>}
      <form onSubmit={submit} className="mt-4 space-y-3">
        <label className="block text-sm font-medium">Guest name
          <input required maxLength={255} value={guestName} onChange={(event) => setGuestName(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Contact number
          <input required maxLength={30} value={guestPhone} onChange={(event) => setGuestPhone(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Room
          <select required value={roomId} onChange={(event) => setRoomId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
            {rooms.map((room) => <option key={room.id} value={room.id}>{room.identifier} · Capacity {room.capacity}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm font-medium">Check-in
            <input
              required
              type="date"
              min={today}
              value={bookingDates.checkIn}
              onChange={(event) => {
                const checkIn = event.target.value
                const checkOut = bookingDates.checkOut && bookingDates.checkOut > checkIn
                  ? bookingDates.checkOut
                  : checkIn ? addDays(checkIn, 1) : ''
                updateDates({ checkIn, checkOut })
              }}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </label>
          <label className="text-sm font-medium">Check-out
            <input
              required
              type="date"
              min={checkoutMinimum}
              value={bookingDates.checkOut}
              onChange={(event) => updateDates({ ...bookingDates, checkOut: event.target.value })}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </label>
        </div>
        <label className="block text-sm font-medium">Number of guests
          <input
            required
            min="1"
            max={selectedRoom?.capacity}
            type="number"
            value={guestCount}
            onChange={(event) => setGuestCount(event.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </label>
        <label className="block text-sm font-medium">Total room amount
          <input required min="0" step="0.01" type="number" value={amount} onChange={(event) => setAmount(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm font-medium">Guest documents (optional)
          <input
            type="file"
            multiple
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            onChange={(event) => setDocuments(Array.from(event.target.files ?? []))}
            className="mt-1 block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm"
          />
          <span className="mt-1 block text-xs font-normal text-slate-500">PDF, JPG, JPEG, or PNG · Maximum 10 MiB each</span>
        </label>
        <button disabled={pending || rooms.length === 0} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
          {pending ? 'Saving...' : 'Book room'}
        </button>
      </form>
    </>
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
