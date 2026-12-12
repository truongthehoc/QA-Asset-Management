import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle, XCircle, RefreshCw, Sliders, Search, X } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useDialog } from '../contexts/DialogContext';
import { PageHeader, SeverityBadge, AlertStatusBadge, Badge } from '../components/UiPrimitives';
import { formatDateTime } from '../utils/format';

const normalizeText = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

const matchesQuery = (fields: Array<string | null | undefined>, query: string) => {
  const q = query.trim();
  if (!q) return true;
  const hay = fields.filter(Boolean).join(' ');
  const lowerQ = q.toLowerCase();
  if (hay.toLowerCase().includes(lowerQ)) return true;
  return normalizeText(hay).includes(normalizeText(q));
};

export const AlertsPage: React.FC = () => {
  const { can } = useAuth();
  const { prompt } = useDialog();
  const [searchParams] = useSearchParams();
  const focusedAlertId = searchParams.get('alertId') || '';
  const focusedChangeId = searchParams.get('changeId') || '';
  const initialTab =
    searchParams.get('tab') === 'alerts' || focusedAlertId
      ? 'alerts'
      : searchParams.get('tab') === 'rules'
        ? 'rules'
        : 'changes';
  const [tab, setTab] = useState<'changes' | 'alerts' | 'rules'>(initialTab);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [changes, setChanges] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [changeSearch, setChangeSearch] = useState('');
  const [changeStatusFilter, setChangeStatusFilter] = useState('');
  const [changeSevFilter, setChangeSevFilter] = useState('');
  const [alertSearch, setAlertSearch] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [sevFilter, setSevFilter] = useState('');
  const [ruleSearch, setRuleSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [aRes, cRes, rRes] = await Promise.all([
        api.get('/alerts', { params: { ...(catFilter ? { category: catFilter } : {}), ...(sevFilter ? { severity: sevFilter } : {}) } }),
        api.get('/alerts/changes'),
        api.get('/alerts/rules'),
      ]);
      setAlerts(aRes.data);
      setChanges(cRes.data);
      setRules(rRes.data);
    } catch (err: any) {
      if (!silent) {
        setNotice({
          type: 'err',
          text: err?.response?.data?.message || 'Không thể tải danh sách cảnh báo. Vui lòng thử lại.',
        });
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const onRealtime = () => load(true);
    window.addEventListener('itam:realtime-update', onRealtime);
    return () => window.removeEventListener('itam:realtime-update', onRealtime);
  }, [catFilter, sevFilter]);

  useEffect(() => {
    const qTab = searchParams.get('tab');
    const qAlertId = searchParams.get('alertId');
    const qChangeId = searchParams.get('changeId');
    if (qChangeId || qTab === 'changes') {
      setTab('changes');
    } else if (qAlertId || qTab === 'alerts') {
      setTab('alerts');
    } else if (qTab === 'rules') {
      setTab('rules');
    }
  }, [searchParams]);

  useEffect(() => {
    if (focusedAlertId && tab === 'alerts' && alerts.length > 0) {
      const el = document.getElementById(`alert-row-${focusedAlertId}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusedAlertId, tab, alerts]);

  useEffect(() => {
    if (focusedChangeId && tab === 'changes' && changes.length > 0) {
      const el = document.getElementById(`change-row-${focusedChangeId}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusedChangeId, tab, changes]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 3000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const handleVerifyChange = async (change: any, decision: 'APPROVED' | 'REJECTED') => {
    const notes = await prompt({
      title: decision === 'APPROVED' ? 'Xác nhận thay đổi & Cập nhật Baseline' : 'Từ chối thay đổi cấu hình',
      message: (
        <div className="space-y-2">
          <div>
            {decision === 'APPROVED'
              ? 'Xác nhận thay đổi cấu hình dưới đây và CẬP NHẬT Baseline mới?'
              : 'Từ chối thay đổi cấu hình dưới đây và giữ nguyên Baseline cũ?'}
          </div>
          <div className="p-2.5 rounded-lg bg-brand-soft/60 border border-sky-200/80 text-xs space-y-1">
            <div>
              <span className="text-ink-muted">Thành phần: </span>
              <span className="font-bold text-brand">{change.component}</span>
            </div>
            <div>
              <span className="text-ink-muted">Trước: </span>
              <span className="font-medium text-brand/85 line-through">{change.previousValue}</span>
            </div>
            <div>
              <span className="text-ink-muted">Sau: </span>
              <span className="font-semibold text-brand">{change.newValue}</span>
            </div>
          </div>
        </div>
      ),
      defaultValue:
        decision === 'APPROVED'
          ? 'Đã xác minh thay đổi hợp lệ, cập nhật Baseline'
          : 'Chưa được phê duyệt, cần kiểm tra máy trạm',
      inputLabel: 'Ghi chú xác minh',
      confirmLabel: decision === 'APPROVED' ? 'Duyệt & Cập nhật' : 'Xác nhận từ chối',
      tone: decision === 'APPROVED' ? 'primary' : 'danger',
      multiline: true,
    });
    if (notes === null) return;
    try {
      await api.post(`/alerts/changes/${change.id}/verify`, {
        decision,
        notes,
        updateBaseline: decision === 'APPROVED',
      });
      const assetLabel = change.asset?.name
        ? `${change.asset.name} (${change.asset.assetCode})`
        : change.asset?.assetCode || change.agent?.hostname;
      setNotice({
        type: 'ok',
        text:
          decision === 'APPROVED'
            ? `Đã xác minh và cập nhật Baseline cho ${assetLabel}.`
            : `Đã từ chối thay đổi trên ${assetLabel}; Baseline cũ được giữ nguyên.`,
      });
      load(true);
      window.dispatchEvent(new Event('itam:refresh-badges'));
    } catch (err: any) {
      setNotice({
        type: 'err',
        text: err?.response?.data?.message || 'Không thể xác minh thay đổi cấu hình. Vui lòng thử lại.',
      });
    }
  };

  const handleAlertStatus = async (alertId: string, status: string) => {
    const notes = await prompt({
      title: 'Cập nhật trạng thái cảnh báo',
      message: 'Nhập ghi chú xử lý cảnh báo (có thể để trống nếu không cần ghi chú thêm).',
      defaultValue: '',
      inputLabel: 'Ghi chú xử lý (tùy chọn)',
      placeholder: 'Nhập ghi chú xử lý...',
      confirmLabel: 'Cập nhật',
      tone: 'primary',
    });
    if (notes === null) return;
    try {
      await api.patch(`/alerts/${alertId}/status`, { status, notes });
      setNotice({ type: 'ok', text: 'Đã cập nhật trạng thái cảnh báo.' });
      load(true);
      window.dispatchEvent(new Event('itam:refresh-badges'));
    } catch (err: any) {
      setNotice({
        type: 'err',
        text: err?.response?.data?.message || 'Không thể cập nhật trạng thái cảnh báo.',
      });
    }
  };

  const handleRuleUpdate = async (rule: any, patch: any) => {
    try {
      await api.patch(`/alerts/rules/${rule.id}`, patch);
      setNotice({ type: 'ok', text: `Đã cập nhật quy tắc "${rule.name}".` });
      load(true);
    } catch (err: any) {
      setNotice({
        type: 'err',
        text: err?.response?.data?.message || 'Không thể cập nhật quy tắc cảnh báo.',
      });
    }
  };

  const pendingChanges = useMemo(() => changes.filter((c) => c.status === 'PENDING'), [changes]);

  const filteredChanges = useMemo(() => {
    return changes.filter((ch) => {
      if (changeStatusFilter && ch.status !== changeStatusFilter) return false;
      if (changeSevFilter && ch.severity !== changeSevFilter) return false;
      return matchesQuery(
        [
          ch.asset?.name,
          ch.asset?.assetCode,
          ch.asset?.hostname,
          ch.agent?.hostname,
          ch.component,
          ch.previousValue,
          ch.newValue,
          ch.verifyNotes,
          ch.verifiedBy?.fullName,
        ],
        changeSearch,
      );
    });
  }, [changes, changeSearch, changeStatusFilter, changeSevFilter]);

  const filteredAlerts = useMemo(() => {
    return alerts.filter((al) =>
      matchesQuery(
        [
          al.title,
          al.message,
          al.component,
          al.source,
          al.asset?.name,
          al.asset?.assetCode,
          al.asset?.hostname,
          al.agent?.hostname,
        ],
        alertSearch,
      ),
    );
  }, [alerts, alertSearch]);

  const filteredRules = useMemo(() => {
    return rules.filter((r) => matchesQuery([r.code, r.name, r.description, r.category], ruleSearch));
  }, [rules, ruleSearch]);

  const hasChangeFilters = Boolean(changeSearch.trim() || changeStatusFilter || changeSevFilter);
  const hasAlertFilters = Boolean(alertSearch.trim() || catFilter || sevFilter);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Cảnh báo & Xác minh thay đổi cấu hình"
        subtitle="Mọi sai lệch giữa Snapshot thực tế và Baseline chuẩn được ghi nhận độc lập. Baseline chỉ cập nhật khi IT xác nhận."
        actions={
          <button onClick={() => load()} className="btn-secondary">
            <RefreshCw className="w-4 h-4" /> Làm mới
          </button>
        }
      />

      {notice && (
        <div
          className={`p-3 rounded-md border text-sm ${
            notice.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="flex gap-1 border-b border-line overflow-x-auto">
        <button onClick={() => setTab('changes')} className={`px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap ${tab === 'changes' ? 'border-brand text-brand' : 'border-transparent text-ink-secondary'}`}>
          Sai lệch cấu hình chờ xác minh ({pendingChanges.length} / {changes.length})
        </button>
        <button onClick={() => setTab('alerts')} className={`px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap ${tab === 'alerts' ? 'border-brand text-brand' : 'border-transparent text-ink-secondary'}`}>
          Tất cả cảnh báo ({alerts.length})
        </button>
        <button onClick={() => setTab('rules')} className={`px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap flex items-center gap-1.5 ${tab === 'rules' ? 'border-brand text-brand' : 'border-transparent text-ink-secondary'}`}>
          <Sliders className="w-3.5 h-3.5" /> Quy tắc & Mức độ cảnh báo ({rules.length})
        </button>
      </div>

      {/* TAB 1: CONFIG DRIFT VERIFICATION (SRS 5.4 & 5.5) */}
      {tab === 'changes' && (
        <div className="space-y-3">
          <div className="panel p-3 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={changeSearch}
                onChange={(e) => setChangeSearch(e.target.value)}
                placeholder="Tìm tên tài sản, mã TS, hostname, thành phần, cấu hình..."
                className="input-field pl-9 pr-8 text-xs w-full"
              />
              {changeSearch && (
                <button
                  type="button"
                  onClick={() => setChangeSearch('')}
                  aria-label="Xóa từ khóa tìm kiếm"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink-primary"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <select
              value={changeStatusFilter}
              onChange={(e) => setChangeStatusFilter(e.target.value)}
              className="input-field w-44 text-xs"
            >
              <option value="">Tất cả trạng thái</option>
              <option value="PENDING">Chờ xác minh</option>
              <option value="APPROVED">Đã duyệt Baseline</option>
              <option value="REJECTED">Đã từ chối</option>
            </select>
            <select
              value={changeSevFilter}
              onChange={(e) => setChangeSevFilter(e.target.value)}
              className="input-field w-40 text-xs"
            >
              <option value="">Tất cả mức độ</option>
              <option value="CRITICAL">Nghiêm trọng</option>
              <option value="HIGH">Cao</option>
              <option value="MEDIUM">Trung bình</option>
              <option value="INFO">Thông tin</option>
            </select>
            {hasChangeFilters && (
              <div className="flex items-center gap-2 text-xs text-ink-muted ml-auto">
                <span>
                  Hiển thị <strong className="text-ink-primary">{filteredChanges.length}</strong> / {changes.length}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setChangeSearch('');
                    setChangeStatusFilter('');
                    setChangeSevFilter('');
                  }}
                  className="text-brand hover:underline font-medium"
                >
                  Xóa bộ lọc
                </button>
              </div>
            )}
          </div>

          <div className="panel overflow-hidden">
            {/* Mobile Card View */}
            <div className="md:hidden divide-y divide-line">
              {loading ? (
                <div className="p-8 text-center text-xs text-ink-muted">Đang tải dữ liệu thay đổi cấu hình...</div>
              ) : filteredChanges.length === 0 ? (
                <div className="p-8 text-center text-xs text-ink-muted">
                  {hasChangeFilters ? 'Không tìm thấy thay đổi cấu hình phù hợp.' : 'Không có thay đổi cấu hình nào.'}
                </div>
              ) : (
                filteredChanges.map((ch) => {
                  const hostname = ch.agent?.hostname || ch.asset?.hostname;
                  return (
                    <div key={ch.id} className={`p-3.5 space-y-2 ${ch.status === 'PENDING' ? 'bg-amber-50/30' : ''}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          {ch.asset ? (
                            <>
                              <Link to={`/assets/${ch.asset.id}`} className="text-xs font-bold text-brand hover:underline block truncate">
                                {ch.asset.name || ch.asset.assetCode}
                              </Link>
                              <div className="font-mono text-[11px] text-ink-muted mt-0.5">
                                {ch.asset.assetCode}
                                {hostname ? ` · ${hostname}` : ''}
                              </div>
                            </>
                          ) : (
                            <span className="font-mono text-xs font-semibold text-ink-primary block">{hostname || '—'}</span>
                          )}
                          <span className="text-[11px] font-semibold text-ink-primary inline-block mt-1">{ch.component}</span>
                        </div>
                        <SeverityBadge severity={ch.severity} />
                      </div>
                      <div className="text-xs space-y-1">
                        <div className="px-2 py-1 rounded bg-red-50/60 text-slate-600">Trước: {ch.previousValue}</div>
                        <div className="px-2 py-1 rounded bg-emerald-50/70 font-medium text-ink-primary">Sau: {ch.newValue}</div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <Badge
                          label={ch.status === 'PENDING' ? 'Chờ xác minh' : ch.status === 'APPROVED' ? 'Đã duyệt Baseline' : 'Đã từ chối'}
                          cls={ch.status === 'PENDING' ? 'bg-amber-50 text-amber-800 border-amber-200' : ch.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}
                        />
                        <span className="text-[11px] font-mono text-ink-muted">{formatDateTime(ch.detectedAt)}</span>
                      </div>
                      {ch.status === 'PENDING' && can('alerts.verify') && (
                        <div className="flex gap-2 pt-1">
                          <button onClick={() => handleVerifyChange(ch, 'APPROVED')} className="btn-primary flex-1 justify-center py-1.5 text-xs">
                            <CheckCircle className="w-3.5 h-3.5" /> Duyệt
                          </button>
                          <button onClick={() => handleVerifyChange(ch, 'REJECTED')} className="btn-danger flex-1 justify-center py-1.5 text-xs">
                            <XCircle className="w-3.5 h-3.5" /> Từ chối
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className="th-cell w-12 text-center">STT</th>
                    <th className="th-cell">Tài sản / Hostname</th>
                    <th className="th-cell">Thành phần</th>
                    <th className="th-cell">Baseline đã duyệt (Trước)</th>
                    <th className="th-cell">Snapshot thực tế (Sau)</th>
                    <th className="th-cell">Mức độ / Trạng thái</th>
                    <th className="th-cell">Thời điểm</th>
                    <th className="th-cell text-right">Xác minh IT</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="td-cell text-center text-ink-muted py-10">
                        Đang tải dữ liệu thay đổi cấu hình...
                      </td>
                    </tr>
                  ) : filteredChanges.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="td-cell text-center text-ink-muted py-10">
                        {hasChangeFilters ? 'Không tìm thấy thay đổi cấu hình phù hợp.' : 'Không có thay đổi cấu hình nào.'}
                      </td>
                    </tr>
                  ) : (
                    filteredChanges.map((ch, idx) => {
                      const hostname = ch.agent?.hostname || ch.asset?.hostname;
                      return (
                        <tr
                          key={ch.id}
                          id={`change-row-${ch.id}`}
                          className={
                            focusedChangeId === ch.id
                              ? 'bg-sky-50/90 ring-2 ring-inset ring-brand/40 transition-colors'
                              : ch.status === 'PENDING'
                                ? 'bg-amber-50/30'
                                : 'hover:bg-slate-50/70'
                          }
                        >
                          <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                          <td className="td-cell">
                            {ch.asset ? (
                              <>
                                <Link to={`/assets/${ch.asset.id}`} className="text-xs font-semibold text-brand hover:underline block">
                                  {ch.asset.name || ch.asset.assetCode}
                                </Link>
                                <div className="font-mono text-[11px] text-ink-secondary mt-0.5">
                                  <span>{ch.asset.assetCode}</span>
                                  {hostname && <span className="text-ink-muted"> · {hostname}</span>}
                                </div>
                              </>
                            ) : (
                              <span className="font-mono text-xs font-semibold text-ink-primary block">{hostname || '—'}</span>
                            )}
                          </td>
                          <td className="td-cell font-semibold text-xs">{ch.component}</td>
                          <td className="td-cell text-xs text-slate-600 bg-red-50/30">{ch.previousValue}</td>
                          <td className="td-cell text-xs font-medium text-ink-primary bg-emerald-50/40">{ch.newValue}</td>
                          <td className="td-cell">
                            <div className="flex flex-col gap-1 items-start">
                              <SeverityBadge severity={ch.severity} />
                              <Badge
                                label={ch.status === 'PENDING' ? 'Chờ xác minh' : ch.status === 'APPROVED' ? 'Đã duyệt Baseline' : 'Đã từ chối'}
                                cls={ch.status === 'PENDING' ? 'bg-amber-50 text-amber-800 border-amber-200' : ch.status === 'APPROVED' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}
                              />
                            </div>
                            {ch.verifyNotes && <div className="text-[11px] text-ink-muted mt-1">{ch.verifiedBy?.fullName}: {ch.verifyNotes}</div>}
                          </td>
                          <td className="td-cell text-xs text-ink-secondary">{formatDateTime(ch.detectedAt)}</td>
                          <td className="td-cell text-right">
                            {ch.status === 'PENDING' && can('alerts.verify') && (
                              <div className="inline-flex gap-1.5">
                                <button onClick={() => handleVerifyChange(ch, 'APPROVED')} className="btn-primary px-2.5 py-1 text-xs">
                                  <CheckCircle className="w-3.5 h-3.5" /> Duyệt & Cập nhật Baseline
                                </button>
                                <button onClick={() => handleVerifyChange(ch, 'REJECTED')} className="btn-secondary px-2.5 py-1 text-xs">
                                  <XCircle className="w-3.5 h-3.5" /> Từ chối
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: ALL ALERTS */}
      {tab === 'alerts' && (
        <div className="space-y-3">
          <div className="panel p-3 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={alertSearch}
                onChange={(e) => setAlertSearch(e.target.value)}
                placeholder="Tìm tiêu đề, nội dung, tên tài sản, mã TS, hostname..."
                className="input-field pl-9 pr-8 text-xs w-full"
              />
              {alertSearch && (
                <button
                  type="button"
                  onClick={() => setAlertSearch('')}
                  aria-label="Xóa từ khóa tìm kiếm"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink-primary"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className="input-field w-48 text-xs">
              <option value="">Tất cả nhóm cảnh báo</option>
              <option value="CONFIG_CHANGE">Thay đổi cấu hình</option>
              <option value="AGENT_OFFLINE">Agent Offline</option>
              <option value="WARRANTY">Bảo hành</option>
              <option value="SOFTWARE">Phần mềm</option>
              <option value="DISCOVERY">Thiết bị mới</option>
              <option value="SECURITY">An toàn / Định danh</option>
            </select>
            <select value={sevFilter} onChange={(e) => setSevFilter(e.target.value)} className="input-field w-44 text-xs">
              <option value="">Tất cả mức độ</option>
              <option value="CRITICAL">Nghiêm trọng</option>
              <option value="HIGH">Cao</option>
              <option value="MEDIUM">Trung bình</option>
              <option value="INFO">Thông tin</option>
            </select>
            {hasAlertFilters && (
              <div className="flex items-center gap-2 text-xs text-ink-muted ml-auto">
                <span>
                  Hiển thị <strong className="text-ink-primary">{filteredAlerts.length}</strong> / {alerts.length}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAlertSearch('');
                    setCatFilter('');
                    setSevFilter('');
                  }}
                  className="text-brand hover:underline font-medium"
                >
                  Xóa bộ lọc
                </button>
              </div>
            )}
          </div>

          <div className="panel overflow-hidden">
            {/* Mobile Card View */}
            <div className="md:hidden divide-y divide-line">
              {loading ? (
                <div className="p-8 text-center text-xs text-ink-muted">Đang tải danh sách cảnh báo...</div>
              ) : filteredAlerts.length === 0 ? (
                <div className="p-8 text-center text-xs text-ink-muted">
                  {hasAlertFilters ? 'Không tìm thấy cảnh báo phù hợp.' : 'Không có cảnh báo nào.'}
                </div>
              ) : (
                filteredAlerts.map((al) => (
                  <div
                    key={al.id}
                    className={`p-3.5 space-y-2 ${
                      focusedAlertId === al.id ? 'bg-sky-50/90 ring-2 ring-inset ring-brand/40' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <SeverityBadge severity={al.severity} />
                      <AlertStatusBadge status={al.status} />
                    </div>
                    <div className="text-xs font-semibold text-ink-primary">{al.title}</div>
                    <div className="text-xs text-ink-secondary">{al.message}</div>
                    <div className="flex items-start justify-between gap-2 text-[11px] text-ink-muted">
                      <div className="min-w-0">
                        {al.asset ? (
                          <>
                            <Link to={`/assets/${al.asset.id}`} className="font-semibold text-brand hover:underline block truncate">
                              {al.asset.name || al.asset.assetCode}
                            </Link>
                            <div className="font-mono text-[11px] text-ink-muted">
                              {al.asset.assetCode}
                              {al.source ? ` · ${al.source}` : ''}
                            </div>
                          </>
                        ) : (
                          <span>{al.source || '—'}</span>
                        )}
                      </div>
                      <span className="font-mono shrink-0">{formatDateTime(al.detectedAt)}</span>
                    </div>
                    <div className="pt-1">
                      <select
                        value={al.status}
                        onChange={(e) => handleAlertStatus(al.id, e.target.value)}
                        className="input-field py-1.5 text-xs w-full"
                      >
                        <option value="NEW">Mới</option>
                        <option value="ACKNOWLEDGED">Đã tiếp nhận</option>
                        <option value="IN_PROGRESS">Đang xử lý</option>
                        <option value="CONFIRMED">Đã xác nhận</option>
                        <option value="CLOSED">Đã đóng</option>
                        <option value="IGNORED">Bỏ qua</option>
                      </select>
                    </div>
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
                    <th className="th-cell">Mức độ</th>
                    <th className="th-cell">Nội dung cảnh báo</th>
                    <th className="th-cell">Tài sản / Nguồn</th>
                    <th className="th-cell">Trạng thái</th>
                    <th className="th-cell">Thời điểm</th>
                    <th className="th-cell text-right">Cập nhật trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="td-cell text-center text-ink-muted py-10">
                        Đang tải danh sách cảnh báo...
                      </td>
                    </tr>
                  ) : filteredAlerts.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="td-cell text-center text-ink-muted py-10">
                        {hasAlertFilters ? 'Không tìm thấy cảnh báo phù hợp.' : 'Không có cảnh báo nào.'}
                      </td>
                    </tr>
                  ) : (
                    filteredAlerts.map((al, idx) => (
                      <tr
                        key={al.id}
                        id={`alert-row-${al.id}`}
                        className={
                          focusedAlertId === al.id
                            ? 'bg-sky-50/90 ring-2 ring-inset ring-brand/40 transition-colors'
                            : 'hover:bg-slate-50/70'
                        }
                      >
                        <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                        <td className="td-cell"><SeverityBadge severity={al.severity} /></td>
                        <td className="td-cell max-w-md">
                          <div className="font-medium text-ink-primary">{al.title}</div>
                          <div className="text-xs text-ink-secondary mt-0.5">{al.message}</div>
                        </td>
                        <td className="td-cell text-xs">
                          {al.asset ? (
                            <>
                              <Link to={`/assets/${al.asset.id}`} className="font-semibold text-brand hover:underline block">
                                {al.asset.name || al.asset.assetCode}
                              </Link>
                              <div className="font-mono text-[11px] text-ink-secondary mt-0.5">
                                <span>{al.asset.assetCode}</span>
                                {al.source && <span className="text-ink-muted"> · {al.source}</span>}
                              </div>
                            </>
                          ) : (
                            <span className="text-ink-muted">{al.source || '—'}</span>
                          )}
                        </td>
                        <td className="td-cell"><AlertStatusBadge status={al.status} /></td>
                        <td className="td-cell text-xs text-ink-secondary">{formatDateTime(al.detectedAt)}</td>
                        <td className="td-cell text-right">
                          <select
                            value={al.status}
                            onChange={(e) => handleAlertStatus(al.id, e.target.value)}
                            className="input-field py-1 text-xs w-36"
                          >
                            <option value="NEW">Mới</option>
                            <option value="ACKNOWLEDGED">Đã tiếp nhận</option>
                            <option value="IN_PROGRESS">Đang xử lý</option>
                            <option value="CONFIRMED">Đã xác nhận</option>
                            <option value="CLOSED">Đã đóng</option>
                            <option value="IGNORED">Bỏ qua</option>
                          </select>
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

      {/* TAB 3: CONFIGURABLE ALERT RULES (SRS 5.6) */}
      {tab === 'rules' && (
        <div className="panel overflow-hidden">
          <div className="px-4 py-3 border-b border-line flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-ink-secondary">
              Theo SRS Mục 5.6: Mức độ cảnh báo phải cấu hình được theo chính sách đơn vị, không cố định cứng trong mã nguồn.
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={ruleSearch}
                onChange={(e) => setRuleSearch(e.target.value)}
                placeholder="Tìm mã quy tắc, tên, mô tả..."
                className="input-field pl-9 pr-8 text-xs w-full"
              />
              {ruleSearch && (
                <button
                  type="button"
                  onClick={() => setRuleSearch('')}
                  aria-label="Xóa từ khóa tìm kiếm"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink-primary"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th-cell w-12 text-center">STT</th>
                  <th className="th-cell">Mã quy tắc</th>
                  <th className="th-cell">Tên quy tắc & Mô tả</th>
                  <th className="th-cell">Mức độ cảnh báo</th>
                  <th className="th-cell">Kích hoạt</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={5} className="td-cell text-center text-ink-muted py-10">
                      Đang tải quy tắc cảnh báo...
                    </td>
                  </tr>
                ) : filteredRules.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="td-cell text-center text-ink-muted py-10">
                      Không tìm thấy quy tắc phù hợp.
                    </td>
                  </tr>
                ) : (
                  filteredRules.map((r, idx) => (
                    <tr key={r.id}>
                      <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                      <td className="td-cell font-mono text-xs font-semibold">{r.code}</td>
                      <td className="td-cell text-xs">
                        <div className="font-medium text-ink-primary">{r.name}</div>
                        <div className="text-ink-muted">{r.description}</div>
                      </td>
                      <td className="td-cell">
                        <select
                          disabled={!can('admin.settings')}
                          value={r.severity}
                          onChange={(e) => handleRuleUpdate(r, { severity: e.target.value })}
                          className="input-field py-1 text-xs w-36"
                        >
                          <option value="INFO">Thông tin</option>
                          <option value="MEDIUM">Trung bình</option>
                          <option value="HIGH">Cao</option>
                          <option value="CRITICAL">Nghiêm trọng</option>
                        </select>
                      </td>
                      <td className="td-cell">
                        <input
                          type="checkbox"
                          disabled={!can('admin.settings')}
                          checked={r.isEnabled}
                          onChange={(e) => handleRuleUpdate(r, { isEnabled: e.target.checked })}
                          className="w-4 h-4 accent-brand"
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
