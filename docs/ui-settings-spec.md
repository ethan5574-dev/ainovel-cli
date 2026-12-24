# Làm lại "Cài đặt xưởng viết"

User yêu cầu 2026-12-24: dropdown xấu, các thiết lập xung đột với nhau. Chưa commit.

## 1. Lỗi đã tái hiện (bản sao, AI giả)

| Mã | Thao tác | Kết quả hiện tại |
|---|---|---|
| L1 | Đổi tên mô hình đang dùng rồi Save provider | Bị từ chối: "still referenced by default, writer; switch it in /model". Web không gửi `Renames`, dù backend đã hỗ trợ |
| L2 | Sửa Base URL và API key, rồi đổi Active model | Mất sạch phần đang sửa, không báo |
| L3 | Đổi ngôn ngữ ở tab Sáng tác, sang tab Ngân sách bấm Áp dụng | Lưu luôn cả ngôn ngữ. Nút ở tab nào cũng lưu mọi tab |
| L4 | Đổi ngôn ngữ rồi đóng cửa sổ | Mất thay đổi, không hỏi |
| L5 | Đang dùng model-b, bấm Test connection | Kiểm tra mô hình đầu danh sách, không phải mô hình đang dùng |
| L6 | Đổi Active provider | Tự lấy mô hình đầu tiên và lưu ngay. Khung bên trái vẫn sửa nhà cung cấp khác |
| L7 | Mở khi AI đang chạy | Tab Sáng tác khoá 5/7 ô, tab Mô hình khoá 11/23, tab Ngân sách khoá hết. Không theo quy tắc nào |
| L8 | Mở truyện có ngôn ngữ riêng rồi đổi mô hình | Ngôn ngữ của truyện bị ghi vào cấu hình chung, sẽ đè lên truyện khác |

Ngoài ra: có 5 kiểu lưu trong một cửa sổ; độ suy luận và cửa sổ ngữ cảnh khai ở nhiều nơi mà không nói cái nào thắng; mô hình dự phòng phải gõ JSON; nhiều nhãn tiếng Anh; chữ nhãn chỉ 8-9px.

## 2. Luật lưu

1. Cả cửa sổ là **một bản nháp**. Chân cửa sổ cố định: "Hủy" và "Lưu thay đổi". Không còn nút lưu nào khác, không còn ô nào tự lưu khi chọn, kể cả chế độ duyệt chương.
2. Chuyển mục không mất bản nháp. Mục có thay đổi chưa lưu thì có chấm cam. Chân cửa sổ ghi "3 thay đổi chưa lưu".
3. Đóng (nút ×, Esc, bấm ra ngoài) khi còn thay đổi thì hỏi: "Lưu", "Bỏ thay đổi", "Quay lại".
4. Lưu được hết hoặc không lưu gì. Kiểm tra toàn bộ trước khi ghi file. Lỗi thì chỉ đúng ô, tự mở mục có ô đó.
5. Chỉ gửi những phần user đã đổi. Lưu Ngân sách không ghi lại vai trò, ngôn ngữ.
6. Đổi tên mô hình thì mọi chỗ đang dùng nó đổi theo (dùng `Renames` có sẵn). Xoá mô hình đang dùng thì chặn, nói rõ đang dùng ở đâu, kèm lựa chọn "Thay bằng…".
7. AI đang chạy: chỉ sửa được "Cách viết chương" và "Sau khi AI sửa xong". Còn lại chỉ đọc, một dải thông báo duy nhất ở trên: "AI đang viết. Tạm dừng để đổi các cài đặt khác." kèm nút "Tạm dừng".
8. API key không bao giờ hiện lại, không nằm trong thông báo hay log.

## 3. Sắp xếp lại

Mục ở cột trái (điện thoại: hàng ngang cuộn được). Mỗi mục ghi phạm vi.

**A. Truyện này** · chỉ áp dụng cho truyện đang mở
- Cách viết chương: Duyệt từng chương / Tự động. Hai thẻ chọn, mỗi thẻ một dòng giải thích.
- Sau khi AI sửa xong: Dừng cho tôi xem / Viết tiếp luôn. Khi đang chọn Duyệt từng chương thì thay bằng dòng chữ "Luôn dừng để bạn duyệt".
- Ngôn ngữ truyện. Là của truyện. Cấu hình chung chỉ làm mặc định cho truyện mới. Sửa L8.
- Văn phong viết: tên tiếng Việt kèm mô tả ngắn, không hiện "default".
- Văn phong hiện là cấu hình chung: ghi đúng như vậy bên cạnh ô, hoặc chuyển thành của truyện nếu ít sửa. Báo mình cách chọn.

**B. Mô hình AI**
- Đầu trang, một thẻ "Đang dùng": nhà cung cấp, mô hình, độ suy luận, nút "Kiểm tra kết nối" (kiểm đúng mô hình này, theo bản nháp). Đổi nhà cung cấp thì để trống mô hình cho user chọn, không tự lấy.
- "Dùng mô hình riêng cho từng việc": bảng gọn, mỗi việc một dòng (Lập dàn ý, Viết chương, Biên tập, Nhập truyện: tách chương, phân tích, tổng hợp). Mặc định "Theo mô hình chung". Ghi rõ: cài riêng thắng cài chung.
- Mô hình dự phòng: thêm và bớt bằng dòng chọn, không gõ JSON.

**C. Nhà cung cấp & API key**
- Danh sách, bấm vào để sửa: API key, danh sách mô hình (thêm, đổi tên, xoá).
- "Nâng cao" đóng sẵn: giao thức, Base URL, endpoint, cửa sổ ngữ cảnh từng mô hình, cửa sổ ngữ cảnh chung (kiểu cũ, chỉ hiện khi đang có giá trị). Ghi rõ: của mô hình thắng của chung.

**D. Ngân sách & thông báo**
- Bật hoặc tắt giới hạn. Tắt thì ẩn các ô con. Ngưỡng cảnh báo nhập theo phần trăm.
- Khi chạm giới hạn: Viết xong phần đang làm rồi dừng / Dừng ngay.
- Thông báo máy tính. Lệnh tùy chỉnh và chọn sự kiện (ô đánh dấu, không gõ tay) nằm trong "Nâng cao". Kiểm tra cập nhật: nhãn khẳng định "Kiểm tra bản mới khi mở".

**E. Công cụ** · thao tác, không phải cài đặt, không dính bản nháp
- Phân tích văn phong mẫu, chẩn đoán. Kết quả chẩn đoán hiện tiếng Việt. Nút đồng bộ chỉ hiện khi có chương chưa đồng bộ.

## 4. Giao diện

- Một component `Select` dùng chung cho cả app (Cài đặt, tạo truyện, nhập truyện). Dùng `<select>` thật để giữ bàn phím và trình đọc màn hình. Bỏ kiểu mặc định, tự vẽ mũi tên cách mép 12px. Trình duyệt hỗ trợ `appearance: base-select` thì danh sách thả xuống theo giao diện app; không hỗ trợ thì dùng danh sách của hệ điều hành.
- Ô nhập và dropdown cùng cao 40px, chữ 13px, độ đậm thường. Nhãn 12px, chú thích tối thiểu 11.5px. Các ô cùng hàng thẳng hàng, không lệch vài px như hiện nay.
- Lựa chọn 2 giá trị thì dùng thẻ chọn hoặc công tắc, không dùng dropdown.
- Cửa sổ cao cố định, chỉ phần nội dung cuộn. Đổi mục không làm cửa sổ nhảy kích thước.
- Mọi chữ có bản Việt và Anh. Kiểm ở 1516, 1280 và 390px.

## 5. Lint

Bật `react/forbid-elements` của oxlint cho `select`: chỉ component `Select` được dùng, chỗ khác phải đỏ.

## 6. Nghiệm thu

- S1: L1 đến L8 đều hết, mỗi lỗi có test hoặc kịch bản chạy được.
- S2: Đổi ở cả bốn mục rồi lưu một lần: file cấu hình đúng, chỉ khác những phần đã đổi, key còn nguyên.
- S3: Một ô sai thì không có gì được ghi, kể cả chế độ duyệt chương.
- S4: Đổi rồi trả lại giá trị cũ thì không còn báo "chưa lưu".
- S5: `deepseek-v4-flash` đổi tên thành `deepseek-flash` trong một lần lưu, vai trò và dự phòng đổi theo.
- S6: Dùng được hết bằng bàn phím, Esc và focus đúng.
- S7: N1-N19 vẫn đạt. Lệnh /model và /config ở bản dòng lệnh vẫn chạy.
