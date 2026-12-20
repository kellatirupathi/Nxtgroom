import { useCallback, useEffect, useId, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import {
  Bold,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Paperclip,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { prepareFormPhoto } from '../../lib/instituteForm';
import {
  ATTACHMENT_MAX_BYTES,
  domToRichDoc,
  MAX_ATTACHMENTS,
  safeLink,
  type NodeLike,
  type RichDoc,
} from '../../lib/supportTickets';

export interface PendingAttachment {
  id: string;
  file: File;
  preview: string;
}

interface RichTextEditorProps {
  placeholder?: string;
  onChange: (doc: RichDoc) => void;
  attachments: PendingAttachment[];
  onAttachmentsChange: (next: PendingAttachment[]) => void;
  disabled?: boolean;
  invalid?: boolean;
  minHeight?: number;
  autoFocus?: boolean;
  labelledBy?: string;
  describedBy?: string;
  onError?: (message: string) => void;
  // Shown at the bottom right, beside the attachments (e.g. the Send button).
  footer?: React.ReactNode;
  tone?: 'default' | 'note';
}

type Command = 'bold' | 'italic' | 'underline' | 'strikeThrough' | 'insertUnorderedList' | 'insertOrderedList' | 'undo' | 'redo';

const MARK_COMMANDS: Array<{ command: Command; label: string; icon: LucideIcon; shortcut?: string }> = [
  { command: 'bold', label: 'Bold', icon: Bold, shortcut: 'Ctrl+B' },
  { command: 'italic', label: 'Italic', icon: Italic, shortcut: 'Ctrl+I' },
  { command: 'underline', label: 'Underline', icon: Underline, shortcut: 'Ctrl+U' },
  { command: 'strikeThrough', label: 'Strikethrough', icon: Strikethrough },
];

const LIST_COMMANDS: Array<{ command: Command; label: string; icon: LucideIcon }> = [
  { command: 'insertUnorderedList', label: 'Bulleted list', icon: List },
  { command: 'insertOrderedList', label: 'Numbered list', icon: ListOrdered },
];

function toolButtonClass(active: boolean) {
  return `flex h-8 w-8 items-center justify-center rounded-md transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-40 ${
    active ? 'bg-indigo-100 text-indigo-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
  }`;
}

function newAttachmentId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// A small writing box with a formatting toolbar, like an email composer.
// It reads its own content into a message document on every change; the text
// itself never leaves the browser as HTML.
export default function RichTextEditor({
  placeholder = 'Write your message…',
  onChange,
  attachments,
  onAttachmentsChange,
  disabled = false,
  invalid = false,
  minHeight = 140,
  autoFocus = false,
  labelledBy,
  describedBy,
  onError,
  footer,
  tone = 'default',
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const savedRange = useRef<Range | null>(null);
  const [empty, setEmpty] = useState(true);
  const [active, setActive] = useState<Record<string, boolean>>({});
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkValue, setLinkValue] = useState('');
  const [preparing, setPreparing] = useState(false);
  const linkInputId = useId();
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;

  const emit = useCallback(() => {
    const node = editorRef.current;
    if (!node) return;
    const doc = domToRichDoc(node as unknown as NodeLike);
    setEmpty(!(node.textContent || '').trim() && !node.querySelector('li'));
    onChange(doc);
  }, [onChange]);

  const refreshActive = useCallback(() => {
    const node = editorRef.current;
    const selection = document.getSelection();
    if (!node || !selection || !selection.anchorNode || !node.contains(selection.anchorNode)) return;
    const next: Record<string, boolean> = {};
    for (const { command } of [...MARK_COMMANDS, ...LIST_COMMANDS]) {
      try {
        next[command] = document.queryCommandState(command);
      } catch {
        next[command] = false;
      }
    }
    setActive(next);
  }, []);

  useEffect(() => {
    document.addEventListener('selectionchange', refreshActive);
    return () => document.removeEventListener('selectionchange', refreshActive);
  }, [refreshActive]);

  useEffect(() => {
    if (autoFocus) editorRef.current?.focus();
  }, [autoFocus]);

  // Previews are released when the editor goes away.
  useEffect(() => () => {
    for (const item of attachmentsRef.current) URL.revokeObjectURL(item.preview);
  }, []);

  const run = (command: Command) => {
    if (disabled) return;
    editorRef.current?.focus();
    try {
      document.execCommand('styleWithCSS', false, 'false');
    } catch {
      // Older browsers: tags are used anyway.
    }
    document.execCommand(command, false);
    refreshActive();
    emit();
  };

  const openLink = () => {
    if (disabled) return;
    const selection = document.getSelection();
    if (selection && selection.rangeCount && editorRef.current?.contains(selection.anchorNode)) {
      savedRange.current = selection.getRangeAt(0).cloneRange();
    } else {
      savedRange.current = null;
    }
    setLinkValue('');
    setLinkOpen(true);
  };

  const applyLink = () => {
    const href = safeLink(linkValue);
    if (!href) {
      onError?.('Enter a web address (https://…) or an email address.');
      return;
    }
    const node = editorRef.current;
    if (!node) return;
    node.focus();
    const selection = document.getSelection();
    if (selection) {
      selection.removeAllRanges();
      if (savedRange.current) selection.addRange(savedRange.current);
      else {
        const range = document.createRange();
        range.selectNodeContents(node);
        range.collapse(false);
        selection.addRange(range);
      }
    }
    if (!selection || selection.isCollapsed) {
      const label = linkValue.trim();
      document.execCommand('insertHTML', false, `<a href="${href.replace(/"/g, '&quot;')}">${label.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string))}</a>&nbsp;`);
    } else {
      document.execCommand('createLink', false, href);
    }
    setLinkOpen(false);
    emit();
  };

  const addFiles = async (files: File[]) => {
    const images = files.filter((file) => file.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp|gif|avif)$/i.test(file.name));
    if (images.length < files.length) onError?.('Only pictures can be attached.');
    const room = MAX_ATTACHMENTS - attachmentsRef.current.length;
    if (room <= 0) {
      onError?.(`Attach at most ${MAX_ATTACHMENTS} pictures.`);
      return;
    }
    if (images.length > room) onError?.(`Only ${MAX_ATTACHMENTS} pictures can be attached; the rest were left out.`);
    setPreparing(true);
    const added: PendingAttachment[] = [];
    for (const image of images.slice(0, room)) {
      try {
        const prepared = await prepareFormPhoto(image);
        if (prepared.size > ATTACHMENT_MAX_BYTES) {
          onError?.(`${image.name} is larger than 10 MB.`);
          continue;
        }
        added.push({ id: newAttachmentId(), file: prepared, preview: URL.createObjectURL(prepared) });
      } catch (error) {
        onError?.(error instanceof Error ? error.message : `${image.name} could not be opened.`);
      }
    }
    setPreparing(false);
    if (added.length) onAttachmentsChange([...attachmentsRef.current, ...added]);
  };

  const removeAttachment = (id: string) => {
    const item = attachments.find((entry) => entry.id === id);
    if (item) URL.revokeObjectURL(item.preview);
    onAttachmentsChange(attachments.filter((entry) => entry.id !== id));
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const files = Array.from(event.clipboardData.files || []);
    if (files.length) {
      event.preventDefault();
      void addFiles(files);
      return;
    }
    // Pasted text keeps its words, not the page's styling.
    event.preventDefault();
    const text = event.clipboardData.getData('text/plain');
    document.execCommand('insertText', false, text);
    emit();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openLink();
    }
  };

  return (
    <div
      className={`overflow-hidden rounded-lg border bg-white transition-shadow focus-within:ring-2 ${
        invalid ? 'border-rose-400 focus-within:ring-rose-200' : 'border-slate-200 focus-within:border-indigo-400 focus-within:ring-indigo-100'
      } ${disabled ? 'opacity-70' : ''}`}
    >
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5 border-b border-slate-100 px-2 py-1.5">
        {MARK_COMMANDS.map(({ command, label, icon: Icon, shortcut }) => (
          <button
            key={command}
            type="button"
            title={shortcut ? `${label} (${shortcut})` : label}
            aria-label={label}
            aria-pressed={Boolean(active[command])}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => run(command)}
            className={toolButtonClass(Boolean(active[command]))}
          >
            <Icon size={17} aria-hidden="true" />
          </button>
        ))}
        <span className="mx-1 h-5 w-px bg-slate-200" aria-hidden="true" />
        {LIST_COMMANDS.map(({ command, label, icon: Icon }) => (
          <button
            key={command}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={Boolean(active[command])}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => run(command)}
            className={toolButtonClass(Boolean(active[command]))}
          >
            <Icon size={17} aria-hidden="true" />
          </button>
        ))}
        <button
          type="button"
          title="Add a link (Ctrl+K)"
          aria-label="Add a link"
          aria-expanded={linkOpen}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={openLink}
          className={toolButtonClass(linkOpen)}
        >
          <Link2 size={17} aria-hidden="true" />
        </button>
        <button
          type="button"
          title={`Attach pictures (up to ${MAX_ATTACHMENTS})`}
          aria-label="Attach pictures"
          disabled={disabled || preparing || attachments.length >= MAX_ATTACHMENTS}
          onClick={() => fileRef.current?.click()}
          className={toolButtonClass(false)}
        >
          {preparing ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : <Paperclip size={17} aria-hidden="true" />}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*,.heic,.heif"
          multiple
          className="hidden"
          tabIndex={-1}
          onChange={(event) => {
            const files = Array.from(event.target.files || []);
            event.target.value = '';
            if (files.length) void addFiles(files);
          }}
        />
        <span className="ml-auto flex items-center gap-0.5">
          <button type="button" title="Undo" aria-label="Undo" disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => run('undo')} className={toolButtonClass(false)}>
            <Undo2 size={17} aria-hidden="true" />
          </button>
          <button type="button" title="Redo" aria-label="Redo" disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => run('redo')} className={toolButtonClass(false)}>
            <Redo2 size={17} aria-hidden="true" />
          </button>
        </span>
      </div>

      {linkOpen && (
        <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2">
          <label htmlFor={linkInputId} className="sr-only">Link address</label>
          <input
            id={linkInputId}
            autoFocus
            value={linkValue}
            onChange={(event) => setLinkValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                applyLink();
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                setLinkOpen(false);
              }
            }}
            placeholder="https://… or name@example.com"
            className="h-8 min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
          <button type="button" onClick={applyLink} className="h-8 rounded-md bg-indigo-600 px-3 text-sm font-semibold text-white hover:bg-indigo-700">Add</button>
          <button type="button" aria-label="Cancel link" onClick={() => setLinkOpen(false)} className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      <div className={`relative ${tone === 'note' ? 'bg-amber-50/60' : ''}`}>
        {empty && (
          <span aria-hidden="true" className="pointer-events-none absolute left-4 top-3 select-none text-[15px] text-slate-400">
            {placeholder}
          </span>
        )}
        <div
          ref={editorRef}
          role="textbox"
          aria-multiline="true"
          aria-labelledby={labelledBy}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          aria-placeholder={placeholder}
          contentEditable={!disabled}
          suppressContentEditableWarning
          spellCheck
          onInput={emit}
          onBlur={emit}
          onPaste={onPaste}
          onKeyDown={onKeyDown}
          onDrop={(event) => {
            const files = Array.from(event.dataTransfer?.files || []);
            if (files.length) {
              event.preventDefault();
              void addFiles(files);
            }
          }}
          style={{ minHeight }}
          className="rich-text max-h-[50vh] overflow-y-auto px-4 py-3 text-[15px] leading-relaxed text-slate-800 focus:outline-none"
        />
      </div>

      {(attachments.length > 0 || footer) && (
        <div className="flex flex-wrap items-end gap-2 px-3 pb-3">
          {attachments.length > 0 && (
            <ul className="flex flex-1 flex-wrap gap-2" aria-label="Attached pictures">
              {attachments.map((item) => (
                <li key={item.id} className="group relative h-16 w-16 overflow-hidden rounded-md border border-slate-200 bg-slate-50">
                  <img src={item.preview} alt={item.file.name} className="h-full w-full object-cover" />
                  <button
                    type="button"
                    aria-label={`Remove ${item.file.name}`}
                    disabled={disabled}
                    onClick={() => removeAttachment(item.id)}
                    className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-slate-900/70 text-white hover:bg-slate-900"
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {footer && <div className="ml-auto flex items-center gap-2">{footer}</div>}
        </div>
      )}
    </div>
  );
}
