import { useEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";

import { Header } from "./Header";
import { HomePage } from "./HomePage";
import { DungeonScreen } from "./dungeon/DungeonScreen";

function isPlayPath(pathname: string): boolean {
  return pathname === "/play" || pathname === "/play/";
}

export default function App() {
  const [isPlay, setIsPlay] = useState(() => isPlayPath(window.location.pathname));
  const focusHeading = useRef(false);

  useEffect(() => {
    function onPopState() {
      const next = isPlayPath(window.location.pathname);
      if (next !== isPlay) {
        focusHeading.current = true;
        setIsPlay(next);
      }
    }

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [isPlay]);

  useEffect(() => {
    document.title = isPlay ? "DizzyLand | Play Dungeon" : "DizzyLand | Home";
    if (focusHeading.current) {
      focusHeading.current = false;
      window.scrollTo(0, 0);
      document.querySelector<HTMLElement>("#main-content h1")?.focus({ preventScroll: true });
    }
  }, [isPlay]);

  function navigate(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }

    const { pathname, href } = event.currentTarget;
    event.preventDefault();
    if (href === window.location.href) {
      return;
    }

    window.history.pushState(null, "", href);
    const next = isPlayPath(pathname);
    if (next !== isPlay) {
      focusHeading.current = true;
      setIsPlay(next);
    }
  }

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <Header isPlay={isPlay} onNavigate={navigate} />
      {isPlay ? <DungeonScreen /> : <HomePage onNavigate={navigate} />}
    </>
  );
}
