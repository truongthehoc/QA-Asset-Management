import React, { useEffect, useState } from 'react';
import { Shield, Search, RefreshCw, AlertCircle, X } from 'lucide-react';
import { api } from '../../api/client';
import { PageHeader } from '../../components/UiPrimitives';
import { formatDateTime, formatAuditAction } from '../../utils/format';

const ENTITY_LABELS: Record<string, string> = {
  Asset: 'Tài sản',
  User: 'Người dùng',
  DeviceAgent: 'Windows Agent',
  AlertEvent: 'Cảnh báo',
  AlertRule: 'Quy tắc cảnh báo',
  SystemSetting: 'Cấu hình hệ thống',
  EnrollmentToken: 'Enrollment Token',
  InventorySession: 'Kiểm kê',
  SoftwareLicense: 'Bản quyền phần mềm',
  Contract: 'Hợp đồng',
  MaintenanceTicket: 'Bảo trì & sửa chữa',
  AssetTransfer: 'Điều chuyển tài sản',
  Department: 'Phòng ban',
};

export const AuditLogsPage: React.FC = () => {
  const [logs, setLogs] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [entityType, setEntityType] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const load = async (searchOverride?: string, entityOverride?: string) => {
    setLoading(true);
    setLoadError('');
    try {
      const qSearch = searchOverride !== undefined ? searchOverride : search;
      const qEntity = entityOverride !== undefined ? entityOverride : entityType;
      const params: any = { limit: 200 };
      if (qSearch.trim()) params.search = qSearch.trim();
      if (qEntity) params.entityType = qEntity;
      const res = await api.get('/admin/audit-logs', { params });
      setLogs(res.data || []);
    } catch (err: any) {
      setLoadError(err?.response?.data?.message || 'Không thể tải nhật ký hệ thống.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [entityType]);

  const hasFilters = Boolean(search.trim() || entityType);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Nhật ký hệ thống (Audit Log)"
        subtitle="Ghi nhận toàn bộ thao tác quan trọng (đăng nhập, duyệt tài sản, đổi mã, điều chuyển, xác minh Baseline, thay đổi cấu hình)."
        actions={
          <button onClick={() => load()} className="btn-secondary">
            <RefreshCw className="w-4 h-4" /> Làm mới
          </button>
        }
      />

      {loadError && (
        <div className="p-3 rounded-md border bg-red-50 border-red-200 text-red-700 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      <div className="panel p-3.5 flex flex-wrap gap-3 items-center">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            load();
          }}
          className="relative flex-1 min-w-[240px]"
        >
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo người thực hiện, hành động, giá trị, lý do..."
            className="input-field pl-9 pr-8"
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                load('', entityType);
              }}
              aria-label="Xóa từ khóa"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink-primary"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </form>
        <select value={entityType} onChange={(e) => setEntityType(e.target.value)} className="input-field w-48">
          <option value="">Tất cả đối tượng</option>
          <option value="Asset">Tài sản</option>
          <option value="User">Người dùng</option>
          <option value="DeviceAgent">Windows Agent</option>
          <option value="AlertEvent">Cảnh báo</option>
          <option value="SystemSetting">Cấu hình hệ thống</option>
          <option value="EnrollmentToken">Enrollment Token</option>
          <option value="InventorySession">Kiểm kê</option>
        </select>
        <button onClick={() => load()} className="btn-secondary">Lọc</button>
        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setEntityType('');
              load('', '');
            }}
            className="text-xs text-brand hover:underline font-medium"
          >
            Xóa bộ lọc
          </button>
        )}
      </div>

      <div className="panel overflow-hidden">
        <div className="px-4 py-2.5 border-b border-line flex items-center gap-2 text-xs text-ink-secondary bg-slate-50/60">
          <Shield className="w-4 h-4 text-brand shrink-0" />
          Nhật ký kiểm toán bất biến theo SRS Mục 9.2 — không cho phép chỉnh sửa hay xóa bản ghi.
        </div>
        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-line">
          {loading ? (
            <div className="p-8 text-center text-xs text-ink-muted">Đang tải nhật ký hệ thống...</div>
          ) : logs.length === 0 ? (
            <div className="p-8 text-center text-xs text-ink-muted">Không có bản ghi nhật ký phù hợp.</div>
          ) : (
            logs.map((l) => (
              <div key={l.id} className="p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-brand">{formatAuditAction(l.action)}</span>
                  <span className="text-[11px] font-mono text-ink-muted">{formatDateTime(l.createdAt)}</span>
                </div>
                <div className="text-xs text-ink-primary">
                  <span className="font-medium">{l.actorName}</span>
                  <span className="text-ink-muted"> · {ENTITY_LABELS[l.entityType] || l.entityType}</span>
                </div>
                {(l.oldValue || l.newValue) && (
                  <div className="text-[11px] text-ink-secondary bg-slate-50 rounded p-2 break-words">
                    {l.oldValue ? `${l.oldValue} → ` : ''}{l.newValue || ''}
                  </div>
                )}
                {l.reason && <div className="text-[11px] text-ink-muted">Lý do: {l.reason}</div>}
              </div>
            ))
          )}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className="th-cell w-12 text-center">STT</th>
                <th className="th-cell">Thời điểm</th>
                <th className="th-cell">Người thực hiện</th>
                <th className="th-cell">Hành động</th>
                <th className="th-cell">Đối tượng</th>
                <th className="th-cell">Giá trị thay đổi</th>
                <th className="th-cell">Lý do</th>
                <th className="th-cell">IP</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="td-cell text-center text-ink-muted py-8">Đang tải nhật ký hệ thống...</td></tr>
              ) : logs.length === 0 ? (
                <tr><td colSpan={8} className="td-cell text-center text-ink-muted py-8">Không có bản ghi nhật ký phù hợp.</td></tr>
              ) : (
                logs.map((l, idx) => (
                  <tr key={l.id} className="hover:bg-slate-50/70">
                    <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                    <td className="td-cell text-xs whitespace-nowrap">{formatDateTime(l.createdAt)}</td>
                    <td className="td-cell text-xs font-medium">{l.actorName}</td>
                    <td className="td-cell text-xs font-semibold text-brand">{formatAuditAction(l.action)}</td>
                    <td className="td-cell text-xs">{ENTITY_LABELS[l.entityType] || l.entityType}</td>
                    <td className="td-cell text-xs max-w-xs truncate" title={`${l.oldValue || ''} -> ${l.newValue || ''}`}>
                      {l.oldValue ? `${l.oldValue} → ` : ''}
                      {l.newValue || '—'}
                    </td>
                    <td className="td-cell text-xs text-ink-secondary">{l.reason || '—'}</td>
                    <td className="td-cell font-mono text-xs text-ink-muted">{l.ipAddress || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
