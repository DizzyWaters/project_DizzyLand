export type ArmourItem = "helmet" | "shield";

export interface ArmourRecord {
  readonly id: string;
  readonly title: string;
  readonly institution: string;
  readonly year: string;
  readonly url: string;
  readonly rights: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isArmourRecord(value: unknown): value is ArmourRecord {
  return isRecord(value) && typeof value.id === "string" && /^\/[\d]+\/[\w-]+$/.test(value.id) &&
    typeof value.title === "string" && value.title.length > 0 &&
    typeof value.institution === "string" && value.institution.length > 0 &&
    typeof value.year === "string" && /^\d{4}$/.test(value.year) &&
    value.url === `https://www.europeana.eu/en/item${value.id}` && typeof value.rights === "string" &&
    /^https:\/\/(?:creativecommons\.org|rightsstatements\.org)\/(?:[a-z\d.-]+\/)+$/i.test(value.rights);
}

export async function getArmour(item: ArmourItem, signal: AbortSignal): Promise<ArmourRecord | null> {
  const response = await fetch(`/api/guide/armour?item=${item}`, {
    cache: "no-store",
    credentials: "omit",
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
  });
  if (!response.ok) {
    throw new Error("Could not load the museum record.");
  }
  const data: unknown = await response.json();
  if (!isRecord(data) || (data.record !== null && !isArmourRecord(data.record))) {
    throw new Error("Unexpected museum record response.");
  }
  return data.record;
}
