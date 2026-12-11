import { ArtistSearch } from './ArtistSearch';

export default function HomePage() {
  return (
    <section className="hero">
      <h1>Get ready for the show without spoiling it.</h1>
      <p className="lede">
        Going to a concert with a fan? Search the artist and we&apos;ll build a playlist from the albums the tour
        draws from, mixing a few songs you&apos;ll probably hear with deep cuts around them. You choose how much of the
        real setlist leaks in.
      </p>
      <ArtistSearch />
    </section>
  );
}
