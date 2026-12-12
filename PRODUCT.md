# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary — Nhân sự IT vận hành hàng ngày trên máy tính (System Admin, IT Admin, IT Staff):** Làm việc tại bàn trong môi trường mạng nội bộ (LAN) để duyệt thiết bị mới phát hiện, xác minh sai lệch cấu hình so với Baseline, quản lý hồ sơ tài sản, phần mềm/license, hợp đồng, bàn giao/điều chuyển, bảo trì/sửa chữa và thanh lý.
- **Primary — Nhân sự IT đi hiện trường bằng điện thoại / máy tính bảng:** Di chuyển giữa các khoa/phòng để quét mã QR trên thiết bị, tra cứu nhanh thông tin tài sản qua trang công khai nội bộ (`/qr/:code`) và thực hiện kiểm kê thực địa.
- **Secondary — Quản lý phòng ban / Người xem được phân quyền (Department Viewer):** Tra cứu tài sản thuộc phạm vi phòng ban của mình và theo dõi báo cáo (xác nhận từ tài liệu SRS & RBAC của hệ thống).

## Product Purpose

Hệ thống quản lý tập trung toàn bộ tài sản CNTT trong mạng nội bộ (LAN), kết hợp quản lý nghiệp vụ vòng đời tài sản với cơ chế tự động thu thập cấu hình thực tế qua Windows Agent.

Thành công của sản phẩm được đo bằng:
- Dữ liệu cấu hình và trạng thái tài sản chính xác, đồng bộ thực tế để phục vụ kiểm kê định kỳ, kiểm toán và lập kế hoạch mua sắm.
- Giảm tối đa nhập liệu thủ công và sai lệch thông tin khi quản lý số lượng lớn thiết bị và cảnh báo.
- Mọi thay đổi cấu hình, luân chuyển, bảo trì đều có dấu vết lịch sử rõ ràng và có kiểm soát phê duyệt của IT.

## Positioning

Khác với bảng tính thủ công hoặc công cụ giám sát thuần kỹ thuật, hệ thống kết hợp **Windows Agent thu thập cấu hình chuyên sâu (chỉ đọc)** với **quy trình quản trị tài sản có kiểm duyệt**:
- Thiết bị phát hiện trong mạng không tự động trở thành tài sản chính thức mà phải qua bước IT kiểm duyệt.
- Cấu hình thực tế (Snapshot) luôn tách biệt khỏi cấu hình chuẩn (Baseline); Baseline chỉ được cập nhật khi IT xác minh phê duyệt.
- Toàn bộ nghiệp vụ vòng đời tài sản (tài sản, bàn giao, bảo trì/thanh lý, kiểm kê QR, phần mềm/license, hợp đồng, cảnh báo, báo cáo) nằm trong một hệ thống nội bộ khép kín, không điều khiển máy trạm từ xa.

## Operating Context

- **Môi trường triển khai:** Mạng nội bộ (LAN) khép kín; hỗ trợ triển khai cục bộ hoặc máy chủ nội bộ (Docker/MySQL/SQLite), đi kèm Windows Agent cài một lần trên máy trạm/máy chủ Windows.
- **Ngôn ngữ:** 100% tiếng Việt xuyên suốt giao diện, nhãn, cảnh báo, biểu mẫu và báo cáo.
- **Thiết bị & màn hình:** Màn hình văn phòng phổ thông (`1366×768` và `1920×1080`) cho vận hành hằng ngày; điện thoại/máy tính bảng cho quét mã QR và kiểm kê hiện trường.
- **Công cụ & vật tư thực địa:** In tem nhãn QR trực tiếp tại chỗ để dán lên tài sản, quét QR bằng camera trình duyệt trên điện thoại để mở nhanh thông tin tài sản.
- **Quy trình định kỳ:** Phê duyệt thiết bị mới từ Discovery, xác minh cảnh báo sai lệch cấu hình hàng ngày, kiểm kê định kỳ, báo cáo bảo hành/chi phí và audit log.

## Capabilities and Constraints

- **Nghiệp vụ hiện có:** Tổng quan (Dashboard), Khám phá thiết bị & duyệt tài sản mới, Danh sách & chi tiết tài sản (kèm mã QR & in tem), Bàn giao & điều chuyển, Bảo trì/sửa chữa & thanh lý, Kiểm kê tài sản, Phần mềm & License, Quản lý hợp đồng, Cảnh báo & xác minh thay đổi cấu hình (với quy tắc cảnh báo cấu hình được), Báo cáo, Danh mục & Quản trị (phòng ban, danh mục/loại/trạng thái tài sản, vị trí, nhà cung cấp, nhân sự, người dùng, phân quyền RBAC, cấu hình hệ thống, quản lý Agent, sao lưu/phục hồi, Audit Log).
- **Ràng buộc nghiệp vụ bắt buộc (SRS v1.0):**
  1. Agent là nguồn thu thập cấu hình chuyên sâu (LAN Discovery chỉ hỗ trợ phát hiện và đối chiếu mạng).
  2. Tách biệt thiết bị phát hiện (Discovery) và tài sản chính thức (Assets).
  3. Tách biệt cấu hình thực tế (Snapshot) và cấu hình chuẩn (Baseline).
  4. Lưu lịch sử kiểm toán đầy đủ (Audit Log), không ghi đè làm mất dấu vết.
  5. An toàn nội bộ: Agent chỉ đọc dữ liệu, không điều khiển từ xa, không truy cập dữ liệu cá nhân, không triển khai/gỡ phần mềm từ xa hay thực thi lệnh quản trị tùy ý trên máy trạm.
- **Ràng buộc kỹ thuật:** Ứng dụng web nội bộ phải hoạt động ổn định không phụ thuộc dịch vụ đám mây bên ngoài trong quá trình vận hành mạng LAN.

## Brand Commitments

- **Mô hình thương hiệu:** Sản phẩm dùng chung (white-label) cho phép từng đơn vị cấu hình động tên đơn vị, tên ứng dụng, logo/favicon, đơn vị phát triển và thời gian khóa phiên qua `BrandingContext` (`/api/v1/public/branding`).
- **Đơn vị triển khai thực tế hiện tại:** Bệnh viện Thuận Mỹ TDM (`quanlytaisan.qastories.com`).
- **Giọng văn (Voice):** Tiếng Việt chuyên nghiệp, rõ ràng, trực diện theo thuật ngữ quản trị CNTT & tài sản nội bộ.

## Evidence on Hand

- Đặc tả phân tích hệ thống đầy đủ: `IT_Asset_Management_SRS_v1.0 (1).md`
- Tài liệu khởi chạy và kiến trúc hệ thống: `README.md`
- Mã nguồn đầy đủ gồm Web App (`frontend/`), Backend API (`backend/`), Windows Agent (`agent/ITAssetAgent/`) và Agent Simulator (`agent/simulator/`).
- Dữ liệu mẫu và tài khoản kiểm thử nội bộ (`sysadmin`, `itadmin`, `itstaff`, `qaviewer`) phục vụ phát triển và kiểm thử.
- Không bịa đặt số liệu khách hàng, đánh giá (testimonials) hay chứng nhận bên ngoài không có trong tài liệu dự án.

## Product Principles

1. **Chính xác và có kiểm soát trước tự động hóa mù quáng:** Dữ liệu thực tế từ Agent phải đi qua bước xác minh của IT trước khi trở thành tài sản chính thức hoặc Baseline chuẩn.
2. **Bảo toàn dấu vết kiểm toán:** Mọi biến động cấu hình, bàn giao, sửa chữa, thanh lý và thay đổi trạng thái đều phải truy vết được ai làm, lúc nào, trước và sau ra sao.
3. **Vận hành nhanh ở quy mô lớn:** Ưu tiên khả năng quét mắt nhanh, tìm kiếm và lọc tức thì trên các danh sách nhiều tài sản, cảnh báo và nhật ký.
4. **Liên mạch giữa bàn làm việc và hiện trường:** Trải nghiệm nhất quán từ màn hình desktop văn phòng (`1366×768` / `1920×1080`) đến thao tác quét QR, kiểm kê trên điện thoại và in tem tại chỗ.
5. **Tôn trọng phạm vi white-label và an toàn nội bộ:** Giữ kiến trúc tùy biến thương hiệu theo từng đơn vị và không vượt ra ngoài giới hạn an toàn chỉ-đọc của Agent.

## Accessibility & Inclusion

- Giao diện 100% tiếng Việt nhất quán, tránh pha trộn thuật ngữ khó hiểu cho người dùng không chuyên CNTT (như trưởng khoa/phòng xem báo cáo).
- Tương thích tốt trên màn hình văn phòng phổ thông (`1366×768`, `1920×1080`) không vỡ bảng dữ liệu và dễ thao tác bằng một tay trên điện thoại khi đi kiểm kê QR.
- Trạng thái thiết bị, mức độ cảnh báo và sai lệch cấu hình phải có nhãn chữ rõ ràng đi kèm màu sắc để dễ phân biệt nhanh.
