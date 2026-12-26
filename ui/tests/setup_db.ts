// DOM tests only: empties the fake IndexedDB between tests of one file.
import { getLiftLabDb } from "@/storage/db";

export async function clearLocalDb(): Promise<void> {
  const db = getLiftLabDb();
  if (db !== null) {
    await Promise.all(db.tables.map((table) => table.clear()));
  }
}
