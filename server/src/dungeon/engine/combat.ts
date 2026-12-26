export const MIN_DAMAGE = 3;
export const MAX_DAMAGE = 5;

export function applyDamage(hp: number, damage: number): number {
  if (!Number.isInteger(damage) || damage < MIN_DAMAGE || damage > MAX_DAMAGE) {
    throw new RangeError(`Attack damage must be an integer from ${MIN_DAMAGE} to ${MAX_DAMAGE}.`);
  }

  return Math.max(0, hp - damage);
}
