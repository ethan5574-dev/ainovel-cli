// Pure, dependency-free humanizer for diagnostic findings shown to writers (T3, T4).
// Keeps internal filenames, prompt names, and jargon out of the Vietnamese UI.

export interface RawDiagnosticFinding {
  Rule: string
  Category: string
  Severity: string
  Title: string
  Evidence: string
  Suggestion: string
}

export interface LocalizedFinding {
  title: string
  evidence: string
  suggestion: string
  categoryLabel: string
  ruleLabel: string
  severityLabel: string
}

const SEVERITY_VI: Record<string, string> = {
  critical: 'Nghiêm trọng',
  error: 'Lỗi',
  warning: 'Cảnh báo',
  info: 'Gợi ý',
}

const SEVERITY_EN: Record<string, string> = {
  critical: 'Critical',
  error: 'Error',
  warning: 'Warning',
  info: 'Tip',
}

const CATEGORY_VI: Record<string, string> = {
  flow: 'Tiến trình viết',
  planning: 'Cốt truyện & dàn ý',
  context: 'Nhân vật & mạch truyện',
  quality: 'Chất lượng chương',
}

const CATEGORY_EN: Record<string, string> = {
  flow: 'Writing flow',
  planning: 'Plot & outline',
  context: 'Characters & continuity',
  quality: 'Chapter quality',
}

const RULE_LABELS_VI: Record<string, string> = {
  InvalidPendingRewrites: 'Danh sách viết lại lệch trạng thái',
  RewritePendingPressure: 'Còn chương chờ viết lại',
  OrphanedSteer: 'Chỉ dẫn chưa được xử lý',
  PhaseFlowMismatch: 'Trạng thái viết bị lệch',
  ChapterGaps: 'Thiếu số chương',
  GhostCharacter: 'Nhân vật chính vắng mặt lâu',
  TimelineGaps: 'Thiếu mốc thời gian',
  RelationshipStagnation: 'Quan hệ nhân vật lâu chưa cập nhật',
  UnverifiedReviewRevisions: 'Bản sửa chưa được đọc lại',
  UnresolvedReviewRecheck: 'Vẫn còn điểm cần lưu ý sau sửa',
  ChronicLowDimension: 'Một tiêu chí điểm thấp nhiều chương',
  ContractMissPattern: 'Hay bỏ sót ý đã định trong chương',
  HookWeakChain: 'Kết chương kém hấp dẫn liên tiếp',
  PayoffMissPattern: 'Hay quên giải quyết nút thắt chương',
  ExcessiveRewrites: 'Tỷ lệ viết lại cao',
  WordCountAnomaly: 'Độ dài chương chênh lệch lớn',
  StaleForeshadow: 'Chi tiết đã gieo lâu chưa nhắc lại',
  CompassDrift: 'Lâu chưa cập nhật hướng truyện',
  OutlineExhausted: 'Đã viết hết dàn ý hiện tại',
  MissingSummaries: 'Thiếu tóm tắt chương',
  LoadError: 'Lỗi đọc dữ liệu truyện',
  RepeatedToolError: 'Lỗi lặp lại khi AI thao tác',
  ArgsInvalidLoop: 'AI gửi yêu cầu lỗi lặp lại',
  StuckStep: 'Tiến trình bị kẹt một bước',
  StreamIdleStorm: 'Kết nối AI hay bị ngắt quãng',
}

function translateGhostEvidenceVi(evidence: string): string {
  return evidence
    .split(/;\s*/)
    .filter(Boolean)
    .map((item) => {
      const seenMatch = item.match(/^(.+?)\(last seen ch(\d+),\s*absent for (\d+) chapters?\)$/i)
      if (seenMatch) {
        return `${seenMatch[1].trim()} (từ chương ${seenMatch[2]}, vắng ${seenMatch[3]} chương)`
      }
      const neverMatch = item.match(/^(.+?)\(never appeared in summary\)$/i)
      if (neverMatch) {
        return `${neverMatch[1].trim()} (chưa xuất hiện trong tóm tắt chương nào)`
      }
      return item
    })
    .join('; ')
}

function translateStaleForeshadowEvidenceVi(evidence: string): string {
  return evidence
    .split(/;\s*/)
    .filter(Boolean)
    .map((item) => {
      const m = item.match(/^(.+?)\(planted ch(\d+),\s*(\d+) chapters? passed\)$/i)
      if (m) {
        return `${m[1].trim()} (gieo ở chương ${m[2]}, đã qua ${m[3]} chương)`
      }
      return item
    })
    .join('; ')
}

function translateWordAnomalyEvidenceVi(evidence: string): string {
  return evidence
    .split(/;\s*/)
    .filter(Boolean)
    .map((item) => {
      const m = item.match(/^ch(\d+)\((\d+)\s*(?:words|chars),\s*(\d+)%\)$/i)
      if (m) {
        return `Chương ${m[1]}: ${Number(m[2]).toLocaleString('vi-VN')} ký tự (${m[3]}% trung bình)`
      }
      return item
    })
    .join('; ')
}

function formatChapterListVi(raw: string): string {
  const nums = raw.match(/\d+/g)
  if (!nums?.length) return raw
  return `chương ${nums.join(', ')}`
}

function extractBracketList(text: string): string {
  const m = text.match(/\[([^\]]*)\]/)
  return m ? m[1] : ''
}

function humanizeVi(f: RawDiagnosticFinding): { title: string; evidence: string; suggestion: string } {
  const rule = f.Rule
  const title = f.Title || ''
  const ev = f.Evidence || ''

  switch (rule) {
    case 'GhostCharacter': {
      const count = title.match(/(\d+)/)?.[1] || ''
      return {
        title: count
          ? `${count} nhân vật chính vắng mặt lâu`
          : 'Có nhân vật chính vắng mặt lâu',
        evidence: translateGhostEvidenceVi(ev),
        suggestion: 'Nếu muốn họ quay lại, bạn hãy gửi một lời nhắn chỉ đạo để AI đưa nhân vật trở lại trong các chương tới; nếu họ chỉ còn là nhân vật phụ, bạn có thể giữ nguyên.',
      }
    }
    case 'StaleForeshadow': {
      const countMatch = title.match(/(\d+)\s+items?.*?over\s+(\d+)/i)
      return {
        title: countMatch
          ? `${countMatch[1]} chi tiết đã gieo hơn ${countMatch[2]} chương chưa được nhắc lại`
          : 'Có chi tiết đã gieo lâu chưa được nhắc lại',
        evidence: translateStaleForeshadowEvidenceVi(ev),
        suggestion: 'Bạn có thể nhắc AI phát triển tiếp hoặc khép lại các chi tiết này để mạch truyện chặt chẽ hơn.',
      }
    }
    case 'CompassDrift': {
      if (/missing compass/i.test(title)) {
        const completed = ev.match(/completed=(\d+)/)?.[1]
        return {
          title: 'Truyện dài kỳ chưa có định hướng tổng thể',
          evidence: completed ? `Đã viết xong ${completed} chương nhưng chưa có bản tóm tắt hướng kết thúc.` : '',
          suggestion: 'Bạn nên bổ sung vài dòng mô tả hướng kết thúc hoặc các tuyến truyện chính khi chuẩn bị sang phần tiếp theo.',
        }
      }
      const gap = title.match(/(\d+)/)?.[1]
      const last = ev.match(/last_updated=ch(\d+)/)?.[1]
      return {
        title: gap ? `Hướng truyện tổng thể chưa cập nhật suốt ${gap} chương` : 'Hướng truyện tổng thể lâu chưa cập nhật',
        evidence: last ? `Lần cập nhật gần nhất ở chương ${last}.` : '',
        suggestion: 'Khi chuyển sang hồi hoặc quyển mới, hãy xem lại hướng đi tổng thể xem còn khớp với diễn biến hiện tại không.',
      }
    }
    case 'OutlineExhausted': {
      const m = title.match(/completed\s+(\d+).*?planned\s+(\d+)/i)
      return {
        title: m ? `Đã viết hết dàn ý (${m[1]}/${m[2]} chương)` : 'Đã viết hết dàn ý hiện tại',
        evidence: 'Chưa có chương mới được lên kế hoạch tiếp theo.',
        suggestion: 'Nếu muốn viết tiếp, bạn hãy bấm Tiếp tục hoặc gửi định hướng để AI lập dàn ý cho phần tiếp theo.',
      }
    }
    case 'MissingSummaries': {
      const missing = extractBracketList(ev)
      return {
        title: 'Một số chương chưa có bản tóm tắt',
        evidence: missing ? `Thiếu tóm tắt ở ${formatChapterListVi(missing)}.` : '',
        suggestion: 'Bạn nên mở lại các chương này và đồng bộ trí nhớ truyện để AI nhớ chính xác diễn biến trước khi viết tiếp.',
      }
    }
    case 'TimelineGaps': {
      if (/empty/i.test(title)) {
        const completed = ev.match(/completed=(\d+)/)?.[1]
        return {
          title: 'Chưa ghi nhận mốc thời gian nào của truyện',
          evidence: completed ? `Đã viết ${completed} chương nhưng chưa có dòng thời gian.` : '',
          suggestion: 'Bạn có thể kiểm tra lại các chương đã viết và đồng bộ trí nhớ truyện nếu thấy diễn biến thời gian dễ bị nhầm.',
        }
      }
      const missing = extractBracketList(ev)
      return {
        title: 'Một số chương chưa có mốc thời gian',
        evidence: missing ? `Chưa ghi mốc thời gian ở ${formatChapterListVi(missing)}.` : '',
        suggestion: 'Điều này không sao với chương chuyển cảnh nhẹ; nếu là chương có biến cố lớn, bạn nên đồng bộ hoặc nhắc AI giữ rõ trình tự thời gian.',
      }
    }
    case 'RelationshipStagnation': {
      const ch = title.match(/chapter\s+(\d+)/i)?.[1] || ev.match(/latest_update=ch(\d+)/)?.[1]
      return {
        title: ch ? `Quan hệ nhân vật chưa cập nhật từ chương ${ch}` : 'Quan hệ nhân vật lâu chưa cập nhật',
        evidence: ch ? `Lần cập nhật gần nhất là ở chương ${ch}.` : '',
        suggestion: 'Nếu gần đây có biến chuyển tình cảm, đồng minh hay mâu thuẫn mới, bạn có thể nhắc AI nhấn mạnh lại trong các chương sau.',
      }
    }
    case 'ChapterGaps': {
      const gaps = extractBracketList(title)
      return {
        title: gaps ? `Bị thiếu ${formatChapterListVi(gaps)}` : 'Số thứ tự chương bị ngắt quãng',
        evidence: gaps ? `Các chương bị thiếu: ${formatChapterListVi(gaps)}.` : '',
        suggestion: 'Một lần lưu chương trước đó có thể bị gián đoạn. Hãy kiểm tra lại danh sách chương trong Bản thảo trước khi viết tiếp.',
      }
    }
    case 'InvalidPendingRewrites': {
      const invalid = extractBracketList(title)
      return {
        title: invalid ? `Danh sách viết lại chứa chương chưa hoàn tất (${formatChapterListVi(invalid)})` : 'Danh sách viết lại bị lệch trạng thái',
        evidence: 'Hệ thống đang xếp lịch sửa cho chương chưa viết xong.',
        suggestion: 'Hãy tạm dừng viết và kiểm tra lại các chương gần nhất trong Bản thảo để đảm bảo không bị mất nội dung.',
      }
    }
    case 'RewritePendingPressure': {
      const list = extractBracketList(title)
      return {
        title: list ? `Đang có ${formatChapterListVi(list)} chờ viết lại` : 'Đang có chương chờ viết lại',
        evidence: 'AI chưa hoàn tất lượt chỉnh sửa cho các chương này.',
        suggestion: 'Bạn có thể để AI hoàn thành nốt, hoặc gửi hướng dẫn ngắn gọn hơn nếu thấy chương bị sửa đi sửa lại nhiều lần.',
      }
    }
    case 'OrphanedSteer': {
      const note = ev.match(/pending_steer="([^"]*)"/)?.[1]
      return {
        title: 'Có một chỉ dẫn bạn gửi chưa được áp dụng',
        evidence: note ? `Nội dung đang chờ: “${note}”.` : 'Chỉ dẫn trước đó chưa được AI đọc tới.',
        suggestion: 'Bạn hãy gửi lại yêu cầu đó nếu vẫn muốn AI thực hiện trong chương kế tiếp.',
      }
    }
    case 'PhaseFlowMismatch': {
      return {
        title: 'Trạng thái viết đang bị lệch giữa các bước',
        evidence: 'Truyện chưa ở bước viết chính nhưng lại có tác vụ chỉnh sửa đang chờ.',
        suggestion: 'Hãy tạm dừng và kiểm tra lại tiến độ ở màn hình chính trước khi tiếp tục.',
      }
    }
    case 'UnverifiedReviewRevisions': {
      const m = title.match(/Chapter\s+(\d+).*?(\d+)\s+reworked/i)
      const chs = extractBracketList(ev)
      return {
        title: m ? `Chương ${m[1]} có ${m[2]} chương đã sửa nhưng chưa đọc duyệt lại` : 'Có bản sửa chưa được kiểm tra lại',
        evidence: chs ? `Các chương đã sửa: ${formatChapterListVi(chs)}.` : '',
        suggestion: 'Bạn nên tự đọc lướt lại các chương vừa sửa để chắc chắn câu chuyện đã liền mạch đúng ý.',
      }
    }
    case 'UnresolvedReviewRecheck': {
      const m = title.match(/Chapter\s+(\d+).*?(\d+)\s+unresolved/i)
      return {
        title: m ? `Chương ${m[1]} vẫn còn ${m[2]} điểm chưa xử lý xong sau lượt sửa` : 'Vẫn còn điểm chưa xử lý xong sau lượt sửa',
        evidence: 'Một số góp ý ở lần biên tập trước vẫn còn hiện diện.',
        suggestion: 'Hãy mở chương này đọc lại và tự chỉnh tay hoặc yêu cầu AI sửa cụ thể điểm bạn muốn.',
      }
    }
    case 'ChronicLowDimension': {
      const m = title.match(/Dimension\s+\[([^\]]+)\].*average\s+(\d+)/i)
      const cnt = ev.match(/(\d+)\s+reviews/i)?.[1]
      return {
        title: m ? `Tiêu chí “${m[1]}” có điểm thấp lặp lại (TB ${m[2]})` : 'Có tiêu chí đánh giá điểm thấp kéo dài',
        evidence: cnt ? `Tính trên ${cnt} lần biên tập gần đây.` : '',
        suggestion: 'Bạn có thể nhắc AI chú trọng hơn vào khía cạnh này trong các chương tới.',
      }
    }
    case 'ContractMissPattern': {
      const pct = title.match(/(\d+%)/)?.[1]
      const missed = extractBracketList(ev)
      return {
        title: pct ? `AI hay bỏ sót ý đã định trong chương (${pct})` : 'AI hay bỏ sót ý đã định trong chương',
        evidence: missed ? `Các chương bị sót: ${missed.replaceAll('ch', 'chương ')}.` : '',
        suggestion: 'Dàn ý mỗi chương có thể đang quá dày. Hãy giảm bớt số sự kiện trong một chương hoặc nhắc AI bám sát diễn biến chính.',
      }
    }
    case 'HookWeakChain': {
      const cnt = title.match(/(\d+)\s+chapters/i)?.[1]
      return {
        title: cnt ? `${cnt} chương liên tiếp có đoạn kết chưa tạo sức hút` : 'Nhiều chương liên tiếp kết thúc còn nhạt',
        evidence: ev ? `Các chương cần xem lại: ${ev.replaceAll('ch', 'chương ')}.` : '',
        suggestion: 'Bạn có thể nhắc AI kết mỗi chương bằng một tình huống bỏ ngỏ, mâu thuẫn mới hoặc câu hỏi khiến người đọc tò mò.',
      }
    }
    case 'PayoffMissPattern': {
      const pct = title.match(/(\d+%)/)?.[1]
      return {
        title: pct ? `Nhiều nút thắt chương chưa được giải quyết (${pct})` : 'Nhiều nút thắt chương chưa được giải quyết trọn vẹn',
        evidence: 'Một số chương đặt vấn đề nhưng chưa khép lại đầy đủ trong chính chương đó.',
        suggestion: 'Bạn nên kiểm tra lại các chương gần đây và yêu cầu AI xử lý rõ ràng hơn những điểm đã đặt ra.',
      }
    }
    case 'ExcessiveRewrites': {
      const m = title.match(/(\d+)\/(\d+)\s*=\s*(\d+%)/)
      return {
        title: m ? `Tỷ lệ phải viết lại khá cao (${m[1]}/${m[2]} chương, ${m[3]})` : 'Tỷ lệ phải viết lại khá cao',
        evidence: 'Nhiều chương bị đánh giá chưa đạt ngay ở bản nháp đầu.',
        suggestion: 'Bạn có thể làm rõ yêu cầu về giọng văn và nhịp truyện, hoặc giảm bớt tiêu chí quá khắt khe để viết trôi chảy hơn.',
      }
    }
    case 'WordCountAnomaly': {
      const avg = title.match(/(\d+)/)?.[1]
      return {
        title: avg ? `Độ dài một số chương chênh lệch lớn (TB ${Number(avg).toLocaleString('vi-VN')} ký tự)` : 'Độ dài các chương chênh lệch lớn',
        evidence: translateWordAnomalyEvidenceVi(ev),
        suggestion: 'Chương quá ngắn có thể do AI dừng giữa chừng; chương quá dài dễ làm loãng nhịp truyện. Bạn nên đọc kiểm tra các chương lệch nhiều.',
      }
    }
    case 'RepeatedToolError':
    case 'ArgsInvalidLoop':
      return {
        title: 'AI gặp lỗi thao tác lặp lại nhiều lần',
        evidence: 'Một yêu cầu bị lặp lỗi liên tiếp khi xử lý chương.',
        suggestion: 'Bạn hãy thử tạm dừng rồi tiếp tục, hoặc chuyển sang một mô hình ổn định hơn trong phần Cài đặt.',
      }
    case 'StuckStep':
      return {
        title: 'Tiến trình viết đang bị kẹt ở cùng một bước',
        evidence: 'AI lặp đi lặp lại một bước mà chưa tạo ra tiến triển mới.',
        suggestion: 'Hãy tạm dừng rồi bấm Tiếp tục, hoặc kiểm tra kết nối và mô hình đang dùng.',
      }
    case 'StreamIdleStorm': {
      const cnt = ev.match(/×(\d+)/)?.[1]
      return {
        title: 'Kết nối tới AI hay bị ngắt quãng giữa chừng',
        evidence: cnt ? `Đã bị ngắt kết nối ${cnt} lần.` : '',
        suggestion: 'Đường truyền hoặc nhà cung cấp AI đang phản hồi chậm. Hãy kiểm tra kết nối mạng hoặc thử mô hình nhanh hơn.',
      }
    }
    default:
      return {
        title: RULE_LABELS_VI[rule] || title,
        evidence: '',
        suggestion: 'Hãy xem lại chương liên quan trong Bản thảo và thử tiếp tục sau khi kiểm tra.',
      }
  }
}

export function localizeDiagnosticFinding(
  f: RawDiagnosticFinding,
  lang: 'vi' | 'en',
): LocalizedFinding {
  if (lang === 'en') {
    const isWordRule = f.Rule === 'WordCountAnomaly'
    return {
      title: isWordRule ? f.Title.replace(/\bwords\b/gi, 'chars') : f.Title,
      evidence: isWordRule ? f.Evidence.replace(/\bwords\b/gi, 'chars') : f.Evidence,
      suggestion: f.Suggestion,
      categoryLabel: CATEGORY_EN[f.Category] || f.Category,
      ruleLabel: f.Rule,
      severityLabel: SEVERITY_EN[f.Severity] || SEVERITY_EN.info,
    }
  }
  const vi = humanizeVi(f)
  return {
    ...vi,
    categoryLabel: CATEGORY_VI[f.Category] || f.Category,
    ruleLabel: RULE_LABELS_VI[f.Rule] || f.Rule,
    severityLabel: SEVERITY_VI[f.Severity] || SEVERITY_VI.info,
  }
}
