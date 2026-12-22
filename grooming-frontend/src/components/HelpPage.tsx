import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, ExternalLink, Tablet, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { getSessionRole } from '../api';
import { isElevatedRole } from '../types';
import { helpDocsFor, pickHelpDoc, type HelpDocKey } from '../lib/help';

// The manuals are the same files published on GitHub Pages, kept in src/help.
const LOADERS: Record<HelpDocKey, () => Promise<{ default: string }>> = {
  user: () => import('../help/user-manual.html?raw'),
  campus: () => import('../help/campus-manual.html?raw'),
  tablet: () => import('../help/tablet-setup.html?raw'),
};

const ICONS: Record<HelpDocKey, LucideIcon> = { user: BookOpen, campus: Users, tablet: Tablet };

interface Section {
  id: string;
  title: string;
}

interface ParsedDoc {
  html: string;
  sections: Section[];
}

// Turns a manual into the text shown here: no page styles or scripts, no
// contents list of its own (one is shown beside the text), every part heading
// given an id, tables wrapped so they scroll on a phone, outside links in a new tab.
function parseManual(source: string): ParsedDoc {
  const body = new DOMParser().parseFromString(source, 'text/html').body;
  body.querySelectorAll('script, style, link, meta').forEach((node) => node.remove());

  const contents = body.querySelector('h2#contents');
  if (contents) {
    let next = contents.nextElementSibling;
    while (next && next.tagName !== 'H2') {
      const after = next.nextElementSibling;
      next.remove();
      next = after;
    }
    contents.remove();
  }

  const sections = Array.from(body.querySelectorAll('h2')).map((heading, index) => {
    if (!heading.id) heading.id = `part-${index + 1}`;
    return { id: heading.id, title: (heading.textContent || '').trim() };
  });

  body.querySelectorAll('table').forEach((table) => {
    const wrapper = body.ownerDocument.createElement('div');
    wrapper.className = 'help-table';
    table.replaceWith(wrapper);
    wrapper.appendChild(table);
  });

  body.querySelectorAll<HTMLAnchorElement>('a[href^="http"]').forEach((link) => {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  });

  return { html: body.innerHTML, sections };
}

// Each manual is fetched and prepared once; switching back to it is instant.
function loadDoc(key: HelpDocKey, cache: Map<HelpDocKey, Promise<ParsedDoc>>): Promise<ParsedDoc> {
  let pending = cache.get(key);
  if (!pending) {
    pending = LOADERS[key]().then((module) => parseManual(module.default));
    pending.catch(() => cache.delete(key));
    cache.set(key, pending);
  }
  return pending;
}

function readDocParam(): string | null {
  return new URLSearchParams(window.location.search).get('doc');
}

export default function HelpPage() {
  const docs = useMemo(() => helpDocsFor(isElevatedRole(getSessionRole())), []);
  const [active, setActive] = useState<HelpDocKey>(() => pickHelpDoc(readDocParam(), docs).key);
  const [parsed, setParsed] = useState<ParsedDoc | null>(null);
  const [error, setError] = useState('');
  const cache = useRef(new Map<HelpDocKey, Promise<ParsedDoc>>());

  // The guide on screen stays until the next one is ready, so a tab switch
  // never blanks the page.
  useEffect(() => {
    let current = true;
    setError('');
    loadDoc(active, cache.current)
      .then((doc) => {
        if (!current) return;
        setParsed(doc);
        // Opened at a part (help?doc=campus#signin): go there once the text is in.
        const hash = decodeURIComponent(window.location.hash.slice(1));
        if (hash) requestAnimationFrame(() => document.getElementById(hash)?.scrollIntoView());
        else window.scrollTo({ top: 0 });
      })
      .catch(() => {
        if (current) setError('This guide could not be loaded. Check your connection and reload the page.');
      });
    return () => { current = false; };
  }, [active]);

  // Once the first guide is up, get the others ready in the background.
  useEffect(() => {
    if (!parsed) return;
    docs.forEach((doc) => { loadDoc(doc.key, cache.current).catch(() => {}); });
  }, [parsed, docs]);

  useEffect(() => {
    const doc = docs.find((item) => item.key === active);
    document.title = doc ? `${doc.label} · NxtTrack Help` : 'NxtTrack Help';
  }, [active, docs]);

  const chooseDoc = (key: HelpDocKey) => {
    if (key === active) return;
    window.history.replaceState(null, '', `${window.location.pathname}?doc=${key}`);
    setActive(key);
  };

  const contents = parsed && parsed.sections.length > 0 && (
    <ol className="space-y-0.5">
      {parsed.sections.map((section) => (
        <li key={section.id}>
          <a
            href={`#${section.id}`}
            className="block rounded-md px-2.5 py-1.5 text-sm text-slate-600 transition-colors hover:bg-slate-100 hover:text-indigo-700"
          >
            {section.title}
          </a>
        </li>
      ))}
    </ol>
  );

  return (
    <div className="min-h-dvh bg-[#f8f9fc] text-slate-800">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 pt-[var(--inset-top)] backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 md:px-6">
          <img src="/logo.png" alt="" className="h-8 w-8 object-contain" />
          <div className="min-w-0 flex-1">
            <p className="text-base font-bold leading-tight text-slate-900">NxtTrack Help</p>
            <p className="truncate text-xs text-slate-500">Manuals and setup guides</p>
          </div>
          <a href="/" className="btn-secondary h-9 shrink-0">
            Open NxtTrack
            <ExternalLink size={15} aria-hidden="true" />
          </a>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 md:px-6" aria-label="Guides">
          {docs.map((doc) => {
            const Icon = ICONS[doc.key];
            const selected = doc.key === active;
            return (
              <button
                key={doc.key}
                type="button"
                onClick={() => chooseDoc(doc.key)}
                aria-current={selected ? 'page' : undefined}
                className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-semibold transition-colors focus:outline-none focus-visible:bg-slate-50 ${
                  selected ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon size={16} aria-hidden="true" />
                {doc.label}
              </button>
            );
          })}
        </nav>
      </header>

      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 md:px-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:py-8">
        <aside className="hidden lg:block">
          <div className="sticky top-32">
            <p className="mb-2 px-2.5 text-xs font-bold uppercase tracking-wider text-slate-400">On this page</p>
            {contents}
          </div>
        </aside>

        <main className="min-w-0">
          {contents && (
            <details className="mb-4 rounded-lg border border-slate-200 bg-white lg:hidden">
              <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-sm font-semibold text-slate-700">
                On this page
                <ChevronDown size={16} className="text-slate-400" aria-hidden="true" />
              </summary>
              <div className="border-t border-slate-100 p-2">{contents}</div>
            </details>
          )}

          <article className="rounded-xl border border-slate-200 bg-white px-5 py-6 shadow-sm md:px-10 md:py-9">
            {error && <p role="alert" className="text-sm font-medium text-rose-700">{error}</p>}
            {!error && !parsed && <p className="text-sm text-slate-500">Loading the guide…</p>}
            {parsed && (
              // Our own manuals, bundled with the site: not user input.
              <div className="help-doc" dangerouslySetInnerHTML={{ __html: parsed.html }} />
            )}
          </article>
        </main>
      </div>
    </div>
  );
}
