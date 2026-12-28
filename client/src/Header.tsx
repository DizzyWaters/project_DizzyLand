import type { MouseEventHandler } from "react";

import emblem from "./assets/platform/dizzyland-emblem.webp";

interface HeaderProps {
  readonly page: "home" | "guide" | "play" | "profile" | "login" | "register";
  readonly username?: string;
  readonly signInHref: string;
  readonly signingOut: boolean;
  readonly signOutFailed: boolean;
  readonly onNavigate: MouseEventHandler<HTMLAnchorElement>;
  readonly onSignOut: () => void;
}

export function Header({ page, username, signInHref, signingOut, signOutFailed, onNavigate, onSignOut }: HeaderProps) {
  return (
    <header className="site-header">
      <div className="site-header__inner">
        <a className="site-brand" href="/" onClick={onNavigate}>
          <img src={emblem} width={160} height={160} alt="" />
          <span>DizzyLand</span>
        </a>
        <div className="site-header__actions">
          <nav className="site-nav" aria-label="Main navigation">
            <a href="/" aria-current={page === "home" ? "page" : undefined} onClick={onNavigate}>Home</a>
            <a href="/guide" aria-current={page === "guide" ? "page" : undefined} onClick={onNavigate}>Guide</a>
            <a href="/play" aria-current={page === "play" ? "page" : undefined} onClick={onNavigate}>Play</a>
            {username ? (
              <a href="/profile" aria-current={page === "profile" ? "page" : undefined} onClick={onNavigate}>Profile</a>
            ) : (
              <a href={signInHref} aria-current={page === "login" ? "page" : undefined} onClick={onNavigate}>Sign in</a>
            )}
          </nav>
          {username && (
            <div className="site-account">
              <span className="site-account__name">{username}</span>
              <button type="button" className="site-account__button" aria-disabled={signingOut} onClick={onSignOut}>
                {signingOut ? "Signing out…" : signOutFailed ? "Retry sign out" : "Sign out"}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
