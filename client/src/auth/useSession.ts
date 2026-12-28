import { useCallback, useEffect, useRef, useState } from "react";

import { clearRecoveryHints, discardOtherRecoveryHints, retainRecoveryRun } from "../dungeon/dungeonRecovery";
import { AuthApiError, getSession, login, logout } from "./authApi";
import type { Credentials, Session } from "./authApi";

type SessionState =
  | { kind: "ready"; session: Session; scope: AbortSignal; version: number }
  | { kind: "signing-out" | "sign-out-failed"; session: Session }
  | { kind: "checking" | "unavailable"; session: Session | null }
  | { kind: "anonymous" | "expired"; session: null };

type SignOutResult = "signed-out" | "account-changed" | undefined;

// The dungeon handles its storage warning independently when tab storage is unavailable.
function updateRecovery(update: () => void): void {
  try {
    update();
  } catch {
    // Session verification can still proceed without browser storage.
  }
}

export function useSession() {
  const [state, setState] = useState<SessionState>({ kind: "checking", session: null });
  const current = useRef(state);
  const checkRequest = useRef<AbortController | null>(null);
  const sessionScope = useRef<AbortController | null>(null);
  const mutation = useRef(false);
  const expired = useRef(false);
  const version = useRef(0);

  const publish = useCallback((next: SessionState) => {
    sessionScope.current?.abort();
    sessionScope.current = null;
    current.current = next;
    setState(next);
  }, []);

  const accept = useCallback((session: Session) => {
    updateRecovery(() => discardOtherRecoveryHints(session.user.id));
    expired.current = false;
    const scope = new AbortController();
    publish({ kind: "ready", session, scope: scope.signal, version: ++version.current });
    sessionScope.current = scope;
  }, [publish]);

  const loseSession = useCallback((previous: Session | null) => {
    updateRecovery(() => retainRecoveryRun(previous?.user.id));
    expired.current ||= previous !== null;
    publish({ kind: expired.current ? "expired" : "anonymous", session: null });
  }, [publish]);

  const check = useCallback(async () => {
    const previous = current.current;
    if (checkRequest.current || mutation.current || previous.kind === "sign-out-failed") {
      return;
    }
    const request = new AbortController();
    checkRequest.current = request;
    publish({ kind: "checking", session: previous.session });
    try {
      const session = await getSession(request.signal);
      if (!request.signal.aborted) {
        if (session) {
          accept(session);
        } else {
          loseSession(previous.session);
        }
      }
    } catch {
      if (!request.signal.aborted) {
        publish({ kind: "unavailable", session: previous.session });
      }
    } finally {
      if (checkRequest.current === request) {
        checkRequest.current = null;
      }
    }
  }, [accept, loseSession, publish]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void check();
      } else if (current.current.kind === "ready") {
        publish({ kind: "checking", session: current.current.session });
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        void check();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      checkRequest.current?.abort();
      checkRequest.current = null;
      sessionScope.current?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [check, publish]);

  function cancelCheck(): void {
    checkRequest.current?.abort();
    checkRequest.current = null;
  }

  async function signIn(credentials: Credentials, signal: AbortSignal): Promise<void> {
    if (mutation.current || current.current.kind === "sign-out-failed") {
      throw new AuthApiError(0, "AUTH_BUSY");
    }
    mutation.current = true;
    cancelCheck();
    publish({ kind: "checking", session: current.current.session });
    try {
      const session = await login(credentials, signal);
      signal.throwIfAborted();
      accept(session);
    } finally {
      mutation.current = false;
      if (signal.aborted || current.current.kind === "checking") {
        void check();
      }
    }
  }

  async function signOut(): Promise<SignOutResult> {
    const previous = current.current;
    if (mutation.current || !previous.session) {
      return;
    }
    mutation.current = true;
    cancelCheck();
    publish({ kind: "signing-out", session: previous.session });
    let target = previous.session;
    try {
      if (previous.kind === "sign-out-failed") {
        const session = await getSession();
        if (session && session.user.id !== target.user.id) {
          accept(session);
          return "account-changed";
        }
        if (session) {
          target = session;
          await logout(target.csrfToken);
        }
      } else {
        await logout(target.csrfToken);
      }
      updateRecovery(clearRecoveryHints);
      expired.current = false;
      publish({ kind: "anonymous", session: null });
      return "signed-out";
    } catch {
      publish({ kind: "sign-out-failed", session: target });
    } finally {
      mutation.current = false;
    }
  }

  const onSessionError = useCallback((problem: "expired" | "recheck", scope: AbortSignal): void => {
    if (scope.aborted) {
      return;
    }
    if (problem === "expired") {
      loseSession(current.current.session);
    } else {
      updateRecovery(() => retainRecoveryRun(current.current.session?.user.id));
      void check();
    }
  }, [check, loseSession]);

  return { state, check, signIn, signOut, onSessionError };
}
