import { Injectable, BadRequestException, NotFoundException, ConflictException } from '@nestjs/common';
import { exec, execFile } from 'child_process';
import { promisify } from 'util';
import * as dns from 'dns/promises';
import * as net from 'net';
import * as os from 'os';
import { PrismaService } from '../prisma/prisma.service';
import { AssetsService } from '../assets/assets.service';
import { AuditService } from '../audit/audit.service';
import { buildCanonicalSnapshot } from '../agents/agents.service';
import { AuthUser } from '../auth/guards';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

const OUI_MAP: Record<string, string> = {
  'D4:BE:D9': 'Dell Inc.',
  'B0:7B:25': 'Dell Inc.',
  'EC:2A:72': 'Dell Inc.',
  '18:03:73': 'Dell Inc.',
  'F8:B1:56': 'Dell Inc.',
  'A4:FC:77': 'Lenovo',
  '54:E1:AD': 'Lenovo',
  '98:FA:9B': 'Lenovo',
  '48:2A:E3': 'Lenovo',
  'C8:5A:CF': 'HP Inc.',
  '3C:D9:2B': 'HP Inc.',
  '10:60:4B': 'HP Inc.',
  '00:1A:2B': 'ASUSTek Computer Inc.',
  '2C:FD:A1': 'ASUSTek Computer Inc.',
  '04:D4:C4': 'ASUSTek Computer Inc.',
  '74:D4:35': 'GIGABYTE',
  '18:C0:4D': 'GIGABYTE',
  'D8:43:AE': 'Micro-Star INTL (MSI)',
  '4C:CC:6A': 'Micro-Star INTL (MSI)',
  '00:50:56': 'VMware, Inc.',
  '00:0C:29': 'VMware, Inc.',
  '00:15:5D': 'Microsoft Hyper-V',
  '00:1B:21': 'Intel Corporate',
  '3C:F0:11': 'Intel Corporate',
  'A0:36:9F': 'Intel Corporate',
  '00:E0:4C': 'Realtek Semiconductor',
  '52:54:00': 'QEMU / KVM Virtual NIC',
  'B8:27:EB': 'Raspberry Pi Foundation',
  'DC:A6:32': 'Raspberry Pi Foundation',
  'AC:DE:48': 'Apple, Inc.',
  'F0:18:98': 'Apple, Inc.',
  '00:1E:C9': 'Cisco Systems',
  '00:26:0B': 'Cisco Systems',
  'FC:EC:DA': 'Ubiquiti Inc.',
  '78:8A:20': 'Ubiquiti Inc.',
  '50:C7:BF': 'TP-Link',
  'C0:25:E9': 'TP-Link',
  '00:1E:8F': 'Canon Inc.',
  '00:1B:A9': 'Brother Industries',
  '00:26:AB': 'Seiko Epson',
  'C0:56:E3': 'Hikvision',
};

function lookupOui(mac?: string | null): string | null {
  if (!mac) return null;
  const prefix = mac.toUpperCase().replace(/-/g, ':').slice(0, 8);
  return OUI_MAP[prefix] || null;
}

function ipToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  return (((parts[0] << 24) >>> 0) + ((parts[1] << 16) >>> 0) + ((parts[2] << 8) >>> 0) + (parts[3] >>> 0)) >>> 0;
}

function intToIp(num: number): string {
  return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255].join('.');
}

function expandCidrHosts(cidr: string, maxHosts = 1024): { hosts: string[]; networkInt: number; maskInt: number } {
  const [ipPart, prefixStr] = cidr.split('/');
  const prefix = Math.min(32, Math.max(8, Number(prefixStr) || 24));
  const maskInt = prefix === 0 ? 0 : ((0xffffffff << (32 - prefix)) >>> 0);
  const ipInt = ipToInt(ipPart);
  const networkInt = (ipInt & maskInt) >>> 0;
  const broadcastInt = (networkInt | (~maskInt >>> 0)) >>> 0;

  if (prefix === 32) {
    return { hosts: [intToIp(ipInt)], networkInt, maskInt };
  }
  const firstHost = (networkInt + 1) >>> 0;
  const lastHost = (broadcastInt - 1) >>> 0;
  const total = Math.max(0, lastHost - firstHost + 1);
  if (total > maxHosts) {
    throw new BadRequestException(
      `Dải mạng ${cidr} có ${total} địa chỉ IP (vượt giới hạn ${maxHosts} host/lần quét). Vui lòng chia nhỏ thành các dải /24 hoặc /22.`,
    );
  }
  const hosts: string[] = [];
  for (let cur = firstHost; cur <= lastHost; cur++) {
    hosts.push(intToIp(cur));
  }
  return { hosts, networkInt, maskInt };
}

function isIpInCidr(ip: string, networkInt: number, maskInt: number): boolean {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return false;
  return ((ipToInt(ip) & maskInt) >>> 0) === networkInt;
}

function probeTcpPort(ip: string, port: number, timeoutMs = 350): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, ip);
  });
}

async function pingHost(ip: string, timeoutMs = 450): Promise<boolean> {
  const isWin = os.platform() === 'win32';
  const args = isWin ? ['-n', '1', '-w', String(timeoutMs), ip] : ['-c', '1', '-W', '1', ip];
  try {
    const { stdout } = await execFileAsync('ping', args, { timeout: timeoutMs + 1000 });
    return /TTL=|ttl=|bytes from/i.test(stdout);
  } catch {
    return false;
  }
}

async function readArpTable(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const parseLines = (text: string) => {
    for (const line of text.split(/\r?\n/)) {
      // Windows `arp -a`:  10.30.11.10   aa-bb-cc-dd-ee-ff   dynamic
      let m = line.match(/(\d+\.\d+\.\d+\.\d+)\s+([0-9a-fA-F]{2}(?:[:-][0-9a-fA-F]{2}){5})\s+/);
      if (m) {
        const mac = m[2].replace(/-/g, ':').toUpperCase();
        if (mac !== 'FF:FF:FF:FF:FF:FF' && mac !== '00:00:00:00:00:00') map.set(m[1], mac);
        continue;
      }
      // Linux/macOS `arp -an`: ? (10.30.11.10) at aa:bb:cc:dd:ee:ff [ether] on eth0
      m = line.match(/\((\d+\.\d+\.\d+\.\d+)\)\s+at\s+([0-9a-fA-F]{1,2}(?::[0-9a-fA-F]{1,2}){5})/i);
      if (m) {
        const mac = m[2]
          .split(':')
          .map((x) => x.padStart(2, '0'))
          .join(':')
          .toUpperCase();
        if (mac !== 'FF:FF:FF:FF:FF:FF' && mac !== '00:00:00:00:00:00') map.set(m[1], mac);
        continue;
      }
      // Linux `ip neigh`: 10.30.11.10 dev eth0 lladdr aa:bb:cc:dd:ee:ff REACHABLE
      m = line.match(/^(\d+\.\d+\.\d+\.\d+)\s+.*lladdr\s+([0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5})/i);
      if (m) {
        const mac = m[2].toUpperCase();
        if (mac !== 'FF:FF:FF:FF:FF:FF' && mac !== '00:00:00:00:00:00') map.set(m[1], mac);
      }
    }
  };

  const { stdout: arpOut } = await execAsync('arp -a', { timeout: 5000 }).catch(() => ({ stdout: '' }));
  parseLines(arpOut);
  if (os.platform() !== 'win32') {
    const { stdout: neighOut } = await execAsync('ip neigh show', { timeout: 5000 }).catch(() => ({ stdout: '' }));
    parseLines(neighOut);
  }
  return map;
}

async function resolveHostnameWithTimeout(ip: string, timeoutMs = 800): Promise<string | undefined> {
  try {
    const names = await Promise.race([
      dns.reverse(ip),
      new Promise<string[]>((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs)),
    ]);
    return names?.[0];
  } catch {
    return undefined;
  }
}

async function runWithConcurrency<T>(items: T[], limit: number, worker: (item: T) => Promise<void>) {
  let idx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const cur = items[idx++];
      await worker(cur);
    }
  });
  await Promise.all(runners);
}

@Injectable()
export class DiscoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assetsService: AssetsService,
    private readonly auditService: AuditService,
  ) {}

  async listNetworks() {
    return this.prisma.scanNetwork.findMany({
      include: {
        schedules: true,
        scans: { orderBy: { startedAt: 'desc' }, take: 3 },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  private validateCidr(raw: string): string {
    const cidr = (raw || '').trim();
    const m = cidr.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/);
    if (!m) {
      throw new BadRequestException(
        'Dải CIDR không hợp lệ. Vui lòng nhập theo định dạng IPv4/Prefix (VD: 10.30.11.0/24 hoặc 192.168.10.0/24).',
      );
    }
    const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    const prefix = Number(m[5]);
    if (octets.some((o) => o < 0 || o > 255) || prefix < 8 || prefix > 32) {
      throw new BadRequestException(
        'Dải CIDR không hợp lệ (mỗi octet từ 0–255, prefix từ /8 đến /32; phổ biến nhất là /24, VD: 10.30.11.0/24).',
      );
    }
    return `${octets.join('.')}/${prefix}`;
  }

  async createNetwork(body: { name: string; cidr: string; vlan?: string; description?: string }) {
    const name = (body.name || '').trim();
    if (!name || !body.cidr) throw new BadRequestException('Vui lòng nhập tên mạng và dải CIDR.');
    const cidr = this.validateCidr(body.cidr);
    const dup = await this.prisma.scanNetwork.findUnique({ where: { cidr } });
    if (dup) throw new ConflictException(`Dải mạng "${cidr}" đã tồn tại.`);
    return this.prisma.scanNetwork.create({
      data: {
        name,
        cidr,
        vlan: body.vlan?.trim() || null,
        description: body.description?.trim() || null,
      },
    });
  }

  async updateNetwork(id: string, body: { name?: string; cidr?: string; vlan?: string; description?: string }) {
    const existing = await this.prisma.scanNetwork.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Không tìm thấy dải mạng.');
    const name = body.name !== undefined ? body.name.trim() : existing.name;
    if (!name) throw new BadRequestException('Tên khu vực / mạng không được để trống.');
    const cidr = body.cidr !== undefined ? this.validateCidr(body.cidr) : existing.cidr;
    if (cidr !== existing.cidr) {
      const dup = await this.prisma.scanNetwork.findUnique({ where: { cidr } });
      if (dup) throw new ConflictException(`Dải mạng "${cidr}" đã tồn tại.`);
    }
    return this.prisma.scanNetwork.update({
      where: { id },
      data: {
        name,
        cidr,
        vlan: body.vlan !== undefined ? body.vlan?.trim() || null : existing.vlan,
        description: body.description !== undefined ? body.description?.trim() || null : existing.description,
      },
    });
  }

  async deleteNetwork(id: string) {
    const existing = await this.prisma.scanNetwork.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Không tìm thấy dải mạng.');
    await this.prisma.scanNetwork.delete({ where: { id } });
    return { deleted: true };
  }

  async listScans() {
    return this.prisma.deviceScan.findMany({
      select: {
        id: true,
        networkId: true,
        triggerType: true,
        triggeredBy: true,
        status: true,
        hostsScanned: true,
        hostsAlive: true,
        newDevicesFound: true,
        startedAt: true,
        completedAt: true,
        network: true,
      },
      orderBy: { startedAt: 'desc' },
      take: 50,
    });
  }

  async getDiscoveryConfig() {
    const lanSetting = await this.prisma.systemSetting.findUnique({
      where: { key: 'discovery.lan_scan_enabled' },
    });
    return { lanScanEnabled: lanSetting?.value === 'true' };
  }

  /**
   * SRS 6: Controlled LAN Discovery (reads local ARP table / checks matching subnet + optional safe probe).
   */
  async runNetworkScan(networkId: string, actor: AuthUser, mode: 'ARP_PROBE' | 'DEMO_SIMULATE' = 'ARP_PROBE') {
    const lanSetting = await this.prisma.systemSetting.findUnique({ where: { key: 'discovery.lan_scan_enabled' } });
    if (lanSetting?.value !== 'true') {
      throw new BadRequestException(
        'Tính năng quét dải IP mạng LAN đang tắt trong Cấu hình hệ thống. Vui lòng bật tại Danh mục & quản trị → Cấu hình hệ thống khi triển khai nội bộ.',
      );
    }

    const network = await this.prisma.scanNetwork.findUnique({ where: { id: networkId } });
    if (!network) throw new NotFoundException('Không tìm thấy dải mạng.');

    const { hosts: candidateIps, networkInt, maskInt } = expandCidrHosts(network.cidr, 1024);

    const scan = await this.prisma.deviceScan.create({
      data: {
        networkId: network.id,
        triggerType: 'MANUAL',
        triggeredBy: actor.fullName,
        status: 'RUNNING',
      },
    });

    const discoveredHosts: Array<{ ip: string; mac?: string; hostname?: string; vendor?: string; openPorts?: string }> = [];

    try {
      if (mode === 'ARP_PROBE') {
        // Active LAN sweep: concurrent ICMP ping + lightweight TCP port probe (Windows/Linux/Docker compatible)
        const COMMON_PORTS = [445, 135, 3389, 80, 443, 22, 9100];
        const aliveMap = new Map<string, number[]>();

        await runWithConcurrency(candidateIps, 48, async (ip) => {
          const [pingOk, portResults] = await Promise.all([
            pingHost(ip, 400),
            Promise.all(COMMON_PORTS.map(async (p) => ((await probeTcpPort(ip, p, 300)) ? p : null))),
          ]);
          const openPorts = portResults.filter((p): p is number => p !== null);
          if (pingOk || openPorts.length > 0) {
            aliveMap.set(ip, openPorts);
          }
        });

        // Read freshly populated OS ARP table (Windows `arp -a` & Linux `arp -a` / `ip neigh`)
        const arpMap = await readArpTable();

        // Also include any same-subnet host present in ARP cache (catches stealth-firewall hosts that answer ARP)
        for (const [ip] of arpMap.entries()) {
          if (isIpInCidr(ip, networkInt, maskInt) && !ip.endsWith('.255') && !ip.endsWith('.0') && !aliveMap.has(ip)) {
            aliveMap.set(ip, []);
          }
        }

        // Resolve reverse DNS hostnames concurrently for alive hosts
        const aliveIps = Array.from(aliveMap.keys()).sort((a, b) => ipToInt(a) - ipToInt(b));
        await runWithConcurrency(aliveIps, 24, async (ip) => {
          const mac = arpMap.get(ip);
          const openPorts = aliveMap.get(ip) || [];
          const hostname = await resolveHostnameWithTimeout(ip, 800);
          discoveredHosts.push({
            ip,
            mac,
            hostname,
            vendor: lookupOui(mac) || undefined,
            openPorts: openPorts.length > 0 ? openPorts.join(', ') : undefined,
          });
        });
        discoveredHosts.sort((a, b) => ipToInt(a.ip) - ipToInt(b.ip));
      } else if (mode === 'DEMO_SIMULATE') {
        const basePrefix = network.cidr.split('/')[0].split('.').slice(0, 3).join('.');
        const randOctet = Math.floor(120 + Math.random() * 80);
        discoveredHosts.push({
          ip: `${basePrefix}.${randOctet}`,
          mac: `00:1A:2B:${Math.floor(10 + Math.random() * 80)}:${Math.floor(10 + Math.random() * 80)}:${Math.floor(10 + Math.random() * 80)}`,
          hostname: `LAN-HOST-${randOctet}`,
          vendor: 'ASUSTek Computer Inc.',
          openPorts: '135, 445',
        });
      }

      let newDevicesFound = 0;
      for (const h of discoveredHosts) {
        // Correlate against registered Agents & DiscoveredDevices
        // Prioritize MAC address when available to avoid false matches on reused DHCP IPs
        const matchedAgent = h.mac
          ? await this.prisma.deviceAgent.findFirst({
              where: {
                status: { not: 'REVOKED' },
                OR: [
                  { primaryMac: h.mac },
                  { primaryMac: null, lastIpAddress: h.ip },
                ],
              },
            })
          : await this.prisma.deviceAgent.findFirst({
              where: { status: { not: 'REVOKED' }, lastIpAddress: h.ip },
            });
        if (matchedAgent?.assetId) continue; // Already official asset

        const existingDisc = h.mac
          ? await this.prisma.discoveredDevice.findFirst({
              where: {
                OR: [
                  { macAddress: h.mac },
                  { macAddress: null, ipAddress: h.ip },
                ],
              },
            })
          : await this.prisma.discoveredDevice.findFirst({
              where: { ipAddress: h.ip },
            });

        if (existingDisc) {
          await this.prisma.discoveredDevice.update({
            where: { id: existingDisc.id },
            data: {
              lastSeenAt: new Date(),
              ipAddress: h.ip,
              hostname: existingDisc.hostname || h.hostname,
              source: existingDisc.source === 'AGENT' ? 'BOTH' : existingDisc.source,
            },
          });
        } else {
          await this.prisma.discoveredDevice.create({
            data: {
              source: 'LAN_DISCOVERY',
              approvalStatus: 'PENDING',
              hostname: h.hostname || `HOST-${h.ip}`,
              ipAddress: h.ip,
              macAddress: h.mac || null,
              macVendor: h.vendor || null,
              openPorts: h.openPorts || null,
            },
          });
          newDevicesFound++;
        }
      }

      const completed = await this.prisma.deviceScan.update({
        where: { id: scan.id },
        data: {
          status: 'COMPLETED',
          hostsScanned: candidateIps.length,
          hostsAlive: discoveredHosts.length,
          newDevicesFound,
          summaryJson: JSON.stringify(discoveredHosts),
          completedAt: new Date(),
        },
        include: { network: true },
      });

      await this.auditService.log({
        userId: actor.id,
        actorName: actor.fullName,
        action: 'LAN_SCAN_EXECUTED',
        entityType: 'DeviceScan',
        entityId: completed.id,
        newValue: `${network.cidr} -> alive: ${discoveredHosts.length}, new: ${newDevicesFound}`,
      });

      return completed;
    } catch (err: any) {
      await this.prisma.deviceScan.update({
        where: { id: scan.id },
        data: { status: 'FAILED', summaryJson: String(err?.message || err), completedAt: new Date() },
      });
      throw err;
    }
  }

  async listDiscoveredDevices(query: { approvalStatus?: string; source?: string; search?: string }) {
    const where: any = {};
    if (query.approvalStatus) where.approvalStatus = query.approvalStatus;
    if (query.source) where.source = query.source;
    if (query.search) {
      where.OR = [
        { hostname: { contains: query.search } },
        { ipAddress: { contains: query.search } },
        { macAddress: { contains: query.search } },
        { serialNumber: { contains: query.search } },
      ];
    }

    return this.prisma.discoveredDevice.findMany({
      where,
      include: {
        agent: {
          select: {
            id: true,
            agentUid: true,
            status: true,
            agentVersion: true,
            hostname: true,
            lastIpAddress: true,
            lastHeartbeatAt: true,
            lastSnapshotAt: true,
            assetId: true,
          },
        },
        asset: { select: { id: true, assetCode: true, name: true } },
      },
      orderBy: { lastSeenAt: 'desc' },
    });
  }

  async getDiscoveredDevice(id: string) {
    const device = await this.prisma.discoveredDevice.findUnique({
      where: { id },
      include: {
        agent: {
          select: {
            id: true,
            agentUid: true,
            status: true,
            agentVersion: true,
            hostname: true,
            lastIpAddress: true,
            lastHeartbeatAt: true,
            lastSnapshotAt: true,
            assetId: true,
          },
        },
        asset: { select: { id: true, assetCode: true, name: true } },
      },
    });
    if (!device) throw new NotFoundException('Không tìm thấy thiết bị chờ duyệt.');
    return device;
  }

  /**
   * SRS 7 & 10.5: Transactional approval workflow from DiscoveredDevice -> Official Asset + Baseline v1.
   */
  async approveDevice(discoveredId: string, body: any, actor: AuthUser, ipAddress?: string) {
    const disc = await this.prisma.discoveredDevice.findUnique({
      where: { id: discoveredId },
      include: {
        agent: {
          include: {
            snapshots: {
              orderBy: { collectedAt: 'desc' },
              take: 1,
              include: {
                processors: true,
                memoryModules: true,
                disks: true,
                graphics: true,
                operatingSystem: true,
                software: true,
              },
            },
          },
        },
      },
    });
    if (!disc) throw new NotFoundException('Không tìm thấy thiết bị chờ duyệt.');
    if (disc.approvalStatus === 'APPROVED') {
      throw new BadRequestException('Thiết bị này đã được duyệt thành tài sản chính thức.');
    }

    const assetType = await this.prisma.assetType.findUnique({ where: { id: body.assetTypeId } });
    if (!assetType) throw new BadRequestException('Vui lòng chọn loại tài sản hợp lệ.');

    const result = await this.prisma.$transaction(async (tx) => {
      const codeMode = body.codeMode === 'MANUAL' ? 'MANUAL' : 'AUTO';
      const { assetCode } = await this.assetsService.resolveAssetCodeTx(tx, codeMode, body.assetCode, assetType.id);

      const latestSnap = disc.agent?.snapshots?.[0] || null;
      const canonical = latestSnap ? buildCanonicalSnapshot(latestSnap) : null;

      const asset = await tx.asset.create({
        data: {
          assetCode,
          codeMode,
          name: (body.name || '').trim() || (body.hostname || '').trim() || disc.hostname || assetCode,
          categoryId: body.categoryId || assetType.categoryId,
          assetTypeId: assetType.id,
          status: body.status || (body.usingDepartmentId ? 'IN_USE' : 'UNALLOCATED'),
          serialNumber: body.serialNumber || disc.serialNumber || null,
          qrCodeValue: `ITAM:${assetCode}`,
          manufacturer: body.manufacturer || disc.manufacturer || disc.macVendor || null,
          model: body.model || disc.model || null,
          hostname: (body.hostname || '').trim() || disc.hostname || null,
          managingDepartmentId: body.managingDepartmentId || null,
          usingDepartmentId: body.usingDepartmentId || null,
          assignedUserId: body.assignedUserId || null,
          assignedEmployeeId: body.assignedEmployeeId || null,
          assignedUserName: body.assignedUserName || null,
          locationId: body.locationId || null,
          locationDetail: body.locationDetail || null,
          handoverDate: body.handoverDate ? new Date(body.handoverDate) : new Date(),
          handoverBy: body.handoverBy || actor.fullName,
          receivedBy: body.receivedBy || body.assignedUserName || null,
          officialSpecsJson: canonical ? JSON.stringify(canonical) : null,
          notes: body.notes || null,
          approvedById: actor.id,
          approvedAt: new Date(),
          createdById: actor.id,
        },
      });

      if (body.purchase) {
        const p = body.purchase;
        await tx.assetPurchase.create({
          data: {
            assetId: asset.id,
            purchaseDate: p.purchaseDate ? new Date(p.purchaseDate) : null,
            inUseDate: p.inUseDate ? new Date(p.inUseDate) : new Date(),
            supplierId: p.supplierId || null,
            contractNumber: p.contractNumber || null,
            invoiceNumber: p.invoiceNumber || null,
            purchasePrice: p.purchasePrice ? Number(p.purchasePrice) : null,
            fundingSource: p.fundingSource || null,
            warrantyStartDate: p.warrantyStartDate ? new Date(p.warrantyStartDate) : null,
            warrantyEndDate: p.warrantyEndDate ? new Date(p.warrantyEndDate) : null,
            notes: p.notes || null,
          },
        });
      }

      // Link Agent & establish Baseline v1 if device has Agent
      if (disc.agentId) {
        await tx.deviceAgent.update({
          where: { id: disc.agentId },
          data: { assetId: asset.id, status: 'ONLINE' },
        });
        await tx.assetAgentLink.create({
          data: {
            assetId: asset.id,
            agentId: disc.agentId,
            reason: 'Liên kết khi duyệt thiết bị thành tài sản chính thức',
          },
        });
        if (latestSnap && canonical) {
          await tx.deviceBaseline.create({
            data: {
              assetId: asset.id,
              agentId: disc.agentId,
              snapshotId: latestSnap.id,
              version: 1,
              isActive: true,
              baselineJson: JSON.stringify(canonical),
              confirmedById: actor.id,
              notes: 'Baseline v1 xác nhận khi duyệt tài sản chính thức',
            },
          });
        }
      }

      if (body.assignedUserName || body.usingDepartmentId) {
        await tx.assetAssignment.create({
          data: {
            assetId: asset.id,
            assignmentCode: `BG-${new Date().getFullYear()}-${Date.now().toString().slice(-5)}`,
            departmentId: body.usingDepartmentId || null,
            assigneeName: body.assignedUserName || 'Phòng ban sử dụng',
            assigneeUserId: body.assignedUserId || null,
            handoverBy: body.handoverBy || actor.fullName,
            receivedBy: body.receivedBy || body.assignedUserName || 'Đại diện phòng ban',
            locationDetail: body.locationDetail || null,
          },
        });
      }

      await tx.discoveredDevice.update({
        where: { id: disc.id },
        data: {
          approvalStatus: 'APPROVED',
          assetId: asset.id,
          reviewedBy: actor.fullName,
          reviewedAt: new Date(),
        },
      });

      return asset;
    });

    await this.auditService.logAsset({
      assetId: result.id,
      action: 'APPROVED',
      newValue: `${result.assetCode} (${result.codeMode}) từ thiết bị ${disc.hostname || disc.ipAddress}`,
      reason: body.notes || 'Duyệt ghi nhận tài sản chính thức',
      actorId: actor.id,
      actorName: actor.fullName,
      ipAddress,
    });

    return result;
  }

  /**
   * Link a newly discovered device / re-enrolled Agent to an EXISTING official Asset
   * (e.g. after Windows reinstall or Agent reinstallation) without creating a duplicate Asset slot.
   */
  async linkToExistingAsset(
    discoveredId: string,
    body: {
      assetId: string;
      reason?: string;
      revokeOldAgents?: boolean;
      refreshBaseline?: boolean;
      syncHostname?: boolean;
    },
    actor: AuthUser,
    ipAddress?: string,
  ) {
    if (!body?.assetId) {
      throw new BadRequestException('Vui lòng chọn tài sản mục tiêu để liên kết.');
    }

    const disc = await this.prisma.discoveredDevice.findUnique({
      where: { id: discoveredId },
      include: {
        agent: {
          include: {
            snapshots: {
              orderBy: { collectedAt: 'desc' },
              take: 1,
              include: {
                processors: true,
                memoryModules: true,
                disks: true,
                graphics: true,
                operatingSystem: true,
                software: true,
              },
            },
          },
        },
      },
    });
    if (!disc) throw new NotFoundException('Không tìm thấy thiết bị chờ duyệt.');
    if (disc.approvalStatus === 'APPROVED') {
      throw new BadRequestException('Thiết bị này đã được duyệt hoặc liên kết trước đó.');
    }

    const targetAsset = await this.prisma.asset.findUnique({
      where: { id: body.assetId },
      include: {
        agents: true,
        baselines: { orderBy: { version: 'desc' }, take: 1 },
      },
    });
    if (!targetAsset) throw new NotFoundException('Không tìm thấy tài sản mục tiêu.');

    const cleanReason = (body.reason || '').trim() || 'Cài lại Windows / liên kết lại Windows Agent';
    const revokeOldAgents = body.revokeOldAgents !== false;
    const refreshBaseline = body.refreshBaseline !== false;
    const syncHostname = body.syncHostname !== false;

    const latestSnap = disc.agent?.snapshots?.[0] || null;
    const canonical = latestSnap ? buildCanonicalSnapshot(latestSnap) : null;

    const oldActiveAgents = targetAsset.agents.filter(
      (ag) => ag.status !== 'REVOKED' && ag.id !== disc.agentId,
    );

    const outcome = await this.prisma.$transaction(async (tx) => {
      let revokedOldCount = 0;
      let newBaselineVersion: number | null = null;

      if (disc.agentId) {
        if (revokeOldAgents && oldActiveAgents.length > 0) {
          const oldIds = oldActiveAgents.map((a) => a.id);
          await tx.deviceAgent.updateMany({
            where: { id: { in: oldIds } },
            data: {
              status: 'REVOKED',
              revokedAt: new Date(),
              revokeReason: `Thay thế bởi Agent ${disc.agent?.agentUid || disc.agentId} (${cleanReason})`,
            },
          });
          revokedOldCount = oldIds.length;
        }

        // Close previous active link records for this asset
        await tx.assetAgentLink.updateMany({
          where: { assetId: targetAsset.id, isActive: true },
          data: { isActive: false, unlinkedAt: new Date() },
        });

        // Attach new agent to existing asset & clear CONFLICT status
        await tx.deviceAgent.update({
          where: { id: disc.agentId },
          data: {
            assetId: targetAsset.id,
            status: 'ONLINE',
          },
        });

        await tx.assetAgentLink.create({
          data: {
            assetId: targetAsset.id,
            agentId: disc.agentId,
            reason: cleanReason,
            isActive: true,
          },
        });

        if (refreshBaseline && latestSnap && canonical) {
          await tx.deviceBaseline.updateMany({
            where: { assetId: targetAsset.id, isActive: true },
            data: { isActive: false },
          });
          const nextVer = (targetAsset.baselines?.[0]?.version || 0) + 1;
          await tx.deviceBaseline.create({
            data: {
              assetId: targetAsset.id,
              agentId: disc.agentId,
              snapshotId: latestSnap.id,
              version: nextVer,
              isActive: true,
              baselineJson: JSON.stringify(canonical),
              confirmedById: actor.id,
              notes: `Baseline v${nextVer}: ${cleanReason}`,
            },
          });
          newBaselineVersion = nextVer;
        }
      }

      const assetUpdateData: any = {};
      const newHostname = (disc.hostname || '').trim();
      if (syncHostname && newHostname) {
        assetUpdateData.hostname = newHostname;
        if (!targetAsset.name || targetAsset.name === targetAsset.hostname) {
          assetUpdateData.name = newHostname;
        }
      }
      if (refreshBaseline && canonical) {
        assetUpdateData.officialSpecsJson = JSON.stringify(canonical);
      }

      const updatedAsset =
        Object.keys(assetUpdateData).length > 0
          ? await tx.asset.update({
              where: { id: targetAsset.id },
              data: assetUpdateData,
            })
          : targetAsset;

      await tx.discoveredDevice.update({
        where: { id: disc.id },
        data: {
          approvalStatus: 'APPROVED',
          assetId: targetAsset.id,
          conflictReason: null,
          reviewedBy: actor.fullName,
          reviewedAt: new Date(),
        },
      });

      return {
        asset: updatedAsset,
        linkedAgentId: disc.agentId || null,
        linkedAgentUid: disc.agent?.agentUid || null,
        revokedOldCount,
        newBaselineVersion,
      };
    });

    await this.auditService.logAsset({
      assetId: targetAsset.id,
      action: 'AGENT_RELINKED',
      oldValue: oldActiveAgents.map((a) => a.agentUid).join(', ') || 'Không có Agent cũ',
      newValue: `${disc.agent?.agentUid || disc.hostname || disc.ipAddress}${
        outcome.newBaselineVersion ? ` (Baseline v${outcome.newBaselineVersion})` : ''
      }`,
      reason: cleanReason,
      actorId: actor.id,
      actorName: actor.fullName,
      ipAddress,
    });

    return outcome;
  }

  async ignoreDevice(discoveredId: string, reason: string, actor: AuthUser) {
    const disc = await this.prisma.discoveredDevice.findUnique({ where: { id: discoveredId } });
    if (!disc) throw new NotFoundException('Không tìm thấy thiết bị.');
    const updated = await this.prisma.discoveredDevice.update({
      where: { id: discoveredId },
      data: {
        approvalStatus: 'IGNORED',
        ignoreReason: reason || 'Bỏ qua theo xác minh của IT',
        reviewedBy: actor.fullName,
        reviewedAt: new Date(),
      },
    });
    await this.auditService.log({
      userId: actor.id,
      actorName: actor.fullName,
      action: 'DISCOVERED_DEVICE_IGNORED',
      entityType: 'DiscoveredDevice',
      entityId: discoveredId,
      newValue: disc.hostname || disc.ipAddress,
      reason,
    });
    return updated;
  }

  async bulkIgnoreDevices(
    ids: string[] | undefined,
    ignoreAll: boolean,
    reason: string,
    actor: AuthUser,
  ) {
    const cleanReason = (reason || '').trim() || 'Bỏ qua hàng loạt theo xác minh của IT';
    const where: any = {
      approvalStatus: { in: ['PENDING', 'VERIFY_CONFLICT'] },
    };
    if (!ignoreAll) {
      const validIds = Array.isArray(ids) ? ids.filter(Boolean) : [];
      if (validIds.length === 0) {
        throw new BadRequestException('Vui lòng chọn ít nhất một thiết bị để bỏ qua.');
      }
      where.id = { in: validIds };
    }

    const result = await this.prisma.discoveredDevice.updateMany({
      where,
      data: {
        approvalStatus: 'IGNORED',
        ignoreReason: cleanReason,
        reviewedBy: actor.fullName,
        reviewedAt: new Date(),
      },
    });

    if (result.count > 0) {
      await this.auditService.log({
        userId: actor.id,
        actorName: actor.fullName,
        action: 'DISCOVERED_DEVICE_BULK_IGNORED',
        entityType: 'DiscoveredDevice',
        newValue: `${result.count} thiết bị (${ignoreAll ? 'Bỏ qua tất cả' : 'Bỏ qua theo lựa chọn'})`,
        reason: cleanReason,
      });
    }

    return { ignoredCount: result.count };
  }

  async restoreDevice(discoveredId: string, actor: AuthUser) {
    return this.prisma.discoveredDevice.update({
      where: { id: discoveredId },
      data: {
        approvalStatus: 'PENDING',
        ignoreReason: null,
        reviewedBy: actor.fullName,
        reviewedAt: new Date(),
      },
    });
  }
}
