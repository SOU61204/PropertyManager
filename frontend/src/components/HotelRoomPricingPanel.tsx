import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { api } from '../api/client'
import type { RoomType } from '../types'

type HotelRoomPricingPanelProps = {
  propertyId: string
  roomTypes: RoomType[]
  onClose: () => void
}

export function HotelRoomPricingPanel({
  propertyId,
  roomTypes,
  onClose,
}: HotelRoomPricingPanelProps) {
  const queryClient = useQueryClient()
  const [prices, setPrices] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    setPrices(Object.fromEntries(
      roomTypes.map((roomType) => [roomType.id, roomType.default_price?.toString() ?? '']),
    ))
  }, [roomTypes])

  const savePrice = useMutation({
    mutationFn: ({ roomTypeId, value }: { roomTypeId: string; value: number | null }) =>
      api<RoomType>(`/properties/${propertyId}/room-types/${roomTypeId}`, {
        method: 'PATCH',
        body: JSON.stringify({ default_price: value }),
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['room-types', propertyId] }),
        queryClient.invalidateQueries({ queryKey: ['revenue', propertyId] }),
      ])
    },
  })

  const submit = (roomType: RoomType) => {
    const raw = prices[roomType.id]?.trim() ?? ''
    const value = raw === '' ? null : Number(raw)
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
      setErrors((previous) => ({ ...previous, [roomType.id]: 'Enter a valid non-negative nightly rate.' }))
      return
    }
    setErrors((previous) => ({ ...previous, [roomType.id]: '' }))
    savePrice.mutate({ roomTypeId: roomType.id, value })
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/30" onMouseDown={onClose}>
      <aside
        className="h-full w-full max-w-xl overflow-y-auto bg-white p-6 shadow-xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold">Hotel room prices</h2>
            <p className="mt-1 text-sm text-slate-500">Set the default nightly rate for each room type.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close room prices" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        {roomTypes.length === 0 ? (
          <p className="mt-6 rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">
            Add a room type before setting its nightly price.
          </p>
        ) : (
          <div className="mt-6 space-y-4">
            {roomTypes.map((roomType) => (
              <section key={roomType.id} className="rounded-xl border border-slate-200 p-4">
                <label htmlFor={`hotel-price-${roomType.id}`} className="block text-sm font-medium">
                  {roomType.name}
                </label>
                <div className="mt-2 flex gap-2">
                  <div className="relative min-w-0 flex-1">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-500">₹</span>
                    <input
                      id={`hotel-price-${roomType.id}`}
                      type="number"
                      min="0"
                      step="0.01"
                      value={prices[roomType.id] ?? ''}
                      onChange={(event) => setPrices((previous) => ({ ...previous, [roomType.id]: event.target.value }))}
                      placeholder="Enter nightly rate"
                      className="w-full rounded-lg border border-slate-300 py-2 pl-8 pr-3 text-sm"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={savePrice.isPending}
                    onClick={() => submit(roomType)}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
                  >
                    {savePrice.isPending ? 'Saving...' : 'Save'}
                  </button>
                </div>
                {errors[roomType.id] && <p role="alert" className="mt-2 text-sm text-red-600">{errors[roomType.id]}</p>}
              </section>
            ))}
          </div>
        )}

        {savePrice.isError && (
          <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {savePrice.error instanceof Error ? savePrice.error.message : 'Unable to save room prices.'}
          </p>
        )}
        {savePrice.isSuccess && <p className="mt-4 text-sm text-emerald-700">Room price saved.</p>}
      </aside>
    </div>
  )
}
