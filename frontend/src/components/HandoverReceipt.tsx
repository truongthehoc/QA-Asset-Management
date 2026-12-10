import React, { useRef, useState } from 'react';
import { Printer, Paperclip, Upload, Download, Trash2, Eye, FileText, AlertCircle } from 'lucide-react';
import { api, downloadAuthorizedFile, previewAuthorizedFile } from '../api/client';
import { useDialog } from '../contexts/DialogContext';
import { Modal } from './UiPrimitives';
import { formatDate, formatDateTime, formatBytes } from '../utils/format';
import { printA4Element } from '../utils/print';

export interface OrgInfoConfig {
  name?: string;
  address?: string;
  taxCode?: string;
  logoUrl?: string;
}

export interface DocTemplateConfig {
  departmentSubtitle?: string;
  headerFields?: string[];
}

export interface ReceiptAttachment {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt?: string;
  notes?: string | null;
  uploadedBy?: { fullName?: string } | null;
}

export interface ReceiptData {
  kind: 'HANDOVER' | 'TRANSFER' | 'RETURN';
  code: string;
  date: string;
  recordId?: string;
  recordType?: 'transfer' | 'assignment';
  documents?: ReceiptAttachment[];
  companyName?: string;
  orgInfo?: OrgInfoConfig;
  docTemplate?: DocTemplateConfig;
  asset: {
    assetCode: string;
    name: string;
    assetTypeName?: string;
    serialNumber?: string | null;
    manufacturer?: string | null;
    model?: string | null;
  };
  fromDepartment?: string;
  fromUser?: string;
  fromLocation?: string;
  toDepartment?: string;
  toUser?: string;
  toLocation?: string;
  handoverBy: string;
  receivedBy: string;
  reason?: string;
  notes?: string;
}

export const HandoverReceipt = React.forwardRef<HTMLDivElement, { data: ReceiptData }>(({ data }, ref) => {
  const titleMap = {
    HANDOVER: 'BIÊN BẢN BÀN GIAO TÀI SẢN',
    TRANSFER: 'BIÊN BẢN ĐIỀU CHUYỂN TÀI SẢN',
    RETURN: 'BIÊN BẢN THU HỒI TÀI SẢN VỀ KHO',
  };

  const subtitleMap = {
    HANDOVER: 'Ghi nhận việc cấp phát, bàn giao tài sản cho đơn vị / nhân viên sử dụng',
    TRANSFER: 'Ghi nhận việc điều chuyển quyền sử dụng tài sản giữa các đơn vị / nhân sự',
    RETURN: 'Ghi nhận việc thu hồi tài sản đang sử dụng trả về Kho thiết bị',
  };

  const d = data.date ? new Date(data.date) : new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const MM = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const dateText = `Ngày ${dd} tháng ${MM} năm ${yyyy}`;
  const locationDept =
    data.kind === 'RETURN'
      ? data.fromDepartment || '................................'
      : data.toDepartment || '................................';
  const specText = [data.asset.manufacturer, data.asset.model].filter(Boolean).join(' ') || '—';
  const cleanName = (v?: string | null) => {
    const t = (v || '').trim();
    return t && t !== '—' ? t : '';
  };
  const handoverName = cleanName(data.handoverBy);
  const receivedName = cleanName(data.receivedBy);

  const headerFields = new Set<string>(
    data.docTemplate?.headerFields && data.docTemplate.headerFields.length > 0
      ? data.docTemplate.headerFields
      : ['logo', 'name', 'address', 'taxCode', 'departmentSubtitle', 'nationalMotto'],
  );
  const orgName = data.orgInfo?.name?.trim() || data.companyName?.trim() || 'HỆ THỐNG QUẢN LÝ TÀI SẢN';
  const orgAddress = data.orgInfo?.address?.trim() || '';
  const orgTaxCode = data.orgInfo?.taxCode?.trim() || '';
  const orgLogoUrl = data.orgInfo?.logoUrl?.trim() || '';
  const deptSubtitle = data.docTemplate?.departmentSubtitle?.trim() || 'Phòng Công nghệ Thông tin';

  return (
    <div
      ref={ref}
      className="receipt-printable bg-white border border-slate-300 rounded-xl p-4 sm:p-8 text-slate-900 shadow-xs max-w-4xl mx-auto print:border-0 print:shadow-none print:p-0 print:rounded-none"
    >
      {/* Header: Organization & National Motto */}
      <div className="grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-4 pb-2">
        <div className="flex items-start gap-3">
          {headerFields.has('logo') && orgLogoUrl && (
            <img src={orgLogoUrl} alt="Logo đơn vị" className="h-14 w-20 object-contain shrink-0" />
          )}
          <div className="text-left min-w-0">
            {headerFields.has('name') && (
              <div className="text-xs font-bold uppercase tracking-wide text-slate-900">{orgName}</div>
            )}
            {headerFields.has('departmentSubtitle') && deptSubtitle && (
              <div className="text-[11px] text-slate-600 mt-0.5">{deptSubtitle}</div>
            )}
            {headerFields.has('address') && orgAddress && (
              <div className="text-[11px] text-slate-600 mt-0.5">Địa chỉ: {orgAddress}</div>
            )}
            {headerFields.has('taxCode') && orgTaxCode && (
              <div className="text-[11px] font-mono text-slate-600 mt-0.5">MST: {orgTaxCode}</div>
            )}
            <div className="text-[11px] font-mono text-slate-700 mt-1.5">
              Số biên bản: <strong className="text-slate-900">{data.code}</strong>
            </div>
          </div>
        </div>
        <div className="flex flex-col items-end">
          <div className="text-center">
            {headerFields.has('nationalMotto') && (
              <>
                <div className="text-xs font-bold uppercase text-slate-800">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
                <div className="text-[11px] font-semibold text-slate-700 mt-0.5">Độc lập - Tự do - Hạnh phúc</div>
                <div className="w-28 border-b border-slate-700 mx-auto mt-1" />
              </>
            )}
            <div className="text-[11px] italic text-slate-600 mt-1.5">{dateText}</div>
          </div>
        </div>
      </div>

      {/* Document Title */}
      <div className="text-center my-5">
        <h1 className="text-lg sm:text-xl font-bold tracking-wide text-slate-900 uppercase">{titleMap[data.kind]}</h1>
        <p className="text-xs text-slate-500 mt-1">{subtitleMap[data.kind]}</p>
      </div>

      {/* Opening line */}
      <div className="mb-3 space-y-1 text-xs text-slate-800">
        <p>
          Hôm nay, <strong>{hh}</strong> giờ <strong>{mm}</strong> phút, ngày <strong>{dd}</strong> tháng <strong>{MM}</strong> năm <strong>{yyyy}</strong>, tại:{' '}
          <strong>{locationDept}</strong>.
        </p>
        <p className="font-semibold">Chúng tôi bao gồm:</p>
      </div>

      {/* Party A & Party B */}
      <div className="grid sm:grid-cols-2 print:grid-cols-2 gap-4 mb-5 text-xs">
        <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 print:bg-white">
          <div className="font-bold uppercase text-[11px] text-brand mb-2">
            Bên giao (Bên A)
          </div>
          <div className="space-y-1.5">
            <div><span className="text-slate-500">Họ tên người giao:</span> <strong>{handoverName}</strong></div>
            <div><span className="text-slate-500">Phòng ban:</span> <strong>{data.fromDepartment || ''}</strong></div>
          </div>
        </div>

        <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/60 print:bg-white">
          <div className="font-bold uppercase text-[11px] text-emerald-700 mb-2">
            Bên tiếp nhận (Bên B)
          </div>
          <div className="space-y-1.5">
            <div><span className="text-slate-500">Họ tên người tiếp nhận:</span> <strong>{receivedName}</strong></div>
            <div><span className="text-slate-500">Phòng ban:</span> <strong>{data.toDepartment || ''}</strong></div>
          </div>
        </div>
      </div>

      {/* Asset Table */}
      <div className="mb-5">
        <div className="text-xs font-bold uppercase text-slate-700 mb-2">I. Thông tin tài sản bàn giao</div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[540px] print:min-w-0 border-collapse border border-slate-300 text-xs">
            <thead>
              <tr className="bg-slate-100 print:bg-slate-100">
                <th className="border border-slate-300 px-2.5 py-2 text-center w-10 font-semibold">STT</th>
                <th className="border border-slate-300 px-2.5 py-2 text-left font-semibold">Mã tài sản</th>
                <th className="border border-slate-300 px-2.5 py-2 text-left font-semibold">Tên tài sản / Thiết bị</th>
                <th className="border border-slate-300 px-2.5 py-2 text-left font-semibold">Loại</th>
                <th className="border border-slate-300 px-2.5 py-2 text-left font-semibold">Hãng / Model</th>
                <th className="border border-slate-300 px-2.5 py-2 text-left font-semibold">Ghi chú</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border border-slate-300 px-2.5 py-2.5 text-center font-mono">1</td>
                <td className="border border-slate-300 px-2.5 py-2.5 font-mono font-bold text-slate-900">{data.asset.assetCode}</td>
                <td className="border border-slate-300 px-2.5 py-2.5 font-medium">{data.asset.name}</td>
                <td className="border border-slate-300 px-2.5 py-2.5">{data.asset.assetTypeName || '—'}</td>
                <td className="border border-slate-300 px-2.5 py-2.5">{specText}</td>
                <td className="border border-slate-300 px-2.5 py-2.5">{data.notes || '—'}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Reason & Notes */}
      <div className="mb-6 space-y-2 text-xs">
        <div className="text-xs font-bold uppercase text-slate-700">II. Nội dung & Cam kết</div>
        {data.reason && (
          <div>
            <span className="text-slate-600 font-medium">Lý do thực hiện:</span>{' '}
            <span className="text-slate-900">{data.reason}</span>
          </div>
        )}
        <div>
          <span className="text-slate-600 font-medium">Tình trạng / Ghi chú kèm theo:</span>{' '}
          <span className="text-slate-900">{data.notes || 'Thiết bị đầy đủ phụ kiện, hoạt động bình thường tại thời điểm bàn giao.'}</span>
        </div>
        <p className="text-[11px] text-slate-600 leading-relaxed pt-1">
          Hai bên thống nhất xác nhận thông tin tài sản nêu trên. Bên tiếp nhận có trách nhiệm bảo quản, sử dụng đúng mục đích công việc,
          không tự ý tháo lắp hoặc thay đổi cấu hình phần cứng khi chưa có sự đồng ý của Bộ phận Công nghệ Thông tin.
          Biên bản được lập thành 02 bản có giá trị như nhau, mỗi bên giữ 01 bản (và lưu bản điện tử trên hệ thống quản lý tài sản).
        </p>
      </div>

      {/* Signatures */}
      <div
        className={`grid ${
          data.kind === 'TRANSFER'
            ? 'grid-cols-2 sm:grid-cols-4 print:grid-cols-4'
            : 'grid-cols-2 sm:grid-cols-3 print:grid-cols-3'
        } gap-4 pt-4 text-center text-xs`}
      >
        <div>
          <div className="font-bold uppercase text-slate-800">Bên bàn giao</div>
          <div className="text-[11px] italic text-slate-500 mt-0.5">(Ký, ghi rõ họ tên)</div>
          <div className="h-20" />
          <div className="font-semibold text-slate-900 min-h-[1rem]">{handoverName}</div>
        </div>
        <div>
          <div className="font-bold uppercase text-slate-800">Bên tiếp nhận</div>
          <div className="text-[11px] italic text-slate-500 mt-0.5">(Ký, ghi rõ họ tên)</div>
          <div className="h-20" />
          <div className="font-semibold text-slate-900 min-h-[1rem]">{receivedName}</div>
        </div>
        {data.kind === 'TRANSFER' && (
          <div>
            <div className="font-bold uppercase text-slate-800">Phòng CNTT</div>
            <div className="text-[11px] italic text-slate-500 mt-0.5">(Ký, ghi rõ họ tên)</div>
            <div className="h-20" />
            <div className="font-semibold text-slate-900 min-h-[1rem]" />
          </div>
        )}
        <div>
          <div className="font-bold uppercase text-slate-800">Tài chính Kế toán</div>
          <div className="text-[11px] italic text-slate-500 mt-0.5">(Ký, ghi rõ họ tên)</div>
          <div className="h-20" />
          <div className="font-semibold text-slate-900 min-h-[1rem]" />
        </div>
      </div>

      <div className="mt-6 pt-3 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-400">
        <span>Mã chứng từ: {data.code}</span>
        <span>Thời gian ghi nhận: {formatDateTime(data.date)} ({formatDate(data.date)})</span>
      </div>
    </div>
  );
});
HandoverReceipt.displayName = 'HandoverReceipt';

/**
 * Reusable attachment manager for a Handover (AssetAssignment) or Transfer/Return (AssetTransfer) record.
 */
export const TransferAttachmentsBox: React.FC<{
  recordId: string;
  recordType: 'transfer' | 'assignment';
  code: string;
  documents: ReceiptAttachment[];
  canManage: boolean;
  onDocumentsChanged: (nextDocs: ReceiptAttachment[]) => void;
}> = ({ recordId, recordType, code, documents, canManage, onDocumentsChanged }) => {
  const { confirm } = useDialog();
  const [uploading, setUploading] = useState(false);
  const [errText, setErrText] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const uploadUrl =
    recordType === 'assignment'
      ? `/transfers/assignments/${recordId}/documents`
      : `/transfers/${recordId}/documents`;

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setErrText('');
    setUploading(true);
    try {
      const created: ReceiptAttachment[] = [];
      for (const f of files) {
        const fd = new FormData();
        fd.append('file', f);
        const res = await api.post(uploadUrl, fd);
        if (res.data) created.push(res.data);
      }
      onDocumentsChanged([...created, ...documents]);
    } catch (err: any) {
      setErrText(err.response?.data?.message || 'Không thể tải tệp đính kèm lên máy chủ.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleDelete = async (doc: ReceiptAttachment) => {
    const ok = await confirm({
      title: 'Xóa tệp đính kèm',
      message: `Xác nhận xóa tệp "${doc.originalName}" khỏi phiếu ${code}?`,
      confirmLabel: 'Xóa tệp',
      tone: 'danger',
    });
    if (!ok) return;
    setErrText('');
    try {
      await api.delete(`/transfers/documents/${doc.id}`);
      onDocumentsChanged(documents.filter((d) => d.id !== doc.id));
    } catch (err: any) {
      setErrText(err.response?.data?.message || 'Không thể xóa tệp đính kèm.');
    }
  };

  const isPreviewable = (mime: string) =>
    mime === 'application/pdf' || mime.startsWith('image/');

  return (
    <div className="no-print rounded-xl border border-sky-200/80 bg-sky-50/40 p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-sky-950">
          <Paperclip className="w-4 h-4 text-brand" />
          <span>Tệp chứng từ đính kèm theo phiếu {code} ({documents.length})</span>
        </div>

        {canManage && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx"
              className="hidden"
              disabled={uploading}
              onChange={handleFilesSelected}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="btn-secondary text-xs py-1.5 px-2.5 bg-white border-sky-300 text-brand hover:bg-sky-50"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'Đang tải lên...' : 'Đính kèm file (PDF / Ảnh scan / Word / Excel)'}
            </button>
          </>
        )}
      </div>

      {errText && (
        <div className="p-2 rounded bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{errText}</span>
        </div>
      )}

      {documents.length === 0 ? (
        <p className="text-xs text-ink-muted">
          Chưa có tệp đính kèm. Bạn có thể in biên bản A4 bên dưới để ký xác nhận, sau đó tải bản scan PDF hoặc ảnh chụp lên đây để lưu trữ.
        </p>
      ) : (
        <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white overflow-hidden">
          {documents.map((doc) => (
            <div key={doc.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-brand shrink-0" />
                <div className="min-w-0">
                  <div className="font-medium text-ink-primary truncate">{doc.originalName}</div>
                  <div className="text-[11px] text-ink-muted">
                    {formatBytes(doc.sizeBytes)}
                    {doc.uploadedAt ? ` · ${formatDateTime(doc.uploadedAt)}` : ''}
                    {doc.uploadedBy?.fullName ? ` · ${doc.uploadedBy.fullName}` : ''}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {isPreviewable(doc.mimeType) && (
                  <button
                    type="button"
                    onClick={() => previewAuthorizedFile(`/transfers/documents/${doc.id}/download`, doc.mimeType)}
                    className="btn-secondary px-2 py-1 text-[11px] text-brand"
                    title="Mở xem & in trực tiếp tệp PDF / hình ảnh"
                  >
                    <Eye className="w-3.5 h-3.5" /> Xem / In file
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => downloadAuthorizedFile(`/transfers/documents/${doc.id}/download`, doc.originalName)}
                  className="btn-secondary px-2 py-1 text-[11px]"
                  title="Tải tệp xuống máy"
                >
                  <Download className="w-3.5 h-3.5" /> Tải về
                </button>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => handleDelete(doc)}
                    className="p-1.5 rounded border border-red-200 text-red-600 hover:bg-red-50"
                    title="Xóa tệp đính kèm"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

/**
 * Official Reprint & Attachment Modal for Handover / Transfer / Return receipts.
 * Uses isolated printA4Element() so reprinting ALWAYS outputs a clean fixed-A4 document
 * identical to newly created receipts (never web page / modal layout).
 */
export const HandoverReceiptModal: React.FC<{
  receipt: ReceiptData | null;
  onClose: () => void;
  canManageAttachments?: boolean;
  onDocumentsChanged?: (nextDocs: ReceiptAttachment[]) => void;
}> = ({ receipt, onClose, canManageAttachments = false, onDocumentsChanged }) => {
  const receiptRef = useRef<HTMLDivElement>(null);
  const [printing, setPrinting] = useState(false);

  const handlePrintA4 = async () => {
    if (!receipt || printing) return;
    setPrinting(true);
    try {
      await printA4Element(receiptRef.current, `Bien-ban-${receipt.code}`);
    } finally {
      setPrinting(false);
    }
  };

  return (
    <Modal
      open={!!receipt}
      onClose={onClose}
      title={receipt ? `Biên bản chứng từ — ${receipt.code}` : 'Biên bản bàn giao / điều chuyển'}
      subtitle="Định dạng in cố định chuẩn khổ giấy A4 dọc (210 × 297 mm) — đồng nhất với biên bản gốc lúc lập phiếu."
      maxWidth="max-w-4xl"
      printable={true}
    >
      {receipt && (
        <div className="space-y-4">
          <div className="no-print flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium">
              <FileText className="w-3.5 h-3.5" /> Chuẩn chứng từ khổ A4 dọc (tách riêng giao diện web)
            </span>
            <div className="flex items-center gap-2">
              <button type="button" onClick={handlePrintA4} disabled={printing} className="btn-primary">
                <Printer className="w-4 h-4" />
                {printing ? 'Đang xuất trang A4...' : 'In biên bản A4 / Lưu PDF'}
              </button>
              <button type="button" onClick={onClose} className="btn-secondary">
                Đóng
              </button>
            </div>
          </div>

          {receipt.recordId && receipt.recordType && (
            <TransferAttachmentsBox
              recordId={receipt.recordId}
              recordType={receipt.recordType}
              code={receipt.code}
              documents={receipt.documents || []}
              canManage={canManageAttachments}
              onDocumentsChanged={(nextDocs) => onDocumentsChanged?.(nextDocs)}
            />
          )}

          <HandoverReceipt ref={receiptRef} data={receipt} />
        </div>
      )}
    </Modal>
  );
};
