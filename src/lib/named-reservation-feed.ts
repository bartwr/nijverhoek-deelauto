import { CalendarEvent, generateIcsCalendar } from '@/lib/ical-generator'
import { fetchSiteReservations, SiteReservation } from '@/lib/deelauto-site'
import { EUROPE_AMSTERDAM } from '@/lib/zoned-time'

const TIME_ZONE = EUROPE_AMSTERDAM
const CALENDAR_NAME = 'Deelauto Nijverhoek'
const CALENDAR_DESCRIPTION =
	'Reserveringen van de deelauto in de Nijverhoek, met de naam van de huurder'
const REFRESH_INTERVAL = 'PT15M'
const DEFAULT_CACHE_SECONDS = 600

/**
 * A rendered named feed plus the metadata the admin dashboard reports on.
 */
export interface NamedReservationFeed {
	ics: string
	reservationCount: number
	renterCount: number
	generatedAt: Date
	firstStart?: Date
	lastEnd?: Date
	fromCache: boolean
}

interface CachedFeed extends Omit<NamedReservationFeed, 'fromCache'> {
	expiresAt: number
}

let cachedFeed: CachedFeed | null = null

const dateTimeFormatter = new Intl.DateTimeFormat('nl-NL', {
	timeZone: TIME_ZONE,
	day: '2-digit',
	month: '2-digit',
	year: 'numeric',
	hour: '2-digit',
	minute: '2-digit',
})

const timeFormatter = new Intl.DateTimeFormat('nl-NL', {
	timeZone: TIME_ZONE,
	hour: '2-digit',
	minute: '2-digit',
})

function readCacheSeconds (): number {
	const raw = (process.env.TMF_FEED_CACHE_SECONDS ?? '').trim()
	if (raw === '') return DEFAULT_CACHE_SECONDS

	const parsed = Number.parseInt(raw, 10)

	return Number.isNaN(parsed) || parsed < 0 ? DEFAULT_CACHE_SECONDS : parsed
}

function eventSummary (reservation: SiteReservation): string {
	if (!reservation.renterName) return 'Deelauto Nijverhoek'

	return `Deelauto Nijverhoek - ${reservation.renterName}`
}

function buildDescription (reservation: SiteReservation): string {
	const lines = [
		`Gereserveerd: ${dateTimeFormatter.format(reservation.start)} - ` +
		`${timeFormatter.format(reservation.end)}`,
	]

	if (reservation.renterName) {
		lines.push(`Huurder: ${reservation.renterName}`)
	}

	if (reservation.effectiveStart && reservation.effectiveEnd) {
		lines.push(
			`Werkelijk gebruik: ${dateTimeFormatter.format(reservation.effectiveStart)} - ` +
			`${timeFormatter.format(reservation.effectiveEnd)}`
		)
	}

	return lines.join('\n')
}

function toCalendarEvent (reservation: SiteReservation): CalendarEvent {
	return {
		uid: reservation.uid,
		start: reservation.start,
		end: reservation.end,
		summary: eventSummary(reservation),
		description: buildDescription(reservation),
	}
}

/**
 * Builds the named ICS feed by signing in to mijn.deelauto.nl. A recent
 * render is reused so calendar apps do not log in on every poll.
 *
 * @param forceRefresh Skip the cache and sign in again.
 */
export async function getNamedReservationFeed (
	forceRefresh = false
): Promise<NamedReservationFeed> {
	if (!forceRefresh && cachedFeed && cachedFeed.expiresAt > Date.now()) {
		return { ...cachedFeed, fromCache: true }
	}

	const reservations = await fetchSiteReservations()
	const generatedAt = new Date()
	const ics = generateIcsCalendar(reservations.map(toCalendarEvent), {
		name: CALENDAR_NAME,
		description: CALENDAR_DESCRIPTION,
		timeZone: TIME_ZONE,
		refreshInterval: REFRESH_INTERVAL,
		timestamp: generatedAt,
	})

	cachedFeed = {
		ics,
		reservationCount: reservations.length,
		renterCount: reservations.filter(
			reservation => Boolean(reservation.renterName)
		).length,
		generatedAt,
		firstStart: reservations[0]?.start,
		lastEnd: reservations.reduce<Date | undefined>(
			(latest, reservation) =>
				!latest || reservation.end > latest ? reservation.end : latest,
			undefined
		),
		expiresAt: Date.now() + readCacheSeconds() * 1000,
	}

	return { ...cachedFeed, fromCache: false }
}
