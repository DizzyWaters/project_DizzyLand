import warrior from "../assets/dungeon/warrior-idle.webp";
import zombie from "../assets/dungeon/zombie-idle.webp";
import type { Actor, DungeonMap, Position } from "./dungeonApi";

interface DungeonGridProps {
  readonly map: DungeonMap;
  readonly player: Actor;
  readonly enemy: Actor;
}

function sameTile(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y;
}

function describeTile({ x, y }: Position): string {
  return `column ${x + 1}, row ${y + 1}`;
}

function describeActor(name: string, actor: Actor): string {
  return `${name}${actor.hp === 0 ? " defeated" : ""} at ${describeTile(actor.position)}.`;
}

export function DungeonGrid({ map, player, enemy }: DungeonGridProps) {
  const { width, height, walls } = map;
  const label = [
    `Dungeon, ${width} columns by ${height} rows.`,
    describeActor("Warrior", player),
    describeActor("Zombie", enemy),
    walls.length ? `Wall positions: ${walls.map(describeTile).join("; ")}.` : "No walls.",
  ].join(" ");

  return (
    <div className="dungeon-grid" style={{ gridTemplateColumns: `repeat(${width}, minmax(0, 1fr))` }}
      role="img" aria-label={label}>
      {Array.from({ length: width * height }, (_, index) => {
        const tile = { x: index % width, y: Math.floor(index / width) };
        const wall = walls.some((position) => sameTile(position, tile));
        const actor = sameTile(player.position, tile) ? player : sameTile(enemy.position, tile) ? enemy : null;
        return (
          <div className={wall ? "dungeon-tile dungeon-tile--wall" : "dungeon-tile"} key={index} aria-hidden="true">
            {actor && actor.hp > 0 && <img className="dungeon-sprite"
              src={actor.kind === "warrior" ? warrior : zombie} alt="" draggable={false} />}
            {actor?.hp === 0 && <span className="dungeon-tile__defeated">×</span>}
          </div>
        );
      })}
    </div>
  );
}
