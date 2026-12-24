# Yêu cầu UI Studio, Hướng A

> Trạng thái: bản 2, agy đã phản biện và hai bên đã thống nhất. Chờ user chốt mục 7
> Ngày: 2026-12-24
> Vai trò: Claude làm BA + Tester, agy làm design + front-end
> Prototype gốc: `studio-direction-a.html` của agy

## 1. Mục tiêu

User mở app và trả lời được ba câu hỏi mà không phải đổi màn hình:

1. Truyện đang tới đâu?
2. AI đang làm gì, hoặc vì sao nó dừng?
3. Việc tiếp theo của tôi là gì?

Giữ nguyên bố cục Hướng A: mục lục bên trái, một mặt giấy ở giữa, ngăn Hồ sơ bên phải (đóng mặc định), ô nhắn AI ở đáy. Không thêm màn hình mới.

## 2. Lỗi đã tái hiện

Các lỗi backend và UI hiện tại được thử trên bản sao của truyện với nhà cung cấp AI giả. Truyện thật không bị đụng tới.

| # | Mức | Ở đâu | Hiện tượng |
|---|---|---|---|
| L1 | Nghiêm trọng | `PUT /api/chapters/{n}`, nút "Lưu chương" | Lưu một chương chưa viết (thử Ch.25) với `commit=true` làm chương đó thành "hoàn thành". Sách nhảy sang Ch.26, bỏ qua Ch.19–24. Sau đó đồng bộ báo lỗi 400 `chapter 25 lacks an accepted record`. |
| L2 | Cao | Nút "Lưu chương" (không đồng bộ) | Sau khi lưu, `/resume`, `/continue`, `/next` đều trả 409 `run /sync first`. Không API nào cho UI biết chương nào chưa đồng bộ. |
| L3 | Cao | Banner "Chờ duyệt" | Banner dựa vào `HasAdvanceHold`, nhưng đúng lúc đó `/next` trả 409. Khi thật sự chờ duyệt thì không có banner nào. |
| L4 | Cao | Lỗi AI sau khi tải lại trang | Lần chạy cuối dừng vì DeepSeek hết tiền (HTTP 402). Tải lại trang thì nhật ký trống và UI chỉ ghi "READY", vì `sseStore` gửi `after=` nên server không phát lại sự kiện cũ. |
| L5 | Cao | Lưu và đồng bộ khi AI không phản hồi | Request chưa trả về sau 60 giây. UI không có trạng thái chờ rõ ràng. |
| L6 | Trung bình | Nhãn "chữ" | `WordCount` đếm ký tự. "255k chữ" thật ra là khoảng 57 nghìn từ. |
| L7 | Trung bình | Chữ tiếng Trung lọt ra UI | `RecoveryLabel`, `LastCommitSummary`, `CurrentVolumeArc` và một số thông báo lỗi. |
| P1 | Cao | Prototype | Ở 1440px, ngăn Hồ sơ che chữ, nút "Kế hoạch chương", "Sửa" và nút "Gửi". |
| P2 | Cao | Prototype | Đang sửa mà bấm chương khác thì mất nội dung, không hỏi lại. |
| P3 | Cao | Prototype | Ch.12 ghi "Cần sửa" nhưng lỗi đã được sửa (bản thảo ghi "ngày mười sáu tháng Tư"). File review không có `recheck`, nên đếm lỗi từ `reviews` sẽ báo sai mãi. |
| P4 | Trung bình | Prototype | Khi chờ duyệt, thanh trên vẫn ghi "Viết Chương 19" còn mặt giấy ghi "Duyệt & viết Chương 20". |
| P5 | Trung bình | Prototype | Ô nhắn chỉ hiện toast. Câu trả lời của AI (sự kiện `ANSWER`) không có chỗ hiển thị. |
| P6 | Thấp | Prototype | Ở 500px, mục lục mở sẵn và che mặt giấy. Ngăn Hồ sơ đóng vẫn để bóng mờ ở mép phải. |

## 3. Luật nghiệp vụ

### 3.1 Một nút chính, đổi theo trạng thái

Xét từ trên xuống, lấy dòng đầu tiên khớp. Mặt giấy và thanh trên dùng chung một hàm, để không bao giờ lệch nhau (P4).

| Điều kiện | Nhãn nút | Gọi |
|---|---|---|
| Mất kết nối | Đang kết nối lại… (khoá) | không |
| Chưa nhận được dữ liệu lần đầu | Đang tải… (khoá), không hiện form tạo truyện | không |
| `RuntimeState = pausing` | Đang dừng… (khoá) | không |
| Đang đồng bộ hoặc đang nhập truyện | Đang đồng bộ… / Đang nhập… (khoá) | không |
| `IsRunning` | Tạm dừng | `/api/abort` |
| Chưa có sách (`Phase` rỗng, không dựa vào số chương) | không hiện nút, mặt giấy là form tạo truyện | `/api/start` |
| `Phase = complete` | Xuất sách ("Viết tiếp truyện" nằm trong menu) | `/api/export`, `/api/reopen` |
| Có chương sửa tay chưa đồng bộ | Đồng bộ N chương đã sửa | `/api/revisions/sync` |
| Đang chờ duyệt (định nghĩa dưới) | Duyệt & viết Chương N | `/api/next` |
| `PendingRewrites` khác rỗng | Sửa tiếp Chương X | `/api/resume` |
| `Phase` là `init`, `premise`, `outline` | Lập dàn ý tiếp | `/api/resume` |
| Còn lại | Viết tiếp Chương N | `/api/resume` |

Số chương trên nút: nếu `InProgressChapter > 0` thì dùng số đó, còn lại là chương kế tiếp.

Truyện đã hoàn thành mà còn chương chưa đồng bộ: nút chính vẫn là Xuất sách, nhưng phải đồng bộ trước khi "Viết tiếp truyện".

**Đang chờ duyệt** = `AdvanceMode = review`, không chạy, `Phase = writing`, `HasAdvanceHold = false`, `InProgressChapter = 0`, `PendingRewrites` rỗng, `AdvancePermitChapter = 0`, `PendingSteer` rỗng.

`HasAdvanceHold` nghĩa là "AI sẽ dừng ở một mốc đã hẹn". Hiển thị là thông tin, ví dụ "Sẽ dừng: {lý do}", không kèm nút duyệt.

Backend không có phase `planning`. Giai đoạn lập dàn ý là `init → premise → outline`.

### 3.2 Duyệt chương

- Lúc chờ duyệt, chương vừa xong đã được lưu chính thức. Không gọi nó là "bản nháp". Dùng: "Chương 19 đã viết xong. Duyệt để AI viết Chương 20."
- "Yêu cầu sửa" điền sẵn `[Chương N]` vào ô nhắn và chuyển con trỏ vào đó.

### 3.3 Sửa tay

- Chỉ chương đã hoàn thành mới có nút "Sửa". Backend cũng phải từ chối `commit=true` với chương chưa hoàn thành (L1).
- Khoá nút "Sửa" với chương AI đang viết lại.
- Nút chính là "Lưu & đồng bộ trí nhớ". Nút phụ "Chỉ lưu" có dòng nhắc: "AI sẽ không viết tiếp cho tới khi bạn đồng bộ."
- Khi AI đang chạy thì chỉ có "Chỉ lưu", vì đồng bộ cần AI dừng.
- Đồng bộ có gọi AI và tốn phí. Trong lúc chờ: hiện "Đang đồng bộ…", vẫn đọc được chương khác.
- Lưu được mà đồng bộ lỗi: nói rõ "Đã lưu. Chưa đồng bộ được: {lý do}" và có nút thử lại.
- Có thay đổi chưa lưu thì hỏi lại trước khi đổi chương, tải lại hoặc đóng trang.

### 3.4 Ô nhắn AI

- Luôn gọi `/api/steer`, kể cả khi AI đang dừng (đề xuất của agy). Hỏi thì AI chỉ trả lời, nhờ sửa thì AI tự chạy. `/api/continue` luôn khởi động lại việc viết, nên một câu hỏi cũng làm AI viết tiếp.
- `/api/steer` không kiểm tra chương chưa đồng bộ như `/api/continue`. Vì vậy cần B3, và ô nhắn khoá gửi kèm lời nhắc khi AI đang dừng mà còn chương chưa đồng bộ.
- Tin đã gửi và câu trả lời `ANSWER` hiện thành một khối gọn ngay trên ô nhắn, đóng được. Lỗi hiện cùng chỗ và giữ nguyên chữ user đã gõ.
- **Dừng sau khi AI sửa (D1):** ở chế độ Tự động, AI sửa xong sẽ viết luôn các chương sau nếu không có lệnh dừng. Cài đặt "Sau khi AI sửa xong" quyết định việc này, không có ô chọn riêng trên ô nhắn. Dưới ô nhắn có một dòng "Sửa xong sẽ dừng · Đổi" hoặc "Sửa xong sẽ viết tiếp · Đổi", bấm "Đổi" thì mở Cài đặt. Chế độ Duyệt từng chương không hiện dòng này vì luôn dừng.
- Việc dừng do máy chủ bảo đảm, không dựa vào AI hiểu câu nhắn. `/api/steer` nhận thêm `stopAfterRevision`. Khi bật, chế độ là Tự động, quyết định có `dispatch` hoặc `reopen` mà chưa có `hold`, chưa có lịch dừng nào, và truyện đang ở giai đoạn viết (hoặc là mở lại truyện đã hoàn thành), thì Host đặt `hold` với `after = rewrites_drained`. Câu hỏi thuần không tạo lịch dừng.
- `USER` và `ANSWER` chỉ đến qua luồng trực tiếp, server không lưu lại. Khối hội thoại mất khi tải lại trang; đợt 1 chấp nhận điều này.
- Ô nhắn ghi rõ phạm vi, ví dụ "Về Chương 12", và bỏ được phạm vi đó.

### 3.5 Góp ý biên tập

- "Cần sửa" (bộ lọc, dấu chấm than, số trên nút Hồ sơ) chỉ tính từ `PendingRewrites` và `recheck.result.unresolved_issues`.
- Các góp ý khác nằm ở tab Biên tập như lịch sử nhận xét, ghi "Chưa kiểm tra lại" nếu không có `recheck`. Không gắn cờ lỗi.
- `requires_change = false` hiện là "Gợi ý".

### 3.6 Trạng thái phải có thiết kế

| Trạng thái | Mặt giấy hiện gì |
|---|---|
| Chưa có sách | Ý tưởng, ngôn ngữ, văn phong, chế độ duyệt. Lối tắt Đồng sáng tạo và Nhập .txt |
| Đang lập dàn ý | Các mốc đã xong và đang làm, chữ AI đang viết |
| AI đang viết | Chữ chạy trên mặt giấy, kèm tên vai và chương. Vai khác Writer thì ghi rõ "Biên tập viên đang đọc…", không trình bày như văn của chương |
| AI dừng vì lỗi | Lý do bằng tiếng Việt và một nút xử lý. Tải lại trang vẫn còn |
| Hết ngân sách | "Đã chạm giới hạn {x} USD", nút mở cài đặt ngân sách |
| Đang viết lại chương cũ | Tên chương và `RewriteReason` |
| Truyện hoàn thành | Tổng kết, Xuất sách, Viết tiếp truyện |
| Mất kết nối | Thanh mảnh dưới thanh trên. Vẫn đọc được chương đã tải |

**Nhận biết "AI dừng vì lỗi":** AI không chạy và sự kiện `DISPATCH` mới nhất có `Failed = true`, lấy lý do từ `Kind` và `Detail`. Không dựa vào `ERROR` (không được lưu lại) và không tính `TOOL` lỗi (chuyện thường ngày, truyện thật có 39 lần). User tự bấm Tạm dừng thì không được báo là lỗi.

Bảng dịch lỗi tối thiểu: `quota`/402 thành "Tài khoản {nhà cung cấp} đã hết tiền", 401 thành "API key không đúng", 429 thành "Nhà cung cấp đang giới hạn tốc độ". Lỗi khác hiện nguyên văn trong phần chi tiết.

## 4. Bố cục

- Từ 1280px: mở Hồ sơ thì đẩy mặt giấy sang trái, không che chữ, nút hay ô nhắn.
- Dưới 1280px: Hồ sơ là lớp phủ, và mục lục tự thu lại khi mở Hồ sơ.
- Dưới 768px: mục lục đóng mặc định, chọn chương xong thì tự đóng.
- Mục lục có đủ mọi chương, tên lấy từ `/api/book`. Hồi chưa lập chi tiết ghi "dự kiến ~N chương".
- URL `/chapters/:n`, để tải lại vẫn ở đúng chương.
- Mặt giấy bỏ đoạn tóm tắt dài ở đầu chương. Tóm tắt nằm trong "Kế hoạch chương".
- Mặc định tiếng Việt khi trình duyệt là tiếng Việt. Không hiện chuỗi tiếng Trung từ backend, dựng câu từ các trường có cấu trúc.
- Số ở mục lục ghi "ký tự" (L6).
- Nút chỉ có biểu tượng phải có `aria-label`. Menu và ngăn Hồ sơ đóng được bằng Esc.

## 5. Khảo sát thị trường

| Công cụ | Điều đáng học | Áp dụng |
|---|---|---|
| [InkOS](https://cdn.jsdelivr.net/gh/narcooo/inkos@master/README.en.md) (gần nhất với mình: nhiều agent tự viết truyện dài) | Lượt review không chấm điểm và không tự viết lại, sửa luôn là hành động user chủ động | Mục 3.5 |
| InkOS | Mỗi chương có bản chụp trạng thái, khôi phục được | Đợt 2: lịch sử phiên bản |
| InkOS | Tách ý đồ dài hạn và trọng tâm 1–3 chương tới | Đợt 2: "Trọng tâm sắp tới" |
| InkOS | Phục bút có trạng thái: mở, đang tiến triển, hoãn, đã giải | Tab Trí nhớ, dùng dữ liệu `foreshadow` có sẵn |
| [Novelcrafter, trang viết](https://www.novelcrafter.com/help/docs/write/the-write-interface) | Focus mode ẩn tóm tắt và menu | Thu gọn mục lục |
| [Novelcrafter, Codex](https://www.novelcrafter.com/features/codex) | Tự nhận ra tên và biệt danh nhân vật trong bản thảo, nhảy thẳng tới hồ sơ | Tab Nhân vật ưu tiên người có trong chương đang mở |
| Sudowrite | Story Bible đi từ ý tưởng tới dàn ý. Chỉ đọc qua kết quả tìm kiếm, trang chính thức lỗi 503 | Chưa dùng làm căn cứ |

Điểm khác biệt nên giữ: các công cụ kiểu Novelcrafter là chỗ để người viết. Sản phẩm này để AI viết và người dùng làm tổng biên tập. Vì vậy việc quan trọng nhất là đọc, duyệt và chỉ đạo.

## 6. Phạm vi

**Đợt 1 (làm bây giờ):** toàn bộ mục 3 và 4. Phần backend tối thiểu:

- B1: từ chối `commit=true` với mọi chương chưa hoàn thành (400), kể cả khi đã có file chương.
- B2: `/api/book` trả thêm `unsyncedChapters` (dùng `CheckChapterRevisions`, rỗng thì là `[]`). Không đưa vào snapshot 1,5 giây một lần vì phải đọc mọi chương.
- B2b: `/api/book` trả thêm `revisionError` khi không kiểm tra được bản sửa tay. UI hiện cảnh báo và khoá nút viết tiếp.
- B3: `/api/steer` trả 409 khi AI đang dừng và còn chương chưa đồng bộ.
- F1: `sseStore` nhận lại sự kiện gần nhất sau khi tải trang (L4).

Thứ tự làm: (1) backend và SSE, (2) khung, mục lục, nút chính, (3) mặt giấy và các trạng thái, (4) ngăn Hồ sơ, (5) ô nhắn AI và hoàn thiện. Tester nghiệm thu sau mỗi bước.

**Đợt 1 đã nghiệm thu với AI giả ngày 2026-12-24.** Còn phải thử với AI thật.

**Đợt 2 (chưa làm):** giữ lại yêu cầu sửa khi user tạm dừng giữa chừng (hiện bị mất), lịch sử phiên bản và so sánh, sửa một đoạn được bôi chọn, trọng tâm sắp tới, nhiều truyện.

## 7. User cần chốt

| # | Câu hỏi | Mặc định đang dùng |
|---|---|---|
| D1 | Nhờ AI sửa một chương xong thì dừng hay viết tiếp? | **User đã chốt 2026-12-24:** có cả hai, đổi trong Cài đặt, mặc định Dừng |
| D2 | Truyện mới mặc định Tự động hay Duyệt từng chương? | **User đã chốt 2026-12-24:** có cả hai, đổi trong Cài đặt, mặc định Duyệt từng chương. Truyện đang có giữ nguyên chế độ |
| D3 | Có cần quản lý nhiều truyện trong một app không? | Để đợt 2 |

## 8. Nghiệm thu

Tester chạy trên bản sao dữ liệu với nhà cung cấp AI giả. "Chờ duyệt" được dựng bằng cách sửa `run.json` của bản sao.

- N1: Ch.25 chưa viết không có nút Sửa. Gọi thẳng API với `commit=true` bị từ chối, tiến độ vẫn là 18 chương.
- N2: "Chỉ lưu" Ch.12, tải lại trang: nút chính là "Đồng bộ 1 chương đã sửa".
- N3: Chờ duyệt: đúng một lời mời duyệt, ghi cùng một số chương ở thanh trên và mặt giấy, bấm không bị 409.
- N4: Có `HasAdvanceHold`: không có nút duyệt, có dòng "Sẽ dừng".
- N5: AI lỗi, tải lại trang: vẫn thấy lý do. Chạy lại thành công thì lý do cũ biến mất.
- N6: Đồng bộ khi AI không phản hồi: thấy trạng thái chờ, vẫn đọc chương khác, chữ đã sửa không mất.
- N7: Đang sửa rồi đổi chương: có hỏi lại.
- N8: Dữ liệu thật: số "Cần sửa" bằng 0, Ch.12 không có cờ.
- N9: Hồ sơ mở ở 1440 và 1280px: không che chữ, nút, ô nhắn. Ở 390px không bị cuộn ngang.
- N10: Không có ký tự tiếng Trung ở giao diện tiếng Việt, trừ nhật ký kỹ thuật.
- N11: Gửi tin bị lỗi: chữ đã gõ còn nguyên. Sự kiện `ANSWER` hiện phía trên ô nhắn.
- N13: Còn chương chưa đồng bộ và AI đang dừng: `/api/steer` trả 409.
- N14: Truyện mới tạo từ form, Đồng sáng tạo hoặc Nhập .txt đều ở chế độ Duyệt từng chương nếu user không đổi. Truyện cũ không bị đổi chế độ.
- N15: Chế độ Tự động, cài đặt Dừng: nhờ sửa một chương thì có lịch dừng dù AI không tự đặt. Cài đặt Viết tiếp: không có lịch dừng. Hỏi thuần: không có lịch dừng.
- N12: `go test ./internal/web/`, `tsc -b` và `oxlint` đều đạt. Có test Go cho B1, B2, B3.

Đã thử `/api/steer` khi AI đang dừng bằng AI giả lập: hỏi thì chỉ trả lời và vẫn dừng; nhờ sửa thì AI tự chạy. Cùng câu hỏi đó gửi qua `/api/continue` làm AI bắt đầu viết.

Chưa thử được với AI thật: chữ chạy trực tiếp, và việc AI hiểu câu "Sửa xong thì dừng".

## Bổ sung 2026-12-24: N16. Kéo rộng khung "Hồ sơ truyện"

User yêu cầu: có lúc cần khung hồ sơ rộng hơn để đọc.

- Mép trái của khung là tay kéo: vùng bắt chuột rộng khoảng 8px, con trỏ `col-resize`, sáng lên khi rê chuột hoặc khi có tiêu điểm bàn phím.
- Rộng mặc định 340px, nhỏ nhất 300px, lớn nhất 720px. Khung dính cạnh (cửa sổ từ 1280px): phần đọc truyện luôn còn ít nhất 480px. Khung nổi (dưới 1280px): tối đa 92% cửa sổ. Dưới 768px không có tay kéo.
- Nhấp đúp vào tay kéo thì về mặc định.
- Bàn phím: `role="separator"`, `aria-orientation="vertical"`, có `aria-valuenow/min/max` và nhãn theo ngôn ngữ. Phím trái và phải đổi 16px, Home và End về nhỏ nhất và lớn nhất, Enter về mặc định.
- Nhớ độ rộng ở trình duyệt. Thu nhỏ cửa sổ thì khung tự co cho vừa nhưng không ghi đè độ rộng user đã chọn; phóng to lại thì trở về như cũ.
- Khi kéo: không bôi đen chữ, không giật, thả chuột ngoài cửa sổ vẫn kết thúc đúng. Dùng pointer events và pointer capture.
- Đóng rồi mở khung vẫn giữ độ rộng. Vị trí cuộn của phần đọc và nội dung đang gõ không bị mất.
- Khung rộng thì chữ và thanh điểm giãn theo. Không thêm bố cục nhiều cột.

## Bổ sung 2026-12-24 (2): N17-N19

**N17. Menu ⋯ nhấp nháy khi rê chuột.** Đã tái hiện: giữa các `.da-menu-item` có khe 2px (`gap: 2px`), quanh vạch ngăn khe rộng 13px. Chuột vào khe thì không mục nào được chọn, nên nền tắt rồi bật.

- Vùng bắt chuột của các mục phải liền nhau, kể cả qua vạch ngăn. Khoảng cách nhìn thấy vẫn giữ được bằng cách khác (ví dụ padding và `background-clip`).
- Dòng "Cài đặt" cao 37px, các dòng khác 31px, do ký hiệu ⚙ hiện thành emoji. Mọi dòng phải cao bằng nhau.
- Rà các danh sách có hiệu ứng rê chuột khác: mục lục, tab hồ sơ, tab cài đặt.
- Nghiệm thu: rê từng pixel từ dòng đầu tới dòng cuối, không khung hình nào mất trạng thái chọn.

**N18. Lint bắt lỗi rê chuột.** oxlint không đọc CSS, nên thêm stylelint (chỉ devDependency) với một plugin nhỏ trong repo, chạy chung trong `npm run lint`. Chỉ hai luật, mức error, thông báo nói rõ cách sửa:

1. Khối menu (class kết thúc bằng `-menu`) không được có `gap`, `row-gap`; mục trong menu (`-menu-item`) không được có `margin` theo chiều dọc.
2. Trong `:hover` của chính phần tử, không được đổi thứ làm nó dịch chuyển hoặc đổi cỡ: `transform` có translate/scale, `margin`, `padding`, `border-width`, `font-size`, `font-weight`, `width`, `height`. Lý do: phần tử chạy khỏi con trỏ rồi quay lại, gây nhấp nháy. Pseudo-element (`::before`, `::after`) thì được.

Không bật bộ luật mặc định của stylelint. Sửa các chỗ đang vi phạm (ví dụ `.button:hover` đang `translateY(-1px)`). Có test cho plugin: mẫu sai phải đỏ, mẫu đúng phải xanh. Khôi phục lỗi `gap: 2px` cũ thì `npm run lint` phải đỏ.

**N19. Cảnh báo cũ hiện như lỗi hiện tại.** Màn hình báo "Tài khoản deepseek đã hết tiền", nhưng lỗi đó từ 08/10. Kiểm ngày 24/12: tài khoản còn tiền, gọi thử thành công.

- Lỗi xảy ra trước lần khởi động app này thì ghi rõ là chuyện cũ: "Lần chạy gần nhất (19:57, 08/10) dừng vì deepseek báo hết tiền." Dùng màu trung tính, không dùng khung đỏ. Lỗi trong phiên này giữ như hiện nay, thêm giờ.
- Áp dụng cho hết tiền, sai API key, giới hạn tốc độ và lỗi khác. Không áp dụng cho ngân sách của truyện, vì đó là trạng thái hiện tại.
- Thêm nút "Kiểm tra lại": gọi thử nhà cung cấp và mô hình đang dùng. Thành công thì ẩn cảnh báo và báo "Kết nối tốt, có thể viết tiếp". Thất bại thì hiện lỗi mới. Không tự gọi khi mở trang, vì mỗi lần gọi có tốn tiền.
- Nếu phản hồi trả về tên mô hình khác tên trong cấu hình thì báo: "deepseek-v4-flash đang được chuyển sang deepseek-flash. Nên đổi tên trong Cài đặt." DeepSeek đang làm đúng như vậy: `/models` chỉ còn `deepseek-flash` và `deepseek-v4-pro`.
- Bảng giá: `deepseek-flash` không có trong bảng (lấy từ OpenRouter), nên chi phí luôn bằng 0. Gắn tên này với giá của `deepseek-v4.1-flash`, và ghi trên giao diện là giá ước tính. Không tính lại chi phí cũ.
