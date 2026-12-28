import { useEffect, useRef, useState } from "react";
import type { MouseEvent, MouseEventHandler } from "react";

import { AuthPage } from "./auth/AuthPage";
import { useSession } from "./auth/useSession";
import { Header } from "./Header";
import { HomePage } from "./HomePage";
import { DungeonScreen } from "./dungeon/DungeonScreen";

type Page = "home" | "play" | "login" | "register";
type Route = { page: Page; nextPlay: boolean };
type Notice = { text: string; createdUsername?: string };

const pageTitles: Record<Page, string> = {
  home: "Home",
  play: "Play Dungeon",
  login: "Sign in",
  register: "Create account",
};

function readRoute(): Route {
  const path = window.location.pathname.replace(/\/$/, "");
  const page = path === "/play" ? "play" : path === "/login" ? "login" : path === "/register" ? "register" : "home";
  return { page, nextPlay: new URLSearchParams(window.location.search).get("next") === "play" };
}

function authHref(page: "login" | "register", nextPlay: boolean): string {
  return `/${page}${nextPlay ? "?next=play" : ""}`;
}

function SessionGate({ kind, check, onNavigate }: {
  readonly kind: "checking" | "unavailable" | "expired" | "anonymous" | "signing-out" | "sign-out-failed";
  readonly check: () => void;
  readonly onNavigate: MouseEventHandler<HTMLAnchorElement>;
}) {
  const heading = {
    checking: "Checking your session…",
    unavailable: "Can’t check your session",
    expired: "Your session expired",
    anonymous: "Sign in to play",
    "signing-out": "Signing out…",
    "sign-out-failed": "Can’t confirm sign-out",
  }[kind];
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (kind === "expired" || kind === "unavailable" || kind === "sign-out-failed") {
      headingRef.current?.focus();
    }
  }, [kind]);

  return (
    <main id="main-content" tabIndex={-1} className="session-gate">
      <h1 tabIndex={-1} ref={headingRef}>{heading}</h1>
      {kind === "expired" && (
        <>
          <p>Sign in again to check your last saved turn. Your move won’t be repeated.</p>
          <a className="auth-action" href={authHref("login", true)} onClick={onNavigate}>Sign in again</a>
        </>
      )}
      {kind === "unavailable" && (
        <>
          <p>Play is paused. Check your connection and try again.</p>
          <button type="button" className="auth-action" onClick={check}>Check again</button>
        </>
      )}
      {kind === "sign-out-failed" && <p>Keep this tab open and retry signing out. Play is paused until we can confirm.</p>}
    </main>
  );
}

export default function App() {
  const [route, setRoute] = useState(readRoute);
  const [notice, setNotice] = useState<Notice | null>(null);
  const focusHeading = useRef(false);
  const { state, check, signIn, signOut, onDungeonSessionError } = useSession();

  useEffect(() => {
    void check();
    function onPopState() {
      const next = readRoute();
      if (next.page === "play") {
        void check();
      }
      focusHeading.current = true;
      setNotice(null);
      setRoute(next);
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [check]);

  useEffect(() => {
    document.title = `DizzyLand | ${pageTitles[route.page]}`;
    if (focusHeading.current) {
      focusHeading.current = false;
      window.scrollTo(0, 0);
      document.querySelector<HTMLElement>("#main-content h1")?.focus({ preventScroll: true });
    }
  }, [route]);

  function go(path: string, replace = false, message: Notice | null = null) {
    if (window.location.pathname + window.location.search !== path) {
      if (path === "/play") {
        void check();
      }
      window.history[replace ? "replaceState" : "pushState"](null, "", path);
      focusHeading.current = true;
      setRoute(readRoute());
    }
    setNotice(message);
  }

  useEffect(() => {
    if (route.page === "play" && state.kind === "anonymous") {
      go(authHref("login", true), true);
    } else if (route.page === "play" && state.kind === "ready" && document.activeElement === document.body) {
      document.querySelector<HTMLElement>("#main-content h1")?.focus({ preventScroll: true });
    }
  }, [route.page, state.kind]);

  function navigate(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    const { pathname, search } = event.currentTarget;
    event.preventDefault();
    go(pathname + search);
  }

  async function handleSignOut() {
    const outcome = await signOut();
    if (outcome === "signed-out") {
      go("/", true, { text: "Signed out." });
    } else if (outcome === "account-changed") {
      setNotice({ text: "The active account changed. You can sign out of this account from the header." });
    }
  }

  const nextPlay = route.page === "play" || route.nextPlay;
  const signingOut = state.kind === "signing-out";
  const signOutFailed = state.kind === "sign-out-failed";
  const checkingPlay = route.page === "play" && state.kind === "checking";
  const announcement = signingOut ? "Signing out…" : checkingPlay ? "Checking your session…" : notice?.text;
  const visibleNotice = announcement && !signingOut && !checkingPlay && !notice?.createdUsername;

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <Header page={route.page} username={state.session?.user.username} signInHref={authHref("login", nextPlay)}
        signingOut={signingOut} signOutFailed={signOutFailed} onNavigate={navigate}
        onSignOut={() => void handleSignOut()} />
      <p className={visibleNotice ? "site-notice" : "visually-hidden"} role="status">{announcement}</p>
      {signOutFailed && route.page !== "play" && (
        <p className="site-notice site-notice--error" role="alert">Can’t confirm sign-out. Keep this tab open and try again.</p>
      )}
      {route.page === "home" && <HomePage onNavigate={navigate} />}
      {(route.page === "login" || route.page === "register") && (
        <AuthPage key={route.page} mode={route.page} alternateHref={authHref(route.page === "login" ? "register" : "login", nextPlay)}
          createdUsername={route.page === "login" ? notice?.createdUsername : undefined}
          locked={signingOut || signOutFailed} signIn={signIn} onNavigate={navigate}
          onSignedIn={() => go(nextPlay ? "/play" : "/", true, { text: "Signed in." })}
          onRegistered={(username) => go(authHref("login", nextPlay), true, { text: "Account created.", createdUsername: username })} />
      )}
      {route.page === "play" && (state.kind === "ready" ? (
        <DungeonScreen key={state.version} userId={state.session.user.id} csrfToken={state.session.csrfToken}
          sessionScope={state.scope} onSessionError={onDungeonSessionError} />
      ) : <SessionGate kind={state.kind} check={() => void check()} onNavigate={navigate} />)}
    </>
  );
}
