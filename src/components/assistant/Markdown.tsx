import { memo, type ReactElement } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { openUrl } from "../../native";
import { CodeBlock } from "./CodeBlock";

const heading = "mt-3 mb-1 text-[13.5px] font-semibold first:mt-0";
const cell = "border border-hairline px-2 py-1 text-left align-top";

// `node` is the parsed Markdown, which must not end up as an attribute
const COMPONENTS: Components = {
  h1: ({ children }) => <h3 className={heading}>{children}</h3>,
  h2: ({ children }) => <h3 className={heading}>{children}</h3>,
  h3: ({ children }) => <h4 className={heading}>{children}</h4>,
  h4: ({ children }) => <h4 className={heading}>{children}</h4>,
  h5: ({ children }) => <h4 className={heading}>{children}</h4>,
  h6: ({ children }) => <h4 className={heading}>{children}</h4>,
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-4.5 first:mt-0 last:mb-0">{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="my-2 list-decimal space-y-1 pl-5 first:mt-0 last:mb-0">
      {children}
    </ol>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 pl-2.5 text-muted-foreground">{children}</blockquote>
  ),
  hr: () => <hr className="my-3 border-hairline" />,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className={cell}>{children}</th>,
  td: ({ children }) => <td className={cell}>{children}</td>,
  code: ({ children }) => <code className="rounded-sm bg-background px-1 py-px font-mono text-xs">{children}</code>,
  pre: ({ children }) => {
    const { className, children: code } = (children as ReactElement<{ className?: string; children?: unknown }>).props;
    return <CodeBlock code={String(code ?? "").replace(/\n$/, "")} className={className} />;
  },
  a: ({ href, children }) => (
    <a
      href={href}
      title={href}
      className="text-highlight underline underline-offset-2"
      onClick={(event) => {
        // Following it here would replace the app with the page
        event.preventDefault();
        if (href && /^https?:/i.test(href)) openUrl(href).catch((err) => console.error(err));
      }}
    >
      {children}
    </a>
  ),
  // Nothing in a reply should make the app load something from the web
  img: ({ alt }) => <>{alt}</>,
};

const PLUGINS = [remarkGfm];

/** A reply from the assistant */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={PLUGINS} components={COMPONENTS}>
      {text}
    </ReactMarkdown>
  );
});
