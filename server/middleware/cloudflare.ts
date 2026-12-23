// Who may set CF-Connecting-IP (PIDECK_CLOUDFLARE=1)?
import net from "node:net";

// https://www.cloudflare.com/ips/ (checked 2026-12-23). If Cloudflare adds a
// range before this list has it, those requests count against the address of
// the Cloudflare server instead of the visitor's: stricter, never looser.
const EDGE_V4 = [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18",
  "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17",
  "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
];
const EDGE_V6 = [
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32",
  "2a06:98c0::/29", "2c0f:f248::/32",
];
// A Cloudflare Tunnel (cloudflared) connects from this machine or its network.
const LOCAL_V4 = ["127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"];
const LOCAL_V6 = ["::1/128", "fc00::/7"];

const list = new net.BlockList();
for (const [family, ranges] of [["ipv4", [...EDGE_V4, ...LOCAL_V4]], ["ipv6", [...EDGE_V6, ...LOCAL_V6]]] as const) {
  for (const range of ranges) {
    const [address, bits] = range.split("/");
    list.addSubnet(address, Number(bits), family);
  }
}

/** Is the proxy's peer Cloudflare, or a tunnel on the local network? */
export function isCloudflareEdge(peer: string | undefined): boolean {
  const ip = (peer ?? "").replace(/^::ffff:(?=\d+\.)/i, "");
  const family = net.isIP(ip);
  return family !== 0 && list.check(ip, family === 4 ? "ipv4" : "ipv6");
}
