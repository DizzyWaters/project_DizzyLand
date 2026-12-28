import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

import { DungeonApiError, loadActiveRun, loadRun, startRun, submitTurn } from "./dungeonApi";
import type { Direction, DungeonRun, TurnEvent, TurnIntent } from "./dungeonApi";
import { DungeonGrid } from "./DungeonGrid";
import { readRecoveryHints, writeRecoveryHints } from "./dungeonRecovery";
import type { RecoveryHints } from "./dungeonRecovery";
import { PlayerStatus } from "./PlayerStatus";
import "./dungeon.scss";

type Retry =
  | { kind: "active"; enter: boolean }
  | { kind: "start"; startId: string }
  | { kind: "read"; runId: string; turn?: TurnIntent; missing: boolean }
  | { kind: "move"; turn: TurnIntent; uncertain: boolean };

interface ScreenState {
  run: DungeonRun | null;
  availability: "unknown" | "empty" | "available";
  availableTurn?: number;
  busy: string | null;
  retry: Retry | null;
  notice: { text: string; error?: boolean; announcementOnly?: boolean } | null;
  exchange: readonly TurnEvent[];
  storageUnavailable: boolean;
}

const initialScreen: ScreenState = {
  run: null, availability: "unknown", busy: "Checking for a saved run…", retry: null, notice: null,
  exchange: [], storageUnavailable: false,
};

const directions = [
  { direction: "up", key: "ArrowUp", icon: "↑" },
  { direction: "left", key: "ArrowLeft", icon: "←" },
  { direction: "right", key: "ArrowRight", icon: "→" },
  { direction: "down", key: "ArrowDown", icon: "↓" },
] as const;

const retryLabels = {
  active: "Check again",
  start: "Retry start",
  read: "Check again",
};

function errorCode(error: unknown): string {
  return error instanceof DungeonApiError ? error.code : "UNEXPECTED_RESPONSE";
}

function describeEvent(event: TurnEvent): string {
  const actor = event.actor === "warrior" ? "Warrior" : "Zombie";
  if (event.type === "attack") {
    return `${actor} dealt ${event.damage} damage.`;
  }
  return `${actor} moved to column ${event.to.x + 1}, row ${event.to.y + 1}.`;
}

function movementAvailable({ run, busy, retry }: ScreenState): boolean {
  return run?.status === "active" && !busy && (!retry || (retry.kind === "move" && !retry.uncertain));
}

interface DungeonScreenProps {
  readonly userId: string;
  readonly csrfToken: string;
  readonly sessionScope: AbortSignal;
  readonly onSessionError: (problem: "expired" | "recheck", scope: AbortSignal) => void;
}

export function DungeonScreen({ userId, csrfToken, sessionScope, onSessionError }: DungeonScreenProps) {
  const [view, setView] = useState(initialScreen);
  const currentView = useRef(view);
  const hints = useRef<RecoveryHints>({});
  const inFlight = useRef<AbortController | null>(null);
  const movement = useRef<HTMLDivElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const recoveryAction = useRef<HTMLButtonElement>(null);
  const focusMovement = useRef(false);

  function update(changes: Partial<ScreenState>): void {
    const next = { ...currentView.current, ...changes };
    currentView.current = next;
    setView(next);
  }

  function remember(next: RecoveryHints): void {
    hints.current = next;
    try {
      writeRecoveryHints(userId, next);
    } catch {
      update({ storageUnavailable: true });
    }
  }

  // Claim the request before React renders the disabled controls.
  async function perform(busy: string, action: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (inFlight.current || sessionScope.aborted) {
      return;
    }
    const request = new AbortController();
    const signal = AbortSignal.any([request.signal, sessionScope]);
    inFlight.current = request;
    update({ busy, notice: null });
    try {
      await action(signal);
    } finally {
      if (inFlight.current === request) {
        inFlight.current = null;
        if (!signal.aborted) {
          update({ busy: null });
        }
      }
    }
  }

  function handleSessionError(error: unknown): boolean {
    if (!(error instanceof DungeonApiError)) {
      return false;
    }
    if (error.status === 401) {
      onSessionError("expired", sessionScope);
      return true;
    }
    if (error.code === "CSRF_REJECTED" || error.code === "AUTH_UNAVAILABLE") {
      onSessionError("recheck", sessionScope);
      return true;
    }
    return false;
  }

  function enterRun(run: DungeonRun): void {
    remember({ runId: run.runId });
    focusMovement.current = run.status === "active";
    update({ run, availability: "empty", retry: null, exchange: [] });
  }

  async function checkActive(enter: boolean, signal: AbortSignal): Promise<void> {
    try {
      const active = await loadActiveRun(signal);
      if (signal.aborted) {
        return;
      }
      const { startId } = hints.current;
      if (startId) {
        offerStartRetry(startId, "The previous start is unresolved. Retry it to recover the run.");
      } else if (enter && active) {
        enterRun(active);
      } else {
        update({
          availability: active ? "available" : "empty",
          availableTurn: active?.turn,
          retry: null,
          ...(enter ? { notice: { text: "There is no active run." } } : {}),
        });
      }
    } catch (error) {
      if (!signal.aborted && !handleSessionError(error)) {
        update({
          retry: { kind: "active", enter },
          notice: { text: "Could not check for an active run. Check the local server and try again.", error: true },
        });
      }
    }
  }

  function offerStartRetry(startId: string, text: string, error = false): void {
    update({ retry: { kind: "start", startId }, notice: { text, error } });
  }

  function begin(startId: string): void {
    void perform("Starting the encounter…", async (signal) => {
      remember({ runId: hints.current.runId, startId });
      try {
        const run = await startRun(startId, csrfToken, signal);
        if (!signal.aborted) {
          enterRun(run);
        }
      } catch (error) {
        if (signal.aborted || handleSessionError(error)) {
          return;
        }
        const code = errorCode(error);
        if (code === "ACTIVE_RUN_EXISTS") {
          remember({ runId: hints.current.runId });
          update({ availability: "available", availableTurn: undefined, retry: null,
            notice: { text: "An active run already exists. Select Continue to play it." } });
        } else if (code === "SAVE_FAILED") {
          offerStartRetry(startId, "The new run could not be saved. You can retry the start.", true);
        } else {
          offerStartRetry(startId, "Could not confirm the start. Retry to check the original start request.", true);
        }
      }
    });
  }

  async function recover(runId: string, turn: TurnIntent | undefined, signal: AbortSignal): Promise<void> {
    try {
      const saved = await loadRun(runId, signal);
      if (signal.aborted) {
        return;
      }
      const previous = currentView.current.run;
      if (previous?.runId === runId && (saved.turn < previous.turn ||
          (previous.status !== "active" && saved.status !== previous.status))) {
        throw new DungeonApiError("UNEXPECTED_RESPONSE");
      }

      const { startId } = hints.current;
      const unresolved = saved.status === "active" && turn?.expectedTurn === saved.turn ? turn : undefined;
      if (saved.status === "active" && !startId && !unresolved &&
          (!previous || document.activeElement === document.body)) {
        focusMovement.current = true;
      }
      remember({ runId, startId, turn: unresolved });
      update({
        run: saved,
        exchange: previous?.runId === runId && previous.turn === saved.turn ? currentView.current.exchange : [],
        retry: unresolved ? { kind: "move", turn: unresolved, uncertain: true } : null,
        notice: unresolved
          ? { text: `The save is still at turn ${saved.turn}. Check again or retry the same move.`, error: true }
          : { text: `Restored saved turn ${saved.turn}.`, announcementOnly: !previous || saved.status !== "active" },
      });
      if (startId) {
        offerStartRetry(startId, "The previous start is unresolved. Retry it to recover the run.");
      } else if (saved.status !== "active") {
        await checkActive(false, signal);
      }
    } catch (error) {
      if (signal.aborted || handleSessionError(error)) {
        return;
      }
      const missing = errorCode(error) === "NOT_FOUND";
      update({
        retry: { kind: "read", runId, turn, missing },
        notice: {
          text: missing ? "This saved run is unavailable." : "Unable to check the saved turn.",
          error: true,
        },
      });
    }
  }

  function sendMove(turn: TurnIntent): void {
    const confirmed = currentView.current.run;
    if (confirmed?.status !== "active" || confirmed.runId !== turn.runId || confirmed.turn !== turn.expectedTurn) {
      return;
    }
    void perform("Resolving turn…", async (signal) => {
      remember({ runId: turn.runId, turn });
      try {
        const result = await submitTurn(turn, csrfToken, signal);
        if (signal.aborted) {
          return;
        }
        remember({ runId: turn.runId });
        const exchange = result.events;
        if (result.run.status === "active" && document.activeElement === document.body) {
          focusMovement.current = true;
        }
        update({
          run: result.run,
          availability: "empty",
          retry: null,
          exchange,
          notice: {
            text: [`Turn ${result.run.turn}.`, ...exchange.map(describeEvent),
              `Warrior ${result.run.player.hp} HP. Zombie ${result.run.enemy.hp} HP.`].join(" "),
            announcementOnly: true,
          },
        });
      } catch (error) {
        if (signal.aborted || handleSessionError(error)) {
          return;
        }
        const code = errorCode(error);
        if (code === "MOVE_BLOCKED" || code === "TURN_LIMIT" || code === "INVALID_ACTION" || code === "INVALID_TURN") {
          remember({ runId: turn.runId });
          const text = code === "MOVE_BLOCKED" ? "Blocked. Turn unchanged." : "The server rejected this move.";
          update({ retry: null, notice: { text, error: code !== "MOVE_BLOCKED" } });
          return;
        }
        if (code === "SAVE_FAILED") {
          remember({ runId: turn.runId });
          update({
            retry: { kind: "move", turn, uncertain: false },
            notice: { text: "The move could not be saved. You can retry it or choose another direction.", error: true },
          });
          return;
        }

        // A stale or finished turn is already resolved. An uncertain save still needs its original intent.
        const readOnly = code === "STALE_TURN" || code === "RUN_FINISHED" || code === "NOT_FOUND";
        const unresolved = readOnly ? undefined : turn;
        remember({ runId: turn.runId, turn: unresolved });
        update({ busy: "Checking the last turn…" });
        await recover(turn.runId, unresolved, signal);
      }
    });
  }

  useLayoutEffect(() => {
    let active = true;
    // Let React finish any development setup and cleanup before issuing the entry read.
    queueMicrotask(() => {
      if (!active) {
        return;
      }
      try {
        hints.current = readRecoveryHints(userId);
      } catch {
        update({ storageUnavailable: true });
      }
      const { runId, turn } = hints.current;
      if (runId) {
        void perform("Checking the saved run…", (signal) => recover(runId, turn, signal));
      } else {
        void perform("Checking for a saved run…", (signal) => checkActive(false, signal));
      }
    });
    return () => {
      active = false;
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, [userId, sessionScope]);

  const { run, busy } = view;
  const outcome = run?.status === "victory" ? "Victory" : run?.status === "defeat" ? "Defeat" : null;
  const canMove = movementAvailable(view);
  const retryMove = view.retry?.kind === "move" && view.retry.uncertain ? view.retry.turn : undefined;
  const showRecovery = view.retry?.kind === "read" || retryMove !== undefined;

  useEffect(() => {
    if (outcome) {
      resultHeading.current?.focus();
    }
  }, [run?.runId, outcome]);

  useEffect(() => {
    if (canMove && focusMovement.current) {
      focusMovement.current = false;
      movement.current?.focus();
    }
  }, [run?.runId, canMove]);

  useEffect(() => {
    if (showRecovery && document.activeElement === document.body) {
      recoveryAction.current?.focus();
    }
  }, [showRecovery]);

  function move(direction: Direction): void {
    const state = currentView.current;
    if (state.run && movementAvailable(state)) {
      sendMove({ runId: state.run.runId, expectedTurn: state.run.turn, direction });
    }
  }

  function onArrow(event: KeyboardEvent): void {
    const input = directions.find(({ key }) => key === event.key);
    if (!input || currentView.current.run?.status !== "active" ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    event.preventDefault();
    if (!event.repeat) {
      move(input.direction);
    }
  }

  function retry(): void {
    if (inFlight.current) {
      return;
    }
    const action = currentView.current.retry;
    switch (action?.kind) {
      case "active":
        void perform("Checking for an active run…", (signal) => checkActive(action.enter, signal));
        break;
      case "start":
        begin(action.startId);
        break;
      case "read":
        void perform("Checking the saved run…", (signal) => recover(action.runId, action.turn, signal));
        break;
      case "move":
        sendMove(action.turn);
        break;
    }
  }

  const canContinue = !busy && !view.retry && view.availability === "available";
  const canStart = !busy && !view.retry && view.availability === "empty";
  const playing = run?.status === "active";
  const feedback = busy ?? view.notice?.text;
  const entryText = view.availability === "available"
    ? view.availableTurn === undefined ? "A saved encounter is ready to continue." : `Run in progress. Turn ${view.availableTurn} saved.`
    : view.availability === "empty" ? "No active run. Start a new encounter." : null;

  return (
    <main id="main-content" tabIndex={-1} className={`dungeon-screen${run ? "" : " dungeon-screen--entry"}`}>
      <header className="dungeon-heading">
        <h1 className={outcome ? `dungeon-outcome--${run?.status}` : undefined}
          ref={resultHeading} tabIndex={-1}>{outcome ?? "Training dungeon"}</h1>
        {run && <p className="dungeon-turn">Turn {run.turn}</p>}
      </header>

      <div className={`dungeon-layout${outcome ? " dungeon-layout--result" : ""}`}>
        {run && (
          <section className="dungeon-scene" aria-label="Dungeon">
            {playing && <PlayerStatus run={run} />}
            <div className="dungeon-stage">
              <DungeonGrid map={run.map} player={run.player} enemy={run.enemy} />
            </div>
          </section>
        )}

        <div className="dungeon-sidebar">
          {outcome && run && (
            <>
              <PlayerStatus run={run} />
              <p className="dungeon-result">{outcome === "Victory" ? "The Zombie fell." : "The Warrior fell."}</p>
            </>
          )}

          {(playing || view.exchange.length > 0) && (
            <section className="dungeon-log" aria-labelledby="event-heading">
              <h2 id="event-heading">Last turn</h2>
              {view.exchange.length ? (
                <ol>{view.exchange.map((event, index) => <li key={index}>{describeEvent(event)}</li>)}</ol>
              ) : <p>{run?.turn ? "The saved run shows the board and health. New actions will appear here." :
                "Confirmed actions will appear here."}</p>}
            </section>
          )}

          {playing && !showRecovery && (
            <section className="dungeon-controls" aria-labelledby="movement-heading">
              <h2 id="movement-heading" className="visually-hidden">Movement</h2>
              <div className="direction-pad" ref={movement} role="group" aria-labelledby="movement-heading"
                aria-describedby="movement-help" onKeyDown={onArrow} tabIndex={0}>
                {directions.map(({ direction, icon }) => (
                  <button key={direction} className={`game-button direction-pad__${direction}`}
                    aria-disabled={!canMove} aria-label={`Move ${direction}`} onClick={() => move(direction)}>
                    <span className="direction-pad__icon" aria-hidden="true">{icon}</span>
                    {direction}
                  </button>
                ))}
              </div>
              <p id="movement-help">
                Use arrow keys or direction buttons. <span>Move into the Zombie to attack.</span>
              </p>
            </section>
          )}

          {!run && !feedback && entryText && <p className="dungeon-entry-message">{entryText}</p>}

          <div className={`dungeon-feedback${showRecovery ? " dungeon-feedback--recovery" : ""}`}>
            <p className={`dungeon-message${!busy && view.notice?.announcementOnly ? " visually-hidden" : ""}`} role="status">
              {busy || !view.notice?.error ? feedback : null}
            </p>
            <p className="dungeon-message dungeon-message--error" role="alert">
              {!busy && view.notice?.error ? feedback : null}
            </p>
            {showRecovery && <p>Movement is paused. Checking will not send another move.</p>}
            {view.storageUnavailable && <p>Tab recovery is unavailable. Use Continue to find an active save after a refresh.</p>}
            {view.retry && (
              <div className="dungeon-actions">
                <button className="game-button game-button--primary" aria-disabled={!!busy}
                  ref={view.retry.kind === "read" ? recoveryAction : undefined} onClick={retry}>
                  {view.retry.kind === "move" ? `Retry ${view.retry.turn.direction}` : retryLabels[view.retry.kind]}
                </button>
                {retryMove && (
                  <button className="game-button" ref={recoveryAction} aria-disabled={!!busy} onClick={() =>
                    void perform("Checking the saved run…", (signal) => recover(retryMove.runId, retryMove, signal))}>Check again</button>
                )}
                {view.retry.kind === "read" && view.retry.missing && (
                  <button className="game-button" aria-disabled={!!busy} onClick={() => {
                    void perform("Checking for an active run…", async (signal) => {
                      remember({ startId: hints.current.startId });
                      update({ run: null, exchange: [], availability: "unknown", retry: null });
                      await checkActive(false, signal);
                    });
                  }}>Find active run</button>
                )}
              </div>
            )}
          </div>

          {!playing && !view.retry && (
            <div className="dungeon-actions">
              {(!outcome || !canContinue) && (
                <button className="game-button game-button--primary" disabled={!canStart}
                  onClick={() => begin(crypto.randomUUID())}>{outcome ? "Start new run" : "Start"}</button>
              )}
              {(!outcome || canContinue) && (
                <button className={`game-button${canContinue ? " game-button--primary" : ""}`} disabled={!canContinue}
                  onClick={() => void perform("Loading run…", (signal) => checkActive(true, signal))}>Continue</button>
              )}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
