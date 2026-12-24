// Pure, dependency-free translator for structured backend API error codes (spec §5).
// Kept free of React/DOM imports so Node 24 can import and test it directly.

export interface CodedApiError {
  code?: string
  message: string
}

const MESSAGES: Record<string, { vi: string; en: string }> = {
  budget_exceeded: {
    vi: 'Đã chạm giới hạn ngân sách của truyện. Hãy tăng giới hạn ngân sách trong Cài đặt rồi thử lại.',
    en: 'The book has reached its budget limit. Increase the budget limit in Settings and retry.',
  },
  unsynced_chapters: {
    vi: 'Có chương đã sửa thủ công chưa đồng bộ trí nhớ truyện. Hãy bấm Đồng bộ trước khi tiếp tục.',
    en: 'Some edited chapters have not been synced to story memory yet. Sync before continuing.',
  },
  revision_check_failed: {
    vi: 'Không thể kiểm tra thay đổi chương bên ngoài. Hãy kiểm tra tệp chương rồi thử lại.',
    en: 'Failed to check external chapter edits. Verify the chapter files and retry.',
  },
  book_changed: {
    vi: 'Một truyện khác vừa được mở ở tab khác, nên trang này không lưu được nữa. Hãy sao chép phần đang viết dở (nếu có) rồi tải lại trang.',
    en: 'Another book was opened in a different tab, so this page can no longer save. Copy any unsaved text, then reload.',
  },
  book_in_use: {
    vi: 'Truyện này đang mở ở một cửa sổ ainovel khác. Hãy đóng cửa sổ đó rồi thử lại.',
    en: 'This book is open in another ainovel window. Close it and retry.',
  },
  book_is_open: {
    vi: 'Truyện này đang mở. Hãy mở truyện khác trước khi bỏ vào thùng rác.',
    en: 'This book is open. Open another book before moving it to the trash.',
  },
  book_not_found: {
    vi: 'Không tìm thấy truyện này. Có thể thư mục đã bị xoá hoặc đổi tên.',
    en: 'This book was not found. Its folder may have been deleted or renamed.',
  },
  engine_running: {
    vi: 'AI đang chạy hoặc đang tạm dừng. Hãy chờ AI dừng hẳn rồi thử lại.',
    en: 'The AI is currently running or stopping. Wait until it stops and retry.',
  },
  advance_hold_active: {
    vi: 'Đã có lịch dừng chờ xử lý. Hãy tiếp tục hoặc hoàn tất yêu cầu hiện tại trước khi duyệt chương mới.',
    en: 'A one-time pause hold is active. Resume or finish the current intervention before approving the next chapter.',
  },
  not_review_mode: {
    vi: 'Chức năng này chỉ dùng khi bật chế độ duyệt từng chương.',
    en: 'This action is only available in chapter-by-chapter review mode.',
  },
  book_already_exists: {
    vi: 'Thư mục này đã có tiến độ truyện đang viết. Hãy tiếp tục truyện hiện có hoặc đổi thư mục để tạo truyện mới.',
    en: 'This output directory already contains an in-progress book. Resume it or choose another directory for a new book.',
  },
  cocreate_in_progress: {
    vi: 'Đang ở phiên đồng sáng tạo. Hãy hoàn tất hoặc hủy đồng sáng tạo trước khi thực hiện thao tác này.',
    en: 'Co-creation is in progress. Finish or cancel co-creation before running this action.',
  },
  cocreate_unavailable: {
    vi: 'Không thể mở đồng sáng tạo ở trạng thái hiện tại.',
    en: 'Cannot enter co-creation in the current state.',
  },
  exclusive_job_in_progress: {
    vi: 'Đang có tác vụ nền khác chạy (nhập truyện hoặc tạo hồ sơ văn phong). Hãy chờ hoàn tất rồi thử lại.',
    en: 'Another exclusive background job is running (import or style profile). Wait for it to finish and retry.',
  },
  import_pending: {
    vi: 'Có phiên nhập truyện chưa hoàn tất. Hãy hoàn tất nhập truyện trước khi viết tiếp.',
    en: 'An external novel import is unfinished. Complete the import before continuing.',
  },
  setup_required: {
    vi: 'Chưa cấu hình mô hình hoặc API key. Hãy hoàn tất thiết lập ban đầu trước khi sử dụng.',
    en: 'Model or API key is not configured yet. Complete initial setup first.',
  },
  setup_already_completed: {
    vi: 'Thiết lập ban đầu đã hoàn tất.',
    en: 'Initial setup is already completed.',
  },
  provider_not_configured: {
    vi: 'Chưa cấu hình nhà cung cấp, mô hình hoặc API key hợp lệ.',
    en: 'Provider, model, or API key is not configured properly.',
  },
  not_in_writing_phase: {
    vi: 'Truyện chưa ở giai đoạn viết nên chưa thể duyệt chương mới.',
    en: 'The book is not in the writing phase yet, so a new chapter cannot be approved.',
  },
  host_closing: {
    vi: 'Máy chủ đang đóng. Hãy khởi động lại ứng dụng rồi thử lại.',
    en: 'The host is shutting down. Restart the application and retry.',
  },
  nothing_running: {
    vi: 'Hiện không có tác vụ nào đang chạy để tạm dừng.',
    en: 'Nothing is currently running to pause.',
  },
  prompt_required: {
    vi: 'Vui lòng nhập yêu cầu sáng tác.',
    en: 'Please enter a creative brief.',
  },
  text_required: {
    vi: 'Vui lòng nhập nội dung yêu cầu.',
    en: 'Please enter a message.',
  },
  invalid_chapter: {
    vi: 'Số chương không hợp lệ.',
    en: 'Invalid chapter number.',
  },
  chapter_not_completed: {
    vi: 'Chương này chưa hoàn thành nên chưa thể chốt.',
    en: 'This chapter is not completed and cannot be committed.',
  },
  invalid_mode: {
    vi: 'Chế độ duyệt chương không hợp lệ.',
    en: 'Invalid review mode.',
  },
  invalid_format: {
    vi: 'Định dạng xuất phải là TXT hoặc EPUB.',
    en: 'Export format must be TXT or EPUB.',
  },
  provider_required: {
    vi: 'Vui lòng chọn nhà cung cấp.',
    en: 'Please select a provider.',
  },
  model_required: {
    vi: 'Vui lòng chọn mô hình cho nhà cung cấp đang dùng.',
    en: 'Please select a model for the active provider.',
  },
  models_required: {
    vi: 'Nhà cung cấp cần có ít nhất một mô hình.',
    en: 'Each provider must configure at least one model.',
  },
  model_name_required: {
    vi: 'Tên mô hình không được để trống.',
    en: 'Model name cannot be empty.',
  },
  duplicate_model: {
    vi: 'Tên mô hình bị trùng trong cùng nhà cung cấp.',
    en: 'Duplicate model name within the same provider.',
  },
  invalid_context_window: {
    vi: 'Cửa sổ ngữ cảnh không được âm.',
    en: 'Context window cannot be negative.',
  },
  api_key_required: {
    vi: 'Nhà cung cấp này cần API key.',
    en: 'This provider requires an API key.',
  },
  model_in_use: {
    vi: 'Mô hình đang được sử dụng. Hãy chọn mô hình thay thế trước khi xóa.',
    en: 'This model is still in use. Choose a replacement before deleting it.',
  },
  role_model_required: {
    vi: 'Vai trò được chọn cần đủ cả nhà cung cấp và mô hình.',
    en: 'Each overridden role requires both a provider and a model.',
  },
  fallback_model_required: {
    vi: 'Mô hình dự phòng cần đủ cả nhà cung cấp và mô hình.',
    en: 'Each fallback model requires both a provider and a model.',
  },
  invalid_budget: {
    vi: 'Giới hạn ngân sách không được âm.',
    en: 'Budget limit cannot be negative.',
  },
  invalid_warn_ratio: {
    vi: 'Ngưỡng cảnh báo phải từ 1% đến 99%.',
    en: 'Warning threshold must be between 1% and 99%.',
  },
  invalid_language: {
    vi: 'Ngôn ngữ không hợp lệ.',
    en: 'Invalid language.',
  },
  unknown_style: {
    vi: 'Văn phong không tồn tại.',
    en: 'Unknown writing style.',
  },
  provider_not_found: {
    vi: 'Không tìm thấy nhà cung cấp đã chọn.',
    en: 'Selected provider was not found.',
  },
  model_not_found: {
    vi: 'Không tìm thấy mô hình đã chọn.',
    en: 'Selected model was not found.',
  },
  invalid_rename: {
    vi: 'Không thể đổi tên mô hình. Hãy kiểm tra tên cũ và tên mới.',
    en: 'Could not rename model. Check old and new names.',
  },
}

export function formatApiError(error: unknown, lang: 'vi' | 'en' = 'vi'): string {
  if (error && typeof error === 'object') {
    const code = (error as CodedApiError).code
    if (typeof code === 'string' && code in MESSAGES) {
      return MESSAGES[code][lang]
    }
    if ('message' in error && typeof (error as Error).message === 'string') {
      return (error as Error).message
    }
  }
  return String(error)
}
