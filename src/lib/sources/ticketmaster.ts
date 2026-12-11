/**
 * Ticketmaster Discovery API v2 client
 * (https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/).
 *
 * Used for "is this artist touring?" and upcoming dates, plus supporting acts
 * (other attractions on the same events) as openers. Default quota is 5 req/s
 * and 5000/day.
 */
import type { Mbid, Tour, UpcomingShow } from '@/lib/types';
import { fetchJson, RateLimiter, type FetchLike } from '@/lib/http/fetch';

const BASE_URL = 'https://app.ticketmaster.com/discovery/v2';
const limiter = new RateLimiter(250);

/* ---- Raw API shapes ---- */

export interface TmAttraction {
  id: string;
  name: string;
  externalLinks?: { musicbrainz?: { id: string }[] };
}

export interface TmEvent {
  id: string;
  name: string;
  url?: string;
  dates?: { start?: { localDate?: string }; status?: { code?: string } };
  _embedded?: {
    venues?: { name?: string; city?: { name?: string }; country?: { countryCode?: string } }[];
    attractions?: TmAttraction[];
  };
}

/* ---- Pure mapping ---- */

export function attractionMbid(a: TmAttraction): Mbid | undefined {
  return a.externalLinks?.musicbrainz?.[0]?.id;
}

export function mapEvent(e: TmEvent): UpcomingShow | undefined {
  const date = e.dates?.start?.localDate;
  if (!date) return undefined;
  const venue = e._embedded?.venues?.[0];
  return {
    date,
    venue: venue?.name ?? 'TBA',
    city: venue?.city?.name ?? '',
    country: venue?.country?.countryCode ?? '',
    ticketUrl: e.url,
  };
}

/**
 * Build a Tour from upcoming events. Supporting acts are the other
 * attractions on the headliner's events, ranked by how often they appear.
 */
export function mapTour(
  headliner: TmAttraction,
  artistMbid: Mbid,
  events: readonly TmEvent[],
): { tour: Tour; openers: { name: string; mbid?: Mbid }[] } {
  const active = events.filter((e) => !['cancelled', 'postponed'].includes(e.dates?.status?.code ?? ''));
  const upcomingDates = active.map(mapEvent).filter((x): x is UpcomingShow => Boolean(x));

  const counts = new Map<string, { a: TmAttraction; n: number }>();
  for (const e of active) {
    for (const a of e._embedded?.attractions ?? []) {
      if (a.id === headliner.id) continue;
      const entry = counts.get(a.id) ?? { a, n: 0 };
      entry.n += 1;
      counts.set(a.id, entry);
    }
  }
  const openers = [...counts.values()]
    .sort((x, y) => y.n - x.n)
    .map(({ a }) => ({ name: a.name, mbid: attractionMbid(a) }));

  return {
    tour: {
      // Ticketmaster has no first-class tour entity; the event name usually carries it.
      name: active[0]?.name ?? `${headliner.name} live`,
      artistMbid,
      isActive: upcomingDates.length > 0,
      upcomingDates,
    },
    openers,
  };
}

/* ---- Client ---- */

export interface TicketmasterClientOptions {
  apiKey: string;
  fetchImpl?: FetchLike;
}

export class TicketmasterClient {
  constructor(private readonly opts: TicketmasterClientOptions) {}

  private get<T>(path: string, params: Record<string, string | number>): Promise<T> {
    const url = new URL(`${BASE_URL}${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    url.searchParams.set('apikey', this.opts.apiKey);
    return fetchJson<T>(url.toString(), { limiter, fetchImpl: this.opts.fetchImpl });
  }

  /** Find the music attraction for an artist, preferring an exact MBID link. */
  async findAttraction(name: string, mbid?: Mbid): Promise<TmAttraction | undefined> {
    const res = await this.get<{ _embedded?: { attractions?: TmAttraction[] } }>('/attractions.json', {
      keyword: name,
      classificationName: 'music',
      size: 10,
    });
    const list = res._embedded?.attractions ?? [];
    return (
      (mbid && list.find((a) => attractionMbid(a) === mbid)) ||
      list.find((a) => a.name.toLowerCase() === name.toLowerCase()) ||
      undefined
    );
  }

  async getUpcomingEvents(attractionId: string, size = 50): Promise<TmEvent[]> {
    const res = await this.get<{ _embedded?: { events?: TmEvent[] } }>('/events.json', {
      attractionId,
      sort: 'date,asc',
      size,
    });
    return res._embedded?.events ?? [];
  }

  /** Convenience: tour status + openers for an artist, or undefined if not found. */
  async getTour(name: string, mbid: Mbid): Promise<ReturnType<typeof mapTour> | undefined> {
    const attraction = await this.findAttraction(name, mbid);
    if (!attraction) return undefined;
    return mapTour(attraction, mbid, await this.getUpcomingEvents(attraction.id));
  }
}
