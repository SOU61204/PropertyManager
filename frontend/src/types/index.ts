export type User = {
  id: string
  full_name: string
  email: string
  is_active: boolean
  created_at: string
}

export type Property = {
  id: string
  name: string
  property_type: 'hotel' | 'apartment' | 'pg'
  address: string
  city: string
  state: string
  country: string
  postal_code: string
  contact_number: string
  email?: string
  description?: string
  image_url?: string
  is_active: boolean
  created_at: string
  updated_at: string
}

export type RoomType = {
  id: string
  property_id: string
  name: string
  max_occupancy: number
  default_price?: number
  monthly_rent: string | null
  description?: string
  amenities?: string
  is_active: boolean
  created_at: string
  updated_at: string
}

export type Room = {
  id: string
  property_id: string
  room_type_id: string
  identifier: string
  capacity: number
  floor_or_building?: string
  description?: string
  custom_price?: number
  is_active: boolean
  created_at: string
  updated_at: string
}

export type Guest = {
  id: string
  property_id: string
  full_name: string
  phone_number: string
  email?: string
  identification_details?: string
  created_at: string
}

export type Booking = {
  id: string
  property_id: string
  room_id: string
  guest_id: string
  check_in: string
  check_out: string
  number_of_guests: number
  total_amount: number
  status: string
  special_requests?: string
  created_at: string
}

export type Resident = {
  id: string
  property_id: string
  room_id: string | null
  full_name: string
  phone_number: string
  email?: string
  emergency_contact?: string
  occupancy_start: string
  occupancy_end?: string
  agreement_status: string
  is_active: boolean
  created_at: string
}

export type RentPayment = {
  id: string
  resident_id: string
  year: number
  month: number
  rent_amount: string | null
  status: 'due' | 'overdue' | 'paid' | 'waived'
}

export type RentDueDay = 1 | 5 | 10 | 15

export type RentalRoomType = {
  id: string
  name: string
  monthly_rent: string | null
}

export type RentalAgreement = {
  property_id: string
  property_type: 'pg' | 'apartment'
  rent_due_day: RentDueDay | null
  apartment_monthly_rent: string | null
  room_types: RentalRoomType[]
}

export type RentalAgreementUpdate = {
  rent_due_day?: RentDueDay | null
  apartment_monthly_rent?: number | null
}