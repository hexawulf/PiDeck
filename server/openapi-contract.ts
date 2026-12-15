// Compile-time contract: what a route sends must satisfy its published response
// schema. E2E only checks bodies it happens to see, and an empty list satisfies
// any item schema; `npm run check` covers every field. Types only, no runtime code.
import type { z } from "zod";
import type * as api from "@shared/api-schemas";
import type { AlertPolicy, CronJob, DockerContainersResponse, NotificationChannelView, NotificationDeliveryView, PM2Process } from "@shared/schema";
import type { AgentInfo } from "./agent";
import type { HostSummary } from "./hosts";
import type { AlertView, ServiceSummary } from "./routes/fleet";
import type { SourceList, TailResult } from "./services/agent-logs/sources";
import type { QuietWindowView } from "./services/alert-policies";
import type { RawCounters } from "./services/counters";
import type { CronRunResult } from "./services/cron";
import type { InventorySnapshot } from "./services/fleet-inventory";
import type { ServicesResult } from "./services/systemd";
import type { UpdateStatus } from "./services/system-update";

/** The type after JSON.stringify: a Date becomes a string. */
type Json<T> = T extends Date ? string : T extends readonly (infer U)[] ? Json<U>[] : T extends object ? { [K in keyof T]: Json<T[K]> } : T;
type Accepts<Sent, Schema extends z.ZodType> = [Json<Sent>] extends [z.input<Schema>] ? true : false;
type Assert<T extends true> = T;
type Overview = z.input<typeof api.overviewResponseSchema>["hosts"][number];

export type ResponseContract = [
  Assert<Accepts<HostSummary[], typeof api.hostsResponseSchema>>,
  Assert<Accepts<AlertView[], typeof api.alertsResponseSchema>>,
  Assert<[ServiceSummary | null] extends [Overview["servicesSummary"]] ? true : false>,
  Assert<Accepts<AlertPolicy, typeof api.alertPolicySchema>>,
  Assert<Accepts<QuietWindowView, typeof api.quietWindowSchema>>,
  Assert<Accepts<{ retentionDays: number; hosts: { hostId: string; current: InventorySnapshot | null; previousAt: string | null; changedFields: string[] }[] }, typeof api.inventoryResponseSchema>>,
  Assert<Accepts<{ channels: NotificationChannelView[] }, typeof api.channelsResponseSchema>>,
  Assert<Accepts<{ deliveries: NotificationDeliveryView[] }, typeof api.deliveriesResponseSchema>>,
  Assert<Accepts<{ ok: boolean; delivery: NotificationDeliveryView }, typeof api.testDeliveryResponseSchema>>,
  Assert<Accepts<CronJob[], typeof api.cronJobsResponseSchema>>,
  Assert<Accepts<CronRunResult & { message: string }, typeof api.cronRunResponseSchema>>,
  Assert<Accepts<DockerContainersResponse, typeof api.dockerContainersResponseSchema>>,
  Assert<Accepts<PM2Process[], typeof api.pm2ProcessesResponseSchema>>,
  Assert<Accepts<ServicesResult, typeof api.servicesResponseSchema>>,
  Assert<Accepts<UpdateStatus, typeof api.updateStatusSchema>>,
  Assert<Accepts<UpdateStatus & { message: string }, typeof api.updateStartResponseSchema>>,
  Assert<Accepts<AgentInfo, typeof api.agentInfoResponseSchema>>,
  Assert<Accepts<RawCounters, typeof api.agentSampleResponseSchema>>,
  Assert<Accepts<SourceList, typeof api.agentLogSourcesResponseSchema>>,
  Assert<Accepts<TailResult, typeof api.agentLogTailResponseSchema>>,
];
