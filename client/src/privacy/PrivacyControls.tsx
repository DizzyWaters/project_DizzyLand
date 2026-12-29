import { useEffect, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";

import { readStorageChoice, saveStorageChoice, storageChoiceKey } from "./storage";
import type { StorageChoice } from "./storage";
import "./privacy.scss";

export function PrivacyControls({ children }: { readonly children: ReactNode }) {
  const [choice, setChoice] = useState(readStorageChoice);
  const [storageFailed, setStorageFailed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const footerButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function syncChoice(event: StorageEvent) {
      if (event.key === storageChoiceKey || event.key === null) {
        setChoice(readStorageChoice());
        setStorageFailed(false);
      }
    }
    window.addEventListener("storage", syncChoice);
    return () => window.removeEventListener("storage", syncChoice);
  }, []);

  function showPreferences(event: MouseEvent<HTMLButtonElement>) {
    opener.current = event.currentTarget;
    opener.current.focus({ preventScroll: true });
    dialog.current?.showModal();
    heading.current?.focus();
  }

  function choose(next: StorageChoice) {
    const returnToFooter = dialog.current?.open && opener.current === footerButton.current;
    try {
      saveStorageChoice(next);
      setChoice(next);
      setStorageFailed(false);
    } catch {
      setChoice(readStorageChoice() ?? "essential");
      setStorageFailed(true);
    }
    dialog.current?.close();
    if (!returnToFooter) document.querySelector<HTMLElement>("#main-content h1")?.focus({ preventScroll: true });
  }

  return (
    <>
      {choice === null && (
        <section className="cookie-banner" aria-labelledby="cookie-banner-heading">
          <div>
            <h2 id="cookie-banner-heading">Cookies and browser storage</h2>
            <p>DizzyLand uses essential storage for sign-in and game recovery. Remembering how you sort and filter battle history is optional.</p>
          </div>
          <div className="privacy-actions">
            <button type="button" onClick={() => choose("essential")}>Essential only</button>
            <button type="button" onClick={() => choose("preferences")}>Allow preferences</button>
            <button type="button" aria-haspopup="dialog" onClick={showPreferences}>Manage</button>
          </div>
        </section>
      )}
      <p className={storageFailed ? "site-notice" : "visually-hidden"} role="status">
        {storageFailed && "Couldn’t update your storage choice. You can remove saved choices by clearing this site’s data in your browser."}
      </p>
      {children}
      <footer className="site-footer">
        <button type="button" ref={footerButton} aria-haspopup="dialog" onClick={showPreferences}>Privacy &amp; cookies</button>
      </footer>
      <dialog className="privacy-dialog" ref={dialog} aria-labelledby="privacy-heading" onClose={() => {
        if (document.activeElement === document.body && !opener.current?.isConnected) footerButton.current?.focus();
      }}>
        <h2 id="privacy-heading" ref={heading} tabIndex={-1}>Privacy &amp; cookies</h2>
        <dl>
          <dt>Sign-in cookie</dt>
          <dd>An essential cookie identifies your signed-in session. It expires after 30 minutes idle or eight hours from sign-in. Signing out clears it.</dd>
          <dt>Game recovery</dt>
          <dd>Essential storage in this tab keeps the run reference and any unresolved action so a reload can recover your saved turn. The hints last for the tab’s session or until you sign out.</dd>
          <dt>Optional preferences</dt>
          <dd>If you allow preferences, this browser remembers changes to your battle history sort and outcome filter for your account. Essential only removes all saved history preferences from this browser. The browser remembers your storage choice until you change it or clear site data.</dd>
          <dt>Europeana links</dt>
          <dd>DizzyLand’s server looks up public armour records for the Guide. Following a record or rights link takes you to another site with its own privacy and cookie settings.</dd>
        </dl>
        <p>Current choice: <strong>{choice === "essential" ? "Essential only" : choice === "preferences" ? "Preferences allowed" : "Optional preferences are off"}</strong></p>
        <div className="privacy-actions">
          <button type="button" onClick={() => choose("essential")}>Essential only</button>
          <button type="button" onClick={() => choose("preferences")}>Allow preferences</button>
          <button type="button" onClick={() => dialog.current?.close()}>Close</button>
        </div>
      </dialog>
    </>
  );
}
