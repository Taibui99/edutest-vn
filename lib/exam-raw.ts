export type RawFormattableQuestion = {
  type: string;
  question: string;
  options?: string[];
  answer?: string;
  grading?: {
    statements?: { text: string; answer?: boolean }[];
    acceptedAnswers?: string[];
  };
  explanation?: string;
};

const SECTION_META: Record<string, { roman: string; title: string }> = {
  mcq: { roman: "I", title: "TRẮC NGHIỆM" },
  true_false: { roman: "II", title: "ĐÚNG SAI" },
  short_answer: { roman: "III", title: "TRẢ LỜI NGẮN" },
  essay: { roman: "IV", title: "TỰ LUẬN" },
};

/**
 * Xuất danh sách câu hỏi đã đọc từ Word/PDF thành văn bản chuẩn (Raw)
 * có LaTeX `$…$`, bảng `| … |`, `Đáp án:` và `Lời giải:` để giáo viên
 * có thể xem, copy hoặc chỉnh tay rồi đọc lại ngay trên web.
 */
export function formatExamToRawText(questions: RawFormattableQuestion[]): string {
  const groups = new Map<string, RawFormattableQuestion[]>();
  for (const q of questions) {
    const t = SECTION_META[q.type] ? q.type : "mcq";
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t)!.push(q);
  }

  const multiSection = groups.size > 1;
  const blocks: string[] = [];
  let secIdx = 0;
  const romans = ["I", "II", "III", "IV"];

  for (const [type, list] of groups.entries()) {
    const meta = SECTION_META[type];
    if (multiSection && meta) {
      blocks.push(`PHẦN ${romans[secIdx] ?? meta.roman}. ${meta.title}`);
    }
    secIdx++;

    list.forEach((q, idx) => {
      const lines: string[] = [`Câu ${idx + 1}. ${q.question.trim()}`];
      if (type === "mcq" && Array.isArray(q.options)) {
        q.options.forEach((opt, oi) => {
          lines.push(`${String.fromCharCode(65 + oi)}. ${opt.trim()}`);
        });
        if (q.answer?.trim()) lines.push(`Đáp án: ${q.answer.trim()}`);
      } else if (type === "true_false") {
        const stmts = q.grading?.statements ?? [];
        stmts.forEach((s, si) => {
          lines.push(`${String.fromCharCode(97 + si)}) ${s.text.trim()}`);
        });
        if (stmts.length) {
          lines.push(`Đáp án: ${stmts.map((s) => (s.answer ? "Đ" : "S")).join(" - ")}`);
        }
      } else if (type === "short_answer") {
        const ans = q.answer?.trim() || q.grading?.acceptedAnswers?.[0]?.trim() || "";
        if (ans) lines.push(`Đáp án: ${ans}`);
      } else if (type === "essay") {
        if (q.answer?.trim()) lines.push(`Hướng dẫn: ${q.answer.trim()}`);
      }
      if (q.explanation?.trim()) {
        lines.push(`Lời giải: ${q.explanation.trim()}`);
      }
      blocks.push(lines.join("\n"));
    });
  }

  return blocks.join("\n\n");
}
