import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, LifeBuoy, MessageSquare, Paperclip, Plus, RefreshCw } from 'lucide-react';
import { goToPath, openChildPath, closeChildPath } from '../../routes';
import { useToast } from '../useToast';
import NewTicketForm from './NewTicketForm';
import { useTicketRoute } from './useTicketRoute';
import { StatusBadge, TicketComposer, TicketProgress, TicketThread } from './TicketParts';
import {
  createTicket,
  fetchTicket,
  fetchTickets,
  loadSavedContact,
  relativeTime,
  saveContact,
  sendTicketMessage,
  serverFieldErrors,
  STATUS_LABELS,
  type Ticket,
  type TicketCounts,
  type TicketStatus,
} from '../../lib/supportTickets';

const BASE = '/help-desk';
type StatusFilter = 'all' | TicketStatus;
const FILTERS: StatusFilter[] = ['all', 'open', 'in_progress', 'resolved'];

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function StatusTabs({ value, counts, onChange }: { value: StatusFilter; counts: TicketCounts | null; onChange: (value: StatusFilter) => void }) {
  return (
    <div role="tablist" aria-label="Ticket status" className="flex gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1">
      {FILTERS.map((filter) => {
        const selected = value === filter;
        const count = counts ? counts[filter] : null;
        return (
          <button
            key={filter}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(filter)}
            className={`flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold transition-colors ${
              selected ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {filter === 'all' ? 'All' : STATUS_LABELS[filter]}
            {count !== null && (
              <span className={`rounded-full px-1.5 text-xs ${selected ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-200 text-slate-600'}`}>{count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function TicketList({ onCreate }: { onCreate: () => void }) {
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [counts, setCounts] = useState<TicketCounts | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    fetchTickets({ status: filter }, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setTickets(data.tickets);
        setCounts(data.counts);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(errorText(reason));
      });
    return () => controller.abort();
  }, [filter, reload]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <StatusTabs value={filter} counts={counts} onChange={setFilter} />
        <button type="button" onClick={() => setReload((value) => value + 1)} className="btn-ghost self-start sm:self-auto">
          <RefreshCw size={16} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {error && <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}

      {!tickets && !error && (
        <ul className="space-y-2" aria-hidden="true">
          {[0, 1, 2].map((key) => <li key={key} className="h-20 animate-pulse rounded-lg border border-slate-200 bg-white" />)}
        </ul>
      )}

      {tickets && tickets.length === 0 && (
        <div className="flex flex-col items-center rounded-lg border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
            <LifeBuoy size={24} aria-hidden="true" />
          </span>
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            {filter === 'all' ? 'No tickets yet' : `No ${STATUS_LABELS[filter].toLowerCase()} tickets`}
          </h2>
          <p className="mt-1 max-w-sm text-sm text-slate-500">Raise a ticket when something is not working, and follow its progress here.</p>
          <button type="button" onClick={onCreate} className="btn-primary mt-4">
            <Plus size={16} aria-hidden="true" />
            Create ticket
          </button>
        </div>
      )}

      {tickets && tickets.length > 0 && (
        <ul className="space-y-2">
          {tickets.map((ticket) => (
            <li key={ticket._id}>
              <button
                type="button"
                onClick={() => openChildPath(`${BASE}/${ticket._id}`)}
                className="flex w-full items-center gap-3 rounded-lg border border-slate-200 bg-white p-4 text-left transition-colors hover:border-indigo-200 hover:bg-indigo-50/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-500">{ticket.code}</span>
                    <StatusBadge status={ticket.status} />
                    {ticket.last_message_by === 'support' && ticket.status !== 'resolved' && (
                      <span className="rounded bg-indigo-600 px-1.5 py-0.5 text-[11px] font-semibold text-white">New reply</span>
                    )}
                  </div>
                  <p className="mt-1 truncate font-semibold text-slate-900">{ticket.subject}</p>
                  <p className="mt-0.5 truncate text-sm text-slate-500">{ticket.preview}</p>
                </div>
                <div className="hidden shrink-0 flex-col items-end gap-1 text-xs text-slate-500 sm:flex">
                  <span>Updated {relativeTime(ticket.last_message_at)}</span>
                  <span className="flex items-center gap-1"><MessageSquare size={13} aria-hidden="true" />{ticket.reply_count} {ticket.reply_count === 1 ? 'reply' : 'replies'}</span>
                </div>
                <ChevronRight size={18} className="shrink-0 text-slate-400" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TicketView({ id }: { id: string }) {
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

  return (
    <div className="space-y-4">
      <section className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-semibold text-slate-500">{ticket.code}</span>
          <StatusBadge status={ticket.status} />
          {ticket.messages?.some((message) => message.attachments.length) && (
            <span className="flex items-center gap-1 text-xs text-slate-500"><Paperclip size={12} aria-hidden="true" />Pictures attached</span>
          )}
        </div>
        <h2 className="mt-1.5 text-lg font-bold text-slate-900 break-words">{ticket.subject}</h2>
        <p className="mt-0.5 text-sm text-slate-500">
          {ticket.college_name} · raised by {ticket.requester.name} ({ticket.requester.email}, {ticket.requester.mobile})
        </p>
        <div className="mt-4"><TicketProgress ticket={ticket} /></div>
        {ticket.status === 'resolved' && (
          <p className="mt-4 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            This ticket is resolved. If the problem is still there, reply below and it will be opened again.
          </p>
        )}
      </section>

      <TicketThread messages={ticket.messages || []} viewer="requester" />

      <TicketComposer
        viewer="requester"
        recipientName="the support team"
        onError={(message) => toast.error(message)}
        hint="The support team is emailed about your reply."
        onSend={async (_kind, body, files) => {
          try {
            const data = await sendTicketMessage(ticket._id, 'reply', body, files);
            setTicket(data.ticket);
            toast.success(ticket.status === 'resolved' ? 'Reply sent and the ticket is open again' : 'Reply sent');
            return true;
          } catch (reason) {
            toast.error('Could not send the reply', { detail: errorText(reason) });
            return false;
          }
        }}
      />
    </div>
  );
}

// Help Desk for a BOA: their institute's tickets, a form to raise a new one,
// and each ticket's progress and conversation.
export default function HelpDeskPage({ email }: { email: string | null }) {
  const route = useTicketRoute(BASE);
  const toast = useToast();

  const title = route.view === 'new' ? 'Create ticket' : route.view === 'ticket' ? 'Ticket' : 'Help Desk';

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 pb-6">
      <header className="flex flex-wrap items-center gap-3">
        {route.view !== 'list' && (
          <button type="button" onClick={() => closeChildPath(BASE)} aria-label="Back to Help Desk" className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-50">
            <ArrowLeft size={18} aria-hidden="true" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold text-slate-900">{title}</h1>
          {route.view === 'list' && <p className="text-sm text-slate-500">Raise a problem with the support team and follow it until it is resolved.</p>}
          {route.view === 'new' && <p className="text-sm text-slate-500">The support team is emailed as soon as you submit.</p>}
        </div>
        {route.view === 'list' && (
          <button type="button" onClick={() => openChildPath(`${BASE}/new`)} className="btn-primary">
            <Plus size={16} aria-hidden="true" />
            Create ticket
          </button>
        )}
      </header>

      {route.view === 'list' && <TicketList onCreate={() => openChildPath(`${BASE}/new`)} />}

      {route.view === 'new' && (
        <section className="rounded-lg border border-slate-200 bg-white p-4 sm:p-6">
          <NewTicketForm
            initialContact={loadSavedContact(email)}
            onError={(message) => toast.error(message)}
            onCancel={() => closeChildPath(BASE)}
            onSubmit={async (values, body, files) => {
              try {
                const data = await createTicket(
                  { name: values.name, mobile: values.mobile, email: values.email, subject: values.subject },
                  body,
                  files,
                );
                saveContact(email, { name: values.name, mobile: values.mobile, email: values.email });
                toast.success(`Ticket ${data.ticket.code} submitted`, { detail: 'The support team has been told. You will get an email when they reply.' });
                goToPath(`${BASE}/${data.ticket._id}`, { replace: true });
                return null;
              } catch (reason) {
                const fields = serverFieldErrors(reason);
                toast.error('Could not submit the ticket', { detail: errorText(reason) });
                return Object.keys(fields).length ? fields : null;
              }
            }}
          />
        </section>
      )}

      {route.view === 'ticket' && <TicketView id={route.id} />}
    </div>
  );
}
