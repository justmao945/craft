import { registerPlugin } from '@capacitor/core'

/** The phone outside Craft: status, calendar, location and contacts. The native side is
 *  CraftDevicePlugin.java; each access that needs Android permission reports PERMISSION_DENIED. */
export type DevicePermission = 'calendar' | 'location' | 'contacts'

export interface DeviceCalendar {
  id: string
  name: string
  account?: string | null
  accountType?: string | null
  accessLevel: number
  /** accessLevel at least CONTRIBUTOR: createEvent may use it. */
  writable: boolean
  primary: boolean
  timeZone?: string | null
}

export interface DeviceCalendarEvent {
  id: string
  title: string
  start: string
  end: string
  allDay: boolean
  calendarId: string
  location?: string | null
  description?: string | null
}

export interface DeviceLocation {
  latitude: number
  longitude: number
  accuracyMeters?: number
  provider: string
  time: string
  /** No fresh fix arrived in time; this is the last known position. */
  stale: boolean
}

export interface DeviceContact {
  name: string
  number: string
}

/** The phone outside Craft: status, calendar, location and contacts. */
export interface CraftDevicePlugin {
  status(options: Record<string, never>): Promise<Record<string, unknown>>
  /** Shows the Android permission dialog; {granted:false, reason:'foreground'} without an activity. */
  request(options: { name: DevicePermission }): Promise<{ granted: boolean; reason?: string }>
  calendars(options: Record<string, never>): Promise<{ calendars: DeviceCalendar[] }>
  events(options: { from?: string; to?: string; limit?: number }): Promise<{ from: string; to: string; events: DeviceCalendarEvent[] }>
  createEvent(options: {
    title: string; start: string; end: string; allDay?: boolean; calendarId?: string; location?: string; description?: string
  }): Promise<{ eventId: string; calendarId: string }>
  updateEvent(options: {
    eventId: string; title?: string; start?: string; end?: string; allDay?: boolean; location?: string; description?: string
  }): Promise<{ updated: number }>
  deleteEvent(options: { eventId: string }): Promise<{ deleted: number }>
  location(options: { timeoutMs?: number }): Promise<DeviceLocation>
  contacts(options: { query: string; limit?: number }): Promise<{ contacts: DeviceContact[] }>
}

export const device = registerPlugin<CraftDevicePlugin>('CraftDevice')
