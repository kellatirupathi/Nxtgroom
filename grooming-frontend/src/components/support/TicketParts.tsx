import { Fragment, useState, type ReactNode } from 'react';
import { Check, ChevronDown, CircleDot, Clock3, CornerUpLeft, Loader2, Lock, Send } from 'lucide-react';
import ImageLightbox from '../ImageLightbox';
import RichTextEditor, { type PendingAttachment } from './RichTextEditor';
import {
  formatTicketTime,
  richDocIsEmpty,
  STATUS_LABELS,
  statusStep,
  type RichDoc,
  type RichRun,
  type Ticket,
  type TicketMessage,
  type TicketStatus,
} from '../../lib/supportTickets';

// ---- the message, drawn with React (never as HTML) ---------------------------

function Run({ run }: { run: RichRun }) {
  let node: ReactNode = run.t.split('\n').map((part, index) => (
    <Fragment key={index}>{index > 0 && <br />}{part}</Fragment>
  ));
  if (run.b) node = <strong>{node}</strong>;
  if (run.i) node = <em>{node}</em>;
  if (run.u) node = <u>{node}</u>;
  if (run.s) node = <s>{node}</s>;
  if (run.href && /^(https?:\/\/|mailto:)/i.test(run.href)) {
    node = <a href={run.href} target="_blank" rel="noopener noreferrer nofollow" className="text-indigo-600 underline underline-offset-2 hover:text-indigo-800">{node}</a>;
  }
  return <>{node}</>;
}

export function RichTextView({ doc }: { doc: RichDoc }) {
  if (!doc.length) return null;
  return (
    <div className="rich-text text-[15px] leading-relaxed text-slate-800 break-words">
      {doc.map((block, index) => {
        if (block.type === 'p') {
          return <p key={index}>{block.c.length ? block.c.map((run, runIndex) => <Run key={runIndex} run={run} />) : <br />}</p>;
        }
        const Tag = block.type === 'ol' ? 'ol' : 'ul';
        return (
          <Tag key={index}>
            {block.items.map((line, lineIndex) => (
              <li key={lineIndex}>{line.map((run, runIndex) => <Run key={runIndex} run={run} />)}</li>
            ))}
          </Tag>
        );
      })}
    </div>
  );
}

// ---- status ------------------------------------------------------------------

const STATUS_TONES: Record<TicketStatus, string> = {
  open: 'bg-sky-50 text-sky-700 ring-sky-200',
  in_progress: 'bg-amber-50 text-amber-800 ring-amber-200',
  resolved: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
};

const STATUS_DOTS: Record<TicketStatus, string> = {
  open: 'bg-sky-500',
  in_progress: 'bg-amber-500',
  resolved: 'bg-emerald-500',
};

export function StatusBadge({ status, className = '' }: { status: TicketStatus; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${STATUS_TONES[status]} ${className}`}>
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${STATUS_DOTS[status]}`} />
      {STATUS_LABELS[status]}
    </span>
  );
}

const STEPS: Array<{ status: TicketStatus; label: string; hint: string }> = [
  { status: 'open', label: 'Submitted', hint: 'Waiting for the support team' },
  { status: 'in_progress', label: 'In progress', hint: 'The support team is working on it' },
  { status: 'resolved', label: 'Resolved', hint: 'The problem has been solved' },
];

// Submitted -> In progress -> Resolved, with the ticket's place marked.
export function TicketProgress({ ticket }: { ticket: Ticket }) {
  const step = statusStep(ticket.status);
  return (
    <ol className="grid grid-cols-3 gap-2" aria-label="Ticket progress">
      {STEPS.map((item, index) => {
        const done = index < step || (index === step && ticket.status === 'resolved');
        const current = index === step && ticket.status !== 'resolved';
        return (
          <li key={item.status} className="min-w-0" aria-current={index === step ? 'step' : undefined}>
            <div className={`h-1.5 rounded-full ${index <= step ? (ticket.status === 'resolved' ? 'bg-emerald-500' : 'bg-indigo-600') : 'bg-slate-200'}`} />
            <div className="mt-2 flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                  done ? 'bg-emerald-500 text-white' : current ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-400'
                }`}
              >
                {done ? <Check size={12} strokeWidth={3} /> : current ? <CircleDot size={12} /> : <Clock3 size={12} />}
              </span>
              <span className={`truncate text-sm font-semibold ${index <= step ? 'text-slate-900' : 'text-slate-400'}`}>{item.label}</span>
            </div>
            <p className="mt-0.5 hidden text-xs text-slate-500 sm:block">
              {index === 0 ? formatTicketTime(ticket.created_at) : index === 2 && ticket.resolved_at ? formatTicketTime(ticket.resolved_at) : item.hint}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

// ---- the conversation ---------------------------------------------------------

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function MessageCard({ message, viewer, onOpenPicture }: {
  message: TicketMessage;
  viewer: 'support' | 'requester';
  onOpenPicture: (message: TicketMessage, index: number) => void;
}) {
  const note = message.kind === 'note';
  const fromSupport = message.author === 'support';
  const tag = note ? 'Internal note' : fromSupport ? 'Support' : message.kind === 'original' ? 'Raised the ticket' : 'Requester';
  return (
    <article
      className={`rounded-lg border p-4 ${
        note ? 'border-amber-200 bg-amber-50/70' : fromSupport ? 'border-indigo-100 bg-indigo-50/40' : 'border-slate-200 bg-white'
      }`}
    >
      <header className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span
          aria-hidden="true"
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
            note ? 'bg-amber-200 text-amber-900' : fromSupport ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-700'
          }`}
        >
          {note ? <Lock size={14} /> : initials(message.author_name || '?')}
        </span>
        <span className="font-semibold text-slate-900">{message.author_name}</span>
        <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${note ? 'bg-amber-200/70 text-amber-900' : fromSupport ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-600'}`}>
          {tag}
        </span>
        {viewer === 'support' && message.author_email && message.author_email !== message.author_name && (
          <span className="text-xs text-slate-500">{message.author_email}</span>
        )}
        <time dateTime={message.created_at} className="ml-auto text-xs text-slate-500">{formatTicketTime(message.created_at)}</time>
      </header>
      <div className="pl-0 sm:pl-10">
        <RichTextView doc={message.body} />
        {message.attachments.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2" aria-label="Attached pictures">
            {message.attachments.map((attachment, index) => (
              <li key={attachment.id}>
                <button
                  type="button"
                  onClick={() => onOpenPicture(message, index)}
                  className="block h-20 w-20 overflow-hidden rounded-md border border-slate-200 bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  aria-label={`Open picture ${attachment.name}`}
                >
                  {attachment.url
                    ? <img src={attachment.url} alt={attachment.name} loading="lazy" className="h-full w-full object-cover" />
                    : <span className="flex h-full items-center justify-center p-1 text-center text-[11px] text-slate-500">Not available</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

export function TicketThread({ messages, viewer }: { messages: TicketMessage[]; viewer: 'support' | 'requester' }) {
  const [open, setOpen] = useState<{ message: TicketMessage; index: number } | null>(null);
  return (
    <>
      <ol className="space-y-3" aria-label="Conversation">
        {messages.map((message) => (
          <li key={message.id}>
            <MessageCard message={message} viewer={viewer} onOpenPicture={(item, index) => setOpen({ message: item, index })} />
          </li>
        ))}
      </ol>
      {open && (
        <ImageLightbox
          title={`Pictures from ${open.message.author_name}`}
          images={open.message.attachments.map((item) => ({ url: item.url, label: item.name }))}
          startIndex={open.index}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

// ---- replying -----------------------------------------------------------------

interface ComposerProps {
  // "support" can switch between Reply and Internal note.
  viewer: 'support' | 'requester';
  recipientName: string;
  onSend: (kind: 'reply' | 'note', body: RichDoc, files: File[]) => Promise<boolean>;
  onError: (message: string) => void;
  hint?: string;
  startOpen?: boolean;
  /** Support only: called when someone starts a reply (not a note), to move the ticket into progress. */
  onStartReply?: () => void;
}

// A "Reply" bar at the foot of the ticket that opens into a composer with a
// formatting toolbar, attachments and Send (and, for support, Internal note).
export function TicketComposer({ viewer, recipientName, onSend, onError, hint, startOpen = false, onStartReply }: ComposerProps) {
  const [open, setOpen] = useState(startOpen);
  const [kind, setKind] = useState<'reply' | 'note'>('reply');
  const [body, setBody] = useState<RichDoc>([]);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [editorKey, setEditorKey] = useState(0);

  const canSend = !sending && (!richDocIsEmpty(body) || attachments.length > 0);

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    try {
      const sent = await onSend(kind, body, attachments.map((item) => item.file));
      if (sent) {
        for (const item of attachments) URL.revokeObjectURL(item.preview);
        setAttachments([]);
        setBody([]);
        setEditorKey((value) => value + 1);
        setOpen(false);
        setKind('reply');
      }
    } finally {
      setSending(false);
    }
  };

  if (!open) {
    return (
      <div className="sticky bottom-0 z-10 -mx-4 flex justify-end border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-lg sm:border">
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            if (kind === 'reply') onStartReply?.();
          }}
          className="btn-primary gap-2"
        >
          <CornerUpLeft size={18} aria-hidden="true" />
          Reply
        </button>
      </div>
    );
  }

  const note = kind === 'note';
  return (
    <section aria-label="Write a reply" className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
      <div className="mb-2 flex items-center justify-between gap-2">
        {viewer === 'support' ? (
          <div role="tablist" aria-label="Message type" className="inline-flex rounded-lg bg-slate-100 p-1">
            {(['reply', 'note'] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={kind === value}
                onClick={() => {
                  setKind(value);
                  if (value === 'reply') onStartReply?.();
                }}
                className={`rounded-md px-3.5 py-1.5 text-sm font-semibold transition-colors ${
                  kind === value ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {value === 'reply' ? 'Reply' : 'Internal note'}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-sm font-semibold text-slate-700">Reply</span>
        )}
        <button
          type="button"
          aria-label="Close the reply box"
          onClick={() => setOpen(false)}
          disabled={sending}
          className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
        >
          <ChevronDown size={20} aria-hidden="true" />
        </button>
      </div>
      {note && (
        <p className="mb-2 flex items-center gap-1.5 rounded-md bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
          <Lock size={13} aria-hidden="true" />
          Only the support team sees internal notes. Nothing is emailed.
        </p>
      )}
      <RichTextEditor
        key={editorKey}
        autoFocus
        tone={note ? 'note' : 'default'}
        placeholder={note ? 'Add a note for the support team…' : `Reply to ${recipientName}…`}
        onChange={setBody}
        attachments={attachments}
        onAttachmentsChange={setAttachments}
        disabled={sending}
        onError={onError}
        footer={(
          <button type="button" onClick={send} disabled={!canSend} className="btn-primary gap-2">
            {sending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
            {note ? 'Add note' : 'Send'}
          </button>
        )}
      />
      {hint && <p className="mt-2 text-xs text-slate-500">{hint}</p>}
    </section>
  );
}

// ---- small pieces --------------------------------------------------------------

export function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2 text-sm">
      <dt className="shrink-0 text-slate-500">{label}</dt>
      <dd className="min-w-0 text-right font-medium text-slate-800 break-words">{children}</dd>
    </div>
  );
}

export function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return <p id={id} className="field-error mt-1">{message}</p>;
}
