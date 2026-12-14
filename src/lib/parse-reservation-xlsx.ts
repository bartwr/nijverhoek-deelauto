import { ProcessedReservationData } from '@/types/models'

const NAME_HEADERS = ['naam gebruiker', 'name user']
const RESERVED_START_HEADERS = ['gereserveerde starttijd']
const RESERVED_END_HEADERS = ['gereserveerde eindtijd']
const EFFECTIVE_START_HEADERS = ['effectieve starttijd']
const EFFECTIVE_END_HEADERS = ['effectieve eindtijd']
const LICENSE_PLATE_HEADERS = ['nummerplaat']
const KM_START_HEADERS = ['kilometerteller start']
const KM_END_HEADERS = ['kilometerteller einde']
const KM_DRIVEN_HEADERS = [
	'gereden kilometers',
	'driven kilomers',
	'driven kilometers',
	'driven kilomer',
]
const REMARKS_HEADERS = ['opmerkingen bij de reservering']
const CANCELLED_AT_HEADERS = ['geannuleerd op']
const STATUS_HEADERS = ['status']

const CANCELLED_STATUSES = new Set([
	'cancelled',
	'canceled',
	'geannuleerd',
])

const US_DATE_TIME =
	/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/

/**
 * Read a maandincasso export into reservation rows.
 * Accepts the Dutch column names and the older English headers.
 * Cancelled trips are left out.
 * @param data - Sheet rows, with the header row first
 * @returns Reservations that can be reviewed and saved
 */
export function processReservationSheet (
	data: unknown[][]
): ProcessedReservationData[] {
	if (data.length < 2) {
		throw new Error(
			'Excel file must contain at least a header row and one data row'
		)
	}

	const headers = data[0].map(normalizeHeader)
	const nameUserIndex = findHeaderIndex(headers, NAME_HEADERS)
	const reservedStartIndex = findHeaderIndex(headers, RESERVED_START_HEADERS)
	const reservedEndIndex = findHeaderIndex(headers, RESERVED_END_HEADERS)
	const effectiveStartIndex = findHeaderIndex(
		headers,
		EFFECTIVE_START_HEADERS
	)
	const effectiveEndIndex = findHeaderIndex(headers, EFFECTIVE_END_HEADERS)
	const licensePlateIndex = findHeaderIndex(headers, LICENSE_PLATE_HEADERS)
	const kilometersStartIndex = findHeaderIndex(headers, KM_START_HEADERS)
	const kilometersEndIndex = findHeaderIndex(headers, KM_END_HEADERS)
	const kilometersDrivenIndex = findHeaderIndex(headers, KM_DRIVEN_HEADERS)
	const remarksIndex = findHeaderIndex(headers, REMARKS_HEADERS)
	const cancelledAtIndex = findHeaderIndex(headers, CANCELLED_AT_HEADERS)
	const statusIndex = findHeaderIndex(headers, STATUS_HEADERS)

	const missingColumns = [
		[nameUserIndex, 'Naam gebruiker'],
		[reservedStartIndex, 'Gereserveerde starttijd'],
		[reservedEndIndex, 'Gereserveerde eindtijd'],
		[effectiveStartIndex, 'Effectieve starttijd'],
		[effectiveEndIndex, 'Effectieve eindtijd'],
		[licensePlateIndex, 'Nummerplaat'],
		[kilometersDrivenIndex, 'Gereden kilometers'],
	].filter(([index]) => index === -1).map(([, label]) => label)

	if (missingColumns.length > 0) {
		throw new Error(
			`Kolommen niet gevonden: ${missingColumns.join(', ')}. `
			+ 'Controleer de kopregel van het Excel bestand.'
		)
	}

	const nonEmptyRows = data.slice(1).filter(row =>
		row.some(cell => !isBlank(cell))
	)
	let skippedCancelled = 0

	const processedData = nonEmptyRows.map((row, index): ProcessedReservationData | null => {
		try {
			if (isCancelledRow(row, cancelledAtIndex, statusIndex)) {
				skippedCancelled += 1
				return null
			}

			const nameUser = String(row[nameUserIndex] ?? '').trim()
			const licensePlate = String(row[licensePlateIndex] ?? '').trim()
			if (!nameUser || !licensePlate) {
				return null
			}

			const remarks = isBlank(row[remarksIndex])
				? undefined
				: String(row[remarksIndex]).trim()

			return {
				name_user: nameUser,
				reserved_start: parseReservationDate(row[reservedStartIndex]),
				reserved_end: parseReservationDate(row[reservedEndIndex]),
				effective_start: parseReservationDate(row[effectiveStartIndex]),
				effective_end: parseReservationDate(row[effectiveEndIndex]),
				license_plate: licensePlate,
				kilometers_start: parseOptionalNumber(row[kilometersStartIndex]),
				kilometers_end: parseOptionalNumber(row[kilometersEndIndex]),
				kilometers_driven: parseDrivenKilometers(
					row[kilometersDrivenIndex]
				),
				remarks,
			}
		} catch (error) {
			const message = error instanceof Error
				? error.message
				: 'Unknown error'
			throw new Error(`Error processing row ${index + 2}: ${message}`)
		}
	}).filter((row): row is ProcessedReservationData => row !== null)

	if (processedData.length === 0 && skippedCancelled > 0) {
		throw new Error(
			'Geen afgeronde ritten gevonden. Geannuleerde ritten zijn overgeslagen.'
		)
	}

	return processedData
}

function normalizeHeader (value: unknown): string {
	return String(value ?? '')
		.replace(/^\uFEFF/, '')
		.toLowerCase()
		.replace(/\u00a0/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
}

function findHeaderIndex (headers: string[], names: string[]): number {
	for (const name of names) {
		const index = headers.indexOf(name)
		if (index !== -1) {
			return index
		}
	}
	return -1
}

function isBlank (value: unknown): boolean {
	return value === null
		|| value === undefined
		|| String(value).trim() === ''
}

function isCancelledRow (
	row: unknown[],
	cancelledAtIndex: number,
	statusIndex: number
): boolean {
	if (cancelledAtIndex !== -1 && !isBlank(row[cancelledAtIndex])) {
		return true
	}
	if (statusIndex === -1) {
		return false
	}
	const status = String(row[statusIndex] ?? '').trim().toLowerCase()
	return CANCELLED_STATUSES.has(status)
}

function parseReservationDate (dateStr: unknown): Date {
	if (isBlank(dateStr)) {
		throw new Error('Date field is empty')
	}

	if (typeof dateStr === 'number') {
		const utcMs = Math.round((dateStr - 25569) * 86400 * 1000)
		const utcDate = new Date(utcMs)
		return new Date(
			utcDate.getTime() + utcDate.getTimezoneOffset() * 60000
		)
	}

	if (dateStr instanceof Date) {
		if (Number.isNaN(dateStr.getTime())) {
			throw new Error('Invalid date format: Invalid Date')
		}
		return dateStr
	}

	const dateValue = String(dateStr).trim()
	const match = US_DATE_TIME.exec(dateValue)
	if (match) {
		const month = Number(match[1])
		const day = Number(match[2])
		const year = Number(match[3])
		const hours = Number(match[4] ?? 0)
		const minutes = Number(match[5] ?? 0)
		const seconds = Number(match[6] ?? 0)
		const date = new Date(year, month - 1, day, hours, minutes, seconds)
		if (
			date.getFullYear() !== year
			|| date.getMonth() !== month - 1
			|| date.getDate() !== day
		) {
			throw new Error(`Invalid date format: ${dateValue}`)
		}
		return date
	}

	const date = new Date(dateValue)
	if (Number.isNaN(date.getTime())) {
		throw new Error(`Invalid date format: ${dateValue}`)
	}
	return date
}

function parseOptionalNumber (value: unknown): number | undefined {
	if (isBlank(value)) {
		return undefined
	}
	const parsed = parseLocalizedNumber(value)
	return parsed === undefined ? undefined : parsed
}

function parseDrivenKilometers (value: unknown): number {
	if (isBlank(value)) {
		return 0
	}
	return parseLocalizedNumber(value) ?? 0
}

function parseLocalizedNumber (value: unknown): number | undefined {
	if (typeof value === 'number') {
		return Number.isFinite(value) ? value : undefined
	}
	const parsed = Number(String(value).trim().replace(',', '.'))
	return Number.isFinite(parsed) ? parsed : undefined
}
