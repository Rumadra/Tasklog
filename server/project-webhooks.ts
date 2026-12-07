export const DEFAULT_EVENTS = [
  'issue.created',
  'issue.updated',
  'issue.commented',
  'issue.deleted',
  'wiki.created',
  'wiki.updated',
  'file.uploaded',
];

function isPrivateIpv4Octets(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast (224/4) and reserved (240/4)
  return false;
}

function parseIpv4Host(host: string): [number, number, number, number] | null {
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p))) return null;
  const nums = parts.map(Number);
  if (nums.some((n) => n < 0 || n > 255)) return null;
  return nums as [number, number, number, number];
}

function isBlockedIpv6(host: string): boolean {
  const raw = host.slice(1, -1).toLowerCase().split('%')[0];
  if (!raw) return true;
  if (raw === '::' || raw === '::1') return true;
  if (raw.startsWith('fc') || raw.startsWith('fd')) return true; // ULA fc00::/7
  if (/^fe[89ab]/.test(raw)) return true; // link-local fe80::/10
  if (raw.startsWith('ff')) return true; // multicast ff00::/8
  // IPv4-mapped IPv6: ::ffff:a.b.c.d or ::ffff:xxxx:yyyy (URL normalizes to ::ffff:xxxx:yyyy)
  const mappedDotted = raw.match(/^(?:::|(?:0+:)+)ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedDotted) {
    const octets = parseIpv4Host(mappedDotted[1]);
    return !octets || isPrivateIpv4Octets(octets[0], octets[1]);
  }
  const mappedHex = raw.match(/^(?:::|(?:0+:)+)ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    return isPrivateIpv4Octets((hi >> 8) & 0xff, hi & 0xff);
  }
  // Full 8-group form starting with 0000:0000:0000:0000:0000:ffff:...
  if (/^(?:0{1,4}:){5}ffff:/.test(raw)) return true;
  // Unspecified / loopback in expanded form
  if (/^(?:0{1,4}:){7}0{0,3}[01]$/.test(raw)) return true;
  return false;
}

/** Rejects non-http(s) URLs, embedded credentials, localhost/local domains, and loopback/private/link-local IPs. */
export function isValidHttpUrl(str: string): boolean {
  try {
    const u = new URL(str);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase().replace(/\.$/, '');
    if (!host) return false;
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    if (host.startsWith('[') && host.endsWith(']')) {
      return !isBlockedIpv6(host);
    }
    const ipv4 = parseIpv4Host(host);
    if (ipv4) return !isPrivateIpv4Octets(ipv4[0], ipv4[1]);
    // Also reject integer / hex / octal shorthand IP literals (e.g. 2130706433, 0x7f000001)
    if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}
