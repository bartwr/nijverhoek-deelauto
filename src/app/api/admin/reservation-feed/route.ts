import { NextRequest, NextResponse } from 'next/server'
import { DeelautoApiError, DeelautoConfigError } from '@/lib/deelauto-api'
import { DeelautoSiteError } from '@/lib/deelauto-site'
import { getNamedReservationFeed } from '@/lib/named-reservation-feed'
import { getReservationFeed } from '@/lib/reservation-feed'
import { hasValidAdminSession } from '@/lib/session-auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function feedOrigin (request: NextRequest): string | null {
	const token = (process.env.ICAL_FEED_TOKEN ?? '').trim()
	if (token === '') return null

	const baseUrl = (process.env.NEXT_PUBLIC_BASE_URL ?? '').trim() || request.nextUrl.origin

	return `${baseUrl.replace(/\/+$/, '')}/feed`
}

function buildFeedUrl (request: NextRequest, fileName: string): string | null {
	const origin = feedOrigin(request)
	const token = (process.env.ICAL_FEED_TOKEN ?? '').trim()
	if (!origin || token === '') return null

	return `${origin}/${fileName}?token=${encodeURIComponent(token)}`
}

/**
 * Reports on the state of the ICS reservation feed so an admin can copy the
 * subscription URL and verify the TMF Admin API credentials.
 */
export async function GET (request: NextRequest): Promise<NextResponse> {
	if (!await hasValidAdminSession()) {
		return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
	}

	const feedUrl = buildFeedUrl(request, 'reserveringen.ical')
	const namedFeedUrl = buildFeedUrl(request, 'reserveringen-met-naam.ical')
	const forceRefresh = request.nextUrl.searchParams.get('refresh') === '1'

	let namedFeed: {
		success: boolean
		reservationCount?: number
		renterCount?: number
		generatedAt?: string
		error?: string
	}
	try {
		const named = await getNamedReservationFeed(forceRefresh)
		namedFeed = {
			success: true,
			reservationCount: named.reservationCount,
			renterCount: named.renterCount,
			generatedAt: named.generatedAt.toISOString(),
		}
	} catch (error) {
		const message = error instanceof DeelautoConfigError
			|| error instanceof DeelautoSiteError
			? error.message
			: 'Onbekende fout bij het ophalen van namen'

		console.error('Error checking the named Deelauto reservation feed:', error)
		namedFeed = { success: false, error: message }
	}

	try {
		const feed = await getReservationFeed(forceRefresh)

		return NextResponse.json({
			success: true,
			feedUrl,
			reservationCount: feed.reservationCount,
			generatedAt: feed.generatedAt.toISOString(),
			firstStart: feed.firstStart?.toISOString() ?? null,
			lastEnd: feed.lastEnd?.toISOString() ?? null,
			fromCache: feed.fromCache,
			namedFeedUrl,
			namedFeed,
		})
	} catch (error) {
		const message = error instanceof DeelautoConfigError || error instanceof DeelautoApiError
			? error.message
			: 'Onbekende fout bij het ophalen van reserveringen'

		console.error('Error checking the Deelauto reservation feed:', error)

		return NextResponse.json({
			success: false,
			feedUrl,
			namedFeedUrl,
			namedFeed,
			error: message,
		}, { status: 200 })
	}
}
