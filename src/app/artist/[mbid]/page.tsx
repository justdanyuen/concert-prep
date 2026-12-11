import type { Metadata } from 'next';
import { isConfigured } from '@/lib/config/env';
import { getTourProfile, type StoredProfile } from '@/lib/db/repositories';
import { PlaylistBuilder } from './PlaylistBuilder';

export const dynamic = 'force-dynamic';

interface Props {
  params: Promise<{ mbid: string }>;
  searchParams: Promise<{ name?: string }>;
}

async function loadProfile(mbid: string): Promise<StoredProfile | undefined> {
  if (!isConfigured(['DATABASE_URL'])) return undefined;
  try {
    return await getTourProfile(mbid);
  } catch {
    return undefined; // DB down: the page still renders; generate will report the error.
  }
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { name } = await searchParams;
  const { mbid } = await params;
  return { title: `${name ?? mbid} — concert-prep` };
}

export default async function ArtistPage({ params, searchParams }: Props) {
  const { mbid } = await params;
  const { name } = await searchParams;
  const stored = await loadProfile(mbid);
  const artistName = stored?.profile.artist.name ?? name ?? 'This artist';
  const upcoming = stored?.tour?.upcomingDates?.slice(0, 3) ?? [];

  return (
    <section>
      <h1>{artistName}</h1>
      {stored ? (
        <p className="muted">
          {stored.tour?.name ? `${stored.tour.name} · ` : ''}
          Based on {stored.profile.showsConsidered} recent show{stored.profile.showsConsidered === 1 ? '' : 's'}.
        </p>
      ) : (
        <p className="muted">We may not have tour data for this artist yet.</p>
      )}
      {upcoming.length > 0 && (
        <ul className="upcoming">
          {upcoming.map((d) => (
            <li key={`${d.date}-${d.venue}`}>
              {d.date} · {d.venue}, {d.city}
            </li>
          ))}
        </ul>
      )}
      <PlaylistBuilder mbid={mbid} artistName={artistName} />
    </section>
  );
}
