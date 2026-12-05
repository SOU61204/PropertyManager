
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { api } from '../api/client'
import type {
  RentalAgreement,
  RentDueDay,
} from '../types'

type RentalAgreementPanelProps = {
  propertyId: string
  onClose: () => void
}

const dueDayOptions: RentDueDay[] = [1, 5, 10, 15]

export function RentalAgreementPanel({
  propertyId,
  onClose,
}: RentalAgreementPanelProps) {
  const queryClient = useQueryClient()

  const [rentDueDay, setRentDueDay] = useState<RentDueDay | ''>('')
  const [apartmentRent, setApartmentRent] = useState('')
  const [roomTypeRents, setRoomTypeRents] = useState<Record<string, string>>({})

  const rentalQuery = useQuery({
    queryKey: ['rental-agreement', propertyId],
    queryFn: () =>
      api<RentalAgreement>(
        `/properties/${propertyId}/rental-agreement`,
      ),
  })

  const agreement = rentalQuery.data

  useEffect(() => {
    if (!agreement) return

    setRentDueDay(agreement.rent_due_day ?? '')
    setApartmentRent(agreement.apartment_monthly_rent ?? '')

    const rents: Record<string, string> = {}

    agreement.room_types.forEach((roomType) => {
      rents[roomType.id] = roomType.monthly_rent ?? ''
    })

    setRoomTypeRents(rents)
  }, [agreement])

  const settingsMutation = useMutation({
    mutationFn: (payload: {
      rent_due_day: RentDueDay | null
      apartment_monthly_rent?: number | null
    }) =>
      api<RentalAgreement>(
        `/properties/${propertyId}/rental-agreement`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        },
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['rental-agreement', propertyId],
      })
    },
  })

  const roomRentMutation = useMutation({
    mutationFn: (variables: {
      roomTypeId: string
      monthlyRent: number | null
    }) =>
      api(
        `/properties/${propertyId}/room-types/${variables.roomTypeId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            monthly_rent: variables.monthlyRent,
          }),
        },
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['rental-agreement', propertyId],
      })
      queryClient.invalidateQueries({
        queryKey: ['room-types', propertyId],
      })
    },
  })

  function saveSettings() {
    if (rentDueDay === '') return

    if (agreement?.property_type === 'apartment') {
      const parsedRent =
        apartmentRent.trim() === '' ? null : Number(apartmentRent)

      if (
        parsedRent !== null &&
        (!Number.isFinite(parsedRent) || parsedRent < 0)
      ) {
        return
      }

      settingsMutation.mutate({
        rent_due_day: rentDueDay,
        apartment_monthly_rent: parsedRent,
      })
    } else {
      settingsMutation.mutate({
        rent_due_day: rentDueDay,
      })
    }
  }

  function saveRoomTypeRent(roomTypeId: string) {
    const value = roomTypeRents[roomTypeId]?.trim() ?? ''
    const parsedRent = value === '' ? null : Number(value)

    if (
      parsedRent !== null &&
      (!Number.isFinite(parsedRent) || parsedRent < 0)
    ) {
      return
    }

    roomRentMutation.mutate({
      roomTypeId,
      monthlyRent: parsedRent,
    })
  }

  if (rentalQuery.isLoading) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
        <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
          <p className="text-sm text-gray-600">
            Loading rental agreement settings...
          </p>
        </div>
      </div>
    )
  }

  if (rentalQuery.isError || !agreement) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
        <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-gray-900">
              Rental Agreement
            </h2>
            <button
              onClick={onClose}
              className="rounded-lg p-2 text-gray-500 hover:bg-gray-100"
              aria-label="Close"
            >
              <X size={20} />
            </button>
          </div>

          <p className="mt-4 text-sm text-red-600">
            {rentalQuery.error instanceof Error
              ? rentalQuery.error.message
              : 'Unable to load rental agreement settings.'}
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl bg-white shadow-xl">
        <div className="sticky top-0 flex items-center justify-between border-b border-gray-200 bg-white px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">
              Rental Agreement
            </h2>
            <p className="mt-1 text-sm text-gray-500">
              Configure rent details for this property
            </p>
          </div>

          <button
            onClick={onClose}
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100"
            aria-label="Close rental agreement"
          >
            <X size={20} />
          </button>
        </div>

        <div className="space-y-6 p-6">
          <section>
            <label
              htmlFor="rentDueDay"
              className="mb-2 block text-sm font-medium text-gray-700"
            >
              Monthly rent due date
            </label>

            <select
              id="rentDueDay"
              value={rentDueDay}
              onChange={(event) =>
                setRentDueDay(
                  event.target.value
                    ? (Number(event.target.value) as RentDueDay)
                    : '',
                )
              }
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            >
              <option value="">Select a due date</option>
              {dueDayOptions.map((day) => (
                <option key={day} value={day}>
                  {day}
                  {day === 1 ? 'st' : day === 5 ? 'th' : day === 10 ? 'th' : 'th'} of every month
                </option>
              ))}
            </select>

            <p className="mt-1.5 text-xs text-gray-500">
              This due date applies to all rooms or units in this property.
            </p>
          </section>

          {agreement.property_type === 'apartment' && (
            <section>
              <label
                htmlFor="apartmentRent"
                className="mb-2 block text-sm font-medium text-gray-700"
              >
                Monthly rent
              </label>

              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">
                  ₹
                </span>
                <input
                  id="apartmentRent"
                  type="number"
                  min="0"
                  step="0.01"
                  value={apartmentRent}
                  onChange={(event) => setApartmentRent(event.target.value)}
                  placeholder="Enter monthly rent"
                  className="w-full rounded-lg border border-gray-300 py-2.5 pl-8 pr-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                />
              </div>
            </section>
          )}

          {agreement.property_type === 'pg' && (
            <section>
              <h3 className="mb-3 text-sm font-semibold text-gray-900">
                Monthly rent by room type
              </h3>

              {agreement.room_types.length === 0 ? (
                <p className="rounded-lg bg-gray-50 p-4 text-sm text-gray-500">
                  No room types have been added to this property yet.
                </p>
              ) : (
                <div className="space-y-4">
                  {agreement.room_types.map((roomType) => (
                    <div
                      key={roomType.id}
                      className="rounded-lg border border-gray-200 p-4"
                    >
                      <label
                        htmlFor={`rent-${roomType.id}`}
                        className="mb-2 block text-sm font-medium text-gray-700"
                      >
                        {roomType.name}
                      </label>

                      <div className="flex flex-col gap-2 sm:flex-row">
                        <div className="relative flex-1">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">
                            ₹
                          </span>
                          <input
                            id={`rent-${roomType.id}`}
                            type="number"
                            min="0"
                            step="0.01"
                            value={roomTypeRents[roomType.id] ?? ''}
                            onChange={(event) =>
                              setRoomTypeRents((previous) => ({
                                ...previous,
                                [roomType.id]: event.target.value,
                              }))
                            }
                            placeholder="Enter monthly rent"
                            className="w-full rounded-lg border border-gray-300 py-2.5 pl-8 pr-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                          />
                        </div>

                        <button
                          onClick={() => saveRoomTypeRent(roomType.id)}
                          disabled={roomRentMutation.isPending}
                          className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {(settingsMutation.isError || roomRentMutation.isError) && (
            <p className="text-sm text-red-600">
              {settingsMutation.error instanceof Error
                ? settingsMutation.error.message
                : roomRentMutation.error instanceof Error
                  ? roomRentMutation.error.message
                  : 'Unable to save changes.'}
            </p>
          )}

          {(settingsMutation.isSuccess || roomRentMutation.isSuccess) && (
            <p className="text-sm text-green-600">
              Changes saved successfully.
            </p>
          )}

          <div className="flex justify-end gap-3 border-t border-gray-200 pt-4">
            <button
              onClick={onClose}
              className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Close
            </button>

            <button
              onClick={saveSettings}
              disabled={
                settingsMutation.isPending ||
                rentDueDay === ''
              }
              className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {settingsMutation.isPending ? 'Saving...' : 'Save settings'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
