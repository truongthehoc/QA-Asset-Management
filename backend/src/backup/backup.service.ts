import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  BadRequestException,
  NotFoundException,
  ConflictException,
  Logger,
} from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/guards';

const MAX_RETAINED_BACKUPS = 3;
const BACKUP_FORMAT = 'ITAM_BACKUP_V1';
const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]+\.json\.gz$/;
const SAFE_IDENTIFIER_RE = /^[a-zA-Z0-9_]+$/;
const EXCLUDED_TABLES = new Set(['_prisma_migrations']);

export type BackupScheduleType = 'DAILY' | 'WEEKLY' | 'INTERVAL_HOURS';

export interface BackupConfig {
  autoEnabled: boolean;
  scheduleType: BackupScheduleType;
  scheduleTime: string; // HH:mm
  scheduleDayOfWeek: number; // 0 (CN) .. 6 (T7)
  intervalHours: number; // >= 1
  maxRetained: number;
  lastAutoRunAt: string | null;
  lastAutoStatus: string | null;
  lastAutoError: string | null;
}

export interface BackupFileMeta {
  filename: string;
  triggerType: 'MANUAL' | 'AUTO';
  createdAt: string;
  createdBy: string;
  sizeBytes: number;
  tableCount: number;
  totalRows: number;
  note?: string | null;
}

interface SerializedBackupPayload {
  format: string;
  createdAt: string;
  triggerType: 'MANUAL' | 'AUTO';
  createdBy: string;
  note?: string | null;
  tableCount: number;
  totalRows: number;
  tables: Record<string, any[]>;
}

function encodeValue(val: any): any {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) {
    return { __itamType: 'Date', value: val.toISOString() };
  }
  if (typeof val === 'bigint') {
    return { __itamType: 'BigInt', value: val.toString() };
  }
  if (Buffer.isBuffer(val) || val instanceof Uint8Array) {
    return { __itamType: 'Buffer', value: Buffer.from(val).toString('base64') };
  }
  if (typeof val === 'object' && val !== null && typeof val.toNumber === 'function' && 'd' in val && 'e' in val && 's' in val) {
    // Prisma Decimal
    return val.toString();
  }
  return val;
}

function decodeValue(val: any): any {
  if (val === null || val === undefined) return null;
  if (typeof val === 'object' && !Array.isArray(val) && '__itamType' in val) {
    if (val.__itamType === 'Date') return new Date(val.value);
    if (val.__itamType === 'BigInt') return BigInt(val.value);
    if (val.__itamType === 'Buffer') return Buffer.from(val.value, 'base64');
  }
  return val;
}

function formatFilenameTimestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function parseTimeHHmm(raw?: string | null): { hour: number; minute: number; normalized: string } {
  const m = String(raw || '02:00').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return { hour: 2, minute: 0, normalized: '02:00' };
  const hour = Math.min(23, Math.max(0, Number(m[1])));
  const minute = Math.min(59, Math.max(0, Number(m[2])));
  return {
    hour,
    minute,
    normalized: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

@Injectable()
export class BackupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BackupService.name);
  private schedulerTimer: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  onModuleInit() {
    this.ensureBackupDir();
    // Check auto-backup schedule every 60 seconds
    this.schedulerTimer = setInterval(() => {
      this.checkAndRunScheduledBackup().catch((err) => {
        this.logger.error(`Lỗi kiểm tra lịch sao lưu tự động: ${err?.message || err}`);
      });
    }, 60_000);
    // Run one initial check shortly after boot (15s delay)
    setTimeout(() => {
      this.checkAndRunScheduledBackup().catch(() => {});
    }, 15_000);
  }

  onModuleDestroy() {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private getBackupDir(): string {
    return path.resolve(process.cwd(), process.env.BACKUP_DIR || path.join('storage', 'backups'));
  }

  private ensureBackupDir(): string {
    const dir = this.getBackupDir();
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private validateFilename(filename: string): string {
    const clean = path.basename(String(filename || '').trim());
    if (!clean || !SAFE_FILENAME_RE.test(clean) || clean !== filename) {
      throw new BadRequestException('Tên tệp sao lưu không hợp lệ.');
    }
    return clean;
  }

  private metaPathFor(gzPath: string): string {
    return gzPath.replace(/\.json\.gz$/, '.meta.json');
  }

  private async upsertSetting(key: string, value: string, description: string) {
    await this.prisma.systemSetting.upsert({
      where: { key },
      update: { value },
      create: {
        key,
        value,
        group: 'BACKUP',
        description,
      },
    });
  }

  async getConfig(): Promise<BackupConfig> {
    const rows = await this.prisma.systemSetting.findMany({
      where: { key: { startsWith: 'backup.' } },
    });
    const map: Record<string, string> = {};
    for (const r of rows) map[r.key] = r.value;

    const rawType = (map['backup.schedule_type'] || 'DAILY').toUpperCase();
    const scheduleType: BackupScheduleType =
      rawType === 'WEEKLY' || rawType === 'INTERVAL_HOURS' ? rawType : 'DAILY';
    const { normalized: scheduleTime } = parseTimeHHmm(map['backup.schedule_time']);
    const dow = Number(map['backup.schedule_day_of_week']);
    const scheduleDayOfWeek = Number.isInteger(dow) && dow >= 0 && dow <= 6 ? dow : 0;
    const interval = Number(map['backup.interval_hours']);
    const intervalHours = Number.isFinite(interval) && interval >= 1 ? Math.min(168, Math.round(interval)) : 24;

    return {
      autoEnabled: map['backup.auto_enabled'] === 'true',
      scheduleType,
      scheduleTime,
      scheduleDayOfWeek,
      intervalHours,
      maxRetained: MAX_RETAINED_BACKUPS,
      lastAutoRunAt: map['backup.last_auto_run_at'] || null,
      lastAutoStatus: map['backup.last_auto_status'] || null,
      lastAutoError: map['backup.last_auto_error'] || null,
    };
  }

  computeNextRunAt(cfg: BackupConfig, now = new Date()): string | null {
    if (!cfg.autoEnabled) return null;

    if (cfg.scheduleType === 'INTERVAL_HOURS') {
      const intervalMs = cfg.intervalHours * 3600_000;
      if (!cfg.lastAutoRunAt) {
        return new Date(now.getTime() + 60_000).toISOString();
      }
      const nextMs = new Date(cfg.lastAutoRunAt).getTime() + intervalMs;
      return new Date(Math.max(nextMs, now.getTime() + 60_000)).toISOString();
    }

    const { hour, minute } = parseTimeHHmm(cfg.scheduleTime);

    if (cfg.scheduleType === 'DAILY') {
      const candidate = new Date(now);
      candidate.setHours(hour, minute, 0, 0);
      const alreadyRanToday =
        cfg.lastAutoRunAt &&
        new Date(cfg.lastAutoRunAt).toDateString() === now.toDateString() &&
        new Date(cfg.lastAutoRunAt).getTime() >= candidate.getTime() - 60_000;
      if (candidate.getTime() <= now.getTime() || alreadyRanToday) {
        candidate.setDate(candidate.getDate() + 1);
      }
      return candidate.toISOString();
    }

    // WEEKLY
    const candidate = new Date(now);
    candidate.setHours(hour, minute, 0, 0);
    const diffDays = (cfg.scheduleDayOfWeek - now.getDay() + 7) % 7;
    candidate.setDate(candidate.getDate() + diffDays);
    const alreadyRanToday =
      diffDays === 0 &&
      cfg.lastAutoRunAt &&
      new Date(cfg.lastAutoRunAt).toDateString() === now.toDateString() &&
      new Date(cfg.lastAutoRunAt).getTime() >= candidate.getTime() - 60_000;
    if (candidate.getTime() <= now.getTime() || alreadyRanToday) {
      candidate.setDate(candidate.getDate() + 7);
    }
    return candidate.toISOString();
  }

  async updateConfig(
    body: {
      autoEnabled?: boolean;
      scheduleType?: BackupScheduleType;
      scheduleTime?: string;
      scheduleDayOfWeek?: number;
      intervalHours?: number;
    },
    actor: AuthUser,
  ) {
    const current = await this.getConfig();
    const autoEnabled = body.autoEnabled !== undefined ? Boolean(body.autoEnabled) : current.autoEnabled;
    const rawType = String(body.scheduleType || current.scheduleType).toUpperCase();
    const scheduleType: BackupScheduleType =
      rawType === 'WEEKLY' || rawType === 'INTERVAL_HOURS' ? rawType : 'DAILY';
    const { normalized: scheduleTime } = parseTimeHHmm(body.scheduleTime ?? current.scheduleTime);
    const rawDow = body.scheduleDayOfWeek !== undefined ? Number(body.scheduleDayOfWeek) : current.scheduleDayOfWeek;
    if (!Number.isInteger(rawDow) || rawDow < 0 || rawDow > 6) {
      throw new BadRequestException('Thứ trong tuần không hợp lệ (0 = Chủ Nhật đến 6 = Thứ Bảy).');
    }
    const rawInterval = body.intervalHours !== undefined ? Number(body.intervalHours) : current.intervalHours;
    if (!Number.isFinite(rawInterval) || rawInterval < 1 || rawInterval > 168) {
      throw new BadRequestException('Chu kỳ sao lưu theo giờ phải từ 1 đến 168 giờ.');
    }

    await this.upsertSetting('backup.auto_enabled', String(autoEnabled), 'Bật/tắt sao lưu dữ liệu tự động');
    await this.upsertSetting('backup.schedule_type', scheduleType, 'Loại lịch sao lưu (DAILY/WEEKLY/INTERVAL_HOURS)');
    await this.upsertSetting('backup.schedule_time', scheduleTime, 'Giờ chạy sao lưu tự động (HH:mm)');
    await this.upsertSetting('backup.schedule_day_of_week', String(rawDow), 'Thứ chạy sao lưu hàng tuần (0-6)');
    await this.upsertSetting('backup.interval_hours', String(Math.round(rawInterval)), 'Chu kỳ sao lưu theo giờ');
    await this.upsertSetting('backup.max_keep', String(MAX_RETAINED_BACKUPS), 'Số bản sao lưu tối đa được giữ lại');

    await this.auditService.log({
      userId: actor.id,
      actorName: actor.fullName,
      action: 'BACKUP_CONFIG_UPDATED',
      entityType: 'SystemSetting',
      newValue: {
        autoEnabled,
        scheduleType,
        scheduleTime,
        scheduleDayOfWeek: rawDow,
        intervalHours: Math.round(rawInterval),
        maxRetained: MAX_RETAINED_BACKUPS,
      },
    });

    const updated = await this.getConfig();
    return {
      config: updated,
      nextRunAt: this.computeNextRunAt(updated),
    };
  }

  private readMetaForFile(dir: string, filename: string): BackupFileMeta | null {
    const gzPath = path.join(dir, filename);
    if (!fs.existsSync(gzPath)) return null;
    const stat = fs.statSync(gzPath);
    const metaPath = this.metaPathFor(gzPath);

    if (fs.existsSync(metaPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        return {
          filename,
          triggerType: parsed.triggerType === 'AUTO' ? 'AUTO' : 'MANUAL',
          createdAt: parsed.createdAt || stat.mtime.toISOString(),
          createdBy: parsed.createdBy || 'Hệ thống',
          sizeBytes: stat.size,
          tableCount: Number(parsed.tableCount) || 0,
          totalRows: Number(parsed.totalRows) || 0,
          note: parsed.note || null,
        };
      } catch {
        // fall through to inspecting gzip payload
      }
    }

    try {
      const payload = JSON.parse(zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf8'));
      const meta: BackupFileMeta = {
        filename,
        triggerType: payload.triggerType === 'AUTO' ? 'AUTO' : 'MANUAL',
        createdAt: payload.createdAt || stat.mtime.toISOString(),
        createdBy: payload.createdBy || 'Hệ thống',
        sizeBytes: stat.size,
        tableCount: Number(payload.tableCount) || Object.keys(payload.tables || {}).length,
        totalRows: Number(payload.totalRows) || 0,
        note: payload.note || null,
      };
      try {
        fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
      } catch {}
      return meta;
    } catch {
      return {
        filename,
        triggerType: filename.includes('-auto') ? 'AUTO' : 'MANUAL',
        createdAt: stat.mtime.toISOString(),
        createdBy: 'Hệ thống',
        sizeBytes: stat.size,
        tableCount: 0,
        totalRows: 0,
        note: null,
      };
    }
  }

  listBackupFiles(): BackupFileMeta[] {
    const dir = this.ensureBackupDir();
    const files = fs
      .readdirSync(dir)
      .filter((f) => SAFE_FILENAME_RE.test(f));

    const items: BackupFileMeta[] = [];
    for (const f of files) {
      const meta = this.readMetaForFile(dir, f);
      if (meta) items.push(meta);
    }

    items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return items;
  }

  async getOverview() {
    const config = await this.getConfig();
    const backups = this.listBackupFiles();
    return {
      config,
      backups,
      nextRunAt: this.computeNextRunAt(config),
      isRunning: this.isRunning,
      maxRetained: MAX_RETAINED_BACKUPS,
    };
  }

  private enforceRetention(maxKeep = MAX_RETAINED_BACKUPS): string[] {
    const dir = this.ensureBackupDir();
    const all = this.listBackupFiles();
    const removed: string[] = [];
    if (all.length <= maxKeep) return removed;

    for (const old of all.slice(maxKeep)) {
      const gzPath = path.join(dir, old.filename);
      const metaPath = this.metaPathFor(gzPath);
      try {
        if (fs.existsSync(gzPath)) fs.unlinkSync(gzPath);
        if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
        removed.push(old.filename);
      } catch (err: any) {
        this.logger.warn(`Không thể xóa bản backup cũ ${old.filename}: ${err?.message || err}`);
      }
    }
    return removed;
  }

  private async getBaseTables(client: any = this.prisma): Promise<string[]> {
    const rows: any[] = await client.$queryRawUnsafe(`SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'`);
    const tables: string[] = [];
    for (const row of rows) {
      const name = String(Object.values(row)[0] || '').trim();
      if (name && SAFE_IDENTIFIER_RE.test(name) && !EXCLUDED_TABLES.has(name)) {
        tables.push(name);
      }
    }
    return tables.sort();
  }

  async createBackup(
    triggerType: 'MANUAL' | 'AUTO',
    actor?: { id?: string; fullName: string },
    note?: string,
  ): Promise<{ backup: BackupFileMeta; prunedFiles: string[] }> {
    if (this.isRunning) {
      throw new ConflictException('Hệ thống đang thực hiện sao lưu hoặc khôi phục. Vui lòng chờ hoàn tất.');
    }
    this.isRunning = true;
    try {
      const dir = this.ensureBackupDir();
      const now = new Date();
      const tables = await this.getBaseTables();
      const dumpTables: Record<string, any[]> = {};
      let totalRows = 0;

      for (const table of tables) {
        const rows: any[] = await this.prisma.$queryRawUnsafe(`SELECT * FROM \`${table}\``);
        const serialized = rows.map((row) => {
          const out: Record<string, any> = {};
          for (const [k, v] of Object.entries(row)) {
            out[k] = encodeValue(v);
          }
          return out;
        });
        dumpTables[table] = serialized;
        totalRows += serialized.length;
      }

      const createdBy = actor?.fullName || (triggerType === 'AUTO' ? 'Lịch tự động' : 'Quản trị viên');
      const payload: SerializedBackupPayload = {
        format: BACKUP_FORMAT,
        createdAt: now.toISOString(),
        triggerType,
        createdBy,
        note: note?.trim() || null,
        tableCount: tables.length,
        totalRows,
        tables: dumpTables,
      };

      const jsonBuf = Buffer.from(JSON.stringify(payload), 'utf8');
      const gzBuf = zlib.gzipSync(jsonBuf, { level: 6 });

      const tag = triggerType === 'AUTO' ? 'auto' : 'manual';
      const filename = `itam-backup-${formatFilenameTimestamp(now)}-${tag}.json.gz`;
      const gzPath = path.join(dir, filename);
      const tmpPath = `${gzPath}.tmp`;
      fs.writeFileSync(tmpPath, gzBuf);
      fs.renameSync(tmpPath, gzPath);

      const meta: BackupFileMeta = {
        filename,
        triggerType,
        createdAt: now.toISOString(),
        createdBy,
        sizeBytes: gzBuf.length,
        tableCount: tables.length,
        totalRows,
        note: note?.trim() || null,
      };
      fs.writeFileSync(this.metaPathFor(gzPath), JSON.stringify(meta, null, 2), 'utf8');

      // Always keep at most MAX_RETAINED_BACKUPS (3) most recent backups
      const prunedFiles = this.enforceRetention(MAX_RETAINED_BACKUPS);

      await this.auditService.log({
        userId: actor?.id,
        actorName: createdBy,
        action: 'BACKUP_CREATED',
        entityType: 'SystemBackup',
        entityId: filename,
        newValue: `${filename} (${tables.length} bảng, ${totalRows} bản ghi, ${Math.round(gzBuf.length / 1024)} KB)`,
        reason: note?.trim() || (triggerType === 'AUTO' ? 'Sao lưu tự động theo lịch' : 'Sao lưu thủ công'),
      });

      return { backup: meta, prunedFiles };
    } finally {
      this.isRunning = false;
    }
  }

  getBackupFileForDownload(filenameRaw: string): { filename: string; fullPath: string } {
    const filename = this.validateFilename(filenameRaw);
    const fullPath = path.join(this.ensureBackupDir(), filename);
    if (!fs.existsSync(fullPath)) {
      throw new NotFoundException('Không tìm thấy tệp sao lưu.');
    }
    return { filename, fullPath };
  }

  async deleteBackup(filenameRaw: string, actor: AuthUser) {
    const filename = this.validateFilename(filenameRaw);
    const fullPath = path.join(this.ensureBackupDir(), filename);
    if (!fs.existsSync(fullPath)) {
      throw new NotFoundException('Không tìm thấy tệp sao lưu.');
    }
    fs.unlinkSync(fullPath);
    const metaPath = this.metaPathFor(fullPath);
    if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);

    await this.auditService.log({
      userId: actor.id,
      actorName: actor.fullName,
      action: 'BACKUP_DELETED',
      entityType: 'SystemBackup',
      entityId: filename,
      oldValue: filename,
    });

    return { deleted: true, filename };
  }

  private parseBackupBuffer(buf: Buffer): SerializedBackupPayload {
    let text: string;
    // Detect gzip magic bytes 0x1f 0x8b
    if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
      try {
        text = zlib.gunzipSync(buf).toString('utf8');
      } catch {
        throw new BadRequestException('Tệp sao lưu (.gz) bị hỏng hoặc không thể giải nén.');
      }
    } else {
      text = buf.toString('utf8');
    }

    let parsed: any;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new BadRequestException('Tệp sao lưu không đúng định dạng JSON hợp lệ.');
    }

    if (!parsed || parsed.format !== BACKUP_FORMAT || typeof parsed.tables !== 'object' || Array.isArray(parsed.tables)) {
      throw new BadRequestException('Tệp không phải bản sao lưu hợp lệ của hệ thống Quản lý Tài sản CNTT (ITAM_BACKUP_V1).');
    }
    if (Object.keys(parsed.tables).length === 0) {
      throw new BadRequestException('Tệp sao lưu không có dữ liệu bảng nào để khôi phục.');
    }
    return parsed as SerializedBackupPayload;
  }

  async restoreFromStoredFile(filenameRaw: string, actor: AuthUser) {
    const { filename, fullPath } = this.getBackupFileForDownload(filenameRaw);
    const buf = fs.readFileSync(fullPath);
    return this.restoreFromBuffer(buf, filename, actor);
  }

  async restoreFromBuffer(buf: Buffer, sourceLabel: string, actor: AuthUser) {
    if (this.isRunning) {
      throw new ConflictException('Hệ thống đang thực hiện sao lưu hoặc khôi phục. Vui lòng chờ hoàn tất.');
    }
    const payload = this.parseBackupBuffer(buf);

    this.isRunning = true;
    try {
      let restoredTables = 0;
      let restoredRows = 0;

      await this.prisma.$transaction(
        async (tx) => {
          const existingTables = new Set(await this.getBaseTables(tx));
          await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0');

          try {
            // Clear and restore every table present in the backup that exists in current schema
            for (const [tableName, rows] of Object.entries(payload.tables)) {
              if (!SAFE_IDENTIFIER_RE.test(tableName) || !existingTables.has(tableName) || EXCLUDED_TABLES.has(tableName)) {
                continue;
              }
              if (!Array.isArray(rows)) continue;

              const colRows: any[] = await tx.$queryRawUnsafe(`SHOW COLUMNS FROM \`${tableName}\``);
              const validCols = new Set(
                colRows
                  .map((c: any) => String(c.Field || Object.values(c)[0] || '').trim())
                  .filter((c) => SAFE_IDENTIFIER_RE.test(c)),
              );

              await tx.$executeRawUnsafe(`DELETE FROM \`${tableName}\``);

              if (rows.length > 0 && validCols.size > 0) {
                const firstRowCols = Object.keys(rows[0]).filter((c) => validCols.has(c));
                if (firstRowCols.length > 0) {
                  const colListSql = firstRowCols.map((c) => `\`${c}\``).join(', ');
                  const rowPlaceholder = `(${firstRowCols.map(() => '?').join(', ')})`;
                  const BATCH_SIZE = 100;

                  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
                    const batch = rows.slice(i, i + BATCH_SIZE);
                    const params: any[] = [];
                    const valueGroups: string[] = [];
                    for (const row of batch) {
                      valueGroups.push(rowPlaceholder);
                      for (const col of firstRowCols) {
                        params.push(decodeValue(row[col]));
                      }
                    }
                    const insertSql = `INSERT INTO \`${tableName}\` (${colListSql}) VALUES ${valueGroups.join(', ')}`;
                    await tx.$executeRawUnsafe(insertSql, ...params);
                  }
                  restoredRows += rows.length;
                }
              }
              restoredTables++;
            }
          } finally {
            await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1');
          }
        },
        { maxWait: 30_000, timeout: 300_000 },
      );

      await this.auditService.log({
        userId: actor.id,
        actorName: actor.fullName,
        action: 'BACKUP_RESTORED',
        entityType: 'SystemBackup',
        entityId: sourceLabel,
        newValue: `Khôi phục ${restoredTables} bảng, ${restoredRows} bản ghi từ ${sourceLabel}`,
      });

      return {
        restored: true,
        source: sourceLabel,
        backupCreatedAt: payload.createdAt,
        restoredTables,
        restoredRows,
      };
    } finally {
      this.isRunning = false;
    }
  }

  private shouldRunAutoBackup(cfg: BackupConfig, now: Date): boolean {
    if (!cfg.autoEnabled) return false;
    const lastRun = cfg.lastAutoRunAt ? new Date(cfg.lastAutoRunAt) : null;

    if (cfg.scheduleType === 'INTERVAL_HOURS') {
      if (!lastRun || Number.isNaN(lastRun.getTime())) return true;
      return now.getTime() - lastRun.getTime() >= cfg.intervalHours * 3600_000;
    }

    const { hour, minute } = parseTimeHHmm(cfg.scheduleTime);
    const todayTarget = new Date(now);
    todayTarget.setHours(hour, minute, 0, 0);

    if (cfg.scheduleType === 'WEEKLY' && now.getDay() !== cfg.scheduleDayOfWeek) {
      return false;
    }

    // Only trigger once we've reached today's scheduled HH:mm
    if (now.getTime() < todayTarget.getTime()) {
      return false;
    }

    // Already ran on/after today's scheduled time?
    if (lastRun && !Number.isNaN(lastRun.getTime()) && lastRun.getTime() >= todayTarget.getTime() - 60_000) {
      return false;
    }

    return true;
  }

  private async checkAndRunScheduledBackup() {
    if (this.isRunning) return;
    const cfg = await this.getConfig();
    const now = new Date();
    if (!this.shouldRunAutoBackup(cfg, now)) return;

    this.logger.log(`Bắt đầu sao lưu dữ liệu tự động theo lịch (${cfg.scheduleType})...`);
    try {
      const res = await this.createBackup('AUTO', { fullName: 'Hệ thống (Tự động)' });
      await this.upsertSetting('backup.last_auto_run_at', now.toISOString(), 'Thời điểm sao lưu tự động gần nhất');
      await this.upsertSetting('backup.last_auto_status', 'SUCCESS', 'Trạng thái sao lưu tự động gần nhất');
      await this.upsertSetting('backup.last_auto_error', '', 'Lỗi sao lưu tự động gần nhất (nếu có)');
      this.logger.log(
        `Sao lưu tự động thành công: ${res.backup.filename} (${res.backup.tableCount} bảng, ${res.backup.totalRows} bản ghi).`,
      );
    } catch (err: any) {
      const msg = String(err?.message || err);
      await this.upsertSetting('backup.last_auto_run_at', now.toISOString(), 'Thời điểm sao lưu tự động gần nhất');
      await this.upsertSetting('backup.last_auto_status', 'FAILED', 'Trạng thái sao lưu tự động gần nhất');
      await this.upsertSetting('backup.last_auto_error', msg.slice(0, 500), 'Lỗi sao lưu tự động gần nhất (nếu có)');
      this.logger.error(`Sao lưu tự động thất bại: ${msg}`);
    }
  }
}
