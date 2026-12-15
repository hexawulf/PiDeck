// GET /api/stream?host=<id>&topics=system/info,metrics/ram&speed=live (S3):
// server-sent events with the values the page would otherwise poll for.
//   ready            the stream is up
//   update {t,s,b}   topic, the status and JSON body its GET would have answered
//   same   {t}       read again, unchanged
//   ping             every 25 s
// Only the topics in shared/live-topics.ts; read-only like the GETs behind it.
import { Router, type Express, type RequestHandler } from "express";
import { isLiveSpeed, isLiveTopic, LIVE_SPEEDS, liveTopicUrl, type LiveTopic } from "@shared/live-topics";
import type { HubRuntime } from "../runtime";
import { checkSession, type SessionLike } from "../session-policy";
import type { LiveAnswer, LiveChannel } from "../services/live-channel";
import dockerRouter from "./docker";
import { registerFleetRoutes } from "./fleet";
import metricsRouter from "./metrics";
import networkRouter from "./network";
import nvmeRouter from "./nvme";
import pm2Router from "./pm2";
import powerStatusRouter from "./powerStatus";
import { servicesHandler } from "./services";
import systemRouter from "./system";
import thermalZonesRouter from "./thermalZones";

/**
 * Run one of the hub's own GET handlers and return what it would have sent.
 * The stream uses the very handlers behind the API, so the two can't drift.
 */
export function readLocal(router: Router, url: string): Promise<LiveAnswer> {
  return new Promise((resolve, reject) => {
    let status = 200;
    const res = {
      headersSent: false,
      setHeader: () => res,
      status(code: number) {
        status = code;
        return res;
      },
      json(body: unknown) {
        resolve({ status, body });
        return res;
      },
    };
    const req = { method: "GET", url, originalUrl: url, baseUrl: "", headers: {}, query: {}, params: {} };
    router(req as never, res as never, (err?: unknown) => (err ? reject(err) : resolve({ status: 404, body: { message: "Not found" } })));
  });
}

/** The hub's own topics, without the session check: never mounted on the app. */
function localReads(runtime: HubRuntime): Router {
  const reads = Router();
  const noAuth: RequestHandler = (_req, _res, next) => next();
  reads.use("/api", systemRouter, metricsRouter, networkRouter, dockerRouter, pm2Router);
  reads.use(thermalZonesRouter, powerStatusRouter, nvmeRouter);
  reads.get("/api/services", servicesHandler);
  registerFleetRoutes(reads, noAuth, runtime);
  return reads;
}

export function createLiveReader(runtime: HubRuntime) {
  const reads = localReads(runtime);
  return async (host: string, topic: LiveTopic): Promise<LiveAnswer> => {
    if (topic === "hosts") return { status: 200, body: await runtime.hostHub.list() };
    if (host === "local") return readLocal(reads, liveTopicUrl(topic).split("?")[0]);
    const { status, body } = await runtime.hostHub.proxy(host, `/api/hosts/${host}/${topic}`);
    return { status, body };
  };
}

export function registerStreamRoute(app: Pick<Express, "get">, requireAuth: RequestHandler, live: LiveChannel, hasHost: (id: string) => boolean) {
  app.get("/api/stream", requireAuth, (req, res) => {
    const { host = "local", topics = "", speed = "live" } = req.query;
    if (typeof host !== "string" || typeof topics !== "string" || typeof speed !== "string" || !isLiveSpeed(speed)) {
      return res.status(400).json({ message: "Bad stream request" });
    }
    if (host !== "local" && !hasHost(host)) return res.status(404).json({ message: "No such host" });
    const names = [...new Set(topics.split(","))];
    if (!names.every(isLiveTopic)) return res.status(400).json({ message: "Unknown topic" });
    const sid = req.sessionID;
    const refused = live.refusal(sid);
    if (refused) return res.status(refused.status).json({ message: refused.message });

    const store = req.sessionStore;
    // An open stream must never extend its session. express-session touches
    // (or even saves) whatever is on req.session when the response ends, so
    // the stream lets go of it before the first byte.
    delete (req as { session?: unknown }).session;
    const sessionOk = () =>
      new Promise<boolean>((resolve) => {
        store.get(sid, (err, s) => {
          const session = s as SessionLike | null | undefined;
          resolve(!err && session?.authenticated === true && checkSession(session).ok);
        });
      });

    res.status(200).set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no", // nginx: pass every event on at once
    });
    if (req.method === "HEAD") return res.end();
    res.flushHeaders();
    res.socket?.setNoDelay(true);
    const leave = live.open(
      {
        write: (chunk) => void res.write(chunk),
        pending: () => res.writableLength,
        end: () => {
          // Nothing left to flush: a clean end. A stuck reader is cut off.
          if (res.writableLength > 64 * 1024) res.destroy();
          else res.end();
        },
      },
      { sid, host, topics: names, factor: LIVE_SPEEDS[speed], sessionOk },
    );
    res.on("close", leave);
    res.on("error", leave);
  });
}
