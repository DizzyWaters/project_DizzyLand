import { useEffect, useRef, useState } from "react";
import type { MouseEvent, MouseEventHandler } from "react";

import { AuthPage } from "./auth/AuthPage";
import { useSession } from "./auth/useSession";
import socialArtwork from "./assets/platform/dizzyland-home-wide.webp";
import { Header } from "./Header";
import { HomePage } from "./HomePage";
import { DungeonScreen } from "./dungeon/DungeonScreen";
import { GuidePage } from "./guide/GuidePage";
import { PrivacyControls } from "./privacy/PrivacyControls";
import { ProfilePage } from "./profile/ProfilePage";
import { getPageMetadata, pageFromPath, pages } from "./seo";
import type { Page } from "./seo";

declare const __PUBLIC_SITE_URL__: string;

type ProtectedPage = "play" | "profile";
type Route = { page: Page; next: ProtectedPage | null };
type Notice = { text: string; createdUsername?: string };

function readRoute(): Route {
  const page = pageFromPath(window.location.pathname);
  const next = new URLSearchParams(window.location.search).get("next");
  return { page, next: isProtectedPage(next) ? next : null };
}

function isProtectedPage(page: string | null): page is ProtectedPage {
  return page === "play" || page === "profile";
}

function authHref(page: "login" | "register", next: ProtectedPage | null): string {
  return `/${page}${next ? `?next=${next}` : ""}`;
}

function SessionGate({ kind, page, check, onNavigate }: {
  readonly kind: "checking" | "unavailable" | "expired" | "anonymous" | "signing-out" | "sign-out-failed";
  readonly page: ProtectedPage;
  readonly check: () => void;
  readonly onNavigate: MouseEventHandler<HTMLAnchorElement>;
}) {
  const heading = {
    checking: "Checking your session…",
    unavailable: "Can’t check your session",
    expired: "Your session expired",
    anonymous: page === "play" ? "Sign in to play" : "Sign in to view your profile",
    "signing-out": "Signing out…",
    "sign-out-failed": "Can’t confirm sign-out",
  }[kind];
  const paused = page === "play" ? "Play is paused." : "Your profile is unavailable.";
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
          <p>{page === "play" ? "Sign in again to check your last saved turn. Your move won’t be repeated."
            : "Sign in again to view your dungeon record."}</p>
          <a className="auth-action" href={authHref("login", page)} onClick={onNavigate}>Sign in again</a>
        </>
      )}
      {kind === "unavailable" && (
        <>
          <p>{paused} Check your connection and try again.</p>
          <button type="button" className="auth-action" onClick={check}>Check again</button>
        </>
      )}
      {kind === "sign-out-failed" && (
        <p>Keep this tab open and retry signing out. {page === "play" ? "Play is paused until we can confirm." : paused}</p>
      )}
    </main>
  );
}

export default function App() {
  const [route, setRoute] = useState(readRoute);
  const [notice, setNotice] = useState<Notice | null>(null);
  const focusHeading = useRef(false);
  const { state, check, signIn, signOut, onSessionError } = useSession();

  useEffect(() => {
    void check();
    function onPopState() {
      const next = readRoute();
      if (isProtectedPage(next.page)) {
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
    const { title, tags } = getPageMetadata(route.page, __PUBLIC_SITE_URL__, socialArtwork);
    document.title = title;
    document.head.querySelectorAll("[data-route-meta]").forEach((tag) => tag.remove());
    for (const { tag, attributes } of tags) {
      const element = document.createElement(tag);
      element.setAttribute("data-route-meta", "");
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
      document.head.append(element);
    }
    if (focusHeading.current) {
      focusHeading.current = false;
      window.scrollTo(0, 0);
      document.querySelector<HTMLElement>("#main-content h1")?.focus({ preventScroll: true });
    }
  }, [route]);

  function go(path: string, replace = false, message: Notice | null = null) {
    if (window.location.pathname + window.location.search !== path) {
      if (path === "/play" || path === "/profile") {
        void check();
      }
      window.history[replace ? "replaceState" : "pushState"](null, "", path);
      focusHeading.current = true;
      setRoute(readRoute());
    }
    setNotice(message);
  }

  useEffect(() => {
    if (isProtectedPage(route.page) && state.kind === "anonymous") {
      go(authHref("login", route.page), true);
    } else if (isProtectedPage(route.page) && state.kind === "ready" && document.activeElement === document.body) {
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

  const protectedPage = isProtectedPage(route.page) ? route.page : null;
  const next = protectedPage ?? route.next;
  const signingOut = state.kind === "signing-out";
  const signOutFailed = state.kind === "sign-out-failed";
  const checkingProtected = protectedPage !== null && state.kind === "checking";
  const announcement = signingOut ? "Signing out…" : checkingProtected ? "Checking your session…" : notice?.text;
  const visibleNotice = announcement && !signingOut && !checkingProtected && !notice?.createdUsername;

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <Header page={route.page} username={state.session?.user.username} signInHref={authHref("login", next)}
        signingOut={signingOut} signOutFailed={signOutFailed} onNavigate={navigate}
        onSignOut={() => void handleSignOut()} />
      <PrivacyControls>
        <p className={visibleNotice ? "site-notice" : "visually-hidden"} role="status">{announcement}</p>
        {signOutFailed && protectedPage === null && (
          <p className="site-notice site-notice--error" role="alert">Can’t confirm sign-out. Keep this tab open and try again.</p>
        )}
        {route.page !== "home" && (
          <nav className="site-breadcrumb" aria-label="Breadcrumb">
            <ol>
              <li><a href="/" onClick={navigate}>Home</a></li>
              <li><span aria-hidden="true">›</span><span aria-current="page">{pages[route.page].breadcrumb}</span></li>
            </ol>
          </nav>
        )}
        {route.page === "home" && <HomePage onNavigate={navigate} />}
        {route.page === "guide" && <GuidePage onNavigate={navigate} />}
        {(route.page === "login" || route.page === "register") && (
          <AuthPage key={route.page} mode={route.page} alternateHref={authHref(route.page === "login" ? "register" : "login", next)}
            signInPrompt={next === "profile" ? "Sign in to view your dungeon record." : undefined}
            createdUsername={route.page === "login" ? notice?.createdUsername : undefined}
            locked={signingOut || signOutFailed} signIn={signIn} onNavigate={navigate}
            onSignedIn={() => go(next ? `/${next}` : "/", true, { text: "Signed in." })}
            onRegistered={(username) => go(authHref("login", next), true, { text: "Account created.", createdUsername: username })} />
        )}
        {route.page === "play" && state.kind === "ready" && (
          <DungeonScreen key={state.version} userId={state.session.user.id} csrfToken={state.session.csrfToken}
            sessionScope={state.scope} onSessionError={onSessionError} />
        )}
        {route.page === "profile" && state.kind === "ready" && (
          <ProfilePage key={state.version} userId={state.session.user.id} username={state.session.user.username} sessionScope={state.scope}
            onSessionExpired={onSessionError} onNavigate={navigate} />
        )}
        {protectedPage && state.kind !== "ready" && (
          <SessionGate kind={state.kind} page={protectedPage} check={() => void check()} onNavigate={navigate} />
        )}
      </PrivacyControls>
    </>
  );
}
