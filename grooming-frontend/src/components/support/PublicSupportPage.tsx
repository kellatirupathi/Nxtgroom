import { useEffect, useState } from 'react';
import { CheckCircle2, ChevronRight, Copy, LifeBuoy, Plus } from 'lucide-react';
import { useToast } from '../useToast';
import NewTicketForm from './NewTicketForm';
import { StatusBadge, TicketComposer, TicketProgress, TicketThread } from './TicketParts';
import {
  createPublicTicket,
  fetchPublicInstitutes,
  fetchPublicTicket,
  loadSavedContact,
  PUBLIC_SUPPORT_FORM_PATH,
  publicSupportFromLocation,
  publicTicketPath,
  relativeTime,
  saveContact,
  sendPublicReply,
  serverFieldErrors,
  type PublicSupportRoute,
  type SupportInstitute,
  type Ticket,
} from '../../lib/supportTickets';

const RECENT_KEY = 'ft_support_recent';
const RECENT_MAX = 10;

interface RecentTicket {
  token: string;
  code: string;
  subject: string;
  created_at: string;
}

function readRecent(): RecentTicket[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(parsed)
      ? parsed.filter((item) => typeof item?.token === 'string' && typeof item?.code === 'string').slice(0, RECENT_MAX)
      : [];
  } catch {
    return [];
  }
}

function remember(ticket: Ticket, token: string) {
  try {
    const next = [{ token, code: ticket.code, subject: ticket.subject, created_at: ticket.created_at }, ...readRecent().filter((item) => item.token !== token)];
    localStorage.setItem(RECENT_KEY, JSON.stringify(next.slice(0, RECENT_MAX)));
  } catch {
    // Private browsing: the ticket can still be followed from the emails.
  }
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-[#f5f7fb]">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <img src="/logo.png" alt="" className="h-8 w-8 object-contain" />
          <div className="min-w-0">
            <p className="text-base font-bold leading-tight text-slate-900">FacultyTrack Support</p>
            <p className="text-xs text-slate-500">NxtWave help desk for institutes</p>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6 pb-[calc(var(--inset-bottom,0px)+2rem)]">{children}</main>
    </div>
  );
}

function goTo(path: string) {
  window.history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function Submitted({ ticket, token, onNew }: { ticket: Ticket; token: string; onNew: () => void }) {
  const toast = useToast();
  const link = `${window.location.origin}${publicTicketPath(token)}`;
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm sm:p-8" aria-live="polite">
      <CheckCircle2 size={48} className="mx-auto text-emerald-500" aria-hidden="true" />
      <h1 className="mt-3 text-xl font-bold text-slate-900">Ticket submitted</h1>
      <p className="mt-1 text-sm text-slate-600">
        Your ticket <span className="font-mono font-semibold text-slate-900">{ticket.code}</span> has reached the support team.
        Replies are emailed to <span className="font-semibold">{ticket.requester.email}</span>.
      </p>
      <div className="mx-auto mt-5 max-w-md rounded-lg border border-slate-200 bg-slate-50 p-4 text-left">
        <div className="flex items-center justify-between gap-2">
          <p className="min-w-0 truncate text-sm font-semibold text-slate-900">{ticket.subject}</p>
          <StatusBadge status={ticket.status} />
        </div>
        <div className="mt-3"><TicketProgress ticket={ticket} /></div>
      </div>
      <div className="mt-6 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
        <a href={publicTicketPath(token)} onClick={(event) => { event.preventDefault(); goTo(publicTicketPath(token)); }} className="btn-primary">
          View ticket status
        </a>
        <button
          type="button"
          className="btn-secondary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
              toast.success('Ticket link copied', { detail: 'Keep it to check the progress later.' });
            } catch {
              toast.error('Could not copy the link', { detail: link });
            }
          }}
        >
          <Copy size={16} aria-hidden="true" />
          Copy ticket link
        </button>
      </div>
      <button type="button" onClick={onNew} className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-700 hover:text-indigo-900 hover:underline">
        <Plus size={16} aria-hidden="true" />
        Create new ticket
      </button>
    </section>
  );
}

function SupportForm() {
  const toast = useToast();
  const [institutes, setInstitutes] = useState<SupportInstitute[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [submitted, setSubmitted] = useState<{ ticket: Ticket; token: string } | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [recent, setRecent] = useState<RecentTicket[]>(readRecent);

  useEffect(() => {
    const controller = new AbortController();
    fetchPublicInstitutes(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setInstitutes(data.institutes);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setLoadError(errorText(reason));
      });
    return () => controller.abort();
  }, []);

  if (submitted) {
    return (
      <Submitted
        ticket={submitted.ticket}
        token={submitted.token}
        onNew={() => {
          setSubmitted(null);
          setFormKey((value) => value + 1);
          setRecent(readRecent());
          window.scrollTo({ top: 0 });
        }}
      />
    );
  }

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-5 py-4 sm:px-6">
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <LifeBuoy size={22} className="text-indigo-600" aria-hidden="true" />
            Raise a support ticket
          </h1>
          <p className="mt-1 text-sm text-slate-500">Tell us what is wrong. The support team is notified at once and replies by email.</p>
        </div>
        <div className="p-5 sm:p-6">
          {loadError && (
            <p role="alert" className="mb-4 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
              The institutes could not be loaded ({loadError}). Reload the page to try again.
            </p>
          )}
          <NewTicketForm
            key={formKey}
            initialContact={loadSavedContact(null)}
            institutes={institutes || []}
            institutesLoading={!institutes && !loadError}
            onError={(message) => toast.error(message)}
            onSubmit={async (values, body, files) => {
              try {
                const data = await createPublicTicket(values, body, files);
                saveContact(null, { name: values.name, mobile: values.mobile, email: values.email });
                remember(data.ticket, data.token);
                setSubmitted({ ticket: data.ticket, token: data.token });
                window.scrollTo({ top: 0 });
                return null;
              } catch (reason) {
                const fields = serverFieldErrors(reason);
                toast.error('Could not submit the ticket', { detail: errorText(reason) });
                return Object.keys(fields).length ? fields : null;
              }
            }}
          />
        </div>
      </section>

      {recent.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5" aria-labelledby="recent-tickets">
          <h2 id="recent-tickets" className="text-sm font-semibold text-slate-900">Tickets sent from this device</h2>
          <ul className="mt-2 divide-y divide-slate-100">
            {recent.map((item) => (
              <li key={item.token}>
                <a
                  href={publicTicketPath(item.token)}
                  onClick={(event) => { event.preventDefault(); goTo(publicTicketPath(item.token)); }}
                  className="flex items-center gap-3 py-2.5 text-sm hover:text-indigo-700"
                >
                  <span className="font-mono text-xs font-semibold text-slate-500">{item.code}</span>
                  <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{item.subject}</span>
                  <span className="hidden text-xs text-slate-500 sm:inline">{relativeTime(item.created_at)}</span>
                  <ChevronRight size={16} className="text-slate-400" aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function TicketStatusView({ token }: { token: string }) {
  const toast = useToast();
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    fetchPublicTicket(token, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setTicket(data.ticket);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(errorText(reason));
      });
    return () => controller.abort();
  }, [token]);

  const newTicketLink = (
    <a href={PUBLIC_SUPPORT_FORM_PATH} onClick={(event) => { event.preventDefault(); goTo(PUBLIC_SUPPORT_FORM_PATH); }} className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-700 hover:underline">
      <Plus size={16} aria-hidden="true" />
      Create new ticket
    </a>
  );

  if (error) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <p role="alert" className="text-sm text-rose-700">{error}</p>
        <div className="mt-4">{newTicketLink}</div>
      </section>
    );
  }
  if (!ticket) return <div className="h-64 animate-pulse rounded-xl border border-slate-200 bg-white" aria-label="Loading the ticket" />;

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs font-semibold text-slate-500">{ticket.code}</span>
          <StatusBadge status={ticket.status} />
        </div>
        <h1 className="mt-1.5 text-lg font-bold text-slate-900 break-words">{ticket.subject}</h1>
        <p className="mt-0.5 text-sm text-slate-500">{ticket.college_name} · raised by {ticket.requester.name}</p>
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
        hint="The support team is emailed about your reply."
        onError={(message) => toast.error(message)}
        onSend={async (_kind, body, files) => {
          try {
            const data = await sendPublicReply(token, body, files);
            setTicket(data.ticket);
            toast.success('Reply sent');
            return true;
          } catch (reason) {
            toast.error('Could not send the reply', { detail: errorText(reason) });
            return false;
          }
        }}
      />

      <div className="pt-2 text-center">{newTicketLink}</div>
    </div>
  );
}

// The public support pages: anyone can raise a ticket for their institute, and
// follow it through the private link they are given (and sent by email).
export default function PublicSupportPage({ route: initial }: { route: PublicSupportRoute }) {
  const [route, setRoute] = useState<PublicSupportRoute>(initial);
  useEffect(() => {
    const update = () => {
      const next = publicSupportFromLocation();
      if (next) setRoute(next);
    };
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);

  useEffect(() => {
    document.title = route.view === 'form' ? 'Raise a support ticket · FacultyTrack' : 'Support ticket · FacultyTrack';
  }, [route]);

  return (
    <Shell>
      {route.view === 'form' ? <SupportForm /> : <TicketStatusView key={route.token} token={route.token} />}
    </Shell>
  );
}
