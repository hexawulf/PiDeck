import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

function isValidContainerId(id: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(id);
}

async function runDockerAction(action: "restart" | "stop" | "start", containerId: string): Promise<void> {
  if (!isValidContainerId(containerId)) {
    throw new Error("Invalid container ID format");
  }
  try {
    await execFileAsync("docker", [action, containerId], { timeout: 60_000 });
  } catch (error) {
    console.error(`Error running docker ${action}:`, error);
    throw new Error(`Failed to ${action} container`, { cause: error });
  }
}

export const restartDockerContainer = (containerId: string) => runDockerAction("restart", containerId);
export const stopDockerContainer = (containerId: string) => runDockerAction("stop", containerId);
export const startDockerContainer = (containerId: string) => runDockerAction("start", containerId);
