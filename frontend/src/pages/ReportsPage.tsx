import React, { useEffect, useState } from 'react';
import { Download, Printer, RefreshCw, AlertCircle } from 'lucide-react';
import { api, downloadAuthorizedFile } from '../api/client';
import { PageHeader, Badge, InventoryStatusBadge, SeverityBadge } from '../components/UiPrimitives';
import { formatVnd, formatDate, formatDateTime, MAINTENANCE_STATUS_META } from '../utils/format';

const CHANGE_STATUS_META: Record<string, { label: string; cls: string }> = {
  PENDING: { label: 'Chờ xác minh', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  APPROVED: { label: 'Đã duyệt', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  REJECTED: { label: 'Đã từ chối', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  IGNORED: { label: 'Bỏ qua', cls: 'bg-slate-100 text-slate-500 border-slate-200' },
};

export const ReportsPage: React.FC = () => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exportErr, setExportErr] = useState('');
  const [tab, setTab] = useState<'dept' | 'warranty' | 'changes' | 'maintenance' | 'inventory'>('dept');

  const load = () => {
    setLoading(true);
    setError('');
    api
      .get('/reports/summary')
      .then((r) => setData(r.data))
      .catch((err) => setError(err?.response?.data?.message || 'Không thể tải dữ liệu báo cáo. Vui lòng thử lại.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleExport = async (url: string, filename: string) => {
    setExportErr('');
    try {
      await downloadAuthorizedFile(url, filename);
    } catch (err: any) {
      setExportErr(err?.message || 'Không thể xuất tệp báo cáo. Vui lòng thử lại.');
    }
  };

  if (loading && !data) {
    return <div className="py-12 text-center text-sm text-ink-secondary">Đang tổng hợp dữ liệu báo cáo...</div>;
  }

  if (error && !data) {
    return (
      <div className="panel p-8 text-center space-y-3">
        <div className="w-10 h-10 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
          <AlertCircle className="w-5 h-5" />
        </div>
        <div className="text-sm font-semibold text-ink-primary">Không tải được báo cáo</div>
        <div className="text-xs text-ink-secondary">{error}</div>
        <button type="button" onClick={load} className="btn-secondary text-xs mx-auto">
          <RefreshCw className="w-3.5 h-3.5" /> Thử lại
        </button>
      </div>
    );
  }

  const byDepartment = data?.byDepartment || [];
  const warrantyList = data?.warrantyList || [];
  const configChanges = data?.configChanges || [];
  const maintenances = data?.maintenances || [];
  const inventoryDiscrepancies = data?.inventoryDiscrepancies || [];

  const totalAssetVal = byDepartment.reduce((s: number, d: any) => s + d.totalValue, 0);
  const totalMaintCost = byDepartment.reduce((s: number, d: any) => s + d.maintenanceCost, 0);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Báo cáo quản trị tài sản"
        subtitle="Tổng hợp giá trị tài sản, chi phí bảo trì, hạn bảo hành, lịch sử biến động cấu hình và sai lệch kiểm kê."
        actions={
          <div className="no-print flex items-center gap-2 flex-wrap">
            <button onClick={() => handleExport('/reports/export?type=assets', 'bao-cao-tai-san.csv')} className="btn-secondary text-xs">
              <Download className="w-3.5 h-3.5" /> Xuất DS Tài sản (CSV)
            </button>
            <button onClick={() => handleExport('/reports/export?type=warranty', 'bao-cao-bao-hanh.csv')} className="btn-secondary text-xs">
              <Download className="w-3.5 h-3.5" /> Xuất Bảo hành (CSV)
            </button>
            <button onClick={() => handleExport('/reports/export?type=changes', 'bao-cao-thay-doi-cau-hinh.csv')} className="btn-secondary text-xs">
              <Download className="w-3.5 h-3.5" /> Xuất Thay đổi cấu hình
            </button>
            <button onClick={() => window.print()} className="btn-primary text-xs">
              <Printer className="w-3.5 h-3.5" /> In / Xuất PDF
            </button>
          </div>
        }
      />

      {exportErr && (
        <div className="p-3 rounded-md border bg-red-50 border-red-200 text-red-700 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{exportErr}</span>
        </div>
      )}

      <div className="grid sm:grid-cols-4 gap-3.5">
        <div className="panel p-4">
          <div className="text-xs text-ink-secondary">Tổng giá trị tài sản</div>
          <div className="text-xl font-bold text-ink-primary mt-1 tabular-nums">{formatVnd(totalAssetVal)}</div>
        </div>
        <div className="panel p-4">
          <div className="text-xs text-ink-secondary">Tổng chi phí sửa chữa</div>
          <div className="text-xl font-bold text-amber-700 mt-1 tabular-nums">{formatVnd(totalMaintCost)}</div>
        </div>
        <div className="panel p-4">
          <div className="text-xs text-ink-secondary">Sắp / Đã hết bảo hành</div>
          <div className="text-xl font-bold text-orange-600 mt-1 tabular-nums">{warrantyList.length} thiết bị</div>
        </div>
        <div className="panel p-4">
          <div className="text-xs text-ink-secondary">Sai lệch kiểm kê</div>
          <div className="text-xl font-bold text-red-600 mt-1 tabular-nums">{inventoryDiscrepancies.length} mục</div>
        </div>
      </div>

      <div className="no-print flex gap-1 border-b border-line overflow-x-auto">
        {[
          { id: 'dept', label: 'Giá trị & Chi phí theo phòng ban' },
          { id: 'warranty', label: `Bảo hành (${warrantyList.length})` },
          { id: 'changes', label: `Lịch sử thay đổi cấu hình (${configChanges.length})` },
          { id: 'maintenance', label: `Sửa chữa & Nâng cấp (${maintenances.length})` },
          { id: 'inventory', label: `Sai lệch kiểm kê (${inventoryDiscrepancies.length})` },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as any)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap ${tab === t.id ? 'border-brand text-brand' : 'border-transparent text-ink-secondary'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'dept' && (
        <div className="panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th-cell w-12 text-center">STT</th>
                  <th className="th-cell">Phòng ban / Đơn vị</th>
                  <th className="th-cell text-right">Số lượng tài sản</th>
                  <th className="th-cell text-right">Tổng giá trị mua sắm</th>
                  <th className="th-cell text-right">Chi phí bảo trì lũy kế</th>
                </tr>
              </thead>
              <tbody>
                {byDepartment.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="td-cell text-center text-ink-muted py-10">
                      Chưa có dữ liệu thống kê theo phòng ban.
                    </td>
                  </tr>
                ) : (
                  byDepartment.map((d: any, idx: number) => (
                    <tr key={d.department}>
                      <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                      <td className="td-cell font-medium">{d.department}</td>
                      <td className="td-cell text-right font-mono tabular-nums">{d.count}</td>
                      <td className="td-cell text-right font-mono tabular-nums font-medium">{formatVnd(d.totalValue)}</td>
                      <td className="td-cell text-right font-mono tabular-nums text-amber-700">{formatVnd(d.maintenanceCost)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'warranty' && (
        <div className="panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th-cell w-12 text-center">STT</th>
                  <th className="th-cell">Mã tài sản</th>
                  <th className="th-cell">Tên thiết bị</th>
                  <th className="th-cell">Phòng ban</th>
                  <th className="th-cell">Nhà cung cấp</th>
                  <th className="th-cell">Hết bảo hành</th>
                  <th className="th-cell">Tình trạng</th>
                </tr>
              </thead>
              <tbody>
                {warrantyList.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="td-cell text-center text-ink-muted py-10">
                      Không có thiết bị nào sắp hoặc đã hết hạn bảo hành.
                    </td>
                  </tr>
                ) : (
                  warrantyList.map((w: any, idx: number) => (
                    <tr key={w.assetId}>
                      <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                      <td className="td-cell font-mono text-xs font-semibold">{w.assetCode}</td>
                      <td className="td-cell text-xs font-medium">{w.name}</td>
                      <td className="td-cell text-xs">{w.department}</td>
                      <td className="td-cell text-xs">{w.supplier}</td>
                      <td className="td-cell text-xs font-mono">{formatDate(w.warrantyEndDate)}</td>
                      <td className="td-cell">
                        <Badge
                          label={w.status === 'EXPIRED' ? `Quá hạn ${Math.abs(w.daysLeft)} ngày` : `Còn ${w.daysLeft} ngày`}
                          cls={w.status === 'EXPIRED' ? 'bg-red-50 text-red-700 border-red-200' : 'bg-amber-50 text-amber-800 border-amber-200'}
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

      {tab === 'changes' && (
        <div className="panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th-cell w-12 text-center">STT</th>
                  <th className="th-cell">Thời điểm</th>
                  <th className="th-cell">Tài sản</th>
                  <th className="th-cell">Thành phần</th>
                  <th className="th-cell">Trước → Sau</th>
                  <th className="th-cell">Mức độ</th>
                  <th className="th-cell">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {configChanges.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="td-cell text-center text-ink-muted py-10">
                      Chưa ghi nhận lịch sử thay đổi cấu hình nào.
                    </td>
                  </tr>
                ) : (
                  configChanges.map((c: any, idx: number) => {
                    const stMeta = CHANGE_STATUS_META[c.status] || {
                      label: c.status,
                      cls: 'bg-slate-100 text-slate-700 border-slate-200',
                    };
                    return (
                      <tr key={c.id}>
                        <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                        <td className="td-cell text-xs">{formatDateTime(c.detectedAt)}</td>
                        <td className="td-cell text-xs">
                          <div className="font-medium text-ink-primary">{c.asset?.name || c.asset?.assetCode || '—'}</div>
                          {c.asset?.name && c.asset?.assetCode && (
                            <div className="font-mono text-[11px] text-ink-muted">{c.asset.assetCode}</div>
                          )}
                        </td>
                        <td className="td-cell text-xs font-medium">{c.component}</td>
                        <td className="td-cell text-xs">{c.previousValue} → <strong>{c.newValue}</strong></td>
                        <td className="td-cell"><SeverityBadge severity={c.severity} /></td>
                        <td className="td-cell"><Badge label={stMeta.label} cls={stMeta.cls} /></td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'maintenance' && (
        <div className="panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th-cell w-12 text-center">STT</th>
                  <th className="th-cell">Mã phiếu</th>
                  <th className="th-cell">Tài sản</th>
                  <th className="th-cell">Nội dung</th>
                  <th className="th-cell">Đơn vị</th>
                  <th className="th-cell text-right">Chi phí</th>
                  <th className="th-cell">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {maintenances.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="td-cell text-center text-ink-muted py-10">
                      Chưa có dữ liệu phiếu sửa chữa & nâng cấp.
                    </td>
                  </tr>
                ) : (
                  maintenances.map((m: any, idx: number) => {
                    const stMeta = MAINTENANCE_STATUS_META[m.status] || {
                      label: m.status,
                      cls: 'bg-slate-100 text-slate-700 border-slate-200',
                    };
                    return (
                      <tr key={m.id}>
                        <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                        <td className="td-cell font-mono text-xs">{m.ticketCode}</td>
                        <td className="td-cell text-xs font-medium">{m.asset?.name ? `${m.asset.name} (${m.asset.assetCode})` : m.asset?.assetCode || '—'}</td>
                        <td className="td-cell text-xs">{m.issueSummary}</td>
                        <td className="td-cell text-xs">{m.vendorName || 'Nội bộ'}</td>
                        <td className="td-cell text-right font-mono text-xs tabular-nums">{formatVnd(m.cost)}</td>
                        <td className="td-cell"><Badge label={stMeta.label} cls={stMeta.cls} /></td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'inventory' && (
        <div className="panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th-cell w-12 text-center">STT</th>
                  <th className="th-cell">Đợt kiểm kê</th>
                  <th className="th-cell">Mã tài sản</th>
                  <th className="th-cell">Tên tài sản</th>
                  <th className="th-cell">Sai lệch</th>
                  <th className="th-cell">Ghi chú</th>
                </tr>
              </thead>
              <tbody>
                {inventoryDiscrepancies.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="td-cell text-center text-ink-muted py-10">
                      Không phát hiện sai lệch kiểm kê nào.
                    </td>
                  </tr>
                ) : (
                  inventoryDiscrepancies.map((it: any, idx: number) => (
                    <tr key={it.id}>
                      <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                      <td className="td-cell font-mono text-xs">{it.session?.sessionCode}</td>
                      <td className="td-cell font-mono text-xs font-semibold">{it.asset?.assetCode}</td>
                      <td className="td-cell text-xs">{it.asset?.name}</td>
                      <td className="td-cell"><InventoryStatusBadge status={it.status} /></td>
                      <td className="td-cell text-xs">{it.discrepancyNotes || it.actualCondition || '—'}</td>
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
