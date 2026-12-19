import { Module, Injectable, Controller, Get, UseGuards } from '@nestjs/common';
import * as crypto from 'crypto';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { JwtAuthGuard, PermissionsGuard, RequirePermissions, CurrentUser, AuthUser, buildAssetScopeWhere } from '../auth/guards';

@Injectable()
export class DashboardService {
  private softwareStatsCache: {
    expiresAt: number;
    totalUniqueSoftware: number;
    softwareByPublisher: Array<{ name: string; value: number }>;
  } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  private async getSoftwareStatsCached(): Promise<{
    totalUniqueSoftware: number;
    softwareByPublisher: Array<{ name: string; value: number }>;
  }> {
    const nowMs = Date.now();
    if (this.softwareStatsCache && this.softwareStatsCache.expiresAt > nowMs) {
      return {
        totalUniqueSoftware: this.softwareStatsCache.totalUniqueSoftware,
        softwareByPublisher: this.softwareStatsCache.softwareByPublisher,
      };
    }

    const [bucketRows, uniqueRows] = await Promise.all([
      this.prisma.$queryRaw<Array<{ bucket: string; cnt: bigint | number }>>`
        WITH latest_snaps AS (
          SELECT id FROM (
            SELECT s.id, ROW_NUMBER() OVER (PARTITION BY s.agentId ORDER BY s.collectedAt DESC) AS rn
            FROM DeviceSnapshot s
            INNER JOIN DeviceAgent a ON a.id = s.agentId
            WHERE a.status <> 'REVOKED'
          ) t WHERE rn = 1
        )
        SELECT
          CASE
            WHEN LOWER(COALESCE(sw.publisher, '')) LIKE '%microsoft%' THEN 'Microsoft'
            WHEN LOWER(COALESCE(sw.publisher, '')) LIKE '%adobe%' THEN 'Adobe'
            WHEN LOWER(COALESCE(sw.publisher, '')) LIKE '%google%' THEN 'Google'
            WHEN LOWER(COALESCE(sw.publisher, '')) LIKE '%autodesk%' THEN 'Autodesk'
            ELSE 'Khác'
          END AS bucket,
          COUNT(*) AS cnt
        FROM DeviceSoftware sw
        INNER JOIN latest_snaps ls ON ls.id = sw.snapshotId
        GROUP BY bucket
      `,
      this.prisma.$queryRaw<Array<{ uniqueCount: bigint | number }>>`
        WITH latest_snaps AS (
          SELECT id FROM (
            SELECT s.id, ROW_NUMBER() OVER (PARTITION BY s.agentId ORDER BY s.collectedAt DESC) AS rn
            FROM DeviceSnapshot s
            INNER JOIN DeviceAgent a ON a.id = s.agentId
            WHERE a.status <> 'REVOKED'
          ) t WHERE rn = 1
        )
        SELECT COUNT(DISTINCT LOWER(sw.displayName)) AS uniqueCount
        FROM DeviceSoftware sw
        INNER JOIN latest_snaps ls ON ls.id = sw.snapshotId
      `,
    ]);

    const softwareByPublisher = bucketRows
      .map((r) => ({ name: String(r.bucket), value: Number(r.cnt || 0) }))
      .filter((r) => r.value > 0)
      .sort((a, b) => (a.name === 'Khác' ? 1 : b.name === 'Khác' ? -1 : b.value - a.value));
    const totalUniqueSoftware = Number(uniqueRows?.[0]?.uniqueCount || 0);

    this.softwareStatsCache = {
      expiresAt: nowMs + 60_000,
      totalUniqueSoftware,
      softwareByPublisher,
    };

    return { totalUniqueSoftware, softwareByPublisher };
  }

  async getOverview(user: AuthUser) {
    const scopeWhere = buildAssetScopeWhere(user);
    const offlineSetting = await this.prisma.systemSetting.findUnique({ where: { key: 'agent.offline_threshold_min' } });
    const offlineCutoff = new Date(Date.now() - (Number(offlineSetting?.value) || 15) * 60_000);

    const [assets, licenses, contracts, pendingApproval, pendingConfigChanges, pendingChangesList, totalAgents, agentsOnline, softwareStats, alerts, recentChanges, enrollmentTokens] =
      await Promise.all([
        this.prisma.asset.findMany({
          where: scopeWhere,
          select: {
            id: true,
            status: true,
            createdAt: true,
            assetType: { select: { id: true, code: true, name: true } },
            usingDepartment: { select: { id: true, code: true, name: true } },
            purchase: { select: { purchasePrice: true, warrantyEndDate: true, purchaseDate: true } },
          },
        }),
        this.prisma.softwareLicense.findMany({
          where: { status: { not: 'CANCELLED' } },
          include: {
            allocations: { where: { status: 'ACTIVE' }, select: { seatCount: true } },
          },
          orderBy: { expirationDate: 'asc' },
        }),
        this.prisma.contract.findMany({
          where: { status: { notIn: ['TERMINATED', 'DRAFT'] }, endDate: { not: null } },
          orderBy: { endDate: 'asc' },
        }),
        this.prisma.discoveredDevice.count({
          where: { approvalStatus: { in: ['PENDING', 'VERIFY_CONFLICT'] } },
        }),
        this.prisma.deviceChange.count({
          where: { status: 'PENDING' },
        }),
        this.prisma.deviceChange.findMany({
          where: { status: 'PENDING' },
          include: {
            asset: { select: { id: true, assetCode: true, name: true, hostname: true } },
            agent: { select: { agentUid: true, hostname: true } },
          },
          orderBy: { detectedAt: 'desc' },
          take: 15,
        }),
        this.prisma.deviceAgent.count({
          where: { status: { not: 'REVOKED' } },
        }),
        this.prisma.deviceAgent.count({
          where: {
            status: { notIn: ['REVOKED', 'OFFLINE'] },
            lastHeartbeatAt: { gte: offlineCutoff },
          },
        }),
        this.getSoftwareStatsCached(),
        this.prisma.alertEvent.findMany({
          orderBy: { detectedAt: 'desc' },
          take: 100,
          include: { asset: { select: { id: true, assetCode: true, name: true } } },
        }),
        this.prisma.deviceChange.findMany({
          include: {
            asset: { select: { id: true, assetCode: true, name: true, hostname: true } },
            agent: { select: { agentUid: true, hostname: true } },
          },
          orderBy: { detectedAt: 'desc' },
          take: 8,
        }),
        this.prisma.enrollmentToken.findMany({
          orderBy: [{ expiresAt: 'desc' }, { createdAt: 'desc' }],
        }),
      ]);

    const now = new Date();
    const soonDate = new Date(now.getTime() + 60 * 86400_000);

    // 1. Asset KPIs
    const totalAssets = assets.length;
    const inUse = assets.filter((a) => a.status === 'IN_USE').length;
    const unallocated = assets.filter((a) => a.status === 'UNALLOCATED').length;
    const maintenance = assets.filter((a) => a.status === 'MAINTENANCE').length;

    let warrantyExpiring = 0;
    let warrantyExpired = 0;
    let totalValue = 0;
    for (const a of assets) {
      if (a.purchase?.purchasePrice) totalValue += a.purchase.purchasePrice;
      const wEnd = a.purchase?.warrantyEndDate;
      if (wEnd) {
        if (wEnd < now) warrantyExpired++;
        else if (wEnd <= soonDate) warrantyExpiring++;
      }
    }

    const agentsOffline = Math.max(0, totalAgents - agentsOnline);

    // Chỉ đếm các thay đổi cấu hình chờ xác minh (không tính sự kiện đăng ký Agent mới / Discovery)
    const unresolvedConfigAlerts = pendingConfigChanges;

    // 2. Software License KPIs & Expiry Analytics
    let totalLicenses = 0;
    let activeLicenses = 0;
    let expiringLicenses = 0;
    let expiredLicenses = 0;
    let totalLicenseValue = 0;

    // Next 5 months buckets for "License sắp hết hạn theo tháng"
    const expMonthBuckets: Array<{ key: string; month: string; count: number }> = [];
    const expMonthIdx = new Map<string, number>();
    for (let i = 0; i < 5; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
      const yyyy = d.getFullYear();
      const mmNum = d.getMonth() + 1;
      const mm = String(mmNum).padStart(2, '0');
      const key = `${yyyy}-${mm}`;
      expMonthIdx.set(key, expMonthBuckets.length);
      expMonthBuckets.push({
        key,
        month: i === 0 ? `Th${mm}` : `T${mm}`,
        count: 0,
      });
    }

    const expiringLicenseList: Array<{
      id: string;
      licenseCode: string;
      name: string;
      totalSeats: number;
      usedSeats: number;
      expirationDate: Date | null;
      daysRemaining: number | null;
      effectiveStatus: string;
      contractNumber: string | null;
    }> = [];

    const licenseAlerts: Array<{
      id: string;
      scope: 'LICENSE';
      severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'INFO';
      title: string;
      message: string;
      detectedAt: string;
      link: string;
      badgeLabel: string;
    }> = [];

    for (const lic of licenses) {
      const seats = Math.max(1, lic.totalSeats || 1);
      const usedSeats = lic.allocations.reduce((s, a) => s + (a.seatCount || 1), 0);
      totalLicenses += seats;
      totalLicenseValue += lic.purchasePrice || 0;

      let effectiveStatus = lic.status || 'ACTIVE';
      let daysRemaining: number | null = null;
      if (effectiveStatus !== 'REVOKED' && lic.expirationDate) {
        daysRemaining = Math.ceil((new Date(lic.expirationDate).getTime() - now.getTime()) / 86_400_000);
        if (daysRemaining < 0) effectiveStatus = 'EXPIRED';
        else if (daysRemaining <= 30) effectiveStatus = 'EXPIRING_SOON';
        else effectiveStatus = 'ACTIVE';
      }

      if (effectiveStatus === 'ACTIVE') activeLicenses += seats;
      else if (effectiveStatus === 'EXPIRING_SOON') expiringLicenses += seats;
      else if (effectiveStatus === 'EXPIRED') expiredLicenses += seats;

      if (lic.expirationDate) {
        const expDt = new Date(lic.expirationDate);
        const key = `${expDt.getFullYear()}-${String(expDt.getMonth() + 1).padStart(2, '0')}`;
        const bIdx = expMonthIdx.get(key);
        if (bIdx !== undefined) {
          expMonthBuckets[bIdx].count += seats;
        }

        if (daysRemaining !== null && daysRemaining <= 90) {
          expiringLicenseList.push({
            id: lic.id,
            licenseCode: lic.licenseCode,
            name: lic.name,
            totalSeats: seats,
            usedSeats,
            expirationDate: lic.expirationDate,
            daysRemaining,
            effectiveStatus,
            contractNumber: lic.contractNumber,
          });
        }

        if (effectiveStatus === 'EXPIRED' || effectiveStatus === 'EXPIRING_SOON') {
          const isUrgent = effectiveStatus === 'EXPIRED' || (daysRemaining !== null && daysRemaining <= 7);
          licenseAlerts.push({
            id: `lic-${lic.id}`,
            scope: 'LICENSE',
            severity: isUrgent ? 'CRITICAL' : 'HIGH',
            title:
              effectiveStatus === 'EXPIRED'
                ? `License ${lic.name} đã hết hạn (${Math.abs(daysRemaining || 0)} ngày)`
                : `License ${lic.name} sắp hết hạn (còn ${daysRemaining} ngày)`,
            message: `Mã: ${lic.licenseCode} • ${seats} suất${lic.contractNumber ? ` • HĐ: ${lic.contractNumber}` : ''}`,
            detectedAt: (lic.updatedAt || lic.createdAt).toISOString(),
            link: `/software/licenses/${lic.id}`,
            badgeLabel: isUrgent ? 'Ưu tiên' : 'Cảnh báo',
          });
        }
      }
    }

    // 3. Installed Software by Publisher (aggregated in MySQL & cached 60s)
    const { totalUniqueSoftware, softwareByPublisher } = softwareStats;

    // 4. Asset Charts
    const byTypeMap = new Map<string, number>();
    const byDeptMap = new Map<string, number>();
    const byStatusMap = new Map<string, number>();
    const byYearMap = new Map<string, { year: string; count: number; value: number }>();

    const statusLabels: Record<string, string> = {
      IN_USE: 'Đang sử dụng',
      UNALLOCATED: 'Chưa phân bổ',
      MAINTENANCE: 'Đang sửa chữa',
      BROKEN: 'Hư hỏng',
      DISPOSED: 'Đã thanh lý',
      LOST: 'Thất lạc',
    };

    for (const a of assets) {
      const tName = a.assetType?.name || 'Thiết bị khác';
      byTypeMap.set(tName, (byTypeMap.get(tName) || 0) + 1);

      const dName = a.usingDepartment?.name || 'Kho IT';
      byDeptMap.set(dName, (byDeptMap.get(dName) || 0) + 1);

      const sName = statusLabels[a.status] || a.status;
      byStatusMap.set(sName, (byStatusMap.get(sName) || 0) + 1);

      const y = a.purchase?.purchaseDate
        ? String(new Date(a.purchase.purchaseDate).getFullYear())
        : String(new Date(a.createdAt).getFullYear());
      const prev = byYearMap.get(y) || { year: y, count: 0, value: 0 };
      prev.count += 1;
      prev.value += a.purchase?.purchasePrice || 0;
      byYearMap.set(y, prev);
    }

    const sortedTypes = Array.from(byTypeMap.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
    const byType =
      sortedTypes.length > 4
        ? [
            ...sortedTypes.slice(0, 3),
            { name: 'Thiết bị khác', value: sortedTypes.slice(3).reduce((s, x) => s + x.value, 0) },
          ]
        : sortedTypes;

    const sortedDepts = Array.from(byDeptMap.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
    const byDepartment =
      sortedDepts.length > 5
        ? [
            ...sortedDepts.slice(0, 4),
            { name: 'Khác', value: sortedDepts.slice(4).reduce((s, x) => s + x.value, 0) },
          ]
        : sortedDepts;

    const sevCounts = { INFO: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 };
    const openAssetAlerts: Array<{
      id: string;
      scope: 'ASSET';
      severity: string;
      title: string;
      message: string;
      detectedAt: string;
      link: string;
      badgeLabel: string;
    }> = [];

    for (const al of alerts) {
      if (al.status === 'CLOSED' || al.status === 'IGNORED') continue;
      if (al.severity in sevCounts) sevCounts[al.severity as keyof typeof sevCounts]++;
      // Không đưa thông báo đăng ký Agent mới (DISCOVERY) hoặc bản ghi trùng DeviceChange vào chuông thông báo / Alert Center
      if (
        al.category === 'DISCOVERY' ||
        al.ruleCode === 'DEVICE_NEW_DISCOVERED' ||
        al.source === 'AGENT_ENROLLMENT' ||
        al.deviceChangeId
      ) {
        continue;
      }
      openAssetAlerts.push({
        id: al.id,
        scope: 'ASSET',
        severity: al.severity,
        title: al.title,
        message: al.message,
        detectedAt: al.detectedAt.toISOString(),
        link: `/alerts?tab=alerts&alertId=${al.id}`,
        badgeLabel:
          al.severity === 'CRITICAL'
            ? 'Ưu tiên'
            : al.severity === 'HIGH' || al.severity === 'MEDIUM'
              ? 'Cảnh báo'
              : 'Thông tin',
      });
    }

    // 6-month movement trend (real DB data)
    const monthBuckets: Array<{ key: string; month: string; added: number; transfers: number; repairs: number }> = [];
    const monthIndex = new Map<string, number>();
    const startOf6Months = new Date(now.getFullYear(), now.getMonth() - 5, 1);
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const key = `${yyyy}-${mm}`;
      monthIndex.set(key, monthBuckets.length);
      monthBuckets.push({ key, month: `${mm}/${yyyy}`, added: 0, transfers: 0, repairs: 0 });
    }
    const toMonthKey = (dt: Date) =>
      `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;

    for (const a of assets) {
      const idx = monthIndex.get(toMonthKey(new Date(a.createdAt)));
      if (idx !== undefined) monthBuckets[idx].added += 1;
    }

    const [recentTransfers, recentMaintenances] = await Promise.all([
      this.prisma.assetTransfer.findMany({
        where: { transferDate: { gte: startOf6Months } },
        select: { transferDate: true },
      }),
      this.prisma.assetMaintenance.findMany({
        where: { receivedDate: { gte: startOf6Months } },
        select: { receivedDate: true },
      }),
    ]);

    for (const tr of recentTransfers) {
      const idx = monthIndex.get(toMonthKey(new Date(tr.transferDate)));
      if (idx !== undefined) monthBuckets[idx].transfers += 1;
    }
    for (const m of recentMaintenances) {
      const idx = monthIndex.get(toMonthKey(new Date(m.receivedDate)));
      if (idx !== undefined) monthBuckets[idx].repairs += 1;
    }

    const movement = monthBuckets.map(({ month, added, transfers, repairs }) => ({
      month,
      added,
      transfers,
      repairs,
    }));

    const contractAlerts: Array<{
      id: string;
      scope: 'CONTRACT';
      severity: 'CRITICAL' | 'HIGH';
      title: string;
      message: string;
      detectedAt: string;
      link: string;
      badgeLabel: string;
    }> = [];

    for (const c of contracts) {
      if (!c.endDate) continue;
      const diffDays = Math.ceil((new Date(c.endDate).getTime() - now.getTime()) / 86_400_000);
      const remindDays = Math.max(1, c.remindDaysBefore ?? 30);
      if (diffDays <= remindDays) {
        const isExpired = diffDays < 0;
        const isUrgent = isExpired || diffDays <= 7;
        contractAlerts.push({
          id: `contract-${c.id}`,
          scope: 'CONTRACT',
          severity: isUrgent ? 'CRITICAL' : 'HIGH',
          title: isExpired
            ? `Hợp đồng ${c.contractCode} đã hết hạn (${Math.abs(diffDays)} ngày)`
            : `Nhắc hẹn hợp đồng ${c.contractCode} sắp hết hạn (còn ${diffDays} ngày)`,
          message: `${c.title}${c.supplierName ? ` • NCC: ${c.supplierName}` : ''}`,
          detectedAt: (c.updatedAt || c.createdAt).toISOString(),
          link: `/contracts/${c.id}`,
          badgeLabel: isUrgent ? 'Ưu tiên' : 'Nhắc hẹn',
        });
      }
    }

    const configChangeAlerts = pendingChangesList.map((ch) => ({
      id: `change-${ch.id}`,
      scope: 'CHANGE' as const,
      severity: ch.severity || 'HIGH',
      title: `Thay đổi ${ch.component} trên ${ch.asset?.assetCode || ch.agent?.hostname || 'thiết bị'}`,
      message: `${ch.previousValue || '—'} → ${ch.newValue || '—'}`,
      detectedAt: ch.detectedAt.toISOString(),
      link: `/alerts?tab=changes&changeId=${ch.id}`,
      badgeLabel: 'Chờ xác minh',
    }));

    const agentAlerts: Array<{
      id: string;
      scope: 'AGENT';
      severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
      title: string;
      message: string;
      detectedAt: string;
      link: string;
      badgeLabel: string;
    }> = [];

    const demoTokenHash = crypto.createHash('sha256').update('ENROLL-ITAM-2026-INTERNAL').digest('hex');
    const activeAgentTokens = enrollmentTokens.filter(
      (t) =>
        !t.isRevoked &&
        t.expiresAt > now &&
        (!t.maxUses || t.usedCount < t.maxUses) &&
        Boolean(t.tokenValue || t.tokenHash === demoTokenHash || t.tokenPreview === 'ENROLL-ITAM-...INTERNAL'),
    );
    if (activeAgentTokens.length === 0) {
      const nonRevokedTokens = enrollmentTokens.filter((t) => !t.isRevoked);
      const expiredToken = nonRevokedTokens.find((t) => t.expiresAt <= now);
      const exhaustedToken = nonRevokedTokens.find((t) => t.maxUses && t.usedCount >= t.maxUses);
      if (expiredToken) {
        agentAlerts.push({
          id: `agent-token-expired-${expiredToken.id}-${expiredToken.expiresAt.getTime()}`,
          scope: 'AGENT',
          severity: 'CRITICAL',
          title: `Gói tải Agent đã hết hạn (${expiredToken.name})`,
          message: `Enrollment Token hết hiệu lực ngày ${expiredToken.expiresAt.toLocaleDateString('vi-VN')} — không thể tải nhanh hoặc cài mới Agent.`,
          detectedAt: expiredToken.expiresAt.toISOString(),
          link: '/admin/agent-management',
          badgeLabel: 'Hết hạn',
        });
      } else if (exhaustedToken) {
        agentAlerts.push({
          id: `agent-token-exhausted-${exhaustedToken.id}-${exhaustedToken.usedCount}`,
          scope: 'AGENT',
          severity: 'HIGH',
          title: `Token cài đặt Agent đã hết lượt (${exhaustedToken.name})`,
          message: `Đã dùng ${exhaustedToken.usedCount}/${exhaustedToken.maxUses} lượt đăng ký — cần tạo Token mới để tải nhanh Agent.`,
          detectedAt: now.toISOString(),
          link: '/admin/agent-management',
          badgeLabel: 'Hết lượt',
        });
      } else {
        agentAlerts.push({
          id: 'agent-token-missing',
          scope: 'AGENT',
          severity: 'HIGH',
          title: 'Chưa có Token hiệu lực để tải Agent',
          message: 'Tất cả Enrollment Token đã thu hồi hoặc chưa khởi tạo — vui lòng cấp Token mới.',
          detectedAt: now.toISOString(),
          link: '/admin/agent-management',
          badgeLabel: 'Cần cấp mới',
        });
      }
    } else {
      const primaryToken = activeAgentTokens[0];
      const daysLeft = Math.ceil((primaryToken.expiresAt.getTime() - now.getTime()) / 86_400_000);
      if (daysLeft <= 7) {
        agentAlerts.push({
          id: `agent-token-expiring-${primaryToken.id}-${daysLeft}`,
          scope: 'AGENT',
          severity: daysLeft <= 2 ? 'HIGH' : 'MEDIUM',
          title: `Token tải Agent sắp hết hạn (còn ${daysLeft} ngày)`,
          message: `Đợt "${primaryToken.name}" hết hạn ngày ${primaryToken.expiresAt.toLocaleDateString('vi-VN')}. Hãy chuẩn bị cấp Token mới.`,
          detectedAt: now.toISOString(),
          link: '/admin/agent-management',
          badgeLabel: 'Sắp hết hạn',
        });
      }
    }

    return {
      kpis: {
        totalAssets,
        inUse,
        unallocated,
        pendingApproval,
        pendingConfigChanges,
        maintenance,
        warrantyExpiring,
        warrantyExpired,
        agentsOnline,
        agentsOffline,
        unresolvedConfigAlerts,
        totalValue,
        totalLicenses,
        activeLicenses,
        expiringLicenses,
        expiredLicenses,
        totalLicenseValue,
        licenseRecordsCount: licenses.length,
        totalUniqueSoftware,
      },
      charts: {
        byType,
        byDepartment,
        byStatus: Array.from(byStatusMap.entries()).map(([name, value]) => ({ name, value })),
        byYear: Array.from(byYearMap.values()).sort((a, b) => a.year.localeCompare(b.year)),
        movement,
        softwareByPublisher,
        licenseByStatus: [
          { name: 'Đang hoạt động', key: 'ACTIVE', value: activeLicenses },
          { name: 'Sắp hết hạn', key: 'EXPIRING_SOON', value: expiringLicenses },
          { name: 'Đã hết hạn', key: 'EXPIRED', value: expiredLicenses },
        ].filter((x) => x.value > 0),
        licenseExpiringByMonth: expMonthBuckets.map(({ month, count }) => ({ month, count })),
        alertsBySeverity: [
          { name: 'Thông tin', key: 'INFO', value: sevCounts.INFO },
          { name: 'Trung bình', key: 'MEDIUM', value: sevCounts.MEDIUM },
          { name: 'Cao', key: 'HIGH', value: sevCounts.HIGH },
          { name: 'Nghiêm trọng', key: 'CRITICAL', value: sevCounts.CRITICAL },
        ],
      },
      alertCenter: [...agentAlerts, ...configChangeAlerts, ...contractAlerts, ...licenseAlerts, ...openAssetAlerts].slice(0, 30),
      expiringLicenseList: expiringLicenseList.slice(0, 8),
      recentAlerts: alerts.slice(0, 8),
      recentChanges,
    };
  }

  /**
   * Lightweight endpoint for sidebar badge & notification polling (no full asset/snapshot/software scans).
   */
  async getBadges(user: AuthUser) {
    const scopeWhere = buildAssetScopeWhere(user);
    const now = new Date();
    const soon90Days = new Date(now.getTime() + 90 * 86_400_000);

    const [
      totalAssets,
      pendingApproval,
      pendingConfigChanges,
      offlineSetting,
      pendingChangesList,
      alerts,
      contracts,
      licenses,
      enrollmentTokens,
    ] = await Promise.all([
      this.prisma.asset.count({ where: scopeWhere }),
      this.prisma.discoveredDevice.count({
        where: { approvalStatus: { in: ['PENDING', 'VERIFY_CONFLICT'] } },
      }),
      this.prisma.deviceChange.count({ where: { status: 'PENDING' } }),
      this.prisma.systemSetting.findUnique({ where: { key: 'agent.offline_threshold_min' } }),
      this.prisma.deviceChange.findMany({
        where: { status: 'PENDING' },
        select: {
          id: true,
          component: true,
          severity: true,
          previousValue: true,
          newValue: true,
          detectedAt: true,
          asset: { select: { id: true, assetCode: true, name: true, hostname: true } },
          agent: { select: { agentUid: true, hostname: true } },
        },
        orderBy: { detectedAt: 'desc' },
        take: 15,
      }),
      this.prisma.alertEvent.findMany({
        where: {
          status: { in: ['NEW', 'ACKNOWLEDGED', 'IN_PROGRESS'] },
          category: { not: 'DISCOVERY' },
          deviceChangeId: null,
        },
        select: {
          id: true,
          ruleCode: true,
          category: true,
          severity: true,
          title: true,
          message: true,
          source: true,
          detectedAt: true,
        },
        orderBy: { detectedAt: 'desc' },
        take: 30,
      }),
      this.prisma.contract.findMany({
        where: {
          status: { notIn: ['TERMINATED', 'DRAFT'] },
          endDate: { not: null, lte: soon90Days },
        },
        select: {
          id: true,
          contractCode: true,
          title: true,
          supplierName: true,
          endDate: true,
          remindDaysBefore: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: { endDate: 'asc' },
        take: 30,
      }),
      this.prisma.softwareLicense.findMany({
        where: {
          status: { notIn: ['CANCELLED', 'REVOKED'] },
          expirationDate: { not: null, lte: new Date(now.getTime() + 30 * 86_400_000) },
        },
        select: {
          id: true,
          licenseCode: true,
          name: true,
          totalSeats: true,
          contractNumber: true,
          expirationDate: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: { expirationDate: 'asc' },
        take: 30,
      }),
      this.prisma.enrollmentToken.findMany({
        select: {
          id: true,
          name: true,
          tokenHash: true,
          tokenPreview: true,
          tokenValue: true,
          maxUses: true,
          usedCount: true,
          expiresAt: true,
          isRevoked: true,
        },
        orderBy: [{ expiresAt: 'desc' }, { createdAt: 'desc' }],
      }),
    ]);

    const offlineCutoff = new Date(Date.now() - (Number(offlineSetting?.value) || 15) * 60_000);
    const agentsOnline = await this.prisma.deviceAgent.count({
      where: {
        status: { notIn: ['REVOKED', 'OFFLINE'] },
        lastHeartbeatAt: { gte: offlineCutoff },
      },
    });

    const licenseAlerts = licenses.map((lic) => {
      const seats = Math.max(1, lic.totalSeats || 1);
      const daysRemaining = lic.expirationDate
        ? Math.ceil((new Date(lic.expirationDate).getTime() - now.getTime()) / 86_400_000)
        : 0;
      const isExpired = daysRemaining < 0;
      const isUrgent = isExpired || daysRemaining <= 7;
      return {
        id: `lic-${lic.id}`,
        scope: 'LICENSE' as const,
        severity: (isUrgent ? 'CRITICAL' : 'HIGH') as 'CRITICAL' | 'HIGH',
        title: isExpired
          ? `License ${lic.name} đã hết hạn (${Math.abs(daysRemaining)} ngày)`
          : `License ${lic.name} sắp hết hạn (còn ${daysRemaining} ngày)`,
        message: `Mã: ${lic.licenseCode} • ${seats} suất${lic.contractNumber ? ` • HĐ: ${lic.contractNumber}` : ''}`,
        detectedAt: (lic.updatedAt || lic.createdAt).toISOString(),
        link: `/software/licenses/${lic.id}`,
        badgeLabel: isUrgent ? 'Ưu tiên' : 'Cảnh báo',
      };
    });

    const openAssetAlerts = alerts
      .filter((al) => al.ruleCode !== 'DEVICE_NEW_DISCOVERED' && al.source !== 'AGENT_ENROLLMENT')
      .map((al) => ({
        id: al.id,
        scope: 'ASSET' as const,
        severity: al.severity,
        title: al.title,
        message: al.message,
        detectedAt: al.detectedAt.toISOString(),
        link: `/alerts?tab=alerts&alertId=${al.id}`,
        badgeLabel:
          al.severity === 'CRITICAL'
            ? 'Ưu tiên'
            : al.severity === 'HIGH' || al.severity === 'MEDIUM'
              ? 'Cảnh báo'
              : 'Thông tin',
      }));

    const contractAlerts: Array<{
      id: string;
      scope: 'CONTRACT';
      severity: 'CRITICAL' | 'HIGH';
      title: string;
      message: string;
      detectedAt: string;
      link: string;
      badgeLabel: string;
    }> = [];
    for (const c of contracts) {
      if (!c.endDate) continue;
      const diffDays = Math.ceil((new Date(c.endDate).getTime() - now.getTime()) / 86_400_000);
      const remindDays = Math.max(1, c.remindDaysBefore ?? 30);
      if (diffDays <= remindDays) {
        const isExpired = diffDays < 0;
        const isUrgent = isExpired || diffDays <= 7;
        contractAlerts.push({
          id: `contract-${c.id}`,
          scope: 'CONTRACT',
          severity: isUrgent ? 'CRITICAL' : 'HIGH',
          title: isExpired
            ? `Hợp đồng ${c.contractCode} đã hết hạn (${Math.abs(diffDays)} ngày)`
            : `Nhắc hẹn hợp đồng ${c.contractCode} sắp hết hạn (còn ${diffDays} ngày)`,
          message: `${c.title}${c.supplierName ? ` • NCC: ${c.supplierName}` : ''}`,
          detectedAt: (c.updatedAt || c.createdAt).toISOString(),
          link: `/contracts/${c.id}`,
          badgeLabel: isUrgent ? 'Ưu tiên' : 'Nhắc hẹn',
        });
      }
    }

    const configChangeAlerts = pendingChangesList.map((ch) => ({
      id: `change-${ch.id}`,
      scope: 'CHANGE' as const,
      severity: ch.severity || 'HIGH',
      title: `Thay đổi ${ch.component} trên ${ch.asset?.assetCode || ch.agent?.hostname || 'thiết bị'}`,
      message: `${ch.previousValue || '—'} → ${ch.newValue || '—'}`,
      detectedAt: ch.detectedAt.toISOString(),
      link: `/alerts?tab=changes&changeId=${ch.id}`,
      badgeLabel: 'Chờ xác minh',
    }));

    const agentAlerts: Array<{
      id: string;
      scope: 'AGENT';
      severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
      title: string;
      message: string;
      detectedAt: string;
      link: string;
      badgeLabel: string;
    }> = [];
    const demoTokenHash = crypto.createHash('sha256').update('ENROLL-ITAM-2026-INTERNAL').digest('hex');
    const activeAgentTokens = enrollmentTokens.filter(
      (t) =>
        !t.isRevoked &&
        t.expiresAt > now &&
        (!t.maxUses || t.usedCount < t.maxUses) &&
        Boolean(t.tokenValue || t.tokenHash === demoTokenHash || t.tokenPreview === 'ENROLL-ITAM-...INTERNAL'),
    );
    if (activeAgentTokens.length === 0) {
      const nonRevokedTokens = enrollmentTokens.filter((t) => !t.isRevoked);
      const expiredToken = nonRevokedTokens.find((t) => t.expiresAt <= now);
      const exhaustedToken = nonRevokedTokens.find((t) => t.maxUses && t.usedCount >= t.maxUses);
      if (expiredToken) {
        agentAlerts.push({
          id: `agent-token-expired-${expiredToken.id}-${expiredToken.expiresAt.getTime()}`,
          scope: 'AGENT',
          severity: 'CRITICAL',
          title: `Gói tải Agent đã hết hạn (${expiredToken.name})`,
          message: `Enrollment Token hết hiệu lực ngày ${expiredToken.expiresAt.toLocaleDateString('vi-VN')} — không thể tải nhanh hoặc cài mới Agent.`,
          detectedAt: expiredToken.expiresAt.toISOString(),
          link: '/admin/agent-management',
          badgeLabel: 'Hết hạn',
        });
      } else if (exhaustedToken) {
        agentAlerts.push({
          id: `agent-token-exhausted-${exhaustedToken.id}-${exhaustedToken.usedCount}`,
          scope: 'AGENT',
          severity: 'HIGH',
          title: `Token cài đặt Agent đã hết lượt (${exhaustedToken.name})`,
          message: `Đã dùng ${exhaustedToken.usedCount}/${exhaustedToken.maxUses} lượt đăng ký — cần tạo Token mới để tải nhanh Agent.`,
          detectedAt: now.toISOString(),
          link: '/admin/agent-management',
          badgeLabel: 'Hết lượt',
        });
      } else {
        agentAlerts.push({
          id: 'agent-token-missing',
          scope: 'AGENT',
          severity: 'HIGH',
          title: 'Chưa có Token hiệu lực để tải Agent',
          message: 'Tất cả Enrollment Token đã thu hồi hoặc chưa khởi tạo — vui lòng cấp Token mới.',
          detectedAt: now.toISOString(),
          link: '/admin/agent-management',
          badgeLabel: 'Cần cấp mới',
        });
      }
    } else {
      const primaryToken = activeAgentTokens[0];
      const daysLeft = Math.ceil((primaryToken.expiresAt.getTime() - now.getTime()) / 86_400_000);
      if (daysLeft <= 7) {
        agentAlerts.push({
          id: `agent-token-expiring-${primaryToken.id}-${daysLeft}`,
          scope: 'AGENT',
          severity: daysLeft <= 2 ? 'HIGH' : 'MEDIUM',
          title: `Token tải Agent sắp hết hạn (còn ${daysLeft} ngày)`,
          message: `Đợt "${primaryToken.name}" hết hạn ngày ${primaryToken.expiresAt.toLocaleDateString('vi-VN')}. Hãy chuẩn bị cấp Token mới.`,
          detectedAt: now.toISOString(),
          link: '/admin/agent-management',
          badgeLabel: 'Sắp hết hạn',
        });
      }
    }

    return {
      kpis: {
        totalAssets,
        pendingApproval,
        unresolvedConfigAlerts: pendingConfigChanges,
        agentsOnline,
      },
      alertCenter: [...agentAlerts, ...configChangeAlerts, ...contractAlerts, ...licenseAlerts, ...openAssetAlerts].slice(0, 30),
    };
  }
}

@ApiTags('Dashboard')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('api/v1/dashboard')
export class DashboardController {
  constructor(private readonly service: DashboardService) {}

  @Get()
  @RequirePermissions('dashboard.read')
  getOverview(@CurrentUser() user: AuthUser) {
    return this.service.getOverview(user);
  }

  @Get('badges')
  @RequirePermissions('dashboard.read')
  getBadges(@CurrentUser() user: AuthUser) {
    return this.service.getBadges(user);
  }
}

@Module({
  providers: [DashboardService],
  controllers: [DashboardController],
})
export class DashboardModule {}
