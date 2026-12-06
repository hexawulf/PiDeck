// Domain facade for system telemetry & local actions (delegates to server/services/system/*).
import os from "os";
import type { CronJob, PM2Process, SystemInfo } from "@shared/schema";
import { readCrontab, toCronJob } from "./cron";
import { formatUptime } from "./proc";
import {
  checkRebootRequired,
  rebootCheckVisible,
  getCpuFrequency,
  getFilesystemUsage,
  getHostname,
  getIPAddress,
  getMemoryStats,
  getMountInfo,
  getOS,
  getSwapStats,
  readTemperature,
} from "./system/hardware";
import {
  createRateBaseline,
  getCPUUsage,
  getDiskIO,
  getMemoryUsage,
  getNetworkBandwidth,
  getProcessList,
  getTopProcesses,
  parsePsLine,
  type PsRow,
  type RateBaseline,
} from "./system/metrics";
import { getPM2Processes, pm2Action, Pm2ActionError, pm2SelfName } from "./system/pm2";
import { restartDockerContainer, startDockerContainer, stopDockerContainer } from "./system/docker-actions";

export { Pm2ActionError, pm2SelfName, createRateBaseline, parsePsLine, type PsRow, type RateBaseline };

const clientBaseline = createRateBaseline();

export class SystemService {
  static async getSystemInfo(): Promise<SystemInfo> {
    try {
      return await this.collectMetrics(clientBaseline);
    } catch (error) {
      console.error("Error getting system info:", error);
      throw new Error("Failed to retrieve system information", { cause: error });
    }
  }

  static async collectMetrics(baseline: RateBaseline): Promise<SystemInfo> {
    const [hostname, osName, kernel, architecture, uptime, cpu, memory, temperature, ip, diskIO, networkBandwidth, processes] =
      await Promise.all([
        this.getHostname(),
        this.getOS(),
        this.getKernel(),
        this.getArchitecture(),
        this.getUptime(),
        this.getCPUUsage(baseline),
        this.getMemoryUsage(),
        this.readTemperature(),
        this.getIPAddress(),
        this.getDiskIO(baseline),
        this.getNetworkBandwidth(baseline),
        this.getProcessList(),
      ]);
    return {
      hostname,
      os: osName,
      kernel,
      architecture,
      uptime,
      cpu,
      memory,
      temperature,
      network: { ip, status: "Connected" },
      diskIO,
      networkBandwidth,
      processes,
    };
  }

  private static getHostname = getHostname;
  private static getOS = getOS;
  private static getKernel = async () => os.release() || "unknown";
  private static getArchitecture = async () => os.machine() || "unknown";
  private static getUptime = async () => formatUptime(os.uptime());
  private static getCPUUsage = getCPUUsage;
  private static getMemoryUsage = getMemoryUsage;
  private static getIPAddress = getIPAddress;
  private static getDiskIO = getDiskIO;
  private static getNetworkBandwidth = getNetworkBandwidth;
  private static getProcessList = getProcessList;

  static readTemperature = readTemperature;
  static getPM2Processes: () => Promise<PM2Process[] | null> = getPM2Processes;
  static pm2Action = pm2Action;
  static restartDockerContainer = restartDockerContainer;
  static stopDockerContainer = stopDockerContainer;
  static startDockerContainer = startDockerContainer;
  static checkRebootRequired = checkRebootRequired;
  static rebootCheckVisible = rebootCheckVisible;
  static getFilesystemUsage = getFilesystemUsage;
  static getMountInfo = getMountInfo;
  static getMemoryStats = getMemoryStats;
  static getSwapStats = getSwapStats;
  static getTopProcesses = getTopProcesses;
  static getCpuFrequency = getCpuFrequency;

  static async getCronJobs(): Promise<CronJob[]> {
    return (await readCrontab()).map(toCronJob);
  }
}
