"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Check,
  Clock3,
  Copy,
  FileCode2,
  FileUp,
  ListChecks,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
  UploadCloud,
  Wand2,
  X,
} from "lucide-react";
import { importExamFile, type GenerateOptions, type ImportMode, type ImportStage } from "@/lib/import-exam";
import { formatExamToRawText } from "@/lib/exam-raw";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MathText, hasMath } from "@/components/ui/math-text";

type View = "select" | "processing" | "review" | "error";

type Grading = {
  statements?: { text: string; answer: boolean }[];
  acceptedAnswers?: string[];
  difficulty?: string;
  rubricPoints?: string[];
  passage?: { title: string; content: string };
};

/* AI-6a — export để panel soạn đề trong chat tái dùng đúng logic parse của modal. */
export type ReviewedQuestion = {
  type: string;
  question: string;
  options: string[];
  answer: string;
  grading?: Grading;
  difficulty?: string;
  rubricPoints?: string[];
  points: number;
  answerSource?: string;
  confidence?: number;
  needsReview?: boolean;
  solveNote?: string;
};

type ImportedPayload = {
  title?: unknown;
  subject?: unknown;
  kind?: string;
  answerKeyFound?: boolean;
  answerKeyNote?: string;
  questions?: ReviewedQuestion[];
};

export type SmartStats = {
  total: number;
  mcq: number;
  theory: number;
  fromDocument: number;
  solvedByAi: number;
  agreed: number;
  needsReview: number;
};

const DIFFICULTIES = ["nhận biết", "thông hiểu", "vận dụng"];

const TYPE_LABELS: { value: string; label: string }[] = [
  { value: "mcq", label: "Trắc nghiệm 4 đáp án" },
  { value: "true_false", label: "Đúng / Sai" },
  { value: "short_answer", label: "Trả lời ngắn" },
];

const TYPE_NAMES: Record<string, string> = {
  mcq: "Trắc nghiệm",
  true_false: "Đúng / Sai",
  short_answer: "Trả lời ngắn",
  essay: "Tự luận",
  unknown: "Chưa rõ loại",
};

const LETTERS = ["A", "B", "C", "D"];

const STAGES: { key: ImportStage; label: string; smartOnly?: boolean }[] = [
  { key: "upload", label: "Tải tài liệu lên" },
  { key: "extract", label: "Đọc nội dung tài liệu" },
  { key: "analyze", label: "AI dựng lại đề và nhận diện đáp án" },
  { key: "solve", label: "AI tự làm câu thiếu đáp án", smartOnly: true },
  { key: "check", label: "Đối chiếu và kiểm tra" },
  { key: "done", label: "Chờ giáo viên duyệt" },
];

export function parseImportResult(result: string): ImportedPayload {
  const cleaned = result.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
  const parsed = JSON.parse(cleaned) as ImportedPayload;
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.questions)) {
    throw new Error("AI trả về dữ liệu không hợp lệ");
  }
  return parsed;
}

function normalizeDifficulty(value: unknown): string | undefined {
  const s = String(value ?? "").trim().toLowerCase();
  return DIFFICULTIES.find((d) => d === s);
}

/** Chuẩn hoá câu để màn review hiển thị và áp dụng được. */
/** AI-9: dọn marker đáp án tô màu (chỉ để AI đọc lúc import, không lưu/khoe). */
function cleanMark(s: string): string {
  return String(s ?? "").replace(/\s*\[ĐÁP ÁN ĐÚNG[^\]]*\]\s*/gi, "").trim();
}

export function toReviewItem(raw: ReviewedQuestion): ReviewedQuestion {
  const type = Object.keys(TYPE_NAMES).includes(raw.type) ? raw.type : "mcq";
  // AI-8: Groq trả options dạng object {"A":"...","B":"..."} thay vì mảng —
  // chuẩn hoá về mảng theo thứ tự A-D, không là isComplete loại hết.
  const rawOpts: unknown[] = Array.isArray(raw.options)
    ? raw.options
    : raw.options && typeof raw.options === "object"
      ? ["A", "B", "C", "D"].map((k) => (raw.options as unknown as Record<string, unknown>)[k]).filter((x) => typeof x === "string" && String(x).trim())
      : [];
  const options = rawOpts.map((o) => cleanMark(String(o)).replace(/^[A-F][.)]\s*/i, "").trim());
  const rubric = Array.isArray(raw.rubricPoints)
    ? raw.rubricPoints.map(String).filter(Boolean)
    : Array.isArray(raw.grading?.rubricPoints)
      ? (raw.grading?.rubricPoints ?? []).filter(Boolean)
      : [];
  const difficulty = normalizeDifficulty(raw.difficulty) ?? normalizeDifficulty(raw.grading?.difficulty);
  const mcq = type === "mcq";
  // Server chỉ chấp nhận answer trắc nghiệm là đúng 1 ký tự A/B/C/D — model
  // hay trả "B. 2" nên phải rút về chữ cái, thiếu thì để trống để màn review
  // (modal) hoặc bộ lọc (chat) xử lý thay vì nổ 400 lúc lưu.
  const mcqAnswer = mcq ? (String(raw.answer ?? "").toUpperCase().match(/[A-D]/)?.[0] ?? "") : "";
  return {
    type,
    question: cleanMark(raw.question),
    // Server chỉ chấp nhận trắc nghiệm 2-4 đáp án nên giới hạn 4 ở đây để giáo viên không phải xử lý lỗi lúc lưu đề.
    options: mcq ? (options.length ? options.slice(0, 4) : ["", "", "", ""]) : [],
    answer: mcq ? mcqAnswer : String(raw.answer ?? ""),
    grading: {
      ...(raw.grading ?? {}),
      ...(difficulty ? { difficulty } : {}),
      ...(rubric.length ? { rubricPoints: rubric } : {}),
    },
    difficulty,
    rubricPoints: rubric,
    points: Number(raw.points) > 0 ? Number(raw.points) : 1,
    answerSource: mcq ? raw.answerSource ?? "unknown" : undefined,
    confidence: typeof raw.confidence === "number" ? raw.confidence : undefined,
    needsReview: raw.needsReview === true,
    solveNote: raw.solveNote ? String(raw.solveNote) : undefined,
  };
}

export function isCompleteQuestion(q: ReviewedQuestion): boolean {
  if (!q.question) return false;
  if (q.type === "mcq") return q.options.filter((o) => o.trim()).length >= 2 && !!q.answer;
  return true;
}

export function ImportExamModal({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: (parsed: { title?: string; questions: ReviewedQuestion[] }) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<View>("select");
  // PARSE-1: đọc thuần rule là mặc định; AI (smart) chỉ khi GV tự chọn.
  const [mode, setMode] = useState<ImportMode>("parse");
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [count, setCount] = useState("10");
  const [subject, setSubject] = useState("");
  const [types, setTypes] = useState<string[]>(["mcq"]);
  const [customNote, setCustomNote] = useState("");
  const [activeStage, setActiveStage] = useState<ImportStage | null>(null);
  const [progress, setProgress] = useState<{ done?: number; total?: number }>({});
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const [payload, setPayload] = useState<ImportedPayload | null>(null);
  const [reviewed, setReviewed] = useState<ReviewedQuestion[]>([]);
  // Engine thực tế đã đọc đề (Gemini/Groq/rules) — hiện cho GV biết vì
  // sao có lần đọc kém hơn, thay vì "càng ngày càng dốt" mà không rõ nguyên nhân.
  const [engine, setEngine] = useState<{ provider?: string; model?: string } | null>(null);
  // PARSE-2: kết quả đối chiếu AI giám khảo (meta.judge) — hiện trong review.
  const [judgeInfo, setJudgeInfo] = useState<{ provider?: string; findings?: number } | null>(null);
  // Cảnh báo đọc rule (thiếu đáp án, khối không rõ…) từ meta.parseIssues.
  const [parseIssues, setParseIssues] = useState<string[]>([]);
  const [solveBusy, setSolveBusy] = useState<number | null>(null);
  const [solveError, setSolveError] = useState("");
  const [rawOpen, setRawOpen] = useState(false);
  const [rawText, setRawText] = useState("");
  const [rawCopied, setRawCopied] = useState(false);

  const startFromRaw = async () => {
    if (!rawText.trim()) return;
    setFile(null);
    setText(rawText);
    setMode("parse");
    setError("");
    setSolveError("");
    setActiveStage("upload");
    setView("processing");
    try {
      const { result, meta } = await importExamFile(
        null,
        (s) => setActiveStage(s),
        { mode: "parse", text: rawText },
      );
      const parsed = parseImportResult(result);
      const items = (parsed.questions ?? []).map(toReviewItem);
      if (items.length === 0) throw new Error("Không tạo được câu hỏi nào từ văn bản này.");
      setPayload(parsed);
      setParseIssues(
        Array.isArray(meta?.parseIssues)
          ? (meta.parseIssues as { question?: number | null; message?: string }[]).map((x) =>
              x?.question ? `Câu ${x.question}: ${x?.message ?? ""}` : String(x?.message ?? ""),
            )
          : [],
      );
      setEngine({ provider: "rule" });
      setJudgeInfo(null);
      setReviewed(items);
      setRawOpen(false);
      setActiveStage("done");
      setView("review");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Không thể đọc văn bản này");
      setView("error");
    }
  };

  const openRawPanel = () => {
    if (!rawOpen) {
      setRawText(formatExamToRawText(reviewed));
      setRawCopied(false);
    }
    setRawOpen((v) => !v);
  };

  const copyRawText = async () => {
    try {
      await navigator.clipboard.writeText(rawText);
      setRawCopied(true);
      setTimeout(() => setRawCopied(false), 2000);
    } catch { /* ignore */ }
  };

  const reset = () => {
    setView("select");
    setFile(null);
    setText("");
    setActiveStage(null);
    setProgress({});
    setElapsed(0);
    setError("");
    setPayload(null);
    setReviewed([]);
    setEngine(null);
    setJudgeInfo(null);
    setParseIssues([]);
    setSolveBusy(null);
    setSolveError("");
  };
  const close = () => {
    reset();
    onClose();
  };

  useEffect(() => {
    if (!open || view !== "processing") return;
    const started = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 250);
    return () => window.clearInterval(timer);
  }, [open, view]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && view !== "processing") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const stages = useMemo(
    () =>
      STAGES.filter((s) => !(s.smartOnly && mode !== "smart")).map((s) =>
        s.key === "analyze" && mode === "parse" ? { ...s, label: "Nhận diện câu hỏi theo quy tắc" } : s,
      ),
    [mode],
  );
  const stats = useMemo<SmartStats>(() => {
    const list = reviewed;
    const mcq = list.filter((q) => q.type === "mcq").length;
    return {
      total: list.length,
      mcq,
      theory: list.length - mcq,
      fromDocument: list.filter((q) => q.answerSource === "document").length,
      solvedByAi: list.filter((q) => q.answerSource === "ai").length,
      agreed: list.filter((q) => /đồng thuận/.test(q.solveNote ?? "")).length,
      needsReview: list.filter((q) => q.needsReview).length,
    };
  }, [reviewed]);

  if (!open) return null;

  const start = async (next: File | null, modeOverride?: ImportMode) => {
    // modeOverride: nút "Đọc bằng AI" khi parse fail — setState async nên phải
    // truyền chế độ chạy tường minh, không đọc được state vừa set.
    const runMode = modeOverride ?? mode;
    setError("");
    setSolveError("");
    if (runMode === "generate") {
      const n = Number(count);
      if (!next && text.trim().length < 80) {
        setError("Cần tài liệu: tải file lên hoặc dán ít nhất vài dòng nội dung lý thuyết.");
        setView("error");
        return;
      }
      if (!Number.isFinite(n) || n < 1 || n > 60) {
        setError("Số câu phải từ 1 đến 60.");
        setView("error");
        return;
      }
    } else if (!next && text.trim().length < 40) {
      setError("Vui lòng tải file PDF/Word hoặc dán nội dung đề thi vào.");
      setView("error");
      return;
    }

    if (next && !/\.(pdf|docx)$/i.test(next.name)) {
      setError("Chỉ hỗ trợ PDF hoặc Word (.docx).");
      setView("error");
      return;
    }

    setFile(next);
    setActiveStage(runMode === "generate" && next ? "upload" : "extract");
    setProgress({});
    setElapsed(0);
    setView("processing");
    try {
      const options: GenerateOptions = {
        count: Number(count),
        subject: subject.trim() || undefined,
        types,
        customNote: customNote.trim() || undefined,
        withExplanation: false,
      };
      const { result, meta } = await importExamFile(
        next,
        (s, p) => {
          setActiveStage(s);
          if (p) setProgress({ done: p.done, total: p.total });
        },
        { mode: runMode, options, text },
      );
      setEngine({
        provider: typeof meta?.provider === "string" ? meta.provider : undefined,
        model: typeof meta?.model === "string" ? meta.model : undefined,
      });
      const judge = meta?.judge as { provider?: string; findings?: number } | undefined;
      setJudgeInfo(
        judge && typeof judge === "object"
          ? { provider: typeof judge.provider === "string" ? judge.provider : undefined, findings: Number(judge.findings) || 0 }
          : null,
      );
      setParseIssues(
        Array.isArray(meta?.parseIssues)
          ? (meta.parseIssues as { question?: number | null; message?: string }[]).map((x) =>
              x?.question ? `Câu ${x.question}: ${x?.message ?? ""}` : String(x?.message ?? ""),
            )
          : [],
      );
      const parsed = parseImportResult(result);
      const items = (parsed.questions ?? []).map(toReviewItem);
      if (items.length === 0) throw new Error("Không tạo được câu hỏi nào. Thử thêm nội dung hoặc đổi sang AI đọc tài liệu.");
      setPayload(parsed);
      setReviewed(items);
      setRawOpen(false);
      setRawText("");
      setActiveStage("done");
      setView("review");
    } catch (e) {
      setError(e instanceof Error ? e.message : runMode === "generate" ? "Không thể soạn đề." : "Không thể đọc tài liệu.");
      setActiveStage(null);
      setView("error");
    }
  };

  const stageIndex = (key: ImportStage) => stages.findIndex((s) => s.key === key);
  const activeIndex = activeStage ? stageIndex(activeStage) : -1;
  const toggleType = (value: string) =>
    setTypes((prev) => (prev.includes(value) ? (prev.length > 1 ? prev.filter((t) => t !== value) : prev) : [...prev, value]));
  const patchQuestion = (index: number, patch: Partial<ReviewedQuestion>) =>
    setReviewed((list) => list.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  const setDifficulty = (index: number, difficulty: string) =>
    patchQuestion(index, { difficulty, grading: { ...(reviewed[index].grading ?? {}), difficulty } });
  const setOption = (index: number, oi: number, value: string) => {
    const options = [...reviewed[index].options];
    options[oi] = value;
    patchQuestion(index, { options });
  };

  /** "AI giải giúp": hỏi /api/ai-solve giải 1 câu trắc nghiệm đang thiếu đáp án. */
  const aiSolve = async (i: number) => {
    const q = reviewed[i];
    if (!q || q.type !== "mcq" || q.answer || solveBusy !== null) return;
    setSolveError("");
    setSolveBusy(i);
    try {
      const res = await fetch("/api/ai-solve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questions: [{ question: q.question, options: q.options }] }),
      });
      const data = (await res.json().catch(() => ({}))) as { answers?: { answer?: string }[]; error?: string };
      if (!res.ok) throw new Error(typeof data?.error === "string" ? data.error : "AI giải không được. Thử lại sau nhé.");
      const answer = String(data?.answers?.[0]?.answer ?? "").toUpperCase();
      if (!/^[A-D]$/.test(answer)) throw new Error("AI chưa chốt được đáp án cho câu này — bạn hãy tự chọn đáp án đúng.");
      patchQuestion(i, { answer, answerSource: "ai", needsReview: false, solveNote: "AI tự giải (2 lượt đối chiếu)" });
    } catch (e) {
      setSolveError(e instanceof Error ? e.message : "AI giải thất bại. Thử lại sau.");
    } finally {
      setSolveBusy(null);
    }
  };

  const apply = () => {
    const usable = reviewed.filter(isCompleteQuestion);
    const skipped = reviewed.length - usable.length;
    if (usable.length === 0) {
      setError("Chưa có câu nào hoàn chỉnh để áp dụng.");
      return;
    }
    if (skipped > 0 && !window.confirm(`${skipped} câu chưa hoàn chỉnh sẽ bị bỏ qua. Tiếp tục áp dụng ${usable.length} câu?`)) return;
    onSuccess({
      title: payload?.title ? String(payload.title) : undefined,
      questions: usable,
    });
    close();
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/45 px-4 py-4 backdrop-blur-[3px] sm:py-6">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Tạo đề bằng AI"
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-white/70 bg-[var(--surface-card)] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--surface-border)] px-5 py-4 sm:px-7">
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-[var(--primary)]">
              <FileUp size={17} /> Tạo đề bằng AI
            </div>
            <h2 className="text-xl font-bold text-[var(--text-primary)]">
              {mode === "parse" ? "Đọc đề theo quy tắc (không AI)" : mode === "smart" ? "AI đọc tài liệu và dựng đề" : "Soạn đề thi từ tài liệu"}
            </h2>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              {mode === "parse"
                ? "Bóc câu hỏi, lựa chọn và đáp án ngay trong tài liệu — nhanh, ổn định, không tốn quota AI."
                : mode === "smart"
                  ? "AI dựng lại đề có sẵn trong tài liệu, tự làm phần đáp án còn thiếu rồi để bạn duyệt."
                  : "Tải file Word/PDF hoặc dán phần lý thuyết, AI tự sinh câu hỏi theo yêu cầu."}
            </p>
          </div>
          <button
            type="button"
            onClick={close}
            disabled={view === "processing"}
            aria-label="Đóng"
            className="rounded-full p-2 text-[var(--text-muted)] hover:bg-[var(--gray-100)] disabled:opacity-40"
          >
            <X size={20} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="space-y-4 p-5 sm:p-7">
            {view === "select" ? (
              <>
                <div className="grid grid-cols-3 gap-1 rounded-2xl bg-[var(--gray-100)] p-1">
                  <button
                    type="button"
                    onClick={() => (mode === "parse" || (setMode("parse"), setError("")))}
                    aria-pressed={mode === "parse"}
                    className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${mode === "parse" ? "bg-[var(--surface-card)] text-[var(--primary)] shadow-sm" : "text-[var(--text-muted)]"}`}
                  >
                    <ListChecks size={15} /> Đọc đề (chuẩn)
                  </button>
                  <button
                    type="button"
                    onClick={() => (mode === "smart" || (setMode("smart"), setError("")))}
                    aria-pressed={mode === "smart"}
                    className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${mode === "smart" ? "bg-[var(--surface-card)] text-[var(--primary)] shadow-sm" : "text-[var(--text-muted)]"}`}
                  >
                    <Sparkles size={15} /> AI đọc tài liệu
                  </button>
                  <button
                    type="button"
                    onClick={() => (mode === "generate" || (setMode("generate"), setError("")))}
                    aria-pressed={mode === "generate"}
                    className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${mode === "generate" ? "bg-[var(--surface-card)] text-[var(--primary)] shadow-sm" : "text-[var(--text-muted)]"}`}
                  >
                    <Wand2 size={15} /> AI soạn mới
                  </button>
                </div>

                {mode === "generate" ? (
                  <>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <label className="block sm:col-span-1">
                        <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Số câu</span>
                        <Input type="number" min={1} max={60} value={count} onChange={(e) => setCount(e.target.value)} />
                      </label>
                      <label className="block sm:col-span-2">
                        <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Môn học (không bắt buộc)</span>
                        <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="VD: Vật lý 12" />
                      </label>
                    </div>
                    <div>
                      <span className="mb-2 block text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Loại câu hỏi</span>
                      <div className="flex flex-wrap gap-2">
                        {TYPE_LABELS.map((t) => (
                          <button
                            key={t.value}
                            type="button"
                            onClick={() => toggleType(t.value)}
                            aria-pressed={types.includes(t.value)}
                            className={`rounded-xl px-3.5 py-2 text-sm font-semibold transition ${types.includes(t.value) ? "bg-[var(--primary)] text-white" : "border border-[var(--surface-border)] bg-[var(--surface-card)] text-[var(--text-secondary)] hover:border-[var(--surface-border-strong)]"}`}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <label className="block">
                      <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Yêu cầu riêng (không bắt buộc)</span>
                      <textarea
                        value={customNote}
                        onChange={(e) => setCustomNote(e.target.value)}
                        rows={2}
                        placeholder="VD: ưu tiên câu tính toán, tránh câu hỏi lý thuyết thuần"
                        className="w-full resize-y rounded-xl border border-[var(--surface-border)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--focus-ring)]"
                      />
                    </label>
                  </>
                ) : mode === "parse" ? (
                  <div className="rounded-2xl bg-[var(--surface-bg)] px-4 py-3 text-sm leading-relaxed text-[var(--text-secondary)]">
                    <p className="font-semibold text-[var(--text-primary)]">Chế độ đọc chuẩn (không gọi AI):</p>
                    <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[var(--text-muted)]">
                      <li>Bóc đúng thứ tự câu, lựa chọn A/B/C/D và phần đáp án ghi trong tài liệu.</li>
                      <li>Nhận diện cả Đúng/Sai, trả lời ngắn và điểm số từng câu.</li>
                      <li>Xong rồi AI đối chiếu tự động với nguyên văn và đánh dấu câu lệch — không tự sửa đáp án.</li>
                      <li>Chỗ nào có công thức (Toán/Lý/Hóa) sẽ hiện &ldquo;[CÔNG THỨC — nhập tay]&rdquo; — bạn gõ lại công thức khi duyệt.</li>
                      <li>PDF cần có lớp chữ (bản scan ảnh thì dùng tab &ldquo;AI đọc tài liệu&rdquo;).</li>
                    </ul>
                    <pre className="mt-2.5 overflow-x-auto rounded-xl bg-[var(--surface-card)] p-3 text-xs leading-relaxed text-[var(--text-muted)] ring-1 ring-[var(--surface-border)]">
{`Câu 1: 1 + 1 = ?
A. 1
B. 2
C. 3
D. 4
Đáp án: B`}
                    </pre>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-[var(--surface-bg)] px-4 py-3 text-sm leading-relaxed text-[var(--text-secondary)]">
                    <p className="font-semibold text-[var(--text-primary)]">AI sẽ làm 4 việc:</p>
                    <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-[var(--text-muted)]">
                      <li>Đọc tài liệu và dựng lại đúng các câu hỏi có sẵn.</li>
                      <li>Tìm phần đáp án trong tài liệu; không có thì tự giải 2 lượt độc lập rồi đối chiếu.</li>
                      <li>Nếu 2 lượt lệch nhau, AI phân tích lại lần thứ 3 trước khi chốt.</li>
                      <li>Gán độ khó và ý chấm cho câu tự luận để bạn chọn lại trước khi áp dụng.</li>
                    </ol>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    void start(e.dataTransfer.files?.[0] ?? null);
                  }}
                  className="group flex w-full items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[var(--primary-muted)] bg-[var(--primary-light)] px-5 py-4 text-center hover:border-[var(--primary)] hover:bg-[var(--primary-light)]"
                >
                  <UploadCloud size={24} className="text-[var(--primary)]" />
                  <span className="text-left">
                    <span className="block text-sm font-bold text-[var(--text-primary)]">
                      {mode === "generate" ? "Tải file Word / PDF (không bắt buộc)" : "Tải tài liệu đề thi (PDF / Word)"}
                    </span>
                    <span className="block text-xs text-[var(--text-muted)]">
                      {mode === "generate" ? "Kéo thả vào đây (tối đa 25MB), hoặc dán nội dung lý thuyết bên dưới" : "Kéo thả file đề vào đây (tối đa 25MB)"}
                    </span>
                  </span>
                </button>
                <input
                  ref={inputRef}
                  type="file"
                  accept=".pdf,.docx"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.currentTarget.value = "";
                    void start(f ?? null);
                  }}
                />

                <div className="flex items-center gap-3">
                  <span className="h-px flex-1 bg-[var(--gray-100)]" />
                  <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">hoặc dán nội dung</span>
                  <span className="h-px flex-1 bg-[var(--gray-100)]" />
                </div>
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={6}
                  placeholder={
                    mode === "generate"
                      ? "Dán phần lý thuyết bạn muốn AI soạn câu hỏi. Càng rõ ràng, AI càng bám sát kiến thức."
                      : "Dán nội dung đề thi (câu hỏi, lựa chọn A/B/C/D, phần đáp án nếu có)."
                  }
                  className="w-full resize-y rounded-2xl border border-[var(--surface-border)] px-4 py-3 text-sm leading-relaxed outline-none focus:border-[var(--primary)] focus:ring-2 focus:ring-[var(--focus-ring)]"
                />
                <Button type="button" onClick={() => void start(null)} className="w-full justify-center gap-2">
                  {mode === "generate" ? <Sparkles size={16} /> : <ListChecks size={16} />}
                  {mode === "generate" ? "Tạo đề từ nội dung đã dán" : mode === "parse" ? "Đọc đề từ nội dung đã dán" : "Đọc tài liệu và dựng đề"}
                </Button>
              </>
            ) : null}

            {view === "processing" || view === "error" ? (
              <div className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-bg)] p-5 sm:p-6">
                <div className="flex items-start gap-4">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--primary-light)] text-[var(--primary)]">
                    {view === "error" ? <X size={24} /> : <Loader2 size={25} className="animate-spin" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-[var(--text-primary)]">
                      {view === "error"
                        ? "Xử lý thất bại"
                        : mode === "parse"
                          ? "Đang đọc đề theo quy tắc..."
                          : mode === "smart"
                            ? "AI đang đọc tài liệu và dựng đề..."
                            : "AI đang soạn câu hỏi..."}
                    </p>
                    <p className="mt-1 truncate text-sm text-[var(--text-muted)]">{file ? file.name : "Nội dung đã dán"}</p>
                  </div>
                </div>

                {view === "processing" ? (
                  <>
                    <ol className="mt-6 flex flex-col gap-2.5">
                      {stages.map((stage, i) => {
                        const isDone = i < activeIndex;
                        const isActive = i === activeIndex;
                        return (
                          <li
                            key={stage.key}
                            className="flex items-center gap-3 rounded-xl bg-[var(--surface-card)] px-4 py-3 text-sm ring-1 ring-[var(--surface-border)]"
                          >
                            <span
                              className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${isDone ? "bg-[var(--mint-light)] text-[var(--mint)]" : isActive ? "bg-[var(--primary)] text-white" : "bg-[var(--gray-200)] text-[var(--text-muted)]"}`}
                            >
                              {isDone ? <Check size={13} /> : isActive ? <Loader2 size={13} className="animate-spin" /> : <span className="text-[11px] font-bold">{i + 1}</span>}
                            </span>
                            <span className={`font-medium ${isActive ? "text-[var(--primary)]" : isDone ? "text-[var(--text-secondary)]" : "text-[var(--text-muted)]"}`}>
                              {stage.label}
                            </span>
                            {isActive && progress.total ? (
                              <span className="ml-auto text-xs font-semibold text-[var(--primary)]">
                                {progress.done ?? 0}/{progress.total}
                              </span>
                            ) : isActive ? (
                              <span className="ml-auto text-xs font-semibold text-[var(--primary)]">đang xử lý</span>
                            ) : null}
                          </li>
                        );
                      })}
                    </ol>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2 rounded-xl bg-[var(--surface-card)] px-4 py-3 text-sm text-[var(--text-muted)] ring-1 ring-[var(--surface-border)]">
                      <Clock3 size={15} className="text-[var(--secondary-dark)]" /> Đã chạy {elapsed}s
                      {mode === "parse" ? (
                        <span>— đọc theo quy tắc nên thường chỉ mất vài giây</span>
                      ) : mode === "smart" ? (
                        <span>— tài liệu dài và nhiều câu thiếu đáp án sẽ mất vài phút</span>
                      ) : (
                        <span>— đang soạn câu hỏi, có thể mất 1-2 phút</span>
                      )}
                    </div>
                  </>
                ) : null}

                {view === "error" && error ? (
                  <div className="mt-4 rounded-xl border border-[var(--danger-light)] bg-[var(--danger-light)] px-4 py-3 text-sm font-medium text-[var(--danger)]">
                    {error}
                  </div>
                ) : null}

                {view === "error" ? (
                  <div className="mt-5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void start(file)}
                      className="flex items-center gap-1.5 rounded-xl bg-[var(--primary)] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90"
                    >
                      <RotateCcw size={15} /> Thử lại
                    </button>
                    {mode === "parse" ? (
                      <button
                        type="button"
                        onClick={() => {
                          setMode("smart");
                          void start(file, "smart");
                        }}
                        className="flex items-center gap-1.5 rounded-xl bg-[var(--secondary-dark)] px-4 py-2.5 text-sm font-semibold text-white hover:opacity-90"
                      >
                        <Sparkles size={15} /> Đọc bằng AI
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={reset}
                      className="flex items-center gap-1.5 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-4 py-2.5 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-bg)]"
                    >
                      <UploadCloud size={15} /> Chọn lại
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {view === "review" ? (
              <>
                <div className="grid gap-3 rounded-2xl bg-[var(--surface-bg)] p-4 text-sm sm:grid-cols-2">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">AI nhận diện</p>
                    <p className="mt-1 font-bold text-[var(--text-primary)]">
                      {payload?.kind === "theory" ? "Đề lý thuyết / tự luận" : "Đề trắc nghiệm"}
                    </p>
                    <p className="mt-0.5 text-[var(--text-muted)]">
                      {stats.total} câu · {stats.mcq} trắc nghiệm · {stats.theory} tự luận
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Nguồn đáp án</p>
                    <p className="mt-1 font-bold text-[var(--text-primary)]">
                      {stats.fromDocument} câu lấy từ tài liệu
                      {stats.solvedByAi > 0 ? ` · ${stats.solvedByAi} câu AI tự làm` : ""}
                    </p>
                    <p className="mt-0.5 text-[var(--text-muted)]">
                      {payload?.answerKeyFound
                        ? "Tài liệu có sẵn phần đáp án."
                        : payload?.answerKeyNote ||
                          (mode === "parse"
                            ? 'Chưa thấy phần đáp án trong tài liệu — nhập tay hoặc bấm "AI giải giúp".'
                            : "Không thấy phần đáp án sẵn — AI đã tự làm và đối chiếu.")}
                    </p>
                  </div>
                </div>

                {engine?.provider === "rule" ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    Đọc bởi:{" "}
                    <span className="font-semibold text-[var(--mint)]">Quy tắc đọc đề (không AI)</span>
                    {engine?.model ? ` · ${engine.model}` : ""}
                  </p>
                ) : engine?.provider || engine?.model ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    Đọc bởi:{" "}
                    <span className={engine?.provider === "groq" ? "font-bold text-[var(--warning)]" : "font-semibold text-[var(--text-primary)]"}>
                      {engine?.provider === "groq" ? "Groq dự phòng (Gemini đang lỗi)" : "Gemini"}
                    </span>
                    {engine?.model ? ` · ${engine.model}` : ""}
                  </p>
                ) : null}

                {judgeInfo ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    Đối chiếu AI:{" "}
                    {judgeInfo.findings ? (
                      <span className="font-bold text-[var(--danger)]">
                        {judgeInfo.findings} phát hiện lệch — xem ghi chú bên dưới
                      </span>
                    ) : (
                      <span className="font-semibold text-[var(--mint)]">khớp nguyên văn toàn bộ</span>
                    )}{" "}
                    · người kiểm: {judgeInfo.provider === "groq" ? "Groq" : "Gemini"}
                  </p>
                ) : null}

                {parseIssues.length ? (
                  <div className="rounded-2xl border border-[var(--surface-border)] bg-[var(--surface-bg)] px-4 py-3 text-sm text-[var(--text-secondary)]">
                    <p className="font-semibold text-[var(--text-primary)]">Ghi chú khi đọc file:</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[var(--text-muted)]">
                      {parseIssues.slice(0, 8).map((m, mi) => (
                        <li key={mi}>{m}</li>
                      ))}
                      {parseIssues.length > 8 ? <li>… và {parseIssues.length - 8} ghi chú khác.</li> : null}
                    </ul>
                  </div>
                ) : null}

                {rawOpen ? (
                  <div className="rounded-2xl border border-[var(--primary)]/30 bg-[var(--surface-bg)] p-4">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-[var(--text-primary)]">Văn bản chuẩn (Raw + LaTeX)</p>
                        <p className="text-xs text-[var(--text-muted)]">Bạn có thể copy ra ngoài hoặc chỉnh sửa trực tiếp công thức/đáp án rồi bấm &quot;Đọc lại từ văn bản này&quot;.</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={copyRawText}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--surface-border)] bg-[var(--surface-card)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--gray-100)]"
                        >
                          {rawCopied ? <Check size={13} className="text-[var(--success)]" /> : <Copy size={13} />}
                          {rawCopied ? "Đã copy" : "Copy văn bản"}
                        </button>
                        <Button type="button" size="sm" onClick={startFromRaw} className="h-8 px-3 text-xs">
                          Đọc lại từ văn bản này
                        </Button>
                      </div>
                    </div>
                    <textarea
                      value={rawText}
                      onChange={(e) => setRawText(e.target.value)}
                      rows={12}
                      className="w-full rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--primary)]"
                    />
                  </div>
                ) : null}

                {solveError ? (
                  <div className="rounded-xl border border-[var(--danger-light)] bg-[var(--danger-light)] px-4 py-3 text-sm font-medium text-[var(--danger)]">{solveError}</div>
                ) : null}

                {stats.needsReview > 0 ? (
                  <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--warning-light)] bg-[var(--warning-light)] px-4 py-3 text-sm text-[var(--warning)]">
                    <AlertTriangle size={17} className="mt-0.5 shrink-0" />
                    <p>
                      <span className="font-bold">{stats.needsReview} câu AI không chắc chắn 100%.</span> Hãy kiểm tra lại đáp án trước khi áp dụng.
                    </p>
                  </div>
                ) : stats.solvedByAi > 0 ? (
                  <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--mint-light)] bg-[var(--mint-light)] px-4 py-3 text-sm text-[var(--mint)]">
                    <Check size={17} className="mt-0.5 shrink-0" />
                    <p>
                      <span className="font-bold">{stats.solvedByAi} câu thiếu đáp án đã được giải 2 lượt độc lập và đồng thuận.</span> Bạn vẫn nên rà lại trước khi xuất bản.
                    </p>
                  </div>
                ) : null}

                <div className="space-y-3">
                  {reviewed.map((q, i) => {
                    const prevPassage = i > 0 ? (reviewed[i - 1].grading as { passage?: { title?: string; content?: string } })?.passage : null;
                    const curPassage = (q.grading as { passage?: { title?: string; content?: string } })?.passage;
                    const isNewPassage =
                      curPassage &&
                      curPassage.content &&
                      (!prevPassage ||
                        prevPassage.content !== curPassage.content ||
                        prevPassage.title !== curPassage.title);

                    return (
                      <div key={i} className="space-y-3">
                        {isNewPassage && (
                          <div className="rounded-2xl border-2 border-indigo-200 bg-gradient-to-br from-indigo-50/90 to-blue-50/50 p-5 shadow-sm">
                            <div className="mb-2.5 flex items-center gap-2 font-bold text-indigo-900 text-base">
                              <BookOpen size={19} className="text-indigo-600 shrink-0" />
                              <span>{curPassage.title || "Bài đọc / Ngữ liệu chung"}</span>
                            </div>
                            <div className="rounded-xl border border-indigo-100/80 bg-white/90 p-4 text-sm leading-relaxed text-indigo-950 whitespace-pre-line shadow-inner max-h-80 overflow-y-auto">
                              <MathText text={curPassage.content} />
                            </div>
                            <div className="mt-2.5 flex items-center gap-1.5 text-xs font-semibold text-indigo-600">
                              <span>↓ Các câu hỏi dưới đây thuộc bài đọc trên:</span>
                            </div>
                          </div>
                        )}
                        <div
                          className={`rounded-2xl border p-4 ${q.needsReview ? "border-[var(--warning)] bg-[var(--warning-light)]/40" : "border-[var(--surface-border)] bg-[var(--surface-bg)]"}`}
                        >
                          <div className="mb-2 flex items-start justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[var(--primary-light)] text-xs font-black text-[var(--primary)]">{i + 1}</span>
                              <span className="rounded-lg bg-[var(--gray-100)] px-2 py-1 text-xs font-semibold text-[var(--text-secondary)]">
                                {TYPE_NAMES[q.type] ?? TYPE_NAMES.unknown}
                              </span>
                              {q.type === "mcq" ? (
                                <span
                                  className={`rounded-lg px-2 py-1 text-xs font-semibold ${q.answerSource === "document" ? "bg-[var(--mint-light)] text-[var(--mint)]" : q.answerSource === "ai" ? "bg-[var(--blue-light)] text-[var(--blue)]" : "bg-[var(--gray-100)] text-[var(--text-muted)]"}`}
                                >
                                  {q.answerSource === "document" ? "Đáp án có trong tài liệu" : q.answerSource === "ai" ? "AI tự làm" : "Chưa có đáp án"}
                                </span>
                              ) : null}
                              {q.needsReview ? (
                                <span className="flex items-center gap-1 rounded-lg bg-[var(--warning-light)] px-2 py-1 text-xs font-semibold text-[var(--warning)]">
                                  <AlertTriangle size={12} /> Cần kiểm tra
                                </span>
                              ) : null}
                            </div>
                            <button
                              type="button"
                              onClick={() => setReviewed((list) => list.filter((_, x) => x !== i))}
                              aria-label={`Bỏ câu ${i + 1}`}
                              className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--danger-light)] hover:text-[var(--danger)] sm:h-8 sm:w-8"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>

                          {/* IMPORT-1: cho sửa luôn NỘI DUNG CÂU HỎI ngay tại bước
                              duyệt (trước chỉ sửa được đáp án/phương án) — user cần
                              chỉnh lại đề và đáp án đọc từ file trước khi áp dụng. */}
                          <label className="mt-1 block">
                            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Nội dung câu hỏi</span>
                            <textarea
                              value={q.question}
                              onChange={(e) => patchQuestion(i, { question: e.target.value })}
                              rows={2}
                              placeholder="Nhập nội dung câu hỏi"
                              className={`mt-1 w-full resize-y rounded-xl border bg-[var(--surface-card)] p-2.5 text-sm leading-relaxed outline-none focus:border-[var(--primary)] ${q.question ? "border-[var(--surface-border)] text-[var(--text-primary)]" : "border-[var(--danger)] text-[var(--danger)]"}`}
                            />
                            {hasMath(q.question) && (
                              <div className="mt-1 rounded-lg border border-dashed border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-2 text-sm text-[var(--text-primary)]">
                                <span className="mr-1 text-[10px] font-bold uppercase text-[var(--text-muted)]">Xem trước</span>
                                <MathText text={q.question} />
                              </div>
                            )}
                          </label>

                          {q.type === "mcq" ? (
                            <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                              {q.options.map((opt, oi) => {
                                const letter = LETTERS[oi];
                                const selected = q.answer === letter;
                                return (
                                  <div key={letter}>
                                    <label
                                      className={`flex cursor-pointer items-center gap-2 rounded-xl border p-2.5 ${selected ? "border-[var(--success)] bg-[var(--success-light)]" : "border-[var(--surface-border)] bg-[var(--surface-card)]"}`}
                                    >
                                      <input
                                        type="radio"
                                        name={`answer-${i}`}
                                        checked={selected}
                                        onChange={() => patchQuestion(i, { answer: letter, needsReview: false })}
                                        className="sr-only"
                                      />
                                      <span
                                        className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-black ${selected ? "bg-[var(--success)] text-white" : "bg-[var(--gray-100)] text-[var(--text-secondary)]"}`}
                                      >
                                        {letter}
                                      </span>
                                      <input
                                        value={opt}
                                        onChange={(e) => setOption(i, oi, e.target.value)}
                                        placeholder={`Nội dung đáp án ${letter}`}
                                        className="min-w-0 flex-1 bg-transparent text-sm outline-none"
                                      />
                                    </label>
                                    {hasMath(opt) && (
                                      <div className="mt-1 rounded-lg border border-dashed border-[var(--surface-border)] bg-[var(--surface-bg)] px-2.5 py-1.5 text-sm text-[var(--text-primary)]">
                                        <MathText text={opt} />
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          ) : null}

                          {q.type === "mcq" && !q.answer ? (
                            <div className="mt-2.5 flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void aiSolve(i)}
                                disabled={solveBusy !== null}
                                className="flex items-center gap-1.5 rounded-xl bg-[var(--secondary-dark)] px-3.5 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
                              >
                                {solveBusy === i ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} AI giải giúp
                              </button>
                              <span className="text-xs text-[var(--text-muted)]">AI tự giải và đối chiếu 2 lượt — bạn vẫn nên kiểm tra lại.</span>
                            </div>
                          ) : null}

                          {q.rubricPoints?.length ? (
                            <div className="mt-2.5 rounded-xl bg-[var(--surface-card)] p-3 ring-1 ring-[var(--surface-border)]">
                              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Ý chấm AI gợi ý</p>
                              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-[var(--text-secondary)]">
                                {q.rubricPoints.map((r, ri) => (
                                  <li key={ri}>{r}</li>
                                ))}
                              </ul>
                            </div>
                          ) : null}

                          {q.type !== "mcq" ? (
                            <label className="mt-2.5 block rounded-xl bg-[var(--surface-card)] p-3 ring-1 ring-[var(--surface-border)]">
                              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Đáp án tham khảo</span>
                              <textarea
                                value={q.answer}
                                onChange={(e) => patchQuestion(i, { answer: e.target.value })}
                                rows={2}
                                placeholder="Nhập đáp án hoặc ý chính để chấm"
                                className="mt-1 w-full resize-y bg-transparent text-sm outline-none"
                              />
                            </label>
                          ) : null}

                          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--surface-border)] pt-2.5">
                            <span className="text-xs font-semibold text-[var(--text-secondary)]">Độ khó</span>
                            <div className="flex flex-wrap gap-1.5">
                              {DIFFICULTIES.map((d) => (
                                <button
                                  key={d}
                                  type="button"
                                  onClick={() => setDifficulty(i, d)}
                                  aria-pressed={q.difficulty === d}
                                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${q.difficulty === d ? "bg-[var(--primary)] text-white" : "border border-[var(--surface-border)] bg-[var(--surface-card)] text-[var(--text-secondary)]"}`}
                                >
                                  {d}
                                </button>
                              ))}
                            </div>
                            {q.solveNote ? <span className="ml-auto text-xs text-[var(--text-muted)]">{q.solveNote}</span> : null}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {reviewed.length === 0 ? (
                  <p className="rounded-2xl bg-[var(--surface-bg)] px-4 py-6 text-center text-sm text-[var(--text-muted)]">
                    Bạn đã bỏ hết câu hỏi. Hãy quay lại và chạy lại AI.
                  </p>
                ) : null}
              </>
            ) : null}
          </div>
        </div>

        {view === "review" ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--surface-border)] bg-[var(--surface-card)] px-5 py-4 sm:px-7">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={reset}
                className="flex items-center gap-1.5 rounded-xl border border-[var(--surface-border)] bg-[var(--surface-card)] px-4 py-2.5 text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-bg)]"
              >
                <RotateCcw size={15} /> Chạy lại
              </button>
              <button
                type="button"
                onClick={openRawPanel}
                className={`flex items-center gap-1.5 rounded-xl border px-4 py-2.5 text-sm font-semibold transition ${rawOpen ? "border-[var(--primary)] bg-[var(--primary-light)] text-[var(--primary)]" : "border-[var(--surface-border)] bg-[var(--surface-card)] text-[var(--text-secondary)] hover:bg-[var(--surface-bg)]"}`}
              >
                <FileCode2 size={15} /> {rawOpen ? "Ẩn văn bản Raw" : "Xem / Sửa văn bản Raw"}
              </button>
            </div>
            <Button type="button" onClick={apply} disabled={reviewed.length === 0} className="justify-center gap-2">
              <Check size={16} /> Áp dụng {reviewed.filter(isCompleteQuestion).length} câu vào đề
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
