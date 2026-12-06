import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import type { Property } from '../types'

type RevenueBreakdownItem = {
  category: string
  category_id: string | null
  generated_revenue: string
  ideal_revenue: string | null
  active_rooms: number | null
  active_capacity: number | null
  missing_rooms: number
}

type RevenueTrendPoint = {
  label: string
  year: number
  month: number | null
  generated_revenue: string
  ideal_revenue: string | null
}

type RevenueResponse = {
  property_type: Property['property_type']
  year: number
  month: number | null
  period_label: string
  generated_revenue: string
  ideal_revenue: string | null
  achievement_percentage: string | null
  ideal_revenue_complete: boolean
  missing_price_items: string[]
  generated_revenue_basis: string
  breakdown: RevenueBreakdownItem[]
  trend: RevenueTrendPoint[]
}

const monthOptions = Array.from({ length: 12 }, (_, index) => ({
  value: index + 1,
  label: new Date(2024, index, 1).toLocaleDateString(undefined, { month: 'long' }),
}))

export function RevenueDashboard({ propertyId, propertyType, onSetRoomPrices }: {
  propertyId: string
  propertyType: Property['property_type']
  onSetRoomPrices?: () => void
}) {
  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth() + 1)
  const isApartment = propertyType === 'apartment'
  const queryKey = ['revenue', propertyId, year, isApartment ? null : month]
  const revenueQuery = useQuery({
    queryKey,
    queryFn: () => {
      const params = new URLSearchParams({ year: String(year) })
      if (!isApartment) params.set('month', String(month))
      return api<RevenueResponse>(`/properties/${propertyId}/revenue?${params.toString()}`)
    },
  })
  const yearOptions = Array.from({ length: 11 }, (_, index) => now.getFullYear() - index)
  if (!yearOptions.includes(year)) yearOptions.unshift(year)

  return (
    <section className="mt-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5">
        <div>
          <h2 className="text-xl font-semibold">Revenue</h2>
          <p className="mt-1 text-sm text-slate-500">
            {isApartment ? 'Annual rent collection and potential' : 'Monthly revenue and full-occupancy potential'}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          {onSetRoomPrices && (
            <button
              type="button"
              onClick={onSetRoomPrices}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Set room prices
            </button>
          )}
          {!isApartment && (
            <label className="text-sm font-medium text-slate-600">
              Month
              <select
                value={month}
                onChange={(event) => setMonth(Number(event.target.value))}
                aria-label="Revenue month"
                className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                {monthOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
          )}
          <label className="text-sm font-medium text-slate-600">
            Year
            <select
              value={year}
              onChange={(event) => setYear(Number(event.target.value))}
              aria-label="Revenue year"
              className="mt-1 block rounded-lg border border-slate-300 bg-white px-3 py-2"
            >
              {yearOptions.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          </label>
        </div>
      </div>

      {revenueQuery.isLoading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500">Loading revenue...</div>
      ) : revenueQuery.isError || !revenueQuery.data ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-red-700">
          {revenueQuery.error instanceof Error ? revenueQuery.error.message : 'Unable to load revenue.'}
        </div>
      ) : (
        <>
          <div>
            <p className="mb-3 text-sm font-medium text-slate-600">Reporting period: {revenueQuery.data.period_label}</p>
            <div className="grid gap-4 md:grid-cols-3">
              <SummaryCard
                title="Generated revenue"
                amount={revenueQuery.data.generated_revenue}
                subtitle={propertyType === 'hotel'
                  ? 'Checked-out booking value; payment is unverified'
                  : propertyType === 'pg'
                    ? 'Room-type rent × paid occupants'
                    : 'Confirmed paid rent records'}
                tone="green"
              />
              <SummaryCard
                title="Ideal revenue"
                amount={revenueQuery.data.ideal_revenue}
                subtitle={revenueQuery.data.ideal_revenue_complete ? 'At full occupancy' : 'Incomplete price configuration'}
                tone="blue"
              />
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <p className="text-sm font-medium text-slate-500">Revenue achievement</p>
                <p className="mt-3 text-3xl font-semibold text-slate-900">
                  {revenueQuery.data.achievement_percentage === null
                    ? '—'
                    : `${Number(revenueQuery.data.achievement_percentage).toFixed(1)}%`}
                </p>
                <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all"
                    style={{
                      width: `${Math.min(100, Math.max(0, Number(revenueQuery.data.achievement_percentage ?? 0)))}%`,
                    }}
                  />
                </div>
                {revenueQuery.data.achievement_percentage === null && (
                  <p className="mt-2 text-xs text-slate-500">Unavailable when ideal revenue is zero or incomplete.</p>
                )}
              </div>
            </div>
          </div>

          {!revenueQuery.data.ideal_revenue_complete && (
            <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              Ideal revenue is incomplete. Configure rates for: {revenueQuery.data.missing_price_items.join(', ')}.
            </div>
          )}

          <RevenueTrendChart trend={revenueQuery.data.trend} />

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="font-semibold">Revenue breakdown</h3>
              <p className="mt-1 text-xs text-slate-500">{revenueQuery.data.generated_revenue_basis}</p>
            </div>
            {revenueQuery.data.breakdown.length === 0 ? (
              <p className="p-6 text-sm text-slate-500">No revenue breakdown is available for this period.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-3 font-medium">{propertyType === 'hotel' ? 'Room type' : propertyType === 'pg' ? 'Room type' : 'Category'}</th>
                      <th className="px-5 py-3 font-medium">Active rooms</th>
                      {propertyType === 'pg' && <th className="px-5 py-3 font-medium">Capacity</th>}
                      <th className="px-5 py-3 font-medium">Generated</th>
                      <th className="px-5 py-3 font-medium">Ideal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {revenueQuery.data.breakdown.map((item, index) => (
                      <tr key={`${item.category_id ?? 'category'}-${item.category}-${index}`}>
                        <td className="px-5 py-4 font-medium text-slate-800">{item.category}</td>
                        <td className="px-5 py-4 text-slate-600">
                          {item.active_rooms === null ? '—' : item.active_rooms}
                          {item.missing_rooms > 0 && <span className="ml-2 text-xs text-amber-700">{item.missing_rooms} unpriced</span>}
                        </td>
                        {propertyType === 'pg' && (
                          <td className="px-5 py-4 text-slate-600">
                            {item.active_capacity === null ? '—' : item.active_capacity}
                          </td>
                        )}
                        <td className="px-5 py-4 text-emerald-700">{formatCurrency(item.generated_revenue)}</td>
                        <td className="px-5 py-4 text-slate-700">{formatOptionalCurrency(item.ideal_revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}

function SummaryCard({
  title,
  amount,
  subtitle,
  tone,
}: {
  title: string
  amount: string | null
  subtitle: string
  tone: 'green' | 'blue'
}) {
  const accent = tone === 'green' ? 'text-emerald-700 bg-emerald-50' : 'text-blue-700 bg-blue-50'
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <span className={`inline-flex rounded-lg px-2.5 py-1 text-xs font-medium ${accent}`}>{title}</span>
      <p className="mt-3 text-3xl font-semibold text-slate-900">{formatOptionalCurrency(amount)}</p>
      <p className="mt-2 text-xs text-slate-500">{subtitle}</p>
    </div>
  )
}

function RevenueTrendChart({ trend }: { trend: RevenueTrendPoint[] }) {
  const chartWidth = Math.max(760, trend.length * 74)
  const chartHeight = 330
  const left = 78
  const right = 18
  const top = 18
  const bottom = 54
  const plotWidth = chartWidth - left - right
  const plotHeight = chartHeight - top - bottom
  const values = trend.flatMap((item) => [
    Number(item.generated_revenue),
    item.ideal_revenue === null ? 0 : Number(item.ideal_revenue),
  ])
  const maximum = Math.max(1, ...values)
  const step = plotWidth / Math.max(1, trend.length)
  const barWidth = Math.min(24, step * 0.3)

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">Revenue comparison</h3>
          <p className="mt-1 text-xs text-slate-500">
            {trend.some((item) => item.month === null) ? 'Annual trend' : 'Monthly trend for the selected year'}
          </p>
        </div>
        <div className="flex gap-4 text-xs text-slate-600">
          <span className="flex items-center gap-2"><i className="h-3 w-3 rounded-sm bg-emerald-500" /> Generated</span>
          <span className="flex items-center gap-2"><i className="h-3 w-3 rounded-sm bg-blue-400" /> Ideal</span>
        </div>
      </div>
      <div className="mt-4 overflow-x-auto">
        <svg
          role="img"
          aria-label="Generated and ideal revenue comparison chart"
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          className="min-w-[760px] w-full"
        >
          {[0, 1, 2, 3, 4].map((tick) => {
            const value = maximum * tick / 4
            const y = top + plotHeight * (1 - tick / 4)
            return (
              <g key={tick}>
                <line x1={left} x2={chartWidth - right} y1={y} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                <text x={left - 10} y={y + 4} textAnchor="end" fill="#64748b" fontSize="11">
                  {formatCompactCurrency(value)}
                </text>
              </g>
            )
          })}
          {trend.map((item, index) => {
            const center = left + step * (index + 0.5)
            const generated = Number(item.generated_revenue)
            const ideal = item.ideal_revenue === null ? null : Number(item.ideal_revenue)
            const generatedHeight = generated / maximum * plotHeight
            const idealHeight = ideal === null ? 0 : ideal / maximum * plotHeight
            const label = item.label
            return (
              <g key={`${item.year}-${item.month ?? 'year'}`}>
                <rect
                  x={center - barWidth - 2}
                  y={top + plotHeight - generatedHeight}
                  width={barWidth}
                  height={generatedHeight}
                  rx="3"
                  fill="#10b981"
                >
                  <title>{`${label}: Generated ${formatCurrency(item.generated_revenue)}`}</title>
                </rect>
                {ideal !== null && (
                  <rect
                    x={center + 2}
                    y={top + plotHeight - idealHeight}
                    width={barWidth}
                    height={idealHeight}
                    rx="3"
                    fill="#60a5fa"
                  >
                    <title>{`${label}: Ideal ${formatCurrency(item.ideal_revenue)}`}</title>
                  </rect>
                )}
                <text x={center} y={chartHeight - 22} textAnchor="middle" fill="#475569" fontSize="11">{label}</text>
              </g>
            )
          })}
        </svg>
      </div>
    </section>
  )
}

function formatCurrency(value: string | number | null) {
  if (value === null) return 'Unavailable'
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(typeof value === 'number' ? value : Number(value))
}

function formatOptionalCurrency(value: string | null) {
  return value === null ? 'Unavailable' : formatCurrency(value)
}

function formatCompactCurrency(value: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value)
}
