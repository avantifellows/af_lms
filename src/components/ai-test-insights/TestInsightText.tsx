// The text of an AI Summary (Test Insight, #564): the Markdown AI Mentorship
// Guide wrote, rendered with react-markdown and remark-gfm (the plugin the
// generator's own report view uses, for its tables). Raw HTML in the text is
// never rendered (`skipHtml`), images are dropped and only web links are
// links, opening in a new tab.
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { SAFE_MARKDOWN_COMPONENTS } from "@/components/safe-markdown-components";

const COMPONENTS: Components = {
  h1: ({ children }) => (
    <h3 className="border-b border-border/60 pb-2 text-base font-bold text-text-primary sm:text-lg">{children}</h3>
  ),
  h2: ({ children }) => <h4 className="pt-3 text-sm font-bold text-text-primary sm:text-base">{children}</h4>,
  h3: ({ children }) => <h5 className="font-semibold text-text-primary">{children}</h5>,
  h4: ({ children }) => <h6 className="font-semibold text-text-primary">{children}</h6>,
  ...SAFE_MARKDOWN_COMPONENTS,
  ul: ({ children }) => <ul className="list-disc space-y-1.5 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal space-y-1.5 pl-5">{children}</ol>,
  table: ({ children }) => (
    <div className="max-w-full overflow-x-auto">
      <table className="min-w-full border-collapse text-left text-sm">{children}</table>
    </div>
  ),
  th: ({ children, style }) => (
    <th style={style} className="border border-border bg-bg px-3 py-2 font-semibold">
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td style={style} className="border border-border px-3 py-2 align-top">
      {children}
    </td>
  ),
};

export default function TestInsightText({ markdown }: { markdown: string }) {
  return (
    <article
      aria-label="AI Summary text"
      className="min-w-0 max-w-3xl space-y-3 break-words text-sm leading-relaxed text-text-primary"
    >
      <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={COMPONENTS}>
        {markdown}
      </ReactMarkdown>
    </article>
  );
}
