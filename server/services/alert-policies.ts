import type { AlertPolicy, QuietWindow } from "@shared/schema";
import { alertPolicySchema } from "@shared/schema";
import { TEMPERATURE_OPEN_SAMPLES, TEMPERATURE_RESOLVE_AT, TEMPERATURE_THRESHOLD } from "./alerts";

export const DEFAULT_ALERT_POLICY: AlertPolicy = {
  temperatureThreshold: TEMPERATURE_THRESHOLD,
  temperatureResolveAt: TEMPERATURE_RESOLVE_AT,
  temperatureOpenSamples: TEMPERATURE_OPEN_SAMPLES,
  diskThreshold: 90,
  diskResolveAt: 85,
  diskOpenSamples: 2,
};

export type QuietWindowView = Pick<QuietWindow, "id" | "hostId" | "startsAt" | "endsAt">;
const MAX_ACTIVE_QUIET_WINDOWS = 100;

async function tables() {
  const [{ getDb }, schema, { and, eq, gt, lte, asc }] = await Promise.all([
    import("../db"), import("@shared/schema"), import("drizzle-orm"),
  ]);
  return { db: getDb(), policies: schema.alertPolicies, windows: schema.quietWindows, and, eq, gt, lte, asc };
}

export async function getAlertPolicy(): Promise<AlertPolicy> {
  const { db, policies, eq } = await tables();
  const [row] = await db.select().from(policies).where(eq(policies.id, 1)).limit(1);
  if (row) return alertPolicySchema.parse({
    temperatureThreshold: row.temperatureThreshold, temperatureResolveAt: row.temperatureResolveAt,
    temperatureOpenSamples: row.temperatureOpenSamples, diskThreshold: row.diskThreshold,
    diskResolveAt: row.diskResolveAt, diskOpenSamples: row.diskOpenSamples,
  });
  const updatedAt = new Date();
  await db.insert(policies).values({ id: 1, ...DEFAULT_ALERT_POLICY, updatedAt }).onConflictDoNothing();
  return DEFAULT_ALERT_POLICY;
}

export async function saveAlertPolicy(input: unknown): Promise<AlertPolicy> {
  const value = alertPolicySchema.parse(input);
  const { db, policies } = await tables();
  await db.insert(policies).values({ id: 1, ...value, updatedAt: new Date() }).onConflictDoUpdate({
    target: policies.id,
    set: { ...value, updatedAt: new Date() },
  });
  return value;
}

export async function activeQuietWindows(at: Date): Promise<QuietWindowView[]> {
  const { db, windows, and, lte, gt, asc } = await tables();
  return db.select({ id: windows.id, hostId: windows.hostId, startsAt: windows.startsAt, endsAt: windows.endsAt })
    .from(windows).where(and(lte(windows.startsAt, at), gt(windows.endsAt, at))).orderBy(asc(windows.endsAt));
}

export async function createQuietWindow(input: { hostId?: string | undefined; durationMinutes: number }, at: Date): Promise<QuietWindowView> {
  const { db, windows, lte } = await tables();
  await db.delete(windows).where(lte(windows.endsAt, at));
  const count = await db.select({ id: windows.id }).from(windows).where(lte(windows.startsAt, at));
  if (count.length >= MAX_ACTIVE_QUIET_WINDOWS) throw new Error("Too many active quiet windows");
  const startsAt = new Date(at);
  const endsAt = new Date(at.getTime() + input.durationMinutes * 60_000);
  const [row] = await db.insert(windows).values({ hostId: input.hostId ?? null, startsAt, endsAt, createdAt: new Date(at) })
    .returning({ id: windows.id, hostId: windows.hostId, startsAt: windows.startsAt, endsAt: windows.endsAt });
  return row;
}

/** End a window now. False when there is none with this id. */
export async function deleteQuietWindow(id: number): Promise<boolean> {
  const { db, windows, eq } = await tables();
  return (await db.delete(windows).where(eq(windows.id, id)).returning({ id: windows.id })).length > 0;
}

export async function pruneExpiredQuietWindows(at: Date): Promise<void> {
  const { db, windows, lte } = await tables();
  await db.delete(windows).where(lte(windows.endsAt, at));
}

export function quietUntilForHost(windows: QuietWindowView[], hostId: string): Date | null {
  const matching = windows.filter((w) => w.hostId === null || w.hostId === hostId);
  if (matching.length === 0) return null;
  return new Date(Math.max(...matching.map((w) => w.endsAt.getTime())));
}

export function isQuiet(windows: QuietWindowView[], hostId: string): boolean {
  return windows.some((w) => w.hostId === null || w.hostId === hostId);
}
