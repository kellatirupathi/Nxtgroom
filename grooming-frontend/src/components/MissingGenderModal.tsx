import { useEffect, useRef, useState } from 'react';
import { RefreshCw, UserRound, X } from 'lucide-react';
import { apiJson, invalidateCache } from '../api';
import type { Instructor } from '../types';
import { useToast } from './useToast';

interface MissingGenderModalProps {
  instructor: Instructor;
  onClose: () => void;
  onSaved: (instructorId: string, gender: string) => void;
}

export default function MissingGenderModal({
  instructor,
  onClose,
  onSaved,
}: MissingGenderModalProps) {
  const [gender, setGender] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const selectRef = useRef<HTMLSelectElement | null>(null);
  const toast = useToast();

  useEffect(() => {
    selectRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose, saving]);

  const save = async () => {
    if (!gender) {
      setError('Select Male or Female to continue.');
      selectRef.current?.focus();
      return;
    }
    setSaving(true);
    setError('');
    try {
      await apiJson(`/api/v2/instructors/${encodeURIComponent(instructor._id)}/gender`, {
        method: 'PATCH',
        body: { gender },
      });
      invalidateCache('/api/v2/instructors');
      onSaved(instructor._id, gender);
      toast.success('Gender updated', {
        detail: `${instructor.name} is now recorded as ${gender === 'MALE' ? 'Male' : 'Female'}.`,
      });
      onClose();
    } catch (saveError) {
      const detail = saveError instanceof Error ? saveError.message : String(saveError);
      setError(detail);
      toast.error('Could not update gender', { detail });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="sheet modal-overlay z-[115]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="missing-gender-title"
    >
      <div className="sheet-panel modal-panel max-w-lg">
        <div className="modal-header">
          <div className="min-w-0">
            <h2 id="missing-gender-title" className="modal-title">
              Add instructor gender
            </h2>
            <p className="modal-subtitle">
              Gender is required to apply the correct appearance standards.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close gender dialog"
            className="modal-close"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px] sm:items-end">
            <div className="min-w-0">
              <p className="field-label">
                Selected instructor
              </p>
              <div className="flex h-10 items-center gap-2.5 rounded-md bg-slate-50 px-3">
                <UserRound size={18} className="shrink-0 text-indigo-600" aria-hidden="true" />
                <span className="truncate text-sm font-semibold text-slate-800">{instructor.name}</span>
              </div>
            </div>
            <label className="block">
              <span className="field-label">
                Gender
              </span>
              <select
                ref={selectRef}
                value={gender}
                disabled={saving}
                onChange={(event) => {
                  setGender(event.target.value);
                  setError('');
                }}
                className="field-input"
              >
                <option value="">Select gender</option>
                <option value="MALE">Male</option>
                <option value="FEMALE">Female</option>
              </select>
            </label>
          </div>

          {error && <p role="alert" className="text-sm font-medium text-rose-600">{error}</p>}
        </div>

        <div className="modal-footer">
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="btn-primary"
          >
            {saving && <RefreshCw size={16} className="animate-spin" aria-hidden="true" />}
            {saving ? 'Saving…' : 'Save gender'}
          </button>
        </div>
      </div>
    </div>
  );
}
