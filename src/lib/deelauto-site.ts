import { createHash } from 'crypto'
import {
	getDefaultReservationWindow,
	getDeelautoApiConfig,
	ReservationWindow,
} from '@/lib/deelauto-api'
import {
	EUROPE_AMSTERDAM,
	formatIcsDateTimeInTimeZone,
	naiveTimestampAsUtcIso,
	parseDateTimeInTimeZone,
} from '@/lib/zoned-time'

/**
 * Public web key from the mijn.deelauto.nl JavaScript. Firebase requires it
 * on `accounts:signInWithPassword` to identify project `tmf-twtqebiuvga`.
 * It does not log anyone in and it does not open the reservation database.
 * Reading reservations still needs `DEELAUTO_EMAIL` and `DEELAUTO_PASSWORD`.
 * Set `DEELAUTO_FIREBASE_API_KEY` to override this value.
 */
const FIREBASE_API_KEY = 'AIzaSyCHSDYp-8vnfwP2xk1xtoKBCwAbfRb2xg4'
const DATABASE_URL =
	'https://tmf-twtqebiuvga-default-rtdb.europe-west1.firebasedatabase.app'
const AUTH_URL =
	'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword'

const DATE_TIME_KEY = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})?(\d{3})?$/

/**
 * A reservation as shown on mijn.deelauto.nl, including the renter's name.
 */
export interface SiteReservation {
	uid: string
	start: Date
	end: Date
	effectiveStart?: Date
	effectiveEnd?: Date
	renterName?: string
}

/**
 * Thrown when the site login is missing or rejected.
 */
export class DeelautoSiteError extends Error {
	constructor (message: string) {
		super(message)
		this.name = 'DeelautoSiteError'
	}
}

interface SiteCredentials {
	email: string
	password: string
}

interface FirebaseSession {
	idToken: string
	expiresAt: number
}

let session: FirebaseSession | null = null

function readCredentials (): SiteCredentials {
	const email = (process.env.DEELAUTO_EMAIL ?? '').trim()
	const password = process.env.DEELAUTO_PASSWORD ?? ''

	if (email === '' || password.trim() === '') {
		throw new DeelautoSiteError(
			'DEELAUTO_EMAIL and DEELAUTO_PASSWORD are required for the named calendar'
		)
	}

	return { email, password }
}

function formatDateTimeKey (date: Date): string {
	const compact = formatIcsDateTimeInTimeZone(date, EUROPE_AMSTERDAM)

	return `${compact.slice(0, 8)}-${compact.slice(9, 13)}`
}

/**
 * Parses a mijn.deelauto.nl reservation timestamp. Keys look like
 * `20261214-1442`; stored fields may also be ISO text or epoch milliseconds.
 */
export function parseSiteDateTime (value: unknown): Date | undefined {
	if (typeof value === 'number' && Number.isFinite(value)) {
		const millis = value < 1e12 ? value * 1000 : value
		const date = new Date(millis)

		return Number.isNaN(date.getTime()) ? undefined : date
	}

	if (typeof value !== 'string') return undefined

	const trimmed = value.trim()
	const key = DATE_TIME_KEY.exec(trimmed)
	if (key) {
		const iso = (
			`${key[1]}-${key[2]}-${key[3]}T` +
			`${key[4]}:${key[5]}:${key[6] ?? '00'}`
		)

		return parseDateTimeInTimeZone(iso, EUROPE_AMSTERDAM)
	}

	return parseDateTimeInTimeZone(trimmed, EUROPE_AMSTERDAM)
}

function readString (value: unknown): string | undefined {
	if (typeof value !== 'string') return undefined

	const trimmed = value.trim()

	return trimmed === '' ? undefined : trimmed
}

/**
 * The site calendar shows the public nickname, and the first name when no
 * nickname is set.
 */
export function renterNameFromPerson (person: unknown): string | undefined {
	if (!person || typeof person !== 'object') return undefined

	const record = person as Record<string, unknown>
	const nickname = readString(record.nickname)
	const firstName = readString(record.firstname)
		?? readString(record.firstName)
		?? readString(record.givenName)

	return nickname ?? firstName
}

function personIdFrom (value: unknown): string | undefined {
	if (typeof value === 'string') {
		const trimmed = value.trim()
		if (trimmed === '') return undefined

		const slash = trimmed.lastIndexOf('/')

		return slash === -1 ? trimmed : trimmed.slice(slash + 1)
	}

	if (!value || typeof value !== 'object') return undefined

	const record = value as Record<string, unknown>

	return personIdFrom(record.id)
		?? personIdFrom(record.personId)
		?? personIdFrom(record.uid)
}

function buildUid (
	vehicleServiceUnitId: string,
	startRaw: string,
	endRaw: string,
	start: Date,
	end: Date
): string {
	const fingerprint = [
		vehicleServiceUnitId,
		naiveTimestampAsUtcIso(startRaw, start),
		naiveTimestampAsUtcIso(endRaw, end),
	].join('|')
	const digest = createHash('sha1').update(fingerprint).digest('hex')

	return `${digest}@auto.nijverhoek.nl`
}

async function signIn (credentials: SiteCredentials): Promise<string> {
	if (session && session.expiresAt > Date.now()) return session.idToken

	const apiKey = (process.env.DEELAUTO_FIREBASE_API_KEY ?? '').trim()
		|| FIREBASE_API_KEY
	const endpoint = new URL(AUTH_URL)
	endpoint.searchParams.set('key', apiKey)

	let response: Response
	try {
		response = await fetch(endpoint, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				email: credentials.email,
				password: credentials.password,
				returnSecureToken: true,
			}),
			cache: 'no-store',
		})
	} catch (err) {
		throw new DeelautoSiteError(
			`Could not reach Deelauto login: ${err instanceof Error ? err.message : 'unknown error'}`
		)
	}

	const payload = await response.json().catch(() => null) as {
		idToken?: string
		expiresIn?: string
		error?: { message?: string }
	} | null

	if (!response.ok || !payload?.idToken) {
		const code = payload?.error?.message ?? ''
		const rejected = code.includes('INVALID_LOGIN')
			|| code.includes('INVALID_PASSWORD')
			|| code.includes('EMAIL_NOT_FOUND')
			|| code.includes('INVALID_EMAIL')

		throw new DeelautoSiteError(
			rejected
				? 'Deelauto rejected the site login. Check DEELAUTO_EMAIL and DEELAUTO_PASSWORD.'
				: 'Deelauto login failed'
		)
	}

	const expiresIn = Number.parseInt(payload.expiresIn ?? '3600', 10)
	session = {
		idToken: payload.idToken,
		expiresAt: Date.now() + Math.max(60, expiresIn - 60) * 1000,
	}

	return payload.idToken
}

async function readDatabase (
	idToken: string,
	path: string,
	query?: Record<string, string>
): Promise<unknown> {
	const endpoint = new URL(`${DATABASE_URL}/${path}.json`)
	endpoint.searchParams.set('auth', idToken)
	for (const [key, value] of Object.entries(query ?? {})) {
		endpoint.searchParams.set(key, value)
	}

	let response: Response
	try {
		response = await fetch(endpoint, { cache: 'no-store' })
	} catch (err) {
		throw new DeelautoSiteError(
			`Could not reach the Deelauto calendar: ${err instanceof Error ? err.message : 'unknown error'}`
		)
	}

	const text = await response.text()
	if (!response.ok) {
		const denied = text.includes('Permission denied')
		throw new DeelautoSiteError(
			denied
				? 'Signed in, but this account cannot read that calendar'
				: 'Deelauto calendar returned an error'
		)
	}

	try {
		return JSON.parse(text) as unknown
	} catch {
		throw new DeelautoSiteError('Deelauto calendar returned invalid data')
	}
}

function reservationEntries (
	payload: unknown
): Array<{ key: string, value: Record<string, unknown> }> {
	if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
		return []
	}

	const record = payload as Record<string, unknown>
	if (record.startTime != null || record.endTime != null) {
		return [{ key: '', value: record }]
	}

	return Object.entries(record).flatMap(([key, value]) => {
		if (!value || typeof value !== 'object' || Array.isArray(value)) {
			return []
		}

		return [{ key, value: value as Record<string, unknown> }]
	})
}

async function loadRenterName (
	idToken: string,
	person: unknown,
	cache: Map<string, string | undefined>
): Promise<string | undefined> {
	const embedded = renterNameFromPerson(person)
	if (embedded) return embedded

	const personId = personIdFrom(person)
	if (!personId) return undefined
	if (cache.has(personId)) return cache.get(personId)

	let name: string | undefined
	try {
		name = renterNameFromPerson(
			await readDatabase(idToken, `persons/${encodeURIComponent(personId)}`)
		)
	} catch {
		name = undefined
	}

	cache.set(personId, name)

	return name
}

async function fetchReservationsForVehicle (
	idToken: string,
	vehicleServiceUnitId: string,
	reservationWindow: ReservationWindow
): Promise<SiteReservation[]> {
	const path = `reservations/${encodeURIComponent(vehicleServiceUnitId)}`
	const lookback = new Date(
		reservationWindow.from.getTime() - 7 * 24 * 60 * 60 * 1000
	)
	const ordered = await readDatabase(idToken, path, {
		orderBy: '"$key"',
		startAt: `"${formatDateTimeKey(lookback)}"`,
		endAt: `"${formatDateTimeKey(reservationWindow.until)}"`,
	})
	let entries = reservationEntries(ordered)

	// Date-keyed queries return null both when the car has no rows and when
	// reservation keys are not date strings. A full read distinguishes those.
	if (entries.length === 0) {
		const all = await readDatabase(idToken, path)
		if (all == null) {
			throw new DeelautoSiteError(
				`Signed in, but no calendar was found for vehicle ${vehicleServiceUnitId}`
			)
		}
		entries = reservationEntries(all)
	}

	const names = new Map<string, string | undefined>()
	const reservations: SiteReservation[] = []

	for (const entry of entries) {
		if (entry.value.isCancelled === true) continue

		const startRaw = readString(entry.value.startTime) ?? entry.key
		const endRaw = readString(entry.value.endTime) ?? ''
		const start = parseSiteDateTime(entry.value.startTime)
			?? parseSiteDateTime(entry.key)
		const end = parseSiteDateTime(entry.value.endTime)

		if (!start || !end || end <= start) continue
		if (end <= reservationWindow.from || start >= reservationWindow.until) {
			continue
		}

		const renterName = await loadRenterName(
			idToken,
			entry.value.person ?? entry.value.personId,
			names
		)

		reservations.push({
			uid: buildUid(
				vehicleServiceUnitId,
				startRaw,
				endRaw,
				start,
				end
			),
			start,
			end,
			effectiveStart: parseSiteDateTime(entry.value.effectiveStartTime),
			effectiveEnd: parseSiteDateTime(entry.value.effectiveEndTime),
			renterName,
		})
	}

	return reservations
}

/**
 * Signs in with the same email and password as mijn.deelauto.nl and reads
 * the vehicle calendar, including the name shown on Beschikbaarheid.
 */
export async function fetchSiteReservations (): Promise<SiteReservation[]> {
	const credentials = readCredentials()
	const config = getDeelautoApiConfig()
	const reservationWindow = getDefaultReservationWindow(config)
	const idToken = await signIn(credentials)

	const perVehicle = await Promise.all(
		config.vehicleServiceUnitIds.map(id =>
			fetchReservationsForVehicle(idToken, id, reservationWindow)
		)
	)

	const byUid = new Map<string, SiteReservation>()
	for (const reservation of perVehicle.flat()) {
		byUid.set(reservation.uid, reservation)
	}

	return [...byUid.values()].sort(
		(a, b) => a.start.getTime() - b.start.getTime()
	)
}
