import type { DungeonRun } from "./dungeonApi";

function FighterHealth({ name, hp, maximum }: { readonly name: string; readonly hp: number; readonly maximum: number }) {
  return (
    <div className={`fighter-health fighter-health--${name.toLowerCase()}`}>
      <div className="fighter-health__label">
        <strong>{name}</strong>
        <span aria-hidden="true">{hp} / {maximum} HP</span>
      </div>
      <meter aria-label={`${name} health`} aria-valuetext={`${hp} of ${maximum} HP`} min={0} max={maximum} value={hp} />
    </div>
  );
}

export function PlayerStatus({ run }: { readonly run: DungeonRun }) {
  return (
    <div className="player-status">
      {/* Maximum HP is fixed for this encounter and is absent from the REST response. */}
      <FighterHealth name="Warrior" hp={run.player.hp} maximum={12} />
      <FighterHealth name="Zombie" hp={run.enemy.hp} maximum={10} />
    </div>
  );
}
