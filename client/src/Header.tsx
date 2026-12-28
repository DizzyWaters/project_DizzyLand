import type { MouseEventHandler } from "react";

import emblem from "./assets/platform/dizzyland-emblem.webp";

interface HeaderProps {
  readonly isPlay: boolean;
  readonly onNavigate: MouseEventHandler<HTMLAnchorElement>;
}

export function Header({ isPlay, onNavigate }: HeaderProps) {
  return (
    <header className="site-header">
      <div className="site-header__inner">
        <a className="site-brand" href="/" onClick={onNavigate}>
          <img src={emblem} width={160} height={160} alt="" />
          <span>DizzyLand</span>
        </a>
        <nav className="site-nav" aria-label="Main navigation">
          <a href="/" aria-current={isPlay ? undefined : "page"} onClick={onNavigate}>Home</a>
          <a href="/play" aria-current={isPlay ? "page" : undefined} onClick={onNavigate}>Play</a>
        </nav>
      </div>
    </header>
  );
}
