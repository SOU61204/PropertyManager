import { BarChart3, BedDouble, Building2, LayoutDashboard, LogOut, Menu, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { api } from '../api/client'
import type { Property } from '../types'

export function AppLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [currentDate, setCurrentDate] = useState(() => new Date())
  const { user, logout } = useAuth()
  const { data: properties = [] } = useQuery({
    queryKey: ['properties'],
    queryFn: () => api<Property[]>('/properties'),
  })
  const [selectedProperty, setSelectedProperty] = useState(
    localStorage.getItem('selected_property_id') ?? '',
  )
  const selectedPropertyType = properties.find((property) => property.id === selectedProperty)?.property_type

  useEffect(() => {
    if (properties.length > 0 && !properties.some((property) => property.id === selectedProperty)) {
      localStorage.setItem('selected_property_id', properties[0].id)
      setSelectedProperty(properties[0].id)
    }
  }, [properties, selectedProperty])

  const chooseProperty = (propertyId: string) => {
    localStorage.setItem('selected_property_id', propertyId)
    setSelectedProperty(propertyId)
    window.dispatchEvent(new Event('property-selection-changed'))
    if (/^\/properties\/[^/]+\/dashboard\/?$/.test(location.pathname)) {
      navigate(`/properties/${propertyId}/dashboard`)
    }
  }

  useEffect(() => {
    const timer = window.setInterval(() => setCurrentDate(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const syncSelectedProperty = () => {
      setSelectedProperty(localStorage.getItem('selected_property_id') ?? '')
    }
    window.addEventListener('property-selection-changed', syncSelectedProperty)
    return () => window.removeEventListener('property-selection-changed', syncSelectedProperty)
  }, [])

  const links = [
    { to: '/', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/properties', label: 'Properties', icon: Building2 },
    { to: '/rooms', label: 'Rooms', icon: BedDouble },
    { to: '/occupancy', label: 'Occupancy', icon: Users },
    { to: '/revenue', label: 'Revenue', icon: BarChart3 },
  ]

  return (
    <div className="min-h-screen bg-slate-50">
      <aside className={`fixed inset-y-0 left-0 z-30 w-64 border-r border-slate-200 bg-white transition-transform lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex h-16 items-center px-6 text-lg font-semibold text-slate-900">
          <Building2 className="mr-2 h-5 w-5 text-indigo-600" /> Property Manager
        </div>
        <nav className="space-y-1 px-3">
          {links.filter(({ to }) => to !== '/rooms' || selectedPropertyType !== 'apartment').map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `flex items-center rounded-lg px-3 py-2.5 text-sm font-medium ${isActive ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'}`
              }
            >
              <Icon className="mr-3 h-4 w-4" /> {label}
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white px-4 lg:px-8">
          <div className="flex items-center gap-3">
            <button className="rounded-md p-2 lg:hidden" onClick={() => setOpen((value) => !value)} aria-label="Toggle menu">
              <Menu className="h-5 w-5" />
            </button>
            <p className="text-sm font-medium text-slate-700">
              {currentDate.toLocaleDateString(undefined, {
                weekday: 'short',
                month: 'long',
                day: 'numeric',
                year: 'numeric',
              })}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-3">
            {properties.length > 0 && (
              <select
                className="max-w-44 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                value={selectedProperty}
                onChange={(event) => chooseProperty(event.target.value)}
                aria-label="Selected property"
              >
                {properties.map((property) => (
                  <option key={property.id} value={property.id}>{property.name}</option>
                ))}
              </select>
            )}
            <div className="text-right">
              <p className="text-sm font-medium">{user?.full_name}</p>
              <p className="text-xs text-slate-500">{user?.email}</p>
            </div>
            <button onClick={logout} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" title="Log out">
              <LogOut className="h-5 w-5" />
            </button>
          </div>
        </header>
        <main className="p-4 lg:p-8"><Outlet context={{ selectedProperty }} /></main>
      </div>
    </div>
  )
}
