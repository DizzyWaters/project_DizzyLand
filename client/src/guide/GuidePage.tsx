import { useEffect, useRef, useState } from "react";
import type { MouseEventHandler } from "react";

import warrior from "../assets/dungeon/warrior-idle.webp";
import zombie from "../assets/dungeon/zombie-idle.webp";
import { DungeonGrid } from "../dungeon/DungeonGrid";
import { getArmour } from "./guideApi";
import type { ArmourItem, ArmourRecord } from "./guideApi";
import "./guide.scss";

const handbook = "The Adventurer’s Handbook";
export const handbookTitle = `${handbook} | DizzyLand`;
const handbookDescription = "Learn to move, fight the Zombie and resume a saved dungeon run. Explore a historical helmet and shield through Europeana.";

const example = {
  map: { width: 5, height: 3, walls: [{ x: 2, y: 1 }] },
  player: { kind: "warrior", position: { x: 0, y: 1 }, hp: 12 },
  enemy: { kind: "zombie", position: { x: 4, y: 0 }, hp: 10 },
} as const;

const armourItems: readonly ArmourItem[] = ["helmet", "shield"];
const itemLabels = { helmet: "Helmet", shield: "Shield" };

type Lookup = { readonly item: ArmourItem };
type ArmourResult = { readonly lookup: Lookup; readonly record: ArmourRecord | null } |
  { readonly lookup: Lookup; readonly failed: true };

function ArmourHistory() {
  const [lookup, setLookup] = useState<Lookup>({ item: "helmet" });
  const [result, setResult] = useState<ArmourResult | null>(null);
  const selector = useRef<HTMLFieldSetElement>(null);

  useEffect(() => {
    const request = new AbortController();
    void getArmour(lookup.item, request.signal).then((record) => {
      if (!request.signal.aborted) setResult({ lookup, record });
    }).catch(() => {
      if (!request.signal.aborted) setResult({ lookup, failed: true });
    });
    return () => request.abort();
  }, [lookup]);

  const current = result?.lookup === lookup ? result : null;
  const record = current && "record" in current ? current.record : null;
  const item = lookup.item;
  const title = record?.title === "IJzerhoed" ? "IJzerhoed (Kettle Hat)" : record?.title;
  const message = !current ? `Loading ${item} record…` : "failed" in current ? `Couldn’t load the ${item} record.`
    : record ? `${itemLabels[item]} record loaded. ${title}.` : `No ${item} record found.`;

  function retry() {
    selector.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
    setLookup({ item });
  }

  return (
    <section className="guide-armour" aria-labelledby="guide-armour-heading">
      <div>
        <h2 id="guide-armour-heading">Armour in History</h2>
        <p>The Warrior wears a broad helmet and carries a round shield. Compare them with historical armour.</p>
        <fieldset ref={selector} className="guide-armour__selector">
          <legend className="visually-hidden">Historical object</legend>
          {armourItems.map((choice) => (
            <label key={choice}>
              <input type="radio" name="historical-object" value={choice} checked={item === choice}
                onChange={() => setLookup({ item: choice })} />
              {itemLabels[choice]}
            </label>
          ))}
        </fieldset>
      </div>
      <div className="guide-armour__result">
        <p role="status" aria-atomic="true" className={record ? "visually-hidden" : "guide-armour__status"}>{message}</p>
        {record && (
          <div className="guide-armour__details">
            <h3>{title}</h3>
            <p>{record.institution}, {record.year}</p>
            <p className="guide-armour__rights">Media rights reported by Europeana<br />
              {record.rights === "https://creativecommons.org/publicdomain/zero/1.0/" ? <strong>CC0 1.0</strong>
                : <a href={record.rights}>View rights statement</a>}
            </p>
            <a className="guide-armour__source" href={record.url}>View record on Europeana</a>
          </div>
        )}
        {current && !record && <button className="guide-armour__retry" onClick={retry} type="button">Retry</button>}
      </div>
    </section>
  );
}

export function GuidePage({ onNavigate }: { readonly onNavigate: MouseEventHandler<HTMLAnchorElement> }) {
  useEffect(() => {
    const description = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!description) return;
    const previous = description.content;
    description.content = handbookDescription;
    return () => { description.content = previous; };
  }, []);

  return (
    <main id="main-content" tabIndex={-1} className="handbook">
      <nav className="handbook__breadcrumb" aria-label="Breadcrumb">
        <ol>
          <li><a href="/" onClick={onNavigate}>Home</a></li>
          <li><span aria-hidden="true">›</span><span aria-current="page">Guide</span></li>
        </ol>
      </nav>
      <h1 tabIndex={-1}>{handbook}</h1>
      <p className="handbook__intro">Reduce the Zombie’s health to zero to win. If your health reaches zero first, you lose.</p>

      <div className="handbook__fighters">
        <section className="handbook__fighter" aria-labelledby="guide-warrior">
          <img src={warrior} alt="" />
          <div>
            <div className="handbook__fighter-name"><h2 id="guide-warrior">Warrior</h2><strong>{example.player.hp} HP</strong></div>
            <p>You control the Warrior.</p>
          </div>
        </section>
        <section className="handbook__fighter" aria-labelledby="guide-zombie">
          <img src={zombie} alt="" />
          <div>
            <div className="handbook__fighter-name"><h2 id="guide-zombie">Zombie</h2><strong>{example.enemy.hp} HP</strong></div>
            <p>It pursues you each turn.</p>
          </div>
        </section>
      </div>

      <div className="handbook__instructions">
        <section className="handbook__movement" aria-labelledby="guide-movement">
          <h2 id="guide-movement">Movement and combat</h2>
          <p>Focus the direction pad to use the arrow keys, or click or tap a direction button. Move one square up, down, left or right. A wall or the board edge blocks your move and costs no turn. Move toward the adjacent Zombie to attack. Each hit deals 3–5 damage. If the Zombie survives, it can strike back.</p>
        </section>
        <figure className="handbook__board">
          <DungeonGrid {...example} />
          <figcaption>One possible starting position</figcaption>
        </figure>
        <section className="handbook__saving" aria-labelledby="guide-saving">
          <h2 id="guide-saving">Saving and resuming</h2>
          <p>Each completed turn saves automatically. Sign in with the same account, open Play and choose Continue to resume.</p>
        </section>
      </div>

      <ArmourHistory />
      <div className="handbook__play"><a className="auth-action" href="/play" onClick={onNavigate}>Play Dungeon</a></div>
    </main>
  );
}
