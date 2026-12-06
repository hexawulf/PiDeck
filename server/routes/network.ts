import { Router } from 'express'
import { exec } from 'child_process'
import { classifyCommandFailure, SUDO, SUDOERS_HINT, unavailable } from '../services/unavailable'
import { isDsm, notOnDsm } from '../services/platform'
import { promisify } from 'util'
import { hostViewActive, readHostInterfaces, readListeningSockets } from '../services/host-view'

const router = Router()
const execAsync = promisify(exec)

// Helper to run commands with timeout
const run = async (cmd: string): Promise<{ stdout: string; stderr: string }> => {
  try {
    const { stdout, stderr } = await execAsync(cmd, { timeout: 4000 })
    return { stdout: stdout || '', stderr: stderr || '' }
  } catch (error: unknown) {
    const e = error as { stdout?: string; stderr?: string } | null
    return { stdout: e?.stdout || '', stderr: e?.stderr || '' }
  }
}

interface NetworkIface {
  ifname: string
  addr: string[]
  ipv6: string[]
  mac: string
}

interface ListeningPort {
  proto: string
  port: number
  ip: string
  desc: string
}

router.get('/metrics/ip-config', async (req, res) => {
  try {
    const includeDocker = req.query.includeDocker === '1'
    const interfaces: NetworkIface[] = []

    // In a container (compose.host.yaml) `ip` is missing and would show the container's
    // namespace anyway: read the host's from <proc>/1/net and <sys>/class/net.
    if (hostViewActive()) {
      for (const i of await readHostInterfaces()) {
        if (i.ifname === 'lo' || !i.up) continue
        if (!includeDocker && (i.ifname.startsWith('docker') || i.ifname.startsWith('veth'))) continue
        if (i.addr.length || i.ipv6.length) interfaces.push({ ifname: i.ifname, addr: i.addr, ipv6: i.ipv6, mac: i.mac })
      }
      return res.json({ interfaces })
    }

    // Try ip -j addr first (JSON output, available on Ubuntu >= 20.04)
    const { stdout: jsonOut } = await run('ip -j addr')
    
    if (jsonOut && jsonOut.trim().startsWith('[')) {
      // Parse JSON output
      try {
        const parsed = JSON.parse(jsonOut)
        for (const iface of parsed) {
          // Skip loopback and down interfaces
          if (iface.ifname === 'lo') continue
          if (iface.operstate !== 'UP' && iface.operstate !== 'UNKNOWN') continue
          
          // Skip docker interfaces unless explicitly requested
          if (!includeDocker && (iface.ifname.startsWith('docker') || iface.ifname.startsWith('veth'))) {
            continue
          }

          const addrs: string[] = []
          const ipv6: string[] = []
          let mac = ''

          for (const addr of iface.addr_info || []) {
            if (addr.family === 'inet') {
              addrs.push(addr.local)
            } else if (addr.family === 'inet6' && !addr.local.startsWith('fe80::')) {
              ipv6.push(addr.local)
            }
          }

          // Get MAC address
          if (iface.address) {
            mac = iface.address
          }

          if (addrs.length > 0 || ipv6.length > 0) {
            interfaces.push({
              ifname: iface.ifname,
              addr: addrs,
              ipv6: ipv6,
              mac: mac
            })
          }
        }
      } catch (parseError) {
        console.error('[network] Failed to parse ip -j output', parseError)
      }
    }

    // Fallback to ip -o addr if JSON parsing failed
    if (interfaces.length === 0) {
      const { stdout: lineOut } = await run('ip -o addr')
      const lines = lineOut.split('\n')
      const ifaceMap = new Map<string, NetworkIface>()

      for (const line of lines) {
        const parts = line.trim().split(/\s+/)
        if (parts.length < 4) continue

        const ifname = parts[1]
        const family = parts[2]
        const addr = parts[3].split('/')[0]

        // Skip loopback
        if (ifname === 'lo') continue
        
        // Skip docker interfaces unless explicitly requested
        if (!includeDocker && (ifname.startsWith('docker') || ifname.startsWith('veth'))) {
          continue
        }

        if (!ifaceMap.has(ifname)) {
          ifaceMap.set(ifname, { ifname, addr: [], ipv6: [], mac: '' })
        }

        const iface = ifaceMap.get(ifname)!
        if (family === 'inet') {
          iface.addr.push(addr)
        } else if (family === 'inet6' && !addr.startsWith('fe80::')) {
          iface.ipv6.push(addr)
        }
      }

      interfaces.push(...Array.from(ifaceMap.values()).filter(i => i.addr.length > 0 || i.ipv6.length > 0))
    }

    res.json({ interfaces })
  } catch (err: unknown) {
    console.error('[network] IP config error:', err)
    res.json({ interfaces: [] })
  }
})

// Common service names for ports
const SERVICE_NAMES: Record<number, string> = {
  22: 'ssh',
  80: 'http',
  443: 'https',
  3000: 'grafana',
  3306: 'mysql',
  5006: 'pideck',
  5432: 'postgresql',
  6379: 'redis',
  8080: 'http-alt',
  9090: 'prometheus',
  27017: 'mongodb'
}

router.get('/metrics/listening-ports', async (req, res) => {
  try {
    const full = req.query.full === '1'
    // Host view (container) or no `ss` on this machine: read /proc/net/{tcp,udp}{,6} instead.
    const { stdout } = hostViewActive() ? { stdout: '' } : await run('ss -tuln')
    const useProc = !stdout.trim()

    const lines = useProc ? [] : stdout.trim().split('\n').slice(1)
    const portMap = new Map<string, ListeningPort>()
    if (useProc) {
      for (const s of await readListeningSockets()) {
        const key = `${s.proto}-${s.port}-${s.ip}`
        if (!portMap.has(key)) portMap.set(key, { proto: s.proto, port: s.port, ip: s.ip, desc: SERVICE_NAMES[s.port] || '' })
      }
    }
    
    for (const line of lines) {
      const parts = line.trim().split(/\s+/)
      if (parts.length < 5) continue
      
      const proto = parts[0].toLowerCase().replace('6', '') // tcp6 -> tcp
      const localAddr = parts[4] || ''
      
      // Extract port and IP
      const lastColon = localAddr.lastIndexOf(':')
      if (lastColon === -1) continue
      
      const ip = localAddr.substring(0, lastColon).replace(/[[\]]/g, '') // Remove brackets for IPv6
      const portStr = localAddr.substring(lastColon + 1)
      const port = parseInt(portStr, 10)
      
      if (isNaN(port)) continue
      
      // Use proto-port-ip as unique key to avoid duplicates
      const key = `${proto}-${port}-${ip}`
      if (!portMap.has(key)) {
        const desc = SERVICE_NAMES[port] || ''
        portMap.set(key, {
          proto,
          port,
          ip: ip === '*' ? '0.0.0.0' : ip,
          desc
        })
      }
    }
    
    let listening = Array.from(portMap.values())
    
    // Sort by port ascending
    listening.sort((a, b) => a.port - b.port)
    
    // Truncate if not full mode (limit to 200)
    if (!full && listening.length > 200) {
      listening = listening.slice(0, 200)
    }
    
    res.json({ listening })
  } catch (err: unknown) {
    console.error('[network] Listening ports error:', err)
    res.json({ listening: [] })
  }
})

router.get('/metrics/firewall-status', async (_req, res) => {
  // DSM's firewall lives in Control Panel › Security (iptables as root), not ufw.
  if (isDsm()) return res.json(notOnDsm('the DSM firewall is managed in Control Panel'))
  try {
    const { stdout: ufwCheck } = await run('command -v ufw')
    
    if (ufwCheck.trim()) {
      let stdout = ''
      try {
        const result = await execAsync(`${SUDO} ufw status verbose`, { timeout: 15000 })
        stdout = result.stdout || ''
      } catch (e: unknown) {
        const errObj = e as { code?: unknown; message?: string; stdout?: string; stderr?: string } | null
        stdout = errObj?.stdout || ''
        // Without a NOPASSWD rule `sudo -n` fails at once; say so instead of reporting "disabled".
        if (!stdout && classifyCommandFailure(errObj, errObj?.stderr) === 'needs-sudoers') {
          return res.json(unavailable('needs-sudoers', SUDOERS_HINT))
        }
      }
      const enabled = stdout.includes('Status: active')
      
      const rules: { to: string; action: string; from: string; comment?: string }[] = []
      const lines = stdout.split('\n')
      const headerIdx = lines.findIndex(l => /^To\s+Action\s+From/.test(l))
      if (headerIdx !== -1) {
        for (const line of lines.slice(headerIdx + 1)) {
          const trimmed = line.trim()
          if (!trimmed || trimmed.startsWith('--')) continue
          const cols = trimmed.split(/\s{2,}/)
          if (cols.length >= 3) {
            const to = cols[0]
            const action = cols[1]
            const rest = cols.slice(2).join(' ')
            const hashIdx = rest.indexOf('#')
            const from = hashIdx !== -1 ? rest.substring(0, hashIdx).trim() : rest.trim()
            const comment = hashIdx !== -1 ? rest.substring(hashIdx + 1).trim() : undefined
            rules.push({ to, action, from, ...(comment ? { comment } : {}) })
          }
        }
      }
      
      return res.json({
        engine: 'ufw',
        enabled,
        rules
      })
    }
    
    // Try firewall-cmd (firewalld)
    const { stdout: fwdCheck } = await run('command -v firewall-cmd')
    if (fwdCheck.trim()) {
      const { stdout: stateOut } = await run('firewall-cmd --state')
      const enabled = stateOut.trim().toLowerCase() === 'running'
      
      if (enabled) {
        const { stdout: portsOut } = await run('firewall-cmd --list-ports')
        const ports = portsOut.trim().split(/\s+/).filter(Boolean)
        
        const rules: { action: string; proto: string; port: string }[] = []
        for (const portProto of ports) {
          const [port, proto] = portProto.split('/')
          rules.push({
            action: 'ALLOW',
            proto: proto || 'tcp',
            port
          })
        }
        
        return res.json({
          engine: 'firewalld',
          enabled,
          rules
        })
      } else {
        return res.json({
          engine: 'firewalld',
          enabled: false,
          rules: []
        })
      }
    }
    
    // Try nftables
    const { stdout: nftCheck } = await run('command -v nft')
    if (nftCheck.trim()) {
      const { stdout: nftOut } = await run('nft list ruleset')
      if (nftOut.trim()) {
        return res.json({
          engine: 'nftables',
          enabled: true,
          note: 'nftables detected (no ufw) — assume managed by distro',
          rules: []
        })
      }
    }
    
    // No firewall detected
    res.json(unavailable('not-installed', 'No firewall tool found (ufw, firewalld or nftables).'))
  } catch (err: unknown) {
    console.error('[network] Firewall status error:', err)
    res.json({
      engine: 'unknown',
      enabled: false,
      note: 'error checking firewall status',
      rules: []
    })
  }
})

export default router
