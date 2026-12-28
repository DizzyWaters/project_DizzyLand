import { useEffect, useRef, useState } from "react";
import type { MouseEventHandler } from "react";

import emblem from "../assets/platform/dizzyland-emblem.webp";
import { getProfile } from "./profileApi";
import type { PlayerProfile } from "./profileApi";
import "./profile.scss";

const finishDate = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" });

type ProfileState =
  | { kind: "loading" | "failed" }
  | { kind: "ready"; profile: PlayerProfile };

interface ProfilePageProps {
  readonly username: string;
  readonly sessionScope: AbortSignal;
  readonly onSessionExpired: (problem: "expired", scope: AbortSignal) => void;
  readonly onNavigate: MouseEventHandler<HTMLAnchorElement>;
}

export function ProfilePage({ username, sessionScope, onSessionExpired, onNavigate }: ProfilePageProps) {
  const [state, setState] = useState<ProfileState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const request = new AbortController();
    const signal = AbortSignal.any([request.signal, sessionScope]);
    void getProfile(signal).then((profile) => {
      if (signal.aborted) {
        return;
      }
      if (profile === null) {
        onSessionExpired("expired", sessionScope);
      } else {
        setState({ kind: "ready", profile });
      }
    }).catch(() => {
      if (!signal.aborted) {
        setState({ kind: "failed" });
      }
    });
    return () => request.abort();
  }, [attempt, onSessionExpired, sessionScope]);

  function retry() {
    heading.current?.focus();
    setState({ kind: "loading" });
    setAttempt((previous) => previous + 1);
  }

  const profile = state.kind === "ready" ? state.profile : null;

  return (
    <main id="main-content" tabIndex={-1} className="profile">
      <header className="profile__heading">
        <img src={emblem} width={160} height={160} alt="" />
        <div>
          <h1 tabIndex={-1} ref={heading}>Adventurer’s Record</h1>
          <p>{username}</p>
        </div>
      </header>

      <p className={state.kind === "loading" ? "profile__feedback" : "visually-hidden"} role="status">
        {state.kind === "loading" ? "Loading your dungeon record…" : profile ? "Dungeon record loaded." : ""}
      </p>
      {state.kind === "failed" && (
        <div className="profile__feedback">
          <p role="alert">Can’t load your dungeon record. Check your connection and try again.</p>
          <button type="button" className="auth-action" onClick={retry}>Try again</button>
        </div>
      )}

      {profile && (
        <>
          <section className="profile__section" aria-labelledby="profile-stats">
            <h2 id="profile-stats">Dungeon statistics</h2>
            <dl className="profile__stats">
              <div><dt>Games played</dt><dd>{profile.gamesPlayed.toLocaleString()}</dd></div>
              <div><dt>Victories</dt><dd>{profile.victories.toLocaleString()}</dd></div>
              <div><dt>Defeats</dt><dd>{profile.defeats.toLocaleString()}</dd></div>
              <div><dt>Win rate</dt><dd>{profile.winPercentage === null ? (
                <><span aria-hidden="true">—</span><span className="visually-hidden">Unavailable</span></>
              ) : `${profile.winPercentage}%`}</dd></div>
            </dl>
            <p className="profile__note">Games played counts completed encounters.</p>
          </section>

          <section className="profile__section" aria-labelledby="profile-history">
            <h2 id="profile-history">Recent encounters</h2>
            {profile.recentEncounters.length === 0 ? (
              <p className="profile__note">No completed games yet. Your victories and defeats will appear here.</p>
            ) : (
              <table className="profile__history" aria-labelledby="profile-history">
                <thead><tr><th scope="col">Outcome</th><th scope="col">Turns</th><th scope="col">Finished</th></tr></thead>
                <tbody>
                  {profile.recentEncounters.map(({ outcome, completedTurns, finishedAt }, index) => (
                    <tr key={index}>
                      <td><span className={`profile__outcome profile__outcome--${outcome}`}>
                        {outcome === "victory" ? "Victory" : "Defeat"}
                      </span></td>
                      <td>{completedTurns.toLocaleString()}</td>
                      <td><time dateTime={finishedAt}>{finishDate.format(new Date(finishedAt))}</time></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <div className="profile__play">
            <p>{profile.hasActiveRun ? "You have an active dungeon run." : "You have no active dungeon run."}</p>
            <a href="/play" className="auth-action" onClick={onNavigate}>
              {profile.hasActiveRun ? "Continue Dungeon" : "Play Dungeon"}
            </a>
          </div>
        </>
      )}
    </main>
  );
}
