import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: 'concert-prep — spoiler-light pre-concert playlists',
  description:
    'Going to a show with a fan? Get familiar with the albums the tour draws from without memorizing the setlist.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <Link href="/" className="brand">
            concert-prep
          </Link>
        </header>
        <main className="container">{children}</main>
        <footer className="site-footer">
          <p>
            Setlist data from{' '}
            <a href="https://www.setlist.fm" target="_blank" rel="noopener noreferrer">
              setlist.fm
            </a>
            . Album data from{' '}
            <a href="https://musicbrainz.org" target="_blank" rel="noopener noreferrer">
              MusicBrainz
            </a>
            . concert-prep is an independent open-source project, not affiliated with setlist.fm, Spotify or any
            artist.
          </p>
        </footer>
      </body>
    </html>
  );
}
