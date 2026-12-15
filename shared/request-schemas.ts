// Request bodies for mutating endpoints. SERVER-ONLY: the browser never imports
// this module (they used to live in api-schemas.ts, which the client loads), and
// they stay on classic zod because the route registry uses classic-only methods
// (e.g. channelCreateRequestSchema.partial()). Response schemas — the ones the
// browser validates widget answers with — live in api-schemas.ts.
import { z } from "@shared/zod";

const strOrNull = z.string().nullable();

export const loginRequestSchema = z.object({ password: z.string().min(1) });
export const changePasswordRequestSchema = z.object({ currentPassword: z.string(), newPassword: z.string().min(8) });
export const firebaseLoginRequestSchema = z.object({ idToken: z.string().min(1) });

/** hostId null = fleet-wide. */
export const quietWindowCreateRequestSchema = z.object({
  hostId: z.string().optional(),
  durationMinutes: z.number().int().min(5).max(10080),
});

export const channelCreateRequestSchema = z.object({
  type: z.enum(["webhook", "ntfy", "kuma"]), name: z.string().min(1),
  url: z.string().url(), secret: strOrNull.optional(), enabled: z.boolean().optional(),
});

export const cronRunRequestSchema = z.object({ command: z.string().min(1) });

export const diagnosticBundleRequestSchema = z.object({
  hostId: z.string().optional(),
  hours: z.number().int().min(1).max(720).optional(),
  includeLogs: z.boolean().optional(),
  lines: z.number().int().min(1).max(50).optional(),
});
