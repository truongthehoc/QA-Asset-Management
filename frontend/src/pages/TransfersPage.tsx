import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, UserCheck, Printer, RotateCcw, Paperclip } from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { PageHeader, Badge } from '../components/UiPrimitives';
import { HandoverReceiptModal, ReceiptData, ReceiptAttachment } from '../components/HandoverReceipt';
import { formatDate } from '../utils/format';

export const TransfersPage: React.FC = () => {
  const { can } = useAuth();
  const [tab, setTab] = useState<'transfers' | 'assignments'>('transfers');
  const [transfers, setTransfers] = useState<any[]>([]);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [companyTitle, setCompanyTitle] = useState<string>('');
  const [orgInfo, setOrgInfo] = useState<any>(undefined);
  const [docTemplate, setDocTemplate] = useState<any>(undefined);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const load = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [tr, asg, mRes] = await Promise.all([
        api.get('/transfers'),
        api.get('/transfers/assignments'),
        api.get('/admin/meta'),
      ]);
      setTransfers(tr.data || []);
      setAssignments(asg.data || []);
      setCompanyTitle(mRes.data?.qrConfig?.labelTitle || '');
      setOrgInfo(mRes.data?.orgInfo);
      setDocTemplate(mRes.data?.docTemplate);
    } catch (err: any) {
      setLoadError(err?.response?.data?.message || 'Không thể tải danh sách bàn giao & điều chuyển. Vui lòng thử lại.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openTransferReceipt = (t: any) => {
    const isReturn = !t.toDepartmentId && (!t.toUserName || t.toUserName === 'Kho IT');
    setReceipt({
      kind: isReturn ? 'RETURN' : 'TRANSFER',
      code: t.transferCode,
      date: t.transferDate || t.createdAt,
      recordId: t.id,
      recordType: 'transfer',
      documents: t.documents || [],
      companyName: companyTitle,
      orgInfo,
      docTemplate,
      asset: {
        assetCode: t.asset?.assetCode || '—',
        name: t.asset?.name || '—',
        assetTypeName: t.asset?.assetType?.name,
        serialNumber: t.asset?.serialNumber,
        manufacturer: t.asset?.manufacturer,
        model: t.asset?.model,
      },
      fromDepartment: t.fromDepartment?.name || docTemplate?.departmentSubtitle || 'Phòng Công nghệ Thông tin',
      toDepartment: isReturn ? (docTemplate?.departmentSubtitle || 'Phòng Công nghệ Thông tin') : t.toDepartment?.name || '—',
      handoverBy: t.handoverBy || '',
      receivedBy: t.receivedBy || '',
      reason: t.reason,
      notes: t.notes || undefined,
    });
  };

  const openAssignmentReceipt = (a: any) => {
    setReceipt({
      kind: 'HANDOVER',
      code: a.assignmentCode,
      date: a.handoverDate || a.createdAt,
      recordId: a.id,
      recordType: 'assignment',
      documents: a.documents || [],
      companyName: companyTitle,
      orgInfo,
      docTemplate,
      asset: {
        assetCode: a.asset?.assetCode || '—',
        name: a.asset?.name || '—',
        assetTypeName: a.asset?.assetType?.name,
        serialNumber: a.asset?.serialNumber,
        manufacturer: a.asset?.manufacturer,
        model: a.asset?.model,
      },
      fromDepartment: docTemplate?.departmentSubtitle || 'Phòng Công nghệ Thông tin',
      toDepartment: a.department?.name || '—',
      handoverBy: a.handoverBy || '',
      receivedBy: a.receivedBy || '',
      reason: 'Cấp phát / Bàn giao tài sản cho đơn vị sử dụng',
      notes: a.notes || undefined,
    });
  };

  const handleReceiptDocsChanged = (nextDocs: ReceiptAttachment[]) => {
    setReceipt((prev) => {
      if (!prev) return prev;
      if (prev.recordType === 'transfer' && prev.recordId) {
        setTransfers((list) =>
          list.map((item) => (item.id === prev.recordId ? { ...item, documents: nextDocs } : item)),
        );
      } else if (prev.recordType === 'assignment' && prev.recordId) {
        setAssignments((list) =>
          list.map((item) => (item.id === prev.recordId ? { ...item, documents: nextDocs } : item)),
        );
      }
      return { ...prev, documents: nextDocs };
    });
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Bàn giao & Điều chuyển tài sản"
        subtitle="Quản lý toàn bộ biên bản cấp phát, điều chuyển và thu hồi tài sản về kho kèm tệp chứng từ đính kèm và lịch sử sử dụng đầy đủ."
        actions={
          can('transfers.manage') && (
            <>
              <Link to="/transfers/new?mode=handover" className="btn-primary !bg-emerald-600 hover:!bg-emerald-700">
                <UserCheck className="w-4 h-4" /> Cấp phát mới
              </Link>
              <Link to="/transfers/new?mode=transfer" className="btn-primary">
                <Plus className="w-4 h-4" /> Điều chuyển
              </Link>
              <Link to="/transfers/new?mode=return" className="btn-primary !bg-red-600 hover:!bg-red-700">
                <RotateCcw className="w-4 h-4" /> Thu hồi về kho
              </Link>
            </>
          )
        }
      />

      {loadError && (
        <div className="p-3 rounded-md border bg-red-50 border-red-200 text-red-700 text-xs">
          {loadError}
        </div>
      )}

      <div className="flex gap-1 border-b border-line overflow-x-auto no-scrollbar">
        <button
          onClick={() => setTab('transfers')}
          className={`px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-medium border-b-2 whitespace-nowrap ${tab === 'transfers' ? 'border-brand text-brand' : 'border-transparent text-ink-secondary'}`}
        >
          Phiếu điều chuyển & Thu hồi ({transfers.length})
        </button>
        <button
          onClick={() => setTab('assignments')}
          className={`px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-medium border-b-2 whitespace-nowrap ${tab === 'assignments' ? 'border-brand text-brand' : 'border-transparent text-ink-secondary'}`}
        >
          Phiếu bàn giao & Lịch sử sử dụng ({assignments.length})
        </button>
      </div>

      {tab === 'transfers' && (
        <div className="panel overflow-hidden">
          {/* Mobile Card View */}
          <div className="md:hidden divide-y divide-line">
            {loading ? (
              <div className="p-8 text-center text-xs text-ink-muted">Đang tải danh sách điều chuyển...</div>
            ) : transfers.length === 0 ? (
              <div className="p-8 text-center text-xs text-ink-muted">
                Chưa có phiếu điều chuyển hoặc thu hồi nào.
              </div>
            ) : (
              transfers.map((t) => {
                const docCount = t.documents?.length || 0;
                return (
                  <div key={t.id} className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-ink-primary">{t.transferCode}</span>
                      <span className="text-[11px] font-mono text-ink-muted">{formatDate(t.transferDate)}</span>
                    </div>
                    <div>
                      <Link to={`/assets/${t.asset?.id}`} className="font-mono text-xs font-semibold text-brand hover:underline">
                        {t.asset?.assetCode}
                      </Link>
                      <span className="text-xs text-ink-primary"> — {t.asset?.name}</span>
                    </div>
                    <div className="text-xs bg-slate-50 rounded-md p-2 border border-slate-100 space-y-1">
                      <div className="text-ink-secondary">
                        <span className="text-ink-muted">Từ:</span> {t.fromDepartment?.name || 'Kho thiết bị'} ({t.fromUserName || '—'})
                      </div>
                      <div className="font-medium text-ink-primary">
                        <span className="text-ink-muted font-normal">Đến:</span> {t.toDepartment?.name || 'Kho thiết bị'} ({t.toUserName || '—'})
                      </div>
                    </div>
                    {t.reason && <div className="text-xs text-ink-secondary">Lý do: {t.reason}</div>}
                    <div className="pt-1 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openTransferReceipt(t)}
                        className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded border ${
                          docCount > 0
                            ? 'bg-sky-50 border-sky-200 text-brand font-medium'
                            : 'bg-slate-50 border-slate-200 text-ink-muted'
                        }`}
                      >
                        <Paperclip className="w-3.5 h-3.5" />
                        <span>{docCount > 0 ? `${docCount} tệp đính kèm` : 'Đính kèm file'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openTransferReceipt(t)}
                        className="btn-secondary px-2.5 py-1.5 text-xs"
                      >
                        <Printer className="w-3.5 h-3.5" /> In biên bản A4
                      </button>
                    </div>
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
                  <th className="th-cell">Mã phiếu</th>
                  <th className="th-cell">Tài sản</th>
                  <th className="th-cell">Từ phòng ban / Người dùng</th>
                  <th className="th-cell">Đến phòng ban / Người dùng</th>
                  <th className="th-cell">Lý do thực hiện</th>
                  <th className="th-cell">Ngày thực hiện</th>
                  <th className="th-cell text-center">Đính kèm</th>
                  <th className="th-cell text-right">Biên bản</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={9} className="td-cell text-center py-8 text-ink-muted">
                      Đang tải danh sách điều chuyển...
                    </td>
                  </tr>
                ) : transfers.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="td-cell text-center py-8 text-ink-muted">
                      Chưa có phiếu điều chuyển hoặc thu hồi nào.
                    </td>
                  </tr>
                ) : (
                  transfers.map((t, idx) => {
                    const docCount = t.documents?.length || 0;
                    return (
                      <tr key={t.id} className="hover:bg-slate-50/70">
                        <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                        <td className="td-cell font-mono text-xs font-semibold">{t.transferCode}</td>
                        <td className="td-cell">
                          <Link to={`/assets/${t.asset?.id}`} className="font-mono text-xs font-semibold text-brand hover:underline block">
                            {t.asset?.assetCode}
                          </Link>
                          <span className="text-xs text-ink-secondary">{t.asset?.name}</span>
                        </td>
                        <td className="td-cell text-xs">
                          <div>{t.fromDepartment?.name || 'Kho thiết bị'}</div>
                          <div className="text-ink-muted">{t.fromUserName || '—'}</div>
                        </td>
                        <td className="td-cell text-xs">
                          <div className="font-medium text-ink-primary">{t.toDepartment?.name || 'Kho thiết bị'}</div>
                          <div className="text-ink-secondary">{t.toUserName || '—'}</div>
                        </td>
                        <td className="td-cell text-xs max-w-xs">{t.reason}</td>
                        <td className="td-cell text-xs">{formatDate(t.transferDate)}</td>
                        <td className="td-cell text-center">
                          <button
                            type="button"
                            onClick={() => openTransferReceipt(t)}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-xs transition-colors ${
                              docCount > 0
                                ? 'bg-sky-50 border-sky-200 text-brand font-medium hover:bg-sky-100'
                                : 'bg-white border-line text-ink-muted hover:text-brand hover:border-sky-200'
                            }`}
                            title={docCount > 0 ? `Xem / tải lên tệp đính kèm (${docCount} tệp)` : 'Đính kèm tệp chứng từ'}
                          >
                            <Paperclip className="w-3.5 h-3.5" />
                            <span className="tabular-nums">{docCount > 0 ? docCount : '+'}</span>
                          </button>
                        </td>
                        <td className="td-cell text-right">
                          <button
                            type="button"
                            onClick={() => openTransferReceipt(t)}
                            className="btn-secondary px-2.5 py-1 text-xs"
                            title="Xem & In biên bản khổ A4"
                          >
                            <Printer className="w-3.5 h-3.5" /> Biên bản
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'assignments' && (
        <div className="panel overflow-hidden">
          {/* Mobile Card View */}
          <div className="md:hidden divide-y divide-line">
            {loading ? (
              <div className="p-8 text-center text-xs text-ink-muted">Đang tải danh sách bàn giao...</div>
            ) : assignments.length === 0 ? (
              <div className="p-8 text-center text-xs text-ink-muted">
                Chưa có phiếu bàn giao tài sản nào.
              </div>
            ) : (
              assignments.map((a) => {
                const docCount = a.documents?.length || 0;
                return (
                  <div key={a.id} className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-ink-primary">{a.assignmentCode}</span>
                      <Badge
                        label={a.status === 'ACTIVE' ? 'Đang nắm giữ' : 'Đã thu hồi / Chuyển'}
                        cls={a.status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}
                      />
                    </div>
                    <div>
                      <Link to={`/assets/${a.asset?.id}`} className="font-mono text-xs font-semibold text-brand hover:underline">
                        {a.asset?.assetCode}
                      </Link>
                      <span className="text-xs text-ink-primary"> — {a.asset?.name}</span>
                    </div>
                    <div className="text-xs text-ink-secondary space-y-0.5">
                      <div>Phòng ban: <strong className="text-ink-primary">{a.department?.name || '—'}</strong> · {a.assigneeName}</div>
                      <div>Bàn giao: {a.handoverBy} → {a.receivedBy}</div>
                    </div>
                    <div className="pt-1 flex items-center justify-between gap-2 border-t border-slate-100">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono text-ink-muted">{formatDate(a.handoverDate)}</span>
                        <button
                          type="button"
                          onClick={() => openAssignmentReceipt(a)}
                          className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded border ${
                            docCount > 0
                              ? 'bg-sky-50 border-sky-200 text-brand font-medium'
                              : 'bg-slate-50 border-slate-200 text-ink-muted'
                          }`}
                        >
                          <Paperclip className="w-3 h-3" />
                          <span>{docCount > 0 ? `${docCount} tệp` : 'Đính kèm'}</span>
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => openAssignmentReceipt(a)}
                        className="btn-secondary px-2.5 py-1.5 text-xs"
                      >
                        <Printer className="w-3.5 h-3.5" /> In biên bản A4
                      </button>
                    </div>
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
                  <th className="th-cell">Mã bàn giao</th>
                  <th className="th-cell">Tài sản</th>
                  <th className="th-cell">Phòng ban / Người sử dụng</th>
                  <th className="th-cell">Bàn giao → Tiếp nhận</th>
                  <th className="th-cell">Ngày bàn giao</th>
                  <th className="th-cell">Trạng thái</th>
                  <th className="th-cell text-center">Đính kèm</th>
                  <th className="th-cell text-right">Biên bản</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={9} className="td-cell text-center py-8 text-ink-muted">
                      Đang tải danh sách bàn giao...
                    </td>
                  </tr>
                ) : assignments.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="td-cell text-center py-8 text-ink-muted">
                      Chưa có phiếu bàn giao tài sản nào.
                    </td>
                  </tr>
                ) : (
                  assignments.map((a, idx) => {
                    const docCount = a.documents?.length || 0;
                    return (
                      <tr key={a.id} className="hover:bg-slate-50/70">
                        <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                        <td className="td-cell font-mono text-xs font-semibold">{a.assignmentCode}</td>
                        <td className="td-cell">
                          <Link to={`/assets/${a.asset?.id}`} className="font-mono text-xs font-semibold text-brand hover:underline block">
                            {a.asset?.assetCode}
                          </Link>
                          <span className="text-xs text-ink-secondary">{a.asset?.name}</span>
                        </td>
                        <td className="td-cell text-xs">
                          <div className="font-medium">{a.department?.name || '—'}</div>
                          <div className="text-ink-secondary">{a.assigneeName}</div>
                        </td>
                        <td className="td-cell text-xs">{a.handoverBy} → {a.receivedBy}</td>
                        <td className="td-cell text-xs">{formatDate(a.handoverDate)}</td>
                        <td className="td-cell">
                          <Badge
                            label={a.status === 'ACTIVE' ? 'Đang nắm giữ' : 'Đã thu hồi / Chuyển'}
                            cls={a.status === 'ACTIVE' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}
                          />
                        </td>
                        <td className="td-cell text-center">
                          <button
                            type="button"
                            onClick={() => openAssignmentReceipt(a)}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-xs transition-colors ${
                              docCount > 0
                                ? 'bg-sky-50 border-sky-200 text-brand font-medium hover:bg-sky-100'
                                : 'bg-white border-line text-ink-muted hover:text-brand hover:border-sky-200'
                            }`}
                            title={docCount > 0 ? `Xem / tải lên tệp đính kèm (${docCount} tệp)` : 'Đính kèm tệp chứng từ'}
                          >
                            <Paperclip className="w-3.5 h-3.5" />
                            <span className="tabular-nums">{docCount > 0 ? docCount : '+'}</span>
                          </button>
                        </td>
                        <td className="td-cell text-right">
                          <button
                            type="button"
                            onClick={() => openAssignmentReceipt(a)}
                            className="btn-secondary px-2.5 py-1 text-xs"
                            title="Xem & In biên bản khổ A4"
                          >
                            <Printer className="w-3.5 h-3.5" /> Biên bản
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Printable Official Fixed-A4 Receipt & Attachments Modal */}
      <HandoverReceiptModal
        receipt={receipt}
        onClose={() => setReceipt(null)}
        canManageAttachments={can('transfers.manage')}
        onDocumentsChanged={handleReceiptDocsChanged}
      />
    </div>
  );
};
