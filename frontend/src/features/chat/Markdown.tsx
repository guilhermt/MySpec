import { code } from "@streamdown/code";
import { type ReactNode, useMemo, useState } from "react";
import { Streamdown } from "streamdown";
import { Button } from "@/components/system/Button";
import { BodyImage } from "@/features/chat/BodyImage";
import { CodeFrame } from "@/features/chat/CodeFrame";
import {
  CUT_ABOVE,
  CUT_SHOWN,
  codeMarkdown,
  codeParts,
  type MarkdownPart,
} from "@/features/chat/code-cut";
import { CODE_THEMES } from "@/features/chat/code-theme";
import { ExternalLink } from "@/features/chat/ExternalLink";
import { ImageMarker } from "@/features/chat/ImageMarker";
import { MermaidBlock } from "@/features/chat/MermaidBlock";
import { PlanProposalCard } from "@/features/chat/PlanProposalCard";
import { cardBodyImageUrl, draftImageUrl, localCardImageUrl } from "@/lib/images";
import { cn } from "@/lib/utils";
import type { PlanProposal } from "@/lib/wails";

// Nothing here downloads a file: the webview has no download target. The Copy of a code block is the
// CopyButton in the header of the CodeBlock, of the whole block.
const CONTROLS = {
  table: false,
  code: { copy: false, download: false },
} as const;

const PLUGINS = { code } as const;

// The safety modal warns before leaving the page; links never navigate here.
const LINK_SAFETY = { enabled: false } as const;

const COMPONENTS = { a: ExternalLink } as const;

/** MarkdownImages says how the images of the text are drawn. */
export type MarkdownImages =
  /** card loads them through the product, from the body of the card issue (owner/name#number). */
  | { kind: "card"; issue: string }
  /**
   * draft loads the files of the discussion through the product, and the links of the card an
   * update changes (issue, owner/name#number; null for a new card) as card does.
   */
  | { kind: "draft"; discussionId: string; issue: string | null }
  /** local-card loads the files of the board of a local card through the product; the links stay as they are. */
  | { kind: "local-card"; boardId: string }
  /** omit draws each as a marker with its alt text and its link: the images come below the text. */
  | { kind: "omit" };

export interface MarkdownProps {
  children: string;
  /** streaming keeps the caret and the block animation while text still grows. */
  streaming?: boolean;
  /** cutCode shows the first lines of a long code block, with the way to the rest: the conversation's reading. */
  cutCode?: boolean;
  /** railLast draws the rail of a question in text beside the last block. */
  railLast?: boolean;
  /**
   * renderInlineCode draws a piece of inline code of its own; null leaves it as the code it is.
   * The prompt page draws its placeholders with it.
   */
  renderInlineCode?: (code: string) => ReactNode | null;
  /** images says how the images of the text are drawn; without it the text draws them as they are. */
  images?: MarkdownImages;
  /**
   * plan makes the myspec-plan blocks proposal cards: the task of the plan conversation and the
   * proposals its Go read of this text. Without it, they are code blocks.
   */
  plan?: { taskId: string; proposals: readonly PlanProposal[] };
  className?: string;
}

interface BlockProps {
  children: string;
  streaming: boolean;
  className: string | undefined;
  renderInlineCode: MarkdownProps["renderInlineCode"];
  images: MarkdownImages | undefined;
}

// withImages is the components of a text, with its images drawn as the text asks.
function withImages(images: MarkdownImages | undefined) {
  if (images === undefined) {
    return COMPONENTS;
  }
  if (images.kind === "omit") {
    return { ...COMPONENTS, img: ImageMarker };
  }
  const urlOf = (src: string): string | null => {
    switch (images.kind) {
      case "card":
        return cardBodyImageUrl(images.issue, src);
      case "local-card":
        return localCardImageUrl(images.boardId, src);
      case "draft":
        return draftImageUrl(images.discussionId, images.issue, src);
    }
  };
  const Image = ({ src, alt }: { src?: string | undefined; alt?: string | undefined }) => (
    <BodyImage src={src} alt={alt} url={src ? urlOf(src) : null} />
  );
  return { ...COMPONENTS, img: Image };
}

// imagesOf rebuilds how the images are drawn from the strings that tell it, which is what the memo
// of a Block follows.
function imagesOf(
  kind: MarkdownImages["kind"] | undefined,
  issue: string | null,
  discussionId: string,
  boardId: string,
): MarkdownImages | undefined {
  switch (kind) {
    case undefined:
      return undefined;
    case "omit":
      return { kind };
    case "card":
      return { kind, issue: issue ?? "" };
    case "draft":
      return { kind, discussionId, issue };
    case "local-card":
      return { kind, boardId };
  }
}

// Block is one Streamdown over a piece of the text.
function Block({ children, streaming, className, renderInlineCode, images }: BlockProps) {
  // The parent builds images anew on each render: the memo follows what it says.
  const kind = images?.kind;
  const issue = images?.kind === "card" || images?.kind === "draft" ? images.issue : null;
  const discussionId = images?.kind === "draft" ? images.discussionId : "";
  const boardId = images?.kind === "local-card" ? images.boardId : "";
  const components = useMemo(() => {
    const base = withImages(imagesOf(kind, issue, discussionId, boardId));
    if (renderInlineCode === undefined) {
      return base;
    }
    const InlineCode = ({ children: code }: { children?: ReactNode }) => (
      <>
        {(typeof code === "string" ? renderInlineCode(code) : null) ?? (
          <code data-streamdown="inline-code">{code}</code>
        )}
      </>
    );
    return { ...base, inlineCode: InlineCode };
  }, [renderInlineCode, kind, issue, discussionId, boardId]);

  return (
    <Streamdown
      className={cn(
        "markdown text-(length:--text-body) leading-(--leading-body) text-ink-1 max-w-(--measure-conversation)",
        className,
      )}
      mode={streaming ? "streaming" : "static"}
      isAnimating={streaming}
      plugins={PLUGINS}
      shikiTheme={[...CODE_THEMES]}
      lineNumbers={false}
      controls={CONTROLS}
      linkSafety={LINK_SAFETY}
      components={components}
    >
      {children}
    </Streamdown>
  );
}

interface CodeBlockProps {
  part: Extract<MarkdownPart, { kind: "code" }>;
  streaming: boolean;
  /** cut shows only the first lines of a long block, with the way to the rest. */
  cutCode: boolean;
  className: string | undefined;
}

// A second word of the info that names a file, with the lines of the excerpt when it has them.
const SOURCE = /^([^\s:]+)(?::(\d+)-(\d+))?$/;

// headerOf reads the header of a block from its info: the language, then the file and its lines.
function headerOf(info: string): { language: string; path: string; range: string } {
  const [language = "", source = ""] = info.split(/\s+/);
  const match = SOURCE.exec(source);
  const [, path = "", from, to] = match ?? [];
  return { language, path, range: from !== undefined && to !== undefined ? `${from}–${to}` : "" };
}

// CodeBlock is a fenced code block: the sunken frame, its header with the language, the file and the
// Copy of the whole block, the code, and, for a long one in the conversation, the foot that shows the
// rest.
function CodeBlock({ part, streaming, cutCode, className }: CodeBlockProps) {
  const [open, setOpen] = useState(false);
  const total = part.lines.length;
  const cut = cutCode && total > CUT_ABOVE;
  const { language, path, range } = headerOf(part.info);

  // The frame is the sunken block: Streamdown's code block draws inside it without a frame or a
  // header of its own, and the foot is the last row of the block, under a rule.
  return (
    <CodeFrame language={language} path={path} range={range} copyText={part.lines.join("\n")}>
      <Block
        streaming={streaming && !part.closed}
        className={className}
        renderInlineCode={undefined}
        images={undefined}
      >
        {codeMarkdown(part, cut && !open ? CUT_SHOWN : total)}
      </Block>
      {cut && (
        <div className="flex items-center gap-(--space-2) px-(--space-1-5) py-(--space-1) text-(length:--text-meta) leading-(--leading-meta) text-ink-3 shadow-[inset_0_var(--border)_0_var(--line-1)]">
          <Button variant="ghost" size="xs" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Show less" : `Show all ${total} lines`}
          </Button>
          {!open && <span className="tabular-nums">{total - CUT_SHOWN} more</span>}
        </div>
      )}
    </CodeFrame>
  );
}

const RAIL = "markdown-rail-last";

/** CARET puts the caret of a speech that still grows at the end of the last paragraph of a block. */
const CARET = "streaming-caret";

// isMermaid tells a block drawn as a diagram from the language its info starts with.
function isMermaid(info: string): boolean {
  return info.split(/\s+/)[0]?.toLowerCase() === "mermaid";
}

// isPlanProposal tells a block of a proposal of the plan from the language its info starts with.
function isPlanProposal(info: string): boolean {
  return info.split(/\s+/)[0]?.toLowerCase() === "myspec-plan";
}

// occurrenceOf is how many myspec-plan parts before index have the same source as the one at index.
function occurrenceOf(parts: readonly MarkdownPart[], index: number, source: string): number {
  return parts
    .slice(0, index)
    .filter(
      (part) =>
        part.kind === "code" && isPlanProposal(part.info) && part.lines.join("\n") === source,
    ).length;
}

/** Markdown draws what the agent wrote; every code block has its header, and in the conversation the long ones are cut. */
export function Markdown({
  children,
  streaming = false,
  cutCode = false,
  railLast = false,
  renderInlineCode,
  images,
  plan,
  className,
}: MarkdownProps) {
  const parts = useMemo(() => codeParts(children), [children]);
  // The caret of the speech that still grows ends its last paragraph, still; after a code block, or
  // before any text, there is no line of text to end, and the caret takes a line of its own.
  const caretInText = streaming && children.trim() !== "" && parts.at(-1)?.kind !== "code";
  const caretLine = streaming && !caretInText && (
    <span aria-hidden="true" className="streaming-caret-line" />
  );

  if (parts.every((part) => part.kind === "text")) {
    return (
      <>
        <Block
          streaming={streaming}
          className={cn(railLast && RAIL, caretInText && CARET, className)}
          renderInlineCode={renderInlineCode}
          images={images}
        >
          {children}
        </Block>
        {caretLine}
      </>
    );
  }
  return (
    <div className="flex flex-col gap-(--space-3)">
      {parts.map((part, index) => {
        const last = index === parts.length - 1;
        const partClass = cn(last && railLast && RAIL, className);
        if (part.kind === "text") {
          return (
            <Block
              // biome-ignore lint/suspicious/noArrayIndexKey: the order of the parts never changes
              key={index}
              streaming={streaming && last}
              className={cn(partClass, last && caretInText && CARET)}
              renderInlineCode={renderInlineCode}
              images={images}
            >
              {part.text}
            </Block>
          );
        }
        if (plan !== undefined && isPlanProposal(part.info)) {
          const source = part.lines.join("\n");
          return (
            <PlanProposalCard
              // biome-ignore lint/suspicious/noArrayIndexKey: the order of the parts never changes
              key={index}
              taskId={plan.taskId}
              source={source}
              closed={part.closed}
              proposals={plan.proposals}
              occurrence={occurrenceOf(parts, index, source)}
            />
          );
        }
        return isMermaid(part.info) ? (
          <MermaidBlock
            // biome-ignore lint/suspicious/noArrayIndexKey: the order of the parts never changes
            key={index}
            source={part.lines.join("\n")}
            closed={part.closed}
          />
        ) : (
          <CodeBlock
            // biome-ignore lint/suspicious/noArrayIndexKey: the order of the parts never changes
            key={index}
            part={part}
            streaming={streaming && last}
            cutCode={cutCode}
            className={partClass}
          />
        );
      })}
      {caretLine}
    </div>
  );
}
