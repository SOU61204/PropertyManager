import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { api } from '../api/client'
import type { RentPayment, Resident } from '../types'

type ResidentRentPaymentsPanelProps = {
  propertyId: string
  resident: Resident
  onClose: () => void
}

const statusLabels: Record<RentPayment['status'], string> = {
  due: 'Due',
  overdue: 'Overdue',
  paid: 'Paid',
  waived: 'Waived',
}

export function ResidentRentPaymentsPanel({
  propertyId,
  resident,
  onClose,
}: ResidentRentPaymentsPanelProps) {
  const queryClient = useQueryClient()
  const queryKey = ['rent-payments', propertyId, resident.id]
  const paymentsQuery = useQuery({
    queryKey,
    queryFn: () =>
      api<RentPayment[]>(
        `/properties/${propertyId}/residents/${resident.id}/rent-payments`,
      ),
  })

  const updatePayment = useMutation({
    mutationFn: ({
      paymentId,
      status,
    }: {
      paymentId: string
      status: 'paid' | 'waived'
    }) =>
      api<RentPayment>(
        `/properties/${propertyId}/residents/${resident.id}/rent-payments/${paymentId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status }),
        },
      ),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: ['revenue', propertyId] }),
      ])
    },
  })

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/30"
      onMouseDown={onClose}
    >
      <aside
        className="h-full w-full max-w-4xl overflow-y-auto bg-white p-6 shadow-xl"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold">Rent payments</h2>
            <p className="mt-1 text-sm text-slate-600">{resident.full_name}</p>
            <p className="mt-1 text-xs text-slate-500">
              Monthly records from the move-in month through the current month.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
            aria-label="Close rent payments"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {paymentsQuery.isLoading ? (
          <p className="mt-6 text-sm text-slate-500">Loading rent payments...</p>
        ) : paymentsQuery.isError ? (
          <p role="alert" className="mt-6 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {paymentsQuery.error instanceof Error
              ? paymentsQuery.error.message
              : 'Unable to load rent payments.'}
          </p>
        ) : (paymentsQuery.data ?? []).length === 0 ? (
          <p className="mt-6 rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
            No rent months are available for this resident yet.
          </p>
        ) : (
          <>
            {updatePayment.isError && (
              <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {updatePayment.error instanceof Error
                  ? updatePayment.error.message
                  : 'Unable to update rent payment.'}
              </p>
            )}
            <div className="mt-6 overflow-hidden rounded-xl border border-slate-200">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-3 font-medium">Year</th>
                      <th className="px-5 py-3 font-medium">Month</th>
                      <th className="px-5 py-3 font-medium">Rent</th>
                      <th className="px-5 py-3 font-medium">Status</th>
                      <th className="px-5 py-3 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paymentsQuery.data?.map((payment) => {
                      const canUpdate = ['due', 'overdue'].includes(payment.status)
                      const statusTone = payment.status === 'paid'
                        ? 'bg-emerald-50 text-emerald-700'
                        : payment.status === 'waived'
                          ? 'bg-slate-100 text-slate-600'
                          : payment.status === 'overdue'
                            ? 'bg-red-50 text-red-700'
                            : 'bg-amber-50 text-amber-700'

                      return (
                        <tr key={payment.id}>
                          <td className="whitespace-nowrap px-5 py-4">{payment.year}</td>
                          <td className="whitespace-nowrap px-5 py-4">
                            {new Date(payment.year, payment.month - 1, 1).toLocaleDateString(undefined, { month: 'long' })}
                          </td>
                          <td className="whitespace-nowrap px-5 py-4">
                            {payment.rent_amount === null
                              ? 'Not configured'
                              : `₹${formatAmount(Number(payment.rent_amount))}`}
                          </td>
                          <td className="whitespace-nowrap px-5 py-4">
                            <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${statusTone}`}>
                              {statusLabels[payment.status]}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-5 py-4">
                            {canUpdate && payment.rent_amount !== null ? (
                              <div className="flex items-center gap-3 text-xs font-medium">
                                <button
                                  type="button"
                                  disabled={updatePayment.isPending}
                                  onClick={() => updatePayment.mutate({ paymentId: payment.id, status: 'paid' })}
                                  className="text-emerald-700 disabled:opacity-50"
                                >
                                  Paid
                                </button>
                                <button
                                  type="button"
                                  disabled={updatePayment.isPending}
                                  onClick={() => updatePayment.mutate({ paymentId: payment.id, status: 'waived' })}
                                  className="text-slate-600 disabled:opacity-50"
                                >
                                  Waive
                                </button>
                              </div>
                            ) : canUpdate ? (
                              <span className="text-xs text-slate-500">Configure rent first</span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </aside>
    </div>
  )
}

function formatAmount(amount: number) {
  return new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)
}
