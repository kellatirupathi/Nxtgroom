import { useEffect, useState } from 'react';
import { Sparkles, TriangleAlert } from 'lucide-react';
import { apiFetch, apiJson } from '../api';
import { useToast } from './useToast';
import type { AiModelId, AiSettings } from '../types';

const AI_PATH = '/api/v2/settings/ai';

/**
 * Settings -> Config -> AI model: the model that grades every check-in and check-out photo. A model whose API key is
 * not on the server cannot be chosen. Gemini 2.5 Flash-Lite is the default.
 *
 * Picking a model only marks it; Save sends it to the server and Cancel goes back to the saved model.
 */
export default function AiModelSettings() {
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // The model picked but not saved yet; null while the saved model is shown.
  const [draft, setDraft] = useState<AiModelId | null>(null);
  const toast = useToast();

  useEffect(() => {
    let disposed = false;
    apiFetch<AiSettings>(AI_PATH)
      .then((data) => {
        if (!disposed && data) setSettings(data);
      })
      .catch(() => {
        if (!disposed) toast.error('Could not load the AI model setting');
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => { disposed = true; };
  }, [toast]);

  const choose = (model: AiModelId) => setDraft(model === settings?.model ? null : model);
  const cancel = () => setDraft(null);

  const save = async () => {
    if (!settings || !draft || draft === settings.model) return;
    const model = draft;
    setSaving(true);
    try {
      const saved = await apiJson<AiSettings>(AI_PATH, { method: 'PUT', body: { model } });
      setSettings(saved);
      setDraft(null);
      const label = saved.models.find((option) => option.id === saved.model)?.label ?? model;
      toast.success(`${label} now grades the photos`, {
        detail: 'New check-ins, check-outs and Re-analyse use it from now on. Reports already made are not changed.',
      });
    } catch (error) {
      toast.error('Could not change the AI model', {
        detail: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSaving(false);
    }
  };

  const picked = draft ?? settings?.model;
  const unsaved = Boolean(settings && draft && draft !== settings.model);
  const pickedLabel = settings?.models.find((option) => option.id === picked)?.label;
  const chosen = settings?.models.find((option) => option.id === settings.model);
  const inUse = settings?.models.find((option) => option.id === settings.active_model);

  return (
    <section aria-labelledby="ai-model-settings" className="mb-6">
      <h3 id="ai-model-settings" className="flex items-center gap-2 text-sm font-bold text-slate-800 mb-3">
        <Sparkles size={16} className="text-indigo-600" aria-hidden="true" />
        AI model
      </h3>
      <div className="bg-white border border-slate-200 rounded-md p-4">
        <p className="text-sm text-slate-500">
          The model that grades every check-in and check-out photo against the grooming standards. A model can be
          chosen once its API key is added to the server.
        </p>
        {loading && <p className="mt-3 text-sm text-slate-500">Loading&hellip;</p>}
        {!loading && !settings && (
          <p className="mt-3 text-sm text-slate-500">The AI models could not be read. Refresh the page.</p>
        )}
        {settings && (
          <div role="radiogroup" aria-label="AI model" className="mt-3 flex flex-col gap-2">
            {settings.models.map((option) => {
              const selected = option.id === picked;
              return (
                <label
                  key={option.id}
                  className={`flex items-start gap-3 rounded-md border p-3 ${
                    selected ? 'border-indigo-300 bg-indigo-50/60' : 'border-slate-200'
                  } ${option.configured && !saving ? 'cursor-pointer' : 'cursor-not-allowed opacity-70'}`}
                >
                  <input
                    type="radio"
                    name="ai_model"
                    value={option.id}
                    checked={selected}
                    disabled={saving || !option.configured}
                    onChange={() => choose(option.id)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-indigo-600"
                  />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800">
                      {option.label}
                      <span className="text-xs font-normal text-slate-500">{option.company}</span>
                      {option.id === settings.active_model && (
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-xs font-semibold text-emerald-700">In use</span>
                      )}
                    </span>
                    {!option.configured && (
                      <span className="mt-0.5 block text-xs text-slate-500">
                        Add {option.secret} to the server&rsquo;s .env and restart the API to choose this model.
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>
        )}
        {settings && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <p className="text-sm text-slate-500" aria-live="polite">
              {unsaved ? `Not saved yet: press Save to grade photos with ${pickedLabel}.` : 'Pick a model, then press Save.'}
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={cancel} disabled={!unsaved || saving} className="btn-secondary">
                Cancel
              </button>
              <button type="button" onClick={() => void save()} disabled={!unsaved || saving} className="btn-primary">
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        )}
        {settings && chosen && inUse && chosen.id !== inUse.id && (
          <p className="mt-3 flex items-start gap-2 text-sm text-amber-700">
            <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            {chosen.label} is chosen, but {chosen.secret} is no longer on the server, so {inUse.label} is grading
            the photos until the key is added back.
          </p>
        )}
      </div>
    </section>
  );
}
