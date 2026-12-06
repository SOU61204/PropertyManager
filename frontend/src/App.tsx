import { Navigate, Route, Routes } from 'react-router-dom'
import { ProtectedRoute } from './components/ProtectedRoute'
import { AppLayout } from './layouts/AppLayout'
import { AuthProvider } from './context/AuthContext'
import { LoginPage } from './pages/LoginPage'
import { RegisterPage } from './pages/RegisterPage'
import { DashboardPage } from './pages/DashboardPage'
import { PropertiesPage } from './pages/PropertiesPage'
import { RoomsPage } from './pages/RoomsPage'
import { OccupancyPage } from './pages/OccupancyPage'
import { PropertyDashboardPage } from './pages/PropertyDashboardPage'
import { RevenuePage } from './pages/RevenuePage'

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/properties" element={<PropertiesPage />} />
            <Route path="/properties/:propertyId/dashboard" element={<PropertyDashboardPage />} />
            <Route path="/rooms" element={<RoomsPage />} />
            <Route path="/occupancy" element={<OccupancyPage />} />
            <Route path="/revenue" element={<RevenuePage />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AuthProvider>
  )
}
