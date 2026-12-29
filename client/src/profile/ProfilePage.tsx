import { useEffect, useRef, useState } from "react";
import type { MouseEventHandler } from "react";

import emblem from "../assets/platform/dizzyland-emblem.webp";
import { readHistoryPreferences, saveHistoryPreferences } from "../privacy/storage";
import { getProfile } from "./profileApi";
import type { PlayerProfile, ProfileHistoryQuery } from "./profileApi";
import "./profile.scss";

const finishDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const finishTime = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

const defaultQuery: ProfileHistoryQuery = { page: 1, outcome: "all", sort: "newest" };

interface ProfileResult {
  readonly query: ProfileHistoryQuery;
  readonly profile: PlayerProfile | null;
  readonly failed: boolean;
}

interface ProfilePageProps {
  readonly userId: string;
  readonly username: string;
  readonly sessionScope: AbortSignal;
  readonly onSessionExpired: (problem: "expired", scope: AbortSignal) => void;
  readonly onNavigate: MouseEventHandler<HTMLAnchorElement>;
}

export function ProfilePage({ userId, username, sessionScope, onSessionExpired, onNavigate }: ProfilePageProps) {
  const [query, setQuery] = useState(() => {
    const preferences = readHistoryPreferences(userId);
    return preferences ? { ...defaultQuery, ...preferences } : defaultQuery;
  });
  const [result, setResult] = useState<ProfileResult | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const historyHeading = useRef<HTMLHeadingElement>(null);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    const request = new AbortController();
    pending.current = request;
    const signal = AbortSignal.any([request.signal, sessionScope]);
    void getProfile(query, signal).then((profile) => {
      if (signal.aborted) {
        return;
      }
      if (profile === null) {
        onSessionExpired("expired", sessionScope);
      } else {
        setResult({ query, profile, failed: false });
      }
    }).catch(() => {
      if (!signal.aborted) {
        setResult((previous) => ({ query, profile: previous?.profile ?? null, failed: true }));
      }
    });
    return () => request.abort();
  }, [query, onSessionExpired, sessionScope]);

  const profile = result?.profile ?? null;
  const loading = result?.query !== query;
  const failed = !loading && result?.failed;
  const history = !loading && !failed ? profile?.history : undefined;
  const hasPrevious = !!history && history.page > 1;
  const hasNext = !!history && history.page < history.totalPages;

  function load(next: ProfileHistoryQuery) {
    pending.current?.abort();
    setQuery(next);
  }

  function changeFilters(filters: Pick<ProfileHistoryQuery, "outcome" | "sort">) {
    if (sessionScope.aborted) return;
    saveHistoryPreferences(userId, filters);
    load({ ...filters, page: 1 });
  }

  function retry() {
    (historyHeading.current ?? heading.current)?.focus();
    load({ ...query });
  }

  function pageBy(step: -1 | 1) {
    if (history && (step === -1 ? hasPrevious : hasNext)) {
      load({ ...query, page: history.page + step });
    }
  }

  const first = history ? (history.page - 1) * history.pageSize + 1 : 0;
  const last = first + (profile?.recentEncounters.length ?? 0) - 1;
  const range = first === last ? first.toLocaleString() : `${first.toLocaleString()}–${last.toLocaleString()}`;
  const historyStatus = loading ? "Loading battle history…" : failed ? "Can’t load battle history. Check your connection and try again."
    : history?.total ? `Showing ${range} of ${history.total.toLocaleString()}`
    : profile?.gamesPlayed === 0 ? "No completed games yet. Your victories and defeats will appear here."
    : "No encounters match this outcome.";

  return (
    <main id="main-content" tabIndex={-1} className="profile">
      <header className="profile__heading">
        <img src={emblem} width={160} height={160} alt="" />
        <div>
          <h1 tabIndex={-1} ref={heading}>Adventurer’s Record</h1>
          <p>{username}</p>
        </div>
      </header>

      <p className={!profile && loading ? "profile__feedback" : "visually-hidden"} role="status">
        {!profile && loading ? "Loading your dungeon record…" : profile ? "Dungeon record loaded." : ""}
      </p>
      {!profile && failed && (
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
            <h2 id="profile-history" tabIndex={-1} ref={historyHeading}>Battle history</h2>
            <div className="profile__history-controls">
              <label>
                Outcome
                <select value={query.outcome} onChange={(event) => changeFilters({ sort: query.sort,
                  outcome: event.currentTarget.value as ProfileHistoryQuery["outcome"] })}>
                  <option value="all">All outcomes</option>
                  <option value="victory">Victory</option>
                  <option value="defeat">Defeat</option>
                </select>
              </label>
              <label>
                Sort by
                <select value={query.sort} onChange={(event) => changeFilters({ outcome: query.outcome,
                  sort: event.currentTarget.value as ProfileHistoryQuery["sort"] })}>
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="shortest">Fewest turns</option>
                  <option value="longest">Most turns</option>
                </select>
              </label>
            </div>
            <p className="profile__note" role="status" aria-atomic="true">{historyStatus}</p>
            {failed && <button type="button" className="profile__history-retry" onClick={retry}>Try again</button>}
            {!!history?.total && (
              <table className="profile__history" aria-labelledby="profile-history">
                <thead><tr><th scope="col">Outcome</th><th scope="col">Turns</th><th scope="col">Finished</th></tr></thead>
                <tbody>
                  {profile.recentEncounters.map(({ outcome, completedTurns, finishedAt }, index) => (
                    <tr key={index}>
                      <td><span className={`profile__outcome profile__outcome--${outcome}`}>
                        {outcome === "victory" ? "Victory" : "Defeat"}
                      </span></td>
                      <td>{completedTurns.toLocaleString()}</td>
                      <td><time dateTime={finishedAt}>{finishDate.format(new Date(finishedAt))}{" "}
                        <span className="profile__finish-time">{finishTime.format(new Date(finishedAt))}</span>
                      </time></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="profile__pagination" role="group" aria-label="Battle history pages">
              <button type="button" aria-disabled={!hasPrevious} onClick={() => pageBy(-1)}>Previous</button>
              {history && <span>{history.totalPages > 0 ? `Page ${history.page.toLocaleString()} of ${history.totalPages.toLocaleString()}` : "No pages"}</span>}
              <button type="button" aria-disabled={!hasNext} onClick={() => pageBy(1)}>Next</button>
            </div>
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
