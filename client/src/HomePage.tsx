import type { MouseEventHandler } from "react";

import wideArtwork from "./assets/platform/dizzyland-home-wide.webp";
import mobileArtwork from "./assets/platform/dizzyland-home-mobile.webp";
import "./styles/home.scss";

export function HomePage({ onNavigate }: { readonly onNavigate: MouseEventHandler<HTMLAnchorElement> }) {
  return (
    <main className="home-hero" id="main-content" tabIndex={-1}>
      <picture className="home-hero__art">
        <source media="(width < 600px)" srcSet={mobileArtwork} width={948} height={790} />
        <img src={wideArtwork} width={1983} height={793} alt="" fetchPriority="high" />
      </picture>

      <div className="home-hero__copy">
        <p className="home-hero__eyebrow">TURN-BASED DUEL</p>
        <h1 tabIndex={-1}>Training<br /> Dungeon</h1>
        <p className="home-hero__description">
          <span>Guide the Warrior across a 5 × 3 board.</span>{" "}
          <span>Step into the Zombie's square to attack.</span>
        </p>
        <a className="home-hero__action" href="/play" onClick={onNavigate}>
          Play Dungeon <span aria-hidden="true">→</span>
        </a>
        <p className="home-hero__hint">Arrow keys or on-screen controls.</p>
      </div>
    </main>
  );
}
