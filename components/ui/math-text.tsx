import { mathToHtml, hasMath, hasTable, hasRichText } from "@/lib/latex";

export { hasMath, hasTable, hasRichText, mathToHtml };

interface MathTextProps {
  /** Nội dung có thể chứa `$…$` / `$$…$$`. */
  text: string | null | undefined;
  className?: string;
  /** Thẻ bao ngoài (mặc định span). */
  as?: "span" | "div" | "p";
}

/**
 * Render văn bản + công thức LaTeX + in đậm, in nghiêng, gạch chân (vd: *sai*, **đúng**, <u>không</u>).
 * Dùng được ở cả server và client component.
 */
export function MathText({ text, className, as = "span" }: MathTextProps) {
  const value = text ?? "";
  const Tag = as;
  if (!hasMath(value) && !hasTable(value) && !hasRichText(value)) {
    return <Tag className={className}>{value}</Tag>;
  }
  return (
    <Tag
      className={className}
      dangerouslySetInnerHTML={{ __html: mathToHtml(value) }}
    />
  );
}
