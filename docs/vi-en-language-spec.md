# Bỏ tiếng Trung khỏi hệ thống

User chốt 2026-12-24: chuyển hết về tiếng Việt hoặc tiếng Anh. Chưa commit.

## 1. Hiện trạng (đo 2026-12-24)

- 1.042 chuỗi chữ Hán trong mã Go (không tính test), ở 58 file. `assets/` đã sạch, trừ file test.
- Phần kiểm tra văn không có tác dụng với truyện Việt: từ cấm và từ lặp toàn chữ Hán, `stylestat` chỉ đếm chữ Hán, `non_cjk_fragments` báo mọi chữ Việt là lỗi.
- 18 chương thật: 0 chữ Hán. Các từ sáo quen thuộc ("bất giác", "không khỏi", "dường như") xuất hiện 0 lần. Thứ lặp thật là cử chỉ: "ngón tay lên" 23 lần ở 15 chương, "mở sổ tay" 33 lần ở 13 chương, "ngồi thẳng lên" 11 lần ở 11 chương.

## 2. Quy tắc ngôn ngữ

| Loại chuỗi | Ngôn ngữ |
|---|---|
| Gửi cho AI: schema, mô tả tool, kết quả tool, lời nhắc sửa lỗi | Tiếng Anh |
| Log, lỗi, sự kiện của backend, TUI, `eval`, `diag` | Tiếng Anh |
| Hiện trên web | Theo ngôn ngữ giao diện. Bản Việt không được hiện nguyên câu tiếng Anh ở các lỗi thường gặp (mục 5) |
| File xuất ra cho user đọc (`outline.md`, `premise.md`…) | Tiếng Anh, như các nhãn tiền đề đang có |
| Chú thích trong mã | Không bắt buộc đổi. Dòng nào phải sửa thì viết tiếng Anh |

## 3. Đợt A: kiểm tra văn (làm trước)

**A1. Danh sách mặc định** trong `rules.SystemDefaults`. Bỏ danh sách tiếng Trung, dùng một danh sách gộp Việt và Anh, không cần chọn theo ngôn ngữ.

- Cấm: "không thể phủ nhận rằng", "điều đáng chú ý là", "ở một mức độ nào đó", "khó tả thành lời", "trăm mối ngổn ngang", "ngũ vị tạp trần", "it is worth noting", "to some extent", "a testament to", "a mix of emotions".
- Giới hạn mỗi chương (Việt): bất giác 1, không khỏi 1, bỗng nhiên 1, đột nhiên 1, tựa như 1, một tia 1, thoáng qua 1, tuy nhiên 1, ngoài ra 1, dường như 2, như thể 2, chợt 2, lặng lẽ 2, thở dài 2, nhíu mày 2, mỉm cười 2, một nhịp 2, cúi xuống 2, ngẩng lên 2, gật đầu 2, ánh mắt 3, cảm thấy 3, im lặng 3.
- Giới hạn mỗi chương (Anh): couldn't help but 1, suddenly 2, seemed to 3, a flicker of 1, let out a breath 1, however 2.

**A2. So khớp** trong `rules.Check` cho từ cấm và từ lặp: chuẩn hoá NFC, không phân biệt hoa thường, và khớp nguyên từ. Ranh giới từ phải dùng `unicode.IsLetter`/`IsDigit`/`Mn`, vì `\b` của Go chỉ hiểu ASCII. Từ có chữ Hán thì giữ cách khớp chuỗi con như cũ. Ký tự cấm giữ nguyên.

**A3. Lint:** thay `non_cjk_fragments` bằng `han_fragments`: báo chữ Hán lẫn trong văn (AI gốc Trung hay lẫn chữ Hán). Chỉ báo khi chữ Hán chiếm dưới 30% số chữ cái, để truyện viết bằng tiếng Trung hoặc Nhật không bị báo nhầm.

**A4. `stylestat`:** đếm theo từ thay vì theo chữ Hán.

- Cụm lặp: 3 đến 5 từ, không vắt qua dấu câu, bỏ cụm có số (kể cả số viết bằng chữ), bỏ cụm có từ viết hoa giữa câu và tên nhân vật, bỏ cụm bắt đầu hoặc kết thúc bằng hư từ. Ngưỡng: tối thiểu max(8, số chương / 2) lần và có mặt ở ít nhất max(3, số chương / 4) chương. Xếp theo số chương có mặt rồi đến số lần, lấy 12 cụm, thêm trường `chapters`. Script thử: hỏi Tester.
- Mẫu câu: thay bằng mẫu Việt và Anh (không phải X mà Y; một nhịp/lúc/lát; im lặng/không nói gì; như thể/tựa như; cảm thấy/nhận ra; gật đầu/cúi xuống/ngẩng lên). Tên mẫu bằng tiếng Anh.
- Câu trùng: tách câu theo `. ! ? …` và xuống dòng, từ 6 từ trở lên, ở từ 3 chương.
- Kết chương ngắn: tính theo từ, ngắn là từ 12 từ trở xuống. Mở chương bằng thời gian và tiền tố "Chương N"/"Chapter N": thêm mẫu Việt và Anh.
- Hai đường tính (`Compute` và `Tracker`) phải ra cùng kết quả.

**A5. Truyện đang có:** `meta/user_rules.json` đã chụp lại danh sách tiếng Trung cũ. Khi đọc bản version 2 trở xuống: bỏ đúng các mục trùng mặc định cũ (cùng từ và cùng giới hạn), thêm mặc định mới, giữ mọi quy tắc user tự thêm, lên version 3. Không dựng lại từ đầu.

## 4. Đợt B: chuyển chuỗi

- Dịch toàn bộ chuỗi còn lại theo mục 2. Giữ nguyên `%w`, `%d`, thứ tự tham số, tên trường JSON, giá trị enum.
- Test nào so khớp câu tiếng Trung thì đổi theo câu mới. Không xoá test, không nới điều kiện.

**Được giữ chữ Hán (danh sách trắng):**

1. Nhận dạng đầu vào: tiêu đề "第N章" khi nhập truyện và khi đọc truyện cũ, dấu câu CJK, tên ngôn ngữ "中文", "日本語".
2. Nhãn tiền đề cũ trong `premise_structure.go`, để đọc được truyện cũ.
3. Mặc định cũ cần cho A5.
4. Nhận dạng nhật ký cũ ở web ("用户手动暂停", "裁定"…). Phải nhận cả câu cũ lẫn câu mới.

Mỗi chỗ giữ phải có chú thích ngắn nêu lý do. Có một test quét chuỗi Go, đỏ nếu có chữ Hán ngoài danh sách trắng.

**Phải kiểm tra trước khi dịch:** chuỗi nào được dùng để so sánh, làm khoá, hoặc ghi xuống đĩa rồi đọc lại. Dịch cả hai đầu và vẫn đọc được dữ liệu cũ.

## 5. Lỗi thường gặp phải có bản Việt trên web

Hết ngân sách, còn chương chưa đồng bộ, AI đang chạy nên không làm được, đã có lịch dừng, chưa cấu hình mô hình hoặc API key, truyện đã có tiến độ nên không tạo mới được. Backend trả thêm trường `code` ổn định, web dịch theo `code`. Không dò theo câu chữ.

## 6. Nghiệm thu

- V1: "Không khỏi" ở đầu câu, và chữ gõ dạng NFD, đều được đếm. "chợt" không khớp trong từ khác.
- V2: Chạy trên 18 chương thật: không còn `non_cjk_fragments`; cụm lặp có "mở sổ tay", "ngón tay lên", "ngồi thẳng lên"; không có số hay tên người.
- V3: Truyện đang có tự chuyển danh sách, quy tắc user tự thêm còn nguyên, mở lần hai không đổi gì thêm.
- V4: Test quét chữ Hán xanh. `go vet ./...` và `go test ./...` xanh.
- V5: Dữ liệu cũ vẫn mở được: tiền đề, nhật ký, lịch dừng, tiến độ. Nhập truyện có "第N章" vẫn tách chương đúng.
- V6: Giao diện Việt: gây ra từng lỗi ở mục 5 thì thấy câu tiếng Việt.
- V7: N1-N15 của `ui-direction-a-spec.md` vẫn đạt.
