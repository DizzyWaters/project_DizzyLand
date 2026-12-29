import type { ProfileHistoryQuery } from "../profile/profileApi";

export type StorageChoice = "essential" | "preferences";
type HistoryPreferences = Pick<ProfileHistoryQuery, "outcome" | "sort">;

export const storageChoiceKey = "dizzyland.storage-choice";
const historyPrefix = "dizzyland.history-preferences.";

export function readStorageChoice(): StorageChoice | null {
  try {
    const choice = localStorage.getItem(storageChoiceKey);
    return choice === "essential" || choice === "preferences" ? choice : null;
  } catch {
    return null;
  }
}

export function saveStorageChoice(choice: StorageChoice): void {
  try {
    localStorage.setItem(storageChoiceKey, choice);
  } finally {
    if (choice === "essential") {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith(historyPrefix)) localStorage.removeItem(key);
      }
    }
  }
}

export function readHistoryPreferences(userId: string): HistoryPreferences | undefined {
  if (readStorageChoice() !== "preferences") return;

  try {
    const saved = localStorage.getItem(historyPrefix + userId);
    const value: unknown = saved && JSON.parse(saved);
    if (!value || typeof value !== "object" || !("outcome" in value) || !("sort" in value)) return;

    const { outcome, sort } = value;
    if ((outcome === "all" || outcome === "victory" || outcome === "defeat") &&
        (sort === "newest" || sort === "oldest" || sort === "shortest" || sort === "longest")) {
      return { outcome, sort };
    }
  } catch {
    // History filters still work when browser storage is unavailable or invalid.
  }
}

export function saveHistoryPreferences(userId: string, { outcome, sort }: HistoryPreferences): void {
  if (readStorageChoice() !== "preferences") return;

  try {
    const key = historyPrefix + userId;
    localStorage.setItem(key, JSON.stringify({ outcome, sort }));
    // A different tab can withdraw permission while this tab is saving.
    if (readStorageChoice() !== "preferences") localStorage.removeItem(key);
  } catch {
    // The active filters do not depend on saving them for the next visit.
  }
}
