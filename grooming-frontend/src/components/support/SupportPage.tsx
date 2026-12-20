import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Building2, Check, Copy, ExternalLink, Headset, Inbox, Mail, Phone, RefreshCw, Search, User } from 'lucide-react';
import { closeChildPath, openChildPath } from '../../routes';
import SearchableSelect from '../SearchableSelect';
import TablePagination from '../TablePagination';
import { useToast } from '../useToast';
import { StatusTabs } from './HelpDeskPage';
import { useTicketRoute } from './useTicketRoute';
import { DetailRow, StatusBadge, TicketComposer, TicketThread } from './TicketParts';
import {
  fetchTicket,
  fetchTickets,
  formatTicketTime,
  PUBLIC_SUPPORT_FORM_PATH,
  relativeTime,
  sendTicketMessage,
  SOURCE_LABELS,
  STATUS_LABELS,
  TICKET_STATUSES,
  updateTicketStatus,
  type Ticket,
  type TicketCounts,
  type TicketSource,
  type TicketStatus,
} from '../../lib/supportTickets';

const BASE = '/support';

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function publicFormUrl() {
  return `${window.location.origin}${PUBLIC_SUPPORT_FORM_PATH}`;
}

function CopyFormLink() {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <a href={PUBLIC_SUPPORT_FORM_PATH} target="_blank" rel="noopener noreferrer" className="btn-secondary">
        <ExternalLink size={16} aria-hidden="true" />
        <span className="hidden sm:inline">Open public form</span>
        <span className="sm:hidden">Form</span>
      </a>
      <button
        type="button"
        className="btn-secondary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(publicFormUrl());
            setCopied(true);
            toast.success('Public support form link copied', { detail: publicFormUrl() });
            window.setTimeout(() => setCopied(false), 2000);
          } catch {
            toast.error('Could not copy the link', { detail: publicFormUrl() });
          }
        }}
      >
        {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
        Copy link
      </button>
    </div>
  );
}

type StatusFilter = 'all' | TicketStatus;

function TicketTable() {
  const [all, setAll] = useState<Ticket[] | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [status, setStatus] = useState<StatusFilter>('open');
  const [query, setQuery] = useState('');
  const [college, setCollege] = useState('');
  const [source, setSource] = useState<'' | TicketSource>('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    fetchTickets({}, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setAll(data.tickets);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(errorText(reason));
      });
    return () => controller.abort();
  }, [reload]);

  const institutes = useMemo(() => {
    const names = new Map<string, string>();
    for (const ticket of all || []) names.set(ticket.college_id, ticket.college_name);
    return [...names].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [all]);

  // Everything but the status, so the tabs count what the other filters show.
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (all || []).filter((ticket) => (!college || ticket.college_id === college)
      && (!source || ticket.source === source)
      && (!needle || [ticket.code, ticket.subject, ticket.college_name, ticket.requester.name, ticket.requester.email, ticket.requester.mobile]
        .some((value) => String(value || '').toLowerCase().includes(needle))));
  }, [all, query, college, source]);

  const counts: TicketCounts = useMemo(() => {
    const result = { all: filtered.length, open: 0, in_progress: 0, resolved: 0 };
    for (const ticket of filtered) result[ticket.status] += 1;
    return result;
  }, [filtered]);

  const shown = status === 'all' ? filtered : filtered.filter((ticket) => ticket.status === status);
  const pageRows = shown.slice((page - 1) * pageSize, page * pageSize);

  useEffect(() => setPage(1), [status, query, college, source]);

  const anyFilter = Boolean(query || college || source);

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <StatusTabs value={status} counts={all ? counts : null} onChange={setStatus} />
        <button type="button" onClick={() => setReload((value) => value + 1)} className="btn-ghost self-start lg:self-auto">
          <RefreshCw size={16} aria-hidden="true" />
          Refresh
        </button>
      </div>

      <div className="grid gap-2 rounded-lg border border-slate-200 bg-white p-2 sm:grid-cols-[minmax(0,1fr)_14rem_11rem_auto]">
        <label className="relative block">
          <span className="sr-only">Search tickets</span>
          <Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search ticket, subject, name, email or mobile"
            className="field-input h-9 pl-9"
          />
        </label>
        <SearchableSelect
          ariaLabel="Institute"
          options={institutes}
          value={college}
          onChange={setCollege}
          placeholder="All institutes"
          emptyLabel="No institute matches"
        />
        <select aria-label="Raised through" value={source} onChange={(event) => setSource(event.target.value as '' | TicketSource)} className="field-input h-9">
          <option value="">All sources</option>
          <option value="helpdesk">{SOURCE_LABELS.helpdesk}</option>
          <option value="public">{SOURCE_LABELS.public}</option>
        </select>
        <button type="button" disabled={!anyFilter} onClick={() => { setQuery(''); setCollege(''); setSource(''); }} className="btn-ghost h-9">
          Clear
        </button>
      </div>

      {error && <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}

      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        {!all && !error && <div className="h-48 animate-pulse bg-slate-50" aria-label="Loading tickets" />}
        {all && shown.length === 0 && (
          <div className="flex flex-col items-center px-6 py-12 text-center">
            <Inbox size={28} className="text-slate-400" aria-hidden="true" />
            <p className="mt-2 font-semibold text-slate-800">{anyFilter ? 'No tickets match these filters' : `No ${status === 'all' ? '' : `${STATUS_LABELS[status].toLowerCase()} `}tickets`}</p>
            <p className="mt-1 text-sm text-slate-500">New tickets from Help Desk and the public form appear here.</p>
          </div>
        )}
        {all && shown.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-2.5">Ticket</th>
                  <th scope="col" className="px-4 py-2.5">Institute</th>
                  <th scope="col" className="px-4 py-2.5">Raised by</th>
                  <th scope="col" className="px-4 py-2.5">Status</th>
                  <th scope="col" className="px-4 py-2.5 text-right">Last activity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageRows.map((ticket) => {
                  const waiting = ticket.last_message_by === 'requester' && ticket.status !== 'resolved';
                  return (
                    <tr
                      key={ticket._id}
                      tabIndex={0}
                      onClick={() => openChildPath(`${BASE}/${ticket._id}`)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          openChildPath(`${BASE}/${ticket._id}`);
                        }
                      }}
                      className="cursor-pointer transition-colors hover:bg-indigo-50/40 focus:bg-indigo-50/60 focus:outline-none"
                    >
                      <td className="max-w-[22rem] px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-slate-500">{ticket.code}</span>
                          {waiting && <span className="h-2 w-2 rounded-full bg-indigo-600" title="Waiting for a reply" aria-label="Waiting for a reply" />}
                        </div>
                        <p className={`truncate ${waiting ? 'font-bold text-slate-900' : 'font-semibold text-slate-800'}`}>{ticket.subject}</p>
                        <p className="truncate text-xs text-slate-500">{ticket.preview}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-800">{ticket.college_name}</p>
                        <p className="text-xs text-slate-500">{SOURCE_LABELS[ticket.source]}</p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-800">{ticket.requester.name}</p>
                        <p className="text-xs text-slate-500">{ticket.requester.email}</p>
                      </td>
                      <td className="px-4 py-3"><StatusBadge status={ticket.status} /></td>
                      <td className="whitespace-nowrap px-4 py-3 text-right text-xs text-slate-500">
                        <span title={formatTicketTime(ticket.last_message_at)}>{relativeTime(ticket.last_message_at)}</span>
                        <p>{ticket.reply_count} {ticket.reply_count === 1 ? 'reply' : 'replies'}</p>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {all && shown.length > pageSize && (
        <TablePagination page={page} pageSize={pageSize} total={shown.length} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />
      )}
    </div>
  );
}

function StatusControl({ ticket, onChanged }: { ticket: Ticket; onChanged: (ticket: Ticket) => void }) {
  const toast = useToast();
  const [saving, setSaving] = useState<TicketStatus | null>(null);
  const change = async (status: TicketStatus) => {
    if (status === ticket.status || saving) return;
    setSaving(status);
    try {
      const data = await updateTicketStatus(ticket._id, status);
      onChanged(data.ticket);
      toast.success(
        status === 'resolved' ? `${ticket.code} resolved` : `${ticket.code} marked ${STATUS_LABELS[status].toLowerCase()}`,
        status === 'resolved' ? { detail: `${ticket.requester.email} has been emailed that it is resolved.` } : undefined,
      );
    } catch (reason) {
      toast.error('Could not change the status', { detail: errorText(reason) });
    } finally {
      setSaving(null);
    }
  };
  return (
    <div role="radiogroup" aria-label="Status" className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
      {TICKET_STATUSES.map((status) => {
        const selected = ticket.status === status;
        return (
          <button
            key={status}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={Boolean(saving)}
            onClick={() => change(status)}
            className={`rounded-md px-2 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
              selected
                ? status === 'resolved' ? 'bg-emerald-600 text-white shadow-sm' : status === 'in_progress' ? 'bg-amber-500 text-white shadow-sm' : 'bg-sky-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-white hover:text-slate-900'
            }`}
          >
            {saving === status ? 'Saving…' : STATUS_LABELS[status]}
          </button>
        );
      })}
    </div>
  );
}

function SupportTicketView({ id }: { id: string }) {
  const toast = useToast();
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setTicket(null);
    setError('');
    fetchTicket(id, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setTicket(data.ticket);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(errorText(reason));
      });
    return () => controller.abort();
  }, [id]);

  if (error) return <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>;
  if (!ticket) return <div className="h-64 animate-pulse rounded-lg border border-slate-200 bg-white" aria-label="Loading the ticket" />;

  const { requester } = ticket;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-4">
        <section className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-semibold text-slate-500">{ticket.code}</span>
            <StatusBadge status={ticket.status} />
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">{SOURCE_LABELS[ticket.source]}</span>
          </div>
          <h2 className="mt-1.5 text-lg font-bold text-slate-900 break-words">{ticket.subject}</h2>
          <p className="mt-0.5 text-sm text-slate-500">{ticket.college_name} · opened {formatTicketTime(ticket.created_at)}</p>
        </section>

        <TicketThread messages={ticket.messages || []} viewer="support" />

        <TicketComposer
          viewer="support"
          recipientName={requester.name || 'the requester'}
          onError={(message) => toast.error(message)}
          hint={`A reply is emailed to ${requester.email}${ticket.status === 'open' ? ' and moves the ticket to In progress' : ''}.`}
          onSend={async (kind, body, files) => {
            try {
              const data = await sendTicketMessage(ticket._id, kind, body, files);
              setTicket(data.ticket);
              toast.success(kind === 'note' ? 'Internal note added' : 'Reply sent', kind === 'reply' ? { detail: `Emailed to ${requester.email}` } : undefined);
              return true;
            } catch (reason) {
              toast.error(kind === 'note' ? 'Could not add the note' : 'Could not send the reply', { detail: errorText(reason) });
              return false;
            }
          }}
        />
      </div>

      <aside className="space-y-4 lg:sticky lg:top-0">
        <section className="rounded-lg border border-slate-200 bg-white p-4">
          <h3 className="mb-2 text-sm font-semibold text-slate-900">Status</h3>
          <StatusControl ticket={ticket} onChanged={setTicket} />
          <p className="mt-2 text-xs text-slate-500">Marking a ticket Resolved emails the person who raised it.</p>
          {ticket.resolved_at && (
            <p className="mt-2 text-xs text-emerald-700">Resolved {formatTicketTime(ticket.resolved_at)}{ticket.resolved_by ? ` by ${ticket.resolved_by}` : ''}</p>
          )}
        </section>

        <section className="rounded-lg border border-slate-200 bg-white p-4">
          <h3 className="mb-1 text-sm font-semibold text-slate-900">Raised by</h3>
          <dl className="divide-y divide-slate-100">
            <DetailRow label="Name"><span className="inline-flex items-center gap-1.5"><User size={14} className="text-slate-400" aria-hidden="true" />{requester.name}</span></DetailRow>
            <DetailRow label="Mobile"><a href={`tel:${requester.mobile}`} className="inline-flex items-center gap-1.5 text-indigo-700 hover:underline"><Phone size={14} aria-hidden="true" />{requester.mobile}</a></DetailRow>
            <DetailRow label="Email"><a href={`mailto:${requester.email}`} className="inline-flex items-center gap-1.5 text-indigo-700 hover:underline break-all"><Mail size={14} aria-hidden="true" />{requester.email}</a></DetailRow>
            <DetailRow label="Institute"><span className="inline-flex items-center gap-1.5"><Building2 size={14} className="text-slate-400" aria-hidden="true" />{ticket.college_name}</span></DetailRow>
            <DetailRow label="Through">{SOURCE_LABELS[ticket.source]}</DetailRow>
            {ticket.created_by && <DetailRow label="Account">{ticket.created_by}</DetailRow>}
            <DetailRow label="Opened">{formatTicketTime(ticket.created_at)}</DetailRow>
          </dl>
        </section>
      </aside>
    </div>
  );
}

// Support for admins: every institute's tickets, and each ticket's conversation.
export default function SupportPage() {
  const route = useTicketRoute(BASE);
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 pb-6">
      <header className="flex flex-wrap items-center gap-3">
        {route.view === 'ticket' && (
          <button type="button" onClick={() => closeChildPath(BASE)} aria-label="Back to Support" className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-50">
            <ArrowLeft size={18} aria-hidden="true" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <Headset size={22} className="text-indigo-600" aria-hidden="true" />
            {route.view === 'ticket' ? 'Ticket' : 'Support'}
          </h1>
          {route.view !== 'ticket' && <p className="text-sm text-slate-500">Tickets raised by institutes from Help Desk and the public support form.</p>}
        </div>
        {route.view !== 'ticket' && <CopyFormLink />}
      </header>
      {route.view === 'ticket' ? <SupportTicketView id={route.id} /> : <TicketTable />}
    </div>
  );
}
