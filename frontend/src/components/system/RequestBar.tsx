import { type ReactNode, useRef } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./Button";
import { LiveRegion } from "./LiveRegion";
import { type GlyphState, StateGlyph } from "./StateGlyph";
import { TimeChip } from "./TimeChip";
import { Tooltip } from "./Tooltip";
import { useToastLift } from "./toast-lift";

/** RequestForm is each form of the request bar (components.md, Barra do pedido). */
export type RequestForm = "quiet" | "tinted" | "decision" | "error" | "closing";

/** RequestButton is one button of a request bar. */
export interface RequestButton<A extends string> {
  action: A;
  /** label is "Approve", "Discard step 4…". */
  label: string;
  variant: "primary" | "secondary";
  /** shortcut is the key written on the button: "Alt ↓" on Next to decide, "Ctrl E" on Open in VS Code. */
  shortcut?: string;
  /** disabledReason is why the button can't be pressed: "Stage 2 more files". */
  disabledReason?: string;
  /** loadingLabel is "Approving…", "Continuing…", "Closing…", "Asking…"; "" when the action has none. */
  loadingLabel: string;
  /** tooltip says what the button does, when its label doesn't: Review again of a PR in trouble. */
  tooltip?: string;
  /** stage is the session Retry restarts (step:4, step_review:4, pr, pr_review, prd…); retrySession only. */
  stage?: string;
  /** choice is what the action adopts, for a way out of a divergence with more than one; the button doesn't draw it. */
  choice?: string;
}

/** RequestModel is a request bar: the form, what it says and the buttons, and where the focus goes. */
export interface RequestModel<A extends string, F extends string> {
  /** form is tinted, error or closing, or quiet where a card holds the answer and when paused. */
  form: RequestForm;
  /** glyph is the one of the situation, or paused when paused. */
  glyph: GlyphState;
  label: string;
  place?: string;
  /** time is the wait of the situation; absent when paused. */
  time?: { short: string; long: string; tone: "wait" | "error" | "close" };
  progress?: string;
  /** progressTooltip is the reason behind the progress: why the merge couldn't be confirmed. */
  progressTooltip?: string;
  /** status is the label and the place the situation was born with. */
  status: string;
  actions: RequestButton<A>[];
  /** situationId is null when paused. */
  situationId: string | null;
  /** focus is where the focus goes on arriving at the situation, and on Show. */
  focus: F;
}

/** OtherStepLink is another step of the task that asks the user: the note on the right of the bar and the way to it. */
export interface OtherStepLink {
  /** note is what waits there: "Step 5 waits · Question". */
  note: string;
  /** goLabel names the way to the step: "Go to step 5". */
  goLabel: string;
  /** goTooltip says where Go leads: "Show step 5". */
  goTooltip: string;
  onGo: () => void;
}

/** OtherStepControls is the note and the button of an OtherStepLink, at the right end of a bar. */
function OtherStepControls({ link }: { link: OtherStepLink }) {
  return (
    <>
      <span className="text-(length:--text-meta) leading-(--leading-meta) text-ink-2">
        {link.note}
      </span>
      <Tooltip content={link.goTooltip}>
        <Button size="sm" onClick={link.onGo}>
          {link.goLabel}
        </Button>
      </Tooltip>
    </>
  );
}

export interface RequestBarProps {
  form: RequestForm;
  glyph: GlyphState;
  label: string;
  /** place is where in the item the request is: "Reviewer", "PR review · pass 1". */
  place?: string;
  time?: { short: string; long: string; tone: "wait" | "error" | "close" };
  /** progress is how far the request is: "1 of 4 decided", "5 of 7 files staged · 71%". */
  progress?: string;
  /** progressTooltip is the reason behind the progress: why the merge couldn't be confirmed. */
  progressTooltip?: string;
  /** flash blinks the bar in the veil of its gravity, as the situation is born with the screen open. */
  flash?: "error" | "wait";
  /** status is the sentence the bar's status says when it appears or changes on its own. */
  status: string;
  actions: ReactNode;
  /** otherStep is another step of the task that asks more than this one: its note and Go to step N, after the actions. */
  otherStep?: OtherStepLink;
}

export interface OtherConversationBarProps {
  /** failed is the other conversation having stopped on an error; otherwise it waits. */
  failed: boolean;
  /** label is what the other conversation asks: "The reviewer waits · Question". */
  label: string;
  time?: { short: string; long: string };
  onGo: () => void;
  /** goLabel names the way to the other conversation: "Go to reviewer". */
  goLabel: string;
  /** status is what the bar's status says; the label when absent. */
  status?: string;
  /** goTooltip says where Go leads: "Show the reviewer's conversation". */
  goTooltip?: string;
  /** flash blinks the bar in the veil of its gravity, as the situation is born with the screen open. */
  flash?: "error" | "wait";
  /** otherStep is another step that asks: its note and Go to step N come after Go to the other conversation. */
  otherStep?: OtherStepLink;
}

/**
 * BAR is the frame every form shares: in the conversation column, centered on a whole pixel, at
 * least --size-ask high, and wrapping to two lines before an action would be hidden.
 */
const BAR =
  "relative flex min-h-(--size-ask) w-full max-w-(--measure-conversation) ml-[max(0px,round(down,calc((100%_-_var(--measure-conversation))/2),1px))] flex-wrap items-center gap-(--space-2) rounded-md py-(--space-1-5) pr-(--space-1-5) pl-(--space-4) text-(length:--text-ui) leading-(--leading-ui) text-ink-1";

/** RAIL is the error rail on the left edge of a bar that failed. */
const RAIL = "pl-(--space-5) shadow-[inset_var(--error-rail)_0_0_var(--state-error)]";

/** BACKGROUNDS are the ground of each form: quiet where the card holds the answer, tinted where the bar does. */
const BACKGROUNDS: Record<RequestForm, string> = {
  quiet: "bg-surface-0",
  tinted: "bg-state-wait-veil",
  decision: "bg-state-wait-veil",
  error: cn("bg-state-error-veil", RAIL),
  closing: "bg-surface-0",
};

/** LABELS are the ink of the label of each form. */
const LABELS: Record<RequestForm, string> = {
  quiet: "text-ink-1",
  tinted: "text-state-wait",
  decision: "text-state-wait",
  error: "text-state-error",
  closing: "text-state-close",
};

/**
 * RequestBar is the call of an item that asks something of the user, above the composer: what it
 * asks, where and for how long, how far it is, and the actions that resolve it.
 */
export function RequestBar({
  form,
  glyph,
  label,
  place,
  time,
  progress,
  progressTooltip,
  flash,
  status,
  actions,
  otherStep,
}: RequestBarProps) {
  const bar = useRef<HTMLElement>(null);
  useToastLift(bar);
  const middle = progress !== undefined && (
    <span
      className="text-(length:--text-meta) leading-(--leading-meta) text-ink-2"
      {...(progressTooltip !== undefined ? { tabIndex: 0 } : {})}
    >
      {progress}
    </span>
  );
  return (
    <section
      ref={bar}
      aria-label="Request"
      data-form={form}
      tabIndex={-1}
      {...(flash !== undefined ? { "data-flash": flash } : {})}
      className={cn(BAR, BACKGROUNDS[form], "situation-flash outline-none")}
    >
      <LiveRegion kind="status" className="sr-only">
        {status}
      </LiveRegion>
      <span className="inline-flex items-center gap-(--space-2) whitespace-nowrap">
        <StateGlyph state={glyph} />
        <span className={cn("font-bold", LABELS[form])}>{label}</span>
        {place !== undefined && <span className="text-ink-2">· {place}</span>}
        {time !== undefined && <TimeChip tone={time.tone} time={time.short} longTime={time.long} />}
      </span>
      {middle !== false &&
        (progressTooltip === undefined ? (
          middle
        ) : (
          <Tooltip content={progressTooltip}>{middle}</Tooltip>
        ))}
      <div className="ml-auto flex flex-wrap items-center gap-(--space-1-5)">
        {actions}
        {otherStep !== undefined && <OtherStepControls link={otherStep} />}
      </div>
    </section>
  );
}

/**
 * OtherConversationBar is the request bar when only the other conversation of the step asks: it
 * says so and leads there.
 */
export function OtherConversationBar({
  failed,
  label,
  time,
  onGo,
  goLabel,
  goTooltip,
  flash,
  status = label,
  otherStep,
}: OtherConversationBarProps) {
  const bar = useRef<HTMLElement>(null);
  useToastLift(bar);
  const go = (
    <Button size="sm" onClick={onGo}>
      {goLabel}
    </Button>
  );
  return (
    <section
      ref={bar}
      aria-label="Request"
      data-form={failed ? "other-failed" : "other-waits"}
      tabIndex={-1}
      {...(flash !== undefined ? { "data-flash": flash } : {})}
      className={cn(BAR, "bg-surface-0 situation-flash outline-none", failed && RAIL)}
    >
      <LiveRegion kind="status" className="sr-only">
        {status}
      </LiveRegion>
      <span className="inline-flex items-center gap-(--space-2) whitespace-nowrap">
        <StateGlyph state={failed ? "error" : "wait"} />
        <span className={failed ? "font-bold text-state-error" : "text-ink-2"}>{label}</span>
        {time !== undefined && (
          <TimeChip tone={failed ? "error" : "wait"} time={time.short} longTime={time.long} />
        )}
      </span>
      <div className="ml-auto flex items-center gap-(--space-1-5)">
        {goTooltip === undefined ? go : <Tooltip content={goTooltip}>{go}</Tooltip>}
        {otherStep !== undefined && <OtherStepControls link={otherStep} />}
      </div>
    </section>
  );
}
