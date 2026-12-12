import React, { useEffect, useRef, useState } from 'react';
import {
  Database,
  Download,
  Upload,
  RotateCcw,
  Trash2,
  Clock,
  Play,
  Save,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  HardDrive,
  ShieldAlert,
} from 'lucide-react';
import { api, downloadAuthorizedFile } from '../../api/client';
import { useDialog } from '../../contexts/DialogContext';
import { PageHeader, Badge } from '../../components/UiPrimitives';
import { formatBytes, formatDateTime, formatRelativeTime } from '../../utils/format';

type ScheduleType = 'DAILY' | 'WEEKLY' | 'INTERVAL_HOURS';
type ActiveTab = 'backup' | 'restore';

interface BackupConfig {
  autoEnabled: boolean;
  scheduleType: ScheduleType;
  scheduleTime: string;
  scheduleDayOfWeek: number;
  intervalHours: number;
  maxRetained: number;
  lastAutoRunAt: string | null;
  lastAutoStatus: string | null;
  lastAutoError: string | null;
}

interface BackupItem {
  filename: string;
  triggerType: 'MANUAL' | 'AUTO';
  createdAt: string;
  createdBy: string;
  sizeBytes: number;
  tableCount: number;
  totalRows: number;
  note?: string | null;
}

const WEEKDAYS = [
  { value: 0, label: 'Chủ Nhật' },
  { value: 1, label: 'Thứ Hai' },
  { value: 2, label: 'Thứ Ba' },
  { value: 3, label: 'Thứ Tư' },
  { value: 4, label: 'Thứ Năm' },
  { value: 5, label: 'Thứ Sáu' },
  { value: 6, label: 'Thứ Bảy' },
];

export const BackupRestorePage: React.FC = () => {
  const { confirm } = useDialog();
  const [tab, setTab] = useState<ActiveTab>('backup');
  const [loading, setLoading] = useState(true);
  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [maxRetained, setMaxRetained] = useState(3);
  const [nextRunAt, setNextRunAt] = useState<string | null>(null);
  const [config, setConfig] = useState<BackupConfig>({
    autoEnabled: false,
    scheduleType: 'DAILY',
    scheduleTime: '02:00',
    scheduleDayOfWeek: 0,
    intervalHours: 24,
    maxRetained: 3,
    lastAutoRunAt: null,
    lastAutoStatus: null,
    lastAutoError: null,
  });

  const [manualNote, setManualNote] = useState('');
  const [runningBackup, setRunningBackup] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [restoringTarget, setRestoringTarget] = useState<string | null>(null);
  const [deletingFile, setDeletingFile] = useState<string | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.get('/backups');
      const data = res.data || {};
      if (data.config) setConfig(data.config);
      setBackups(Array.isArray(data.backups) ? data.backups : []);
      setNextRunAt(data.nextRunAt || null);
      setMaxRetained(Number(data.maxRetained) || 3);
    } catch (err: any) {
      const status = err.response?.status;
      const msg = err.response?.data?.message || '';
      if (status === 404 && String(msg).includes('/backups')) {
        setNotice({
          type: 'err',
          text: 'Backend trên máy chủ chưa được build/khởi động lại với module Backup & Restore (/api/v1/backups). Vui lòng build và restart dịch vụ backend.',
        });
      } else {
        setNotice({
          type: 'err',
          text: msg || 'Không thể tải thông tin sao lưu dữ liệu.',
        });
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleManualBackup = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (runningBackup) return;
    setRunningBackup(true);
    setNotice(null);
    try {
      const res = await api.post('/backups/run', { note: manualNote.trim() || undefined }, { timeout: 180_000 });
      const b = res.data?.backup;
      const pruned: string[] = res.data?.prunedFiles || [];
      setManualNote('');
      setNotice({
        type: 'ok',
        text: `Đã sao lưu thành công tệp "${b?.filename}" (${b?.tableCount || 0} bảng, ${b?.totalRows || 0} bản ghi, ${formatBytes(b?.sizeBytes)}).${
          pruned.length > 0 ? ` Đã tự động dọn ${pruned.length} bản cũ vượt giới hạn ${maxRetained} bản.` : ''
        }`,
      });
      await loadData(true);
    } catch (err: any) {
      setNotice({
        type: 'err',
        text: err.response?.data?.message || 'Sao lưu dữ liệu thất bại.',
      });
    } finally {
      setRunningBackup(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setNotice(null);
    try {
      const res = await api.put('/backups/config', {
        autoEnabled: config.autoEnabled,
        scheduleType: config.scheduleType,
        scheduleTime: config.scheduleTime,
        scheduleDayOfWeek: config.scheduleDayOfWeek,
        intervalHours: config.intervalHours,
      });
      if (res.data?.config) setConfig(res.data.config);
      setNextRunAt(res.data?.nextRunAt || null);
      setNotice({
        type: 'ok',
        text: config.autoEnabled
          ? 'Đã lưu cấu hình lịch sao lưu tự động thành công.'
          : 'Đã tắt lịch sao lưu tự động.',
      });
    } catch (err: any) {
      setNotice({
        type: 'err',
        text: err.response?.data?.message || 'Không thể lưu cấu hình sao lưu tự động.',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleRestoreStored = async (item: BackupItem) => {
    const ok = await confirm({
      title: 'Xác nhận khôi phục dữ liệu (Restore)',
      message: `Khôi phục toàn bộ dữ liệu hệ thống từ bản sao lưu "${item.filename}" (tạo lúc ${formatDateTime(item.createdAt)})?\n\nLƯU Ý: Toàn bộ dữ liệu hiện tại trong cơ sở dữ liệu sẽ được thay thế bằng dữ liệu của bản sao lưu này.`,
      confirmLabel: 'Khôi phục dữ liệu',
      tone: 'danger',
    });
    if (!ok) return;

    setRestoringTarget(item.filename);
    setNotice(null);
    try {
      const res = await api.post(`/backups/${encodeURIComponent(item.filename)}/restore`, {}, { timeout: 300_000 });
      setNotice({
        type: 'ok',
        text: `Khôi phục thành công ${res.data?.restoredTables || 0} bảng (${res.data?.restoredRows || 0} bản ghi) từ "${item.filename}".`,
      });
      await loadData(true);
    } catch (err: any) {
      setNotice({
        type: 'err',
        text: err.response?.data?.message || 'Khôi phục dữ liệu thất bại.',
      });
    } finally {
      setRestoringTarget(null);
    }
  };

  const handleRestoreUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile) return;
    const ok = await confirm({
      title: 'Xác nhận khôi phục từ tệp tải lên',
      message: `Khôi phục toàn bộ dữ liệu hệ thống từ tệp "${uploadFile.name}" (${formatBytes(uploadFile.size)})?\n\nLƯU Ý: Toàn bộ dữ liệu hiện tại trong cơ sở dữ liệu sẽ bị ghi đè hoàn toàn.`,
      confirmLabel: 'Tải lên & Khôi phục',
      tone: 'danger',
    });
    if (!ok) return;

    setRestoringTarget('__UPLOAD__');
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append('file', uploadFile);
      const res = await api.post('/backups/restore-upload', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 300_000,
      });
      setUploadFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setNotice({
        type: 'ok',
        text: `Đã khôi phục thành công ${res.data?.restoredTables || 0} bảng (${res.data?.restoredRows || 0} bản ghi) từ tệp "${uploadFile.name}".`,
      });
      await loadData(true);
    } catch (err: any) {
      setNotice({
        type: 'err',
        text: err.response?.data?.message || 'Khôi phục từ tệp tải lên thất bại.',
      });
    } finally {
      setRestoringTarget(null);
    }
  };

  const handleDelete = async (item: BackupItem) => {
    const ok = await confirm({
      title: 'Xóa bản sao lưu',
      message: `Xác nhận xóa vĩnh viễn tệp sao lưu "${item.filename}" khỏi máy chủ?`,
      confirmLabel: 'Xóa bản sao lưu',
      tone: 'danger',
    });
    if (!ok) return;

    setDeletingFile(item.filename);
    setNotice(null);
    try {
      await api.delete(`/backups/${encodeURIComponent(item.filename)}`);
      setNotice({ type: 'ok', text: `Đã xóa bản sao lưu "${item.filename}".` });
      await loadData(true);
    } catch (err: any) {
      setNotice({
        type: 'err',
        text: err.response?.data?.message || 'Không thể xóa bản sao lưu.',
      });
    } finally {
      setDeletingFile(null);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Sao lưu & Khôi phục dữ liệu"
        subtitle={`Quản lý sao lưu toàn bộ cơ sở dữ liệu (tự động theo lịch hoặc thủ công ngay lập tức) và khôi phục hệ thống. Tự động giữ tối đa ${maxRetained} bản sao lưu gần nhất.`}
        actions={
          <div className="flex items-center gap-2">
            <button onClick={() => loadData()} disabled={loading} className="btn-secondary">
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Tải lại
            </button>
            {tab === 'backup' && (
              <button
                onClick={() => handleManualBackup()}
                disabled={runningBackup || restoringTarget !== null}
                className="btn-primary"
              >
                <Play className="w-4 h-4" />
                {runningBackup ? 'Đang sao lưu...' : 'Sao lưu ngay'}
              </button>
            )}
          </div>
        }
      />

      {notice && (
        <div
          className={`p-3 rounded-md border text-sm flex items-start justify-between gap-2 ${
            notice.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <div className="flex items-start gap-2">
            {notice.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-xs font-medium opacity-75 hover:opacity-100 shrink-0 underline"
          >
            Đóng
          </button>
        </div>
      )}

      {/* 2 Dedicated Tabs: Sao lưu & Khôi phục */}
      <div className="flex items-center gap-1 border-b border-line overflow-x-auto">
        <button
          type="button"
          onClick={() => setTab('backup')}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-2 ${
            tab === 'backup'
              ? 'border-brand text-brand'
              : 'border-transparent text-ink-secondary hover:text-ink-primary'
          }`}
        >
          <Database className="w-4 h-4" />
          Sao lưu dữ liệu ({backups.length}/{maxRetained})
        </button>
        <button
          type="button"
          onClick={() => setTab('restore')}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-2 ${
            tab === 'restore'
              ? 'border-brand text-brand'
              : 'border-transparent text-ink-secondary hover:text-ink-primary'
          }`}
        >
          <RotateCcw className="w-4 h-4" />
          Khôi phục dữ liệu
        </button>
      </div>

      {/* TAB 1: SAO LƯU (BACKUP) */}
      {tab === 'backup' && (
        <div className="space-y-5">
          {/* Manual Backup & Auto Schedule Config */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Manual Backup Card */}
            <form onSubmit={handleManualBackup} className="panel p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-sky-50 border border-sky-200 flex items-center justify-center text-brand">
                    <Database className="w-4.5 h-4.5" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-ink-primary">Sao lưu thủ công ngay lập tức</h2>
                    <p className="text-xs text-ink-muted">Xuất toàn bộ dữ liệu hệ thống thành tệp nén (.json.gz) an toàn.</p>
                  </div>
                </div>

                <div>
                  <label className="label-field">Ghi chú bản sao lưu (tùy chọn)</label>
                  <input
                    type="text"
                    value={manualNote}
                    onChange={(e) => setManualNote(e.target.value)}
                    placeholder="VD: Sao lưu trước khi cập nhật dữ liệu quý..."
                    className="input-field"
                    disabled={runningBackup}
                  />
                </div>

                <div className="rounded-md bg-slate-50 border border-line p-3 text-xs text-ink-secondary space-y-1">
                  <div className="flex items-center gap-1.5 font-medium text-ink-primary">
                    <HardDrive className="w-3.5 h-3.5 text-brand" />
                    Chính sách lưu giữ: Tối đa {maxRetained} bản sao lưu gần nhất
                  </div>
                  <p>
                    Hiện đang lưu <strong className="text-ink-primary tabular-nums">{backups.length}/{maxRetained}</strong> bản trên máy chủ.
                    Khi tạo bản sao lưu thứ {maxRetained + 1}, bản cũ nhất sẽ tự động bị xóa. Bạn có thể tải bản sao lưu về máy để lưu trữ lâu dài.
                  </p>
                </div>
              </div>

              <div className="flex justify-end pt-2 border-t border-line">
                <button
                  type="submit"
                  disabled={runningBackup || restoringTarget !== null}
                  className="btn-primary"
                >
                  <Database className="w-4 h-4" />
                  {runningBackup ? 'Đang tạo bản sao lưu...' : 'Tạo bản sao lưu ngay'}
                </button>
              </div>
            </form>

            {/* Auto Backup Schedule Card */}
            <form onSubmit={handleSaveConfig} className="panel p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
                      <Clock className="w-4.5 h-4.5" />
                    </div>
                    <div>
                      <h2 className="text-sm font-semibold text-ink-primary">Lịch sao lưu tự động</h2>
                      <p className="text-xs text-ink-muted">Thiết lập thời gian máy chủ tự động sao lưu định kỳ.</p>
                    </div>
                  </div>

                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={config.autoEnabled}
                      onChange={(e) => setConfig((prev) => ({ ...prev, autoEnabled: e.target.checked }))}
                      className="w-4 h-4 accent-brand rounded cursor-pointer"
                    />
                    <span className="text-xs font-medium text-ink-primary">
                      {config.autoEnabled ? 'Đang bật' : 'Đang tắt'}
                    </span>
                  </label>
                </div>

                <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 ${!config.autoEnabled ? 'opacity-60' : ''}`}>
                  <div>
                    <label className="label-field">Tần suất sao lưu</label>
                    <select
                      value={config.scheduleType}
                      onChange={(e) => setConfig((prev) => ({ ...prev, scheduleType: e.target.value as ScheduleType }))}
                      className="input-field"
                    >
                      <option value="DAILY">Hàng ngày</option>
                      <option value="WEEKLY">Hàng tuần</option>
                      <option value="INTERVAL_HOURS">Theo chu kỳ giờ</option>
                    </select>
                  </div>

                  {config.scheduleType === 'INTERVAL_HOURS' ? (
                    <div>
                      <label className="label-field">Chu kỳ lặp lại (giờ)</label>
                      <input
                        type="number"
                        min={1}
                        max={168}
                        value={config.intervalHours}
                        onChange={(e) => setConfig((prev) => ({ ...prev, intervalHours: Number(e.target.value) || 24 }))}
                        className="input-field font-mono"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="label-field">Giờ thực hiện (HH:mm)</label>
                      <input
                        type="time"
                        value={config.scheduleTime}
                        onChange={(e) => setConfig((prev) => ({ ...prev, scheduleTime: e.target.value }))}
                        className="input-field font-mono"
                      />
                    </div>
                  )}

                  {config.scheduleType === 'WEEKLY' && (
                    <div className="sm:col-span-2">
                      <label className="label-field">Thứ trong tuần</label>
                      <select
                        value={config.scheduleDayOfWeek}
                        onChange={(e) => setConfig((prev) => ({ ...prev, scheduleDayOfWeek: Number(e.target.value) }))}
                        className="input-field"
                      >
                        {WEEKDAYS.map((d) => (
                          <option key={d.value} value={d.value}>
                            {d.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div className="rounded-md bg-slate-50 border border-line p-3 text-xs text-ink-secondary grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <span className="text-ink-muted block">Lịch chạy kế tiếp:</span>
                    <span className="font-medium text-ink-primary">
                      {config.autoEnabled && nextRunAt ? formatDateTime(nextRunAt) : 'Chưa kích hoạt'}
                    </span>
                  </div>
                  <div>
                    <span className="text-ink-muted block">Tự động gần nhất:</span>
                    <span className="font-medium text-ink-primary">
                      {config.lastAutoRunAt ? (
                        <>
                          {formatDateTime(config.lastAutoRunAt)}{' '}
                          {config.lastAutoStatus === 'SUCCESS' && (
                            <span className="text-emerald-700">(Thành công)</span>
                          )}
                          {config.lastAutoStatus === 'FAILED' && (
                            <span className="text-red-600">(Lỗi)</span>
                          )}
                        </>
                      ) : (
                        'Chưa có'
                      )}
                    </span>
                  </div>
                  {config.lastAutoStatus === 'FAILED' && config.lastAutoError && (
                    <div className="sm:col-span-2 text-red-600">
                      Lỗi gần nhất: {config.lastAutoError}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex justify-end pt-2 border-t border-line">
                <button type="submit" disabled={savingConfig} className="btn-primary">
                  <Save className="w-4 h-4" />
                  {savingConfig ? 'Đang lưu...' : 'Lưu cấu hình lịch'}
                </button>
              </div>
            </form>
          </div>

          {/* Stored Backups List (Download & Delete) */}
          <div className="panel overflow-hidden">
            <div className="px-4 py-3 border-b border-line flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-ink-primary">
                  Các bản sao lưu đã tạo ({backups.length}/{maxRetained})
                </h2>
                <p className="text-xs text-ink-muted">
                  Tự động giữ tối đa {maxRetained} bản sao lưu gần nhất. Tải về máy để lưu trữ dự phòng hoặc chuyển sang tab <strong>Khôi phục dữ liệu</strong> khi cần phục hồi.
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className="th-cell w-12 text-center">STT</th>
                    <th className="th-cell">Tên tệp sao lưu</th>
                    <th className="th-cell">Hình thức</th>
                    <th className="th-cell">Thời gian tạo</th>
                    <th className="th-cell">Dữ liệu</th>
                    <th className="th-cell">Dung lượng</th>
                    <th className="th-cell">Người thực hiện</th>
                    <th className="th-cell text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="td-cell text-center py-8 text-ink-muted">
                        Đang tải danh sách bản sao lưu...
                      </td>
                    </tr>
                  ) : backups.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="td-cell text-center py-10 text-ink-muted">
                        Chưa có bản sao lưu nào. Nhấn <strong>“Sao lưu ngay”</strong> để tạo bản sao lưu đầu tiên.
                      </td>
                    </tr>
                  ) : (
                    backups.map((b, idx) => (
                      <tr key={b.filename} className="hover:bg-slate-50/70">
                        <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                        <td className="td-cell">
                          <div className="font-mono text-xs font-semibold text-ink-primary">{b.filename}</div>
                          {b.note && <div className="text-[11px] text-ink-muted mt-0.5">{b.note}</div>}
                        </td>
                        <td className="td-cell">
                          {b.triggerType === 'AUTO' ? (
                            <Badge label="Tự động" cls="bg-emerald-50 text-emerald-700 border-emerald-200" />
                          ) : (
                            <Badge label="Thủ công" cls="bg-sky-50 text-sky-700 border-sky-200" />
                          )}
                        </td>
                        <td className="td-cell text-xs">
                          <div className="text-ink-primary">{formatDateTime(b.createdAt)}</div>
                          <div className="text-[11px] text-ink-muted">{formatRelativeTime(b.createdAt)}</div>
                        </td>
                        <td className="td-cell text-xs tabular-nums text-ink-secondary">
                          {b.tableCount} bảng · {b.totalRows.toLocaleString('vi-VN')} dòng
                        </td>
                        <td className="td-cell font-mono text-xs tabular-nums text-ink-secondary">
                          {formatBytes(b.sizeBytes)}
                        </td>
                        <td className="td-cell text-xs text-ink-secondary">{b.createdBy}</td>
                        <td className="td-cell text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                downloadAuthorizedFile(`/backups/${encodeURIComponent(b.filename)}/download`, b.filename).catch(
                                  (err: any) =>
                                    setNotice({
                                      type: 'err',
                                      text: err?.message || 'Không thể tải tệp sao lưu về máy.',
                                    }),
                                )
                              }
                              className="btn-secondary px-2.5 py-1 text-xs"
                              title="Tải tệp sao lưu về máy"
                            >
                              <Download className="w-3.5 h-3.5" /> Tải về
                            </button>
                            <button
                              type="button"
                              disabled={deletingFile === b.filename || restoringTarget !== null}
                              onClick={() => handleDelete(b)}
                              className="btn-secondary text-red-600 hover:bg-red-50 px-2 py-1 text-xs"
                              title="Xóa bản sao lưu"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: KHÔI PHỤC (RESTORE) */}
      {tab === 'restore' && (
        <div className="space-y-5">
          {/* Safety Warning Banner */}
          <div className="rounded-lg bg-amber-50/90 border border-amber-200 p-4 text-xs text-amber-900 flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 shrink-0 text-amber-700 mt-0.5" />
            <div className="space-y-1">
              <div className="text-sm font-semibold text-amber-950">Lưu ý quan trọng trước khi khôi phục dữ liệu</div>
              <p>
                Thao tác <strong>Khôi phục (Restore)</strong> sẽ thay thế toàn bộ dữ liệu hiện tại trong cơ sở dữ liệu bằng dữ liệu tại thời điểm sao lưu.
                Khuyến nghị chuyển sang tab <strong>Sao lưu dữ liệu</strong> và tạo 1 bản sao lưu dự phòng trước khi thực hiện khôi phục.
              </p>
            </div>
          </div>

          {/* Option 1: Restore from Stored Backups on Server */}
          <div className="panel overflow-hidden">
            <div className="px-4 py-3 border-b border-line flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-amber-700" />
                <div>
                  <h2 className="text-sm font-semibold text-ink-primary">
                    1. Khôi phục từ bản sao lưu trên máy chủ ({backups.length}/{maxRetained})
                  </h2>
                  <p className="text-xs text-ink-muted">
                    Chọn một bản sao lưu gần nhất trên máy chủ để khôi phục ngay.
                  </p>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className="th-cell w-12 text-center">STT</th>
                    <th className="th-cell">Tên tệp sao lưu</th>
                    <th className="th-cell">Hình thức</th>
                    <th className="th-cell">Thời gian tạo</th>
                    <th className="th-cell">Dữ liệu</th>
                    <th className="th-cell">Dung lượng</th>
                    <th className="th-cell text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="td-cell text-center py-8 text-ink-muted">
                        Đang tải danh sách bản sao lưu...
                      </td>
                    </tr>
                  ) : backups.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="td-cell text-center py-10 text-ink-muted">
                        Hiện chưa có bản sao lưu nào trên máy chủ. Bạn có thể tải tệp sao lưu từ máy tính ở mục bên dưới.
                      </td>
                    </tr>
                  ) : (
                    backups.map((b, idx) => (
                      <tr key={b.filename} className="hover:bg-slate-50/70">
                        <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                        <td className="td-cell">
                          <div className="font-mono text-xs font-semibold text-ink-primary">{b.filename}</div>
                          {b.note && <div className="text-[11px] text-ink-muted mt-0.5">{b.note}</div>}
                        </td>
                        <td className="td-cell">
                          {b.triggerType === 'AUTO' ? (
                            <Badge label="Tự động" cls="bg-emerald-50 text-emerald-700 border-emerald-200" />
                          ) : (
                            <Badge label="Thủ công" cls="bg-sky-50 text-sky-700 border-sky-200" />
                          )}
                        </td>
                        <td className="td-cell text-xs">
                          <div className="text-ink-primary">{formatDateTime(b.createdAt)}</div>
                          <div className="text-[11px] text-ink-muted">{formatRelativeTime(b.createdAt)}</div>
                        </td>
                        <td className="td-cell text-xs tabular-nums text-ink-secondary">
                          {b.tableCount} bảng · {b.totalRows.toLocaleString('vi-VN')} dòng
                        </td>
                        <td className="td-cell font-mono text-xs tabular-nums text-ink-secondary">
                          {formatBytes(b.sizeBytes)}
                        </td>
                        <td className="td-cell text-right">
                          <button
                            type="button"
                            disabled={restoringTarget !== null || runningBackup}
                            onClick={() => handleRestoreStored(b)}
                            className="btn-secondary text-amber-800 border-amber-300 bg-amber-50 hover:bg-amber-100 px-3 py-1.5 text-xs"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            {restoringTarget === b.filename ? 'Đang khôi phục...' : 'Khôi phục bản này'}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Option 2: Upload & Restore from Local File */}
          <form onSubmit={handleRestoreUpload} className="panel p-5 space-y-4">
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
                <Upload className="w-4.5 h-4.5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-ink-primary">2. Khôi phục từ tệp sao lưu trên máy tính</h2>
                <p className="text-xs text-ink-muted">
                  Tải lên tệp sao lưu (<code className="font-mono">.json.gz</code> hoặc <code className="font-mono">.json</code>) đã tải về trước đó để khôi phục toàn bộ dữ liệu hệ thống.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <input
                ref={fileInputRef}
                type="file"
                accept=".gz,.json,.json.gz"
                onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                className="text-xs text-ink-secondary file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-line file:text-xs file:font-medium file:bg-slate-50 file:text-ink-primary hover:file:bg-slate-100 cursor-pointer"
              />
              <button
                type="submit"
                disabled={!uploadFile || restoringTarget !== null || runningBackup}
                className="btn-secondary text-amber-800 border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-50"
              >
                <RotateCcw className="w-4 h-4" />
                {restoringTarget === '__UPLOAD__' ? 'Đang khôi phục...' : 'Khôi phục từ tệp đã chọn'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
