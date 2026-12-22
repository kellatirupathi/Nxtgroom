import { useCallback, useState, useEffect, useMemo, useRef, type FormEvent } from 'react';
import { Plus, UserCog, Search, Mail, CircleAlert, X, Check, Download, Upload } from 'lucide-react';
import { apiFetch, apiFetchAllPages, apiFetchCached, apiJson, invalidateCache, primeCache, readStale } from '../api';
import ConfirmDialog from './ConfirmDialog';
import InstructorGenderCell from './InstructorGenderCell';
import InstructorImportDialog from './InstructorImportDialog';
import PageActionsMenu, { type PageAction } from './PageActionsMenu';
import ExportDialog from './ExportDialog';
import { saveCsvFile } from '../attendanceExport';
import { INSTRUCTOR_EXPORT_COLUMNS, instructorsCsv, instructorsExportName } from '../lib/instructorExport';
import ReferencePhotoField from './ReferencePhotoField';
import RowActionsMenu from './RowActionsMenu';
import ColumnHeader, { OptionsFilter, TextFilter } from './ColumnHeader';
import { nextColumnSort, sortRows, textMatches, uniqueValues, type ColumnSort } from '../lib/tableSort';
import { instructorRoleOptions } from '../instructorRoles';
import SearchableSelect from './SearchableSelect';
import { PagingBar } from './TablePagination';
import { useToast } from './useToast';
import { FIRST_PAGE_SIZE, usePagination } from '../lib/pagination';
import { CATEGORIES_PATH, categoryOptions, inUseCategories, type InstructorCategory } from '../lib/instructorCategories';
import { ROLES_PATH, roleNamesOf } from '../lib/instructorRoleNames';
import { recordsPagePath } from '../lib/instructorRecords';
import { useLocation } from '../lib/useLocation';
import { canDo } from '../lib/pageAccess';
import { closeChildPath, dialogPath, dialogRouteFromPath, goToPath, openChildPath, pathWithQuery, readQueryParam, writeQueryParams } from '../routes';
import type { College, Instructor } from '../types';

const INSTRUCTORS_PATH = '/api/v2/instructors?include_feedback=false';
const LIST_PATH = '/instructors';

type QuickFilter = 'all' | 'no_face' | 'no_gender';

const AVATAR_TONES = [
  'bg-indigo-50 text-indigo-700',
  'bg-fuchsia-50 text-fuchsia-700',
  'bg-cyan-50 text-cyan-700',
  'bg-amber-50 text-amber-700',
  'bg-emerald-50 text-emerald-700',
];

function initialsOf(name?: string | null): string {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return `${parts[0][0]}${parts.length > 1 ? parts[parts.length - 1][0] : ''}`.toUpperCase();
}

function avatarTone(name?: string | null): string {
  const text = String(name || '');
  let sum = 0;
  for (let index = 0; index < text.length; index += 1) sum += text.charCodeAt(index);
  return AVATAR_TONES[sum % AVATAR_TONES.length];
}

interface InstructorColumnFilters {
  name: string;
  role: string;
  gender: string;
  institute: string;
  category: string;
  email: string;
}

const NO_COLUMN_FILTERS: InstructorColumnFilters = { name: '', role: '', gender: '', institute: '', category: '', email: '' };

const GENDER_OPTIONS = [
  { value: 'MALE', label: 'Male' },
  { value: 'FEMALE', label: 'Female' },
  { value: 'MISSING', label: 'Not set' },
];

function genderMissing(ins: Instructor): boolean {
  return !['MALE', 'FEMALE'].includes(String(ins.gender || '').toUpperCase());
}

interface InstructorForm {
  name: string;
  employee_id: string;
  instructor_user_id: string;
  instructor_category: string;
  role: string;
  gender: string;
  college_id: string;
  email: string;
  phone_no: string;
  [key: string]: string;
}

export default function InstructorManagement() {
  const cachedInstructors = readStale<Instructor[]>(INSTRUCTORS_PATH);
  const cachedColleges = readStale<College[]>('/api/v2/colleges');
  const cachedCategories = readStale<InstructorCategory[]>(CATEGORIES_PATH);
  const [instructors, setInstructors] = useState<Instructor[]>(
    Array.isArray(cachedInstructors) ? cachedInstructors : [],
  );
  const [colleges, setColleges] = useState<College[]>(
    Array.isArray(cachedColleges) ? cachedColleges : [],
  );
  const [loading, setLoading] = useState(!Array.isArray(cachedInstructors));
  const [loadingMore, setLoadingMore] = useState(false);
  const [fetched, setFetched] = useState(false);
  const [categories, setCategories] = useState<string[] | null>(
    Array.isArray(cachedCategories) ? cachedCategories.map((category) => category.name) : null,
  );
  const [roleNames, setRoleNames] = useState<string[]>(() => roleNamesOf(readStale<InstructorCategory[]>(ROLES_PATH)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [search, setSearch] = useState(() => readQueryParam('q'));
  const [confirmTarget, setConfirmTarget] = useState<Instructor | null>(null);
  const [pendingPhoto, setPendingPhoto] = useState<File | null>(null);
  const [showImport, setShowImport] = useState(false);
  // The rows the Export pop-up will save: what the list showed when it was opened.
  const [exportRows, setExportRows] = useState<Instructor[] | null>(null);
  const [userIdLocked, setUserIdLocked] = useState(false);
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [columnFilters, setColumnFilters] = useState<InstructorColumnFilters>(NO_COLUMN_FILTERS);
  const [sort, setSort] = useState<ColumnSort | null>(null);
  const toast = useToast();
  const { pathname } = useLocation();

  const [formData, setFormData] = useState<InstructorForm>({
    name: '',
    employee_id: '',
    instructor_user_id: '',
    instructor_category: '',
    role: '',
    gender: '',
    college_id: '',
    email: '',
    phone_no: ''
  });

  const fetchData = useCallback(async ({ signal }: { signal?: AbortSignal } = {}) => {
    try {
      const [instructorData, collegeData] = await Promise.all([
        apiFetchAllPages<Instructor>(INSTRUCTORS_PATH, {
          firstPageSize: FIRST_PAGE_SIZE,
          pageSize: 1_000,
          cacheMs: 15_000,
          signal,
          // Show the first rows at once; the rest keep loading. A fuller list already on screen stays.
          onFirstPage: (rows) => {
            setInstructors((current) => (current.length >= rows.length ? current : rows as Instructor[]));
            setLoading(false);
            setLoadingMore(true);
          },
        }),
        apiFetchCached<College[]>('/api/v2/colleges', { signal }),
      ]);
      if (signal?.aborted) return;
      if (Array.isArray(instructorData)) primeCache(INSTRUCTORS_PATH, instructorData);
      setInstructors(Array.isArray(instructorData) ? instructorData : []);
      setColleges(Array.isArray(collegeData) ? collegeData : []);
      setError('');
    } catch (requestError) {
      if (!signal?.aborted && (requestError as { status?: number })?.status !== 401) setError(requestError instanceof Error ? requestError.message : String(requestError));
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
        setLoadingMore(false);
        setFetched(true);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchData({ signal: controller.signal });
    return () => controller.abort();
  }, [fetchData]);

  useEffect(() => {
    let disposed = false;
    apiFetchCached<InstructorCategory[]>(CATEGORIES_PATH)
      .then((data) => {
        if (!disposed && Array.isArray(data)) setCategories(data.map((category) => category.name));
      })
      .catch(() => undefined);
    apiFetchCached<InstructorCategory[]>(ROLES_PATH)
      .then((data) => {
        if (!disposed && Array.isArray(data)) setRoleNames(roleNamesOf(data));
      })
      .catch(() => undefined);
    return () => { disposed = true; };
  }, []);

  useEffect(() => {
    writeQueryParams({ q: search || null });
  }, [search]);

  const handleCreateOrUpdate = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!formData.college_id) {
      setError('Please select an institute.');
      return;
    }
    if (!isEditMode && !pendingPhoto) {
      setError('Add a reference photo. It is what identifies this instructor at check-in.');
      return;
    }

    setSaving(true);
    try {
      const path = isEditMode ? `/api/v2/instructors/${encodeURIComponent(editingId as string)}` : '/api/v2/instructors';
      const saved = await apiJson<{ id?: string; instructor_user_id?: string }>(path, {
        method: isEditMode ? 'PUT' : 'POST',
        body: { ...formData, instructor_role: formData.role },
      });
      invalidateCache(INSTRUCTORS_PATH);
      if (isEditMode) {
        setInstructors((current) => current.map((ins) => (
          String(ins._id) === editingId
            ? { ...ins, ...formData, instructor_role: formData.role }
            : ins
        )));
      } else if (saved?.id) {
        setInstructors((current) => [
          ...current,
          { _id: saved.id as string, ...formData, instructor_user_id: saved.instructor_user_id || formData.instructor_user_id, daily_feedbacks: [], face_count: 0 },
        ]);
      }

      let enrolled = true;
      if (!isEditMode && saved?.id && pendingPhoto) {
        try {
          const form = new FormData();
          form.append('photo', pendingPhoto, pendingPhoto.name || 'reference.jpg');
          form.append('mode', 'add');
          const face = await apiFetch<{ face_count?: number }>(
            `/api/v2/instructors/${encodeURIComponent(String(saved.id))}/face`,
            { method: 'POST', body: form, timeoutMs: 60_000 },
          );
          setInstructors((current) => current.map((ins) => (
            String(ins._id) === String(saved.id)
              ? { ...ins, face_count: face?.face_count ?? 1 }
              : ins
          )));
        } catch (faceError) {
          enrolled = false;
          const detail = faceError instanceof Error ? faceError.message : String(faceError);
          toast.error('Instructor saved, but the reference photo was not enrolled', { detail });
        }
      }

      if (enrolled) {
        toast.success(isEditMode ? 'Instructor updated' : 'Instructor added', { detail: formData.name });
      }
      closeModal();
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : String(requestError);
      setError(message);
      toast.error(isEditMode ? 'Could not update instructor' : 'Could not add instructor', { detail: message });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const removedName = instructors.find((ins) => String(ins._id) === String(id))?.name;
    try {
      await apiFetch(`/api/v2/instructors/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      invalidateCache(INSTRUCTORS_PATH);
      setInstructors((current) => current.filter((ins) => String(ins._id) !== String(id)));
      toast.success('Instructor deleted', { detail: removedName });
      setConfirmTarget(null);
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : String(requestError);
      setError(message);
      toast.error('Could not delete instructor', { detail: message });
    }
  };

  const prepareAddModal = () => {
    setIsEditMode(false);
    setEditingId(null);
    setFormData({ name: '', employee_id: '', instructor_user_id: '', instructor_category: '', role: '', gender: '', college_id: '', email: '', phone_no: '' });
    setUserIdLocked(false);
    setPendingPhoto(null);
    setError('');
    setShowModal(true);
  };

  const prepareEditModal = (ins: Instructor) => {
    setIsEditMode(true);
    setEditingId(ins._id);
    setPendingPhoto(null);
    setError('');
    setFormData({
      name: ins.name,
      employee_id: ins.employee_id || '',
      instructor_user_id: ins.instructor_user_id || '',
      instructor_category: ins.instructor_category || '',
      role: ins.instructor_role || ins.role || '',
      gender: ins.gender ? String(ins.gender).toUpperCase() : '',
      college_id: ins.college_id,
      email: ins.email || '',
      phone_no: ins.phone_no || ''
    });
    setUserIdLocked(Boolean(ins.instructor_user_id));
    setShowModal(true);
  };

  const resetModal = () => {
    setShowModal(false);
    setIsEditMode(false);
    setEditingId(null);
    setPendingPhoto(null);
  };

  const listPath = () => pathWithQuery(LIST_PATH, { q: search });

  const openAddModal = () => {
    prepareAddModal();
    openChildPath(dialogPath(LIST_PATH, { view: 'new' }));
  };

  const openEditModal = (ins: Instructor) => {
    prepareEditModal(ins);
    openChildPath(dialogPath(LIST_PATH, { view: 'edit', id: String(ins._id) }));
  };

  const closeModal = () => {
    resetModal();
    closeChildPath(listPath());
  };

  const latest = useRef({ showModal, isEditMode, editingId, instructors, search });
  useEffect(() => {
    latest.current = { showModal, isEditMode, editingId, instructors, search };
  });

  useEffect(() => {
    const current = latest.current;
    const route = dialogRouteFromPath(pathname, LIST_PATH);
    if (route.view === 'new') {
      if (!current.showModal || current.isEditMode) prepareAddModal();
      return;
    }
    if (route.view === 'edit') {
      if (current.showModal && current.isEditMode && current.editingId === route.id) return;
      const target = current.instructors.find((ins) => String(ins._id) === route.id);
      if (target) {
        prepareEditModal(target);
      } else if (fetched) {
        resetModal();
        setError('That instructor was not found. They may have been removed.');
        goToPath(pathWithQuery(LIST_PATH, { q: current.search }), { replace: true });
      }
      return;
    }
    if (current.showModal) resetModal();
  }, [pathname, fetched]);

  const categoryChoices = useMemo(
    () => categoryOptions(categories ?? inUseCategories(instructors), formData.instructor_category),
    [categories, instructors, formData.instructor_category],
  );

  const roleOptions = useMemo(
    () => instructorRoleOptions(
      instructors.map((instructor) => instructor.instructor_role || instructor.role),
      formData.role,
      roleNames,
    ),
    [instructors, formData.role, roleNames],
  );

  const instituteFor = (ins: Instructor): string =>
    ins.institute_name
    || colleges.find((college) => String(college._id) === String(ins.college_id))?.name
    || '';

  const openRecords = (ins: Instructor) => openChildPath(recordsPagePath({ id: String(ins._id), name: ins.name }));

  const filteredInstructors = instructors.filter((ins) => {
    const term = search.trim().toLowerCase();
    if (!term) return true;
    return [
      ins.name,
      ins.employee_id,
      ins.instructor_user_id,
      ins.instructor_role,
      ins.role,
      instituteFor(ins),
      ins.instructor_category,
      ins.email,
    ].some((value) => String(value ?? '').toLowerCase().includes(term));
  });

  const roleOf = (ins: Instructor) => ins.instructor_role || ins.role || '';
  const tableInstructors = sortRows(
    filteredInstructors.filter((ins) => (
      textMatches(ins.name, columnFilters.name)
      && (!columnFilters.role || roleOf(ins) === columnFilters.role)
      && (!columnFilters.gender || (columnFilters.gender === 'MISSING' ? genderMissing(ins) : String(ins.gender || '').toUpperCase() === columnFilters.gender))
      && (!columnFilters.institute || instituteFor(ins) === columnFilters.institute)
      && (!columnFilters.category || (ins.instructor_category || '') === columnFilters.category)
      && textMatches(ins.email, columnFilters.email)
    )),
    sort,
    (ins, key) => {
      switch (key) {
        case 'name': return ins.name;
        case 'role': return roleOf(ins);
        case 'gender': return ins.gender ? String(ins.gender) : null;
        case 'institute': return instituteFor(ins);
        case 'category': return ins.instructor_category;
        case 'email': return ins.email;
        default: return null;
      }
    },
  );
  const columnFiltersActive = Object.values(columnFilters).some((value) => value.trim() !== '');
  const setColumnFilter = (key: keyof InstructorColumnFilters) => (value: string) => (
    setColumnFilters((current) => ({ ...current, [key]: value }))
  );
  const optionsFrom = (values: unknown[]) => uniqueValues(values).map((value) => ({ value, label: value }));
  const header = (label: string, key: keyof InstructorColumnFilters, kind: 'text' | 'options', options: { value: string; label: string }[] = [], allLabel = 'All') => (
    <ColumnHeader
      label={label}
      sortKey={key}
      sort={sort}
      onSort={(nextKey) => setSort((current) => nextColumnSort(current, nextKey))}
      filterActive={columnFilters[key].trim() !== ''}
      filter={(close) => (kind === 'text'
        ? <TextFilter value={columnFilters[key]} onChange={setColumnFilter(key)} close={close} placeholder={`${label} contains…`} />
        : <OptionsFilter value={columnFilters[key]} options={options} onChange={setColumnFilter(key)} close={close} allLabel={allLabel} />)}
    />
  );
  const noFaceCount = instructors.filter((ins) => !ins.face_count).length;
  const noGenderCount = instructors.filter(genderMissing).length;
  const mobileInstructors = filteredInstructors.filter((ins) => (
    quickFilter === 'no_face' ? !ins.face_count : quickFilter === 'no_gender' ? genderMissing(ins) : true
  ));
  // 50 rows a page by default; back to page 1 when the search, filters or sort change.
  const tablePaging = usePagination(tableInstructors, JSON.stringify([search, columnFilters, sort]));
  const mobilePaging = usePagination(mobileInstructors, JSON.stringify([search, quickFilter]));
  const tableCardRef = useRef<HTMLDivElement | null>(null);
  const mobileListRef = useRef<HTMLUListElement | null>(null);
  // Export saves the rows the list is showing, with search and filters applied,
  // once every page of instructors has arrived.
  const listComplete = !loading && !loadingMore;
  const pageActions = (rows: Instructor[]): PageAction[] => [
    { key: 'add', label: 'Add instructor', hint: 'One person, with a reference photo', icon: Plus, onSelect: openAddModal },
    { key: 'import', label: 'Import', hint: 'Many at once from a spreadsheet', icon: Upload, onSelect: () => setShowImport(true) },
    {
      key: 'export',
      label: 'Export',
      hint: !listComplete
        ? 'Waiting for the full list to load…'
        : rows.length === 0
          ? 'No instructors match the filters'
          : `${rows.length.toLocaleString('en-IN')} instructor${rows.length === 1 ? '' : 's'} shown, as a CSV sheet`,
      icon: Download,
      disabled: !listComplete || rows.length === 0,
      onSelect: () => setExportRows(rows),
    },
  ].filter((action) => canDo('instructors', action.key === 'import' ? 'more' : action.key as 'add' | 'export'));
  const instituteCount = new Set(instructors.map((ins) => String(ins.college_id || '')).filter(Boolean)).size;
  const quickChips: ReadonlyArray<{ value: QuickFilter; label: string; count?: number; dot?: string }> = [
    { value: 'all', label: 'All' },
    { value: 'no_face', label: 'No face photo', count: noFaceCount, dot: 'bg-amber-500' },
    { value: 'no_gender', label: 'Gender missing', count: noGenderCount },
  ];

  return (
    <div className="w-full flex flex-col h-full animate-in fade-in duration-300">
      <div className="mb-3 shrink-0 md:hidden">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[22px] font-extrabold text-slate-900">Instructors</h1>
            <p className="mt-0.5 text-[13px] text-slate-500">
              {instructors.length.toLocaleString('en-IN')} across {instituteCount} institute{instituteCount === 1 ? '' : 's'}
            </p>
          </div>
          <PageActionsMenu large label="Instructor actions" actions={pageActions(mobileInstructors)} />
        </div>
        <label className="relative mt-3 block">
          <span className="sr-only">Search instructors</span>
          <Search size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            placeholder="Search name, email or ID"
            className="h-12 w-full rounded-xl border border-slate-200 bg-white pl-11 pr-3.5 text-[15px] outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <div className="-mx-4 mt-3 flex gap-2 overflow-x-auto overscroll-x-contain px-4 pb-1 [scrollbar-width:none]" role="group" aria-label="Show">
          {quickChips.map((chip) => {
            const active = quickFilter === chip.value;
            return (
              <button
                key={chip.value}
                type="button"
                aria-pressed={active}
                onClick={() => setQuickFilter(chip.value)}
                className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  active ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                {chip.dot && <span aria-hidden="true" className={`h-2 w-2 rounded-full ${chip.dot}`} />}
                {chip.label}
                {chip.count !== undefined && <span className={active ? '' : 'text-slate-500'}>{chip.count}</span>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="hidden justify-between items-center mb-6 shrink-0 gap-4 flex-wrap md:flex">
        <div>
          <h2 className="text-xl font-extrabold text-slate-800 flex items-center gap-2">
            <UserCog size={24} className="text-indigo-600" />
            Instructor Management
          </h2>
        </div>
        <div className="flex items-center gap-3 flex-wrap w-full sm:w-auto">
          <div className="relative basis-full sm:basis-auto sm:flex-none">
            <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input 
              type="text" 
              placeholder="Search instructors..." 
              className="pl-10 pr-4 py-2.5 rounded-md border border-slate-200 text-sm focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none w-full sm:w-64 shadow-sm transition-all"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {columnFiltersActive && (
            <button
              type="button"
              onClick={() => setColumnFilters(NO_COLUMN_FILTERS)}
              className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3 py-2.5 text-sm font-semibold text-rose-700 shadow-sm transition-colors hover:bg-rose-50"
            >
              <X size={16} aria-hidden="true" />
              Clear filters
            </button>
          )}
          <PageActionsMenu label="Instructor actions" actions={pageActions(tableInstructors)} />
        </div>
      </div>

      {error && <div role="alert" className="mb-4 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">{error}</div>}

      <div className="md:hidden">
        {loading ? (
          <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm font-medium text-slate-500">Loading instructors…</p>
        ) : mobileInstructors.length === 0 ? (
          <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm font-medium text-slate-500">No instructors found.</p>
        ) : (
          <div className="mb-24">
          <ul ref={mobileListRef} className="scroll-mt-4 overflow-hidden rounded-[18px] border border-slate-200 bg-white" aria-label="Instructors">
            {mobilePaging.pageRows.map((ins, index) => {
              const enrolled = Boolean(ins.face_count);
              const institute = instituteFor(ins);
              return (
                <li key={ins._id} className={index === 0 ? '' : 'border-t border-slate-100'}>
                  <div className="flex items-center gap-1 pr-2">
                    <button
                      type="button"
                      onClick={() => openRecords(ins)}
                      className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-3.5 text-left focus:outline-none focus-visible:bg-slate-50"
                    >
                      <span aria-hidden="true" className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold ${avatarTone(ins.name)}`}>
                        {initialsOf(ins.name)}
                        <span className={`absolute -bottom-0.5 -right-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full border-2 border-white text-white ${enrolled ? 'bg-emerald-600' : 'bg-amber-500'}`}>
                          {enrolled ? <Check size={9} strokeWidth={4} /> : <CircleAlert size={10} strokeWidth={3} />}
                        </span>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-bold text-slate-900">{ins.name}</span>
                        <span className={`mt-0.5 block truncate text-[13px] ${enrolled ? 'text-slate-500' : 'text-amber-700'}`}>
                          {[enrolled ? (ins.instructor_role || ins.role) : 'No face photo', institute].filter(Boolean).join(' · ') || '--'}
                        </span>
                        <span className="sr-only">{enrolled ? 'Face photo enrolled.' : 'No face photo: will not be recognised automatically.'} Open records.</span>
                      </span>
                    </button>
                    <RowActionsMenu
                      label={`Actions for ${ins.name}`}
                      actions={[
                        { key: 'records', label: 'Records', icon: 'records', onSelect: () => openRecords(ins) },
                        { key: 'edit', label: 'Edit', icon: 'edit', disabled: !canDo('instructors', 'edit'), onSelect: () => openEditModal(ins) },
                        { key: 'delete', label: 'Delete', icon: 'delete', destructive: true, disabled: !canDo('instructors', 'delete'), onSelect: () => setConfirmTarget(ins) },
                      ]}
                    />
                  </div>
                  {genderMissing(ins) && (
                    <div className="mx-3.5 mb-3 flex items-center justify-between gap-3 rounded-lg bg-amber-50 px-3 py-2">
                      <span className="text-xs font-semibold text-amber-800">Set gender</span>
                      <InstructorGenderCell
                        instructorId={String(ins._id)}
                        instructorName={ins.name}
                        value={ins.gender}
                        onSaved={(gender) => setInstructors((current) => current.map(
                          (row) => (row._id === ins._id ? { ...row, gender } : row),
                        ))}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <PagingBar paging={mobilePaging} scrollRef={mobileListRef} loadingMore={loadingMore} className="mt-3 rounded-xl border border-slate-200 bg-white" />
          </div>
        )}
        <button
          type="button"
          onClick={openAddModal}
          className="fixed bottom-[calc(var(--bottom-nav-height)+var(--inset-bottom)+1.25rem)] right-5 z-30 flex h-[52px] items-center gap-2 rounded-2xl bg-indigo-600 px-5 text-[15px] font-bold text-white shadow-[0_10px_22px_-8px_rgba(79,70,229,0.65)] transition-colors hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
        >
          <Plus size={20} aria-hidden="true" />
          Add instructor
        </button>
      </div>

      <div className="hidden md:flex bg-white rounded-md shadow-sm border border-slate-200 overflow-hidden flex-1 flex-col scroll-mt-4" ref={tableCardRef}>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-500 uppercase tracking-wider">
                <th className="p-4">{header('Instructor Name', 'name', 'text')}</th>
                <th className="p-4">{header('Role', 'role', 'options', optionsFrom(instructors.map(roleOf)), 'All roles')}</th>
                <th className="p-4">{header('Gender', 'gender', 'options', GENDER_OPTIONS, 'All genders')}</th>
                <th className="p-4 hidden lg:table-cell">{header('Institute', 'institute', 'options', optionsFrom(instructors.map(instituteFor)), 'All institutes')}</th>
                <th className="p-4 hidden lg:table-cell">{header('Category', 'category', 'options', optionsFrom(instructors.map((ins) => ins.instructor_category)), 'All categories')}</th>
                <th className="p-4 hidden xl:table-cell">{header('Email', 'email', 'text')}</th>
                <th className="p-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-400 font-medium">Loading instructors...</td>
                </tr>
              ) : tableInstructors.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-400 font-medium">
                    {columnFiltersActive ? 'No instructors match these filters.' : 'No instructors found.'}
                  </td>
                </tr>
              ) : (
                tablePaging.pageRows.map(ins => (
                  <tr key={ins._id} className="hover:bg-slate-50 transition-colors group">
                    <td className="p-4 font-bold text-slate-800">
                      <span className="flex items-center gap-1.5">
                        {ins.name}
                        {!ins.face_count && (
                          <span title="No reference photo: this instructor will not be recognised automatically">
                            <CircleAlert size={14} className="text-amber-500 shrink-0" aria-label="No reference photo" />
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="p-4">
                      <span className="inline-flex px-2.5 py-1 bg-indigo-50 text-indigo-700 font-bold text-[11px] rounded-md border border-indigo-100 whitespace-nowrap">
                        {ins.instructor_role || ins.role || '--'}
                      </span>
                    </td>
                    <td className="p-4">
                      <InstructorGenderCell
                        instructorId={String(ins._id)}
                        instructorName={ins.name}
                        value={ins.gender}
                        onSaved={(gender) => setInstructors((current) => current.map(
                          (row) => (row._id === ins._id ? { ...row, gender } : row),
                        ))}
                      />
                    </td>
                    <td className="p-4 hidden lg:table-cell text-sm text-slate-600">
                      {instituteFor(ins) || <span className="text-slate-300">--</span>}
                    </td>
                    <td className="p-4 hidden lg:table-cell text-sm text-slate-600">
                      {ins.instructor_category || <span className="text-slate-300">--</span>}
                    </td>
                    <td className="p-4 hidden xl:table-cell text-xs font-medium text-slate-500">
                      {ins.email ? (
                        <span className="flex items-center gap-1.5"><Mail size={12} className="text-slate-400 shrink-0" aria-hidden="true" /> {ins.email}</span>
                      ) : <span className="text-slate-300">--</span>}
                    </td>
                    <td className="p-4 text-right">
                      <div className="flex justify-end">
                        <RowActionsMenu
                          label={`Actions for ${ins.name}`}
                          actions={[
                            { key: 'records', label: 'Records', icon: 'records', onSelect: () => openRecords(ins) },
                            { key: 'edit', label: 'Edit', icon: 'edit', disabled: !canDo('instructors', 'edit'), onSelect: () => openEditModal(ins) },
                            { key: 'delete', label: 'Delete', icon: 'delete', destructive: true, disabled: !canDo('instructors', 'delete'), onSelect: () => setConfirmTarget(ins) },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {!loading && <PagingBar paging={tablePaging} scrollRef={tableCardRef} loadingMore={loadingMore} className="mt-auto border-t border-slate-200" />}
      </div>

      {showModal && (
        <div className="sheet modal-overlay z-50" role="dialog" aria-modal="true" aria-labelledby="instructor-dialog-title">
          <div className="sheet-panel modal-panel max-w-3xl">
            <div className="modal-header">
              <h2 id="instructor-dialog-title" className="modal-title">
                <UserCog size={18} className="text-indigo-600" aria-hidden="true" />
                {isEditMode ? 'Edit Instructor' : 'Add New Instructor'}
              </h2>
              <button
                type="button"
                aria-label="Close instructor dialog"
                title="Close"
                onClick={closeModal}
                className="modal-close"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            
            <form onSubmit={handleCreateOrUpdate} className="flex min-h-0 flex-1 flex-col">
              <div className="modal-body space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="field-label">Full Name</label>
                  <input required maxLength={120} placeholder="John Doe" className="field-input" value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} />
                </div>
                <div>
                  <label className="field-label">Employee ID</label>
                  <input required maxLength={50} placeholder="EMP123" className="field-input" value={formData.employee_id} onChange={e => setFormData({...formData, employee_id: e.target.value})} />
                </div>
                <div>
                  <label htmlFor="instructor-user-id" className="field-label">User ID (Optional)</label>
                  <input
                    id="instructor-user-id"
                    maxLength={64}
                    pattern="[A-Za-z0-9_\-]{3,64}"
                    title="3 to 64 letters, numbers, - or _"
                    placeholder={isEditMode ? 'Not set' : 'Generated if left blank'}
                    readOnly={userIdLocked}
                    aria-describedby="instructor-user-id-hint"
                    className={`field-input ${userIdLocked ? 'cursor-not-allowed bg-slate-50 text-slate-500 hover:border-slate-300 focus:border-slate-300 focus:ring-0' : ''}`}
                    value={formData.instructor_user_id}
                    onChange={e => setFormData({...formData, instructor_user_id: e.target.value})}
                  />
                  <p id="instructor-user-id-hint" className="field-hint">
                    {userIdLocked ? 'Set once; it links this instructor to Sync Data.' : isEditMode ? 'Optional. Fixed once saved.' : 'A random User ID is created if left blank.'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div>
                  <label className="field-label">Role</label>
                  <select required className="field-input" value={formData.role} onChange={e => setFormData({...formData, role: e.target.value})}>
                    <option value="" disabled>Select a role...</option>
                    {roleOptions.map((role: string) => (
                      <option key={role} value={role}>{role}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label">Gender</label>
                  <select required className="field-input" value={formData.gender} onChange={e => setFormData({...formData, gender: e.target.value})}>
                    <option value="" disabled>Select gender...</option>
                    <option value="MALE">Male</option>
                    <option value="FEMALE">Female</option>
                  </select>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label htmlFor="instructor-category" className="field-label">Category (Optional)</label>
                  <select id="instructor-category" className="field-input" value={formData.instructor_category} onChange={e => setFormData({...formData, instructor_category: e.target.value})}>
                    <option value="">No category</option>
                    {categoryChoices.map((category) => (
                      <option key={category} value={category}>{category}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="field-label">Assign Institute</label>
                <SearchableSelect
                    ariaLabel="Assign institute"
                    placeholder="Select an institute…"
                    value={formData.college_id}
                    onChange={(next) => setFormData({ ...formData, college_id: next })}
                    options={colleges.map((c) => ({ value: c._id, label: c.name, hint: c.location }))}
                  />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="field-label">Email</label>
                  <input required type="email" maxLength={254} placeholder="john@example.com" className="field-input" value={formData.email} onChange={e => setFormData({...formData, email: e.target.value})} />
                </div>
                <div>
                  <label className="field-label">Phone (Optional)</label>
                  <input maxLength={30} placeholder="+1 234 567 8900" className="field-input" value={formData.phone_no} onChange={e => setFormData({...formData, phone_no: e.target.value})} />
                </div>
              </div>

              <ReferencePhotoField
                mode={isEditMode ? 'edit' : 'create'}
                instructorId={isEditMode ? editingId : null}
                required={!isEditMode}
                onFileSelected={setPendingPhoto}
              />

              </div>
              <div className="modal-footer">
                <button type="button" onClick={closeModal} disabled={saving} className="btn-secondary">Cancel</button>
                <button type="submit" disabled={saving} className="btn-primary">
                  {saving ? 'Saving…' : isEditMode ? 'Save Changes' : 'Create Instructor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ExportDialog
        open={exportRows !== null}
        title="Export instructors"
        defaultName={instructorsExportName()}
        columns={INSTRUCTOR_EXPORT_COLUMNS}
        note={exportRows ? `${exportRows.length.toLocaleString('en-IN')} instructor${exportRows.length === 1 ? '' : 's'}, as the list shows them.` : null}
        onClose={() => setExportRows(null)}
        onExport={async ({ fileName, columns }) => {
          const rows = exportRows ?? [];
          await saveCsvFile(`${fileName}.csv`, instructorsCsv(rows, instituteFor, columns));
          toast.success(rows.length === 1 ? 'Exported 1 instructor' : `Exported ${rows.length.toLocaleString('en-IN')} instructors`);
        }}
      />

      {showImport && (
        <InstructorImportDialog
          colleges={colleges}
          onClose={() => setShowImport(false)}
          onImported={(added) => {
            invalidateCache(INSTRUCTORS_PATH);
            void fetchData();
            toast.success(added === 1 ? 'Imported 1 instructor' : `Imported ${added} instructors`);
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        destructive
        title="Remove instructor"
        message={`Remove ${confirmTarget?.name ?? 'this instructor'} from active records?`}
        detail="Their past attendance and evaluation history is kept."
        confirmLabel="Remove"
        onCancel={() => setConfirmTarget(null)}
        onConfirm={() => confirmTarget && handleDelete(confirmTarget._id)}
      />
    </div>
  );
}
