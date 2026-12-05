import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, X } from 'lucide-react';
import { SIMULATED_PRESETS } from '../lib/media';

export interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  apiKey: string;
  onApiKeyChange: (nextKey: string) => void;
  onClearApiKey: () => void;
  saveThumbnails: boolean;
  onSaveThumbnailsChange: (next: boolean) => void;
  simulateMode: boolean;
  onSimulateModeChange: (next: boolean) => void;
  simPresetId: string;
  onSimPresetIdChange: (nextId: string) => void;
  focusApiKeyOnOpen: boolean;
}

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

export function SettingsDrawer({
  open,
  onClose,
  apiKey,
  onApiKeyChange,
  onClearApiKey,
  saveThumbnails,
  onSaveThumbnailsChange,
  simulateMode,
  onSimulateModeChange,
  simPresetId,
  onSimPresetIdChange,
  focusApiKeyOnOpen,
}: SettingsDrawerProps) {
  const [showApiKey, setShowApiKey] = useState(false);
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const apiKeyInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const returnFocusTo = document.activeElement as HTMLElement | null;

    window.requestAnimationFrame(() => {
      if (focusApiKeyOnOpen) {
        apiKeyInputRef.current?.focus();
      } else {
        closeBtnRef.current?.focus();
      }
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      // Keep keyboard focus inside the modal sheet
      if (event.key === 'Tab' && drawerRef.current) {
        const items = Array.from(drawerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (returnFocusTo && returnFocusTo.isConnected) {
        window.requestAnimationFrame(() => returnFocusTo.focus());
      }
    };
  }, [open, focusApiKeyOnOpen, onClose]);

  if (!open) {
    return null;
  }

  const hasKey = apiKey.trim().length > 0;

  return (
    <div className="settings-backdrop" onClick={onClose}>
      <aside
        ref={drawerRef}
        id="echomap-settings-drawer"
        className="settings-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-header">
          <h2 id="settings-title" className="sheet-title">
            Settings
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close settings"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="sheet-body">
          <section className="sheet-section" aria-labelledby="settings-gemini">
            <div className="sheet-section-head">
              <h3 id="settings-gemini" className="sheet-section-title">
                Gemini
              </h3>
              <span className={`key-state${hasKey ? ' is-ready' : ''}`}>
                <span className="status-dot" aria-hidden="true" />
                {hasKey ? 'Key saved' : 'Key needed'}
              </span>
            </div>

            <div className="field">
              <label htmlFor="gemini-api-key-input" className="field-label">
                API key
              </label>
              <div className="key-input-wrap">
                <input
                  ref={apiKeyInputRef}
                  id="gemini-api-key-input"
                  name="geminiApiKey"
                  type={showApiKey ? 'text' : 'password'}
                  className="text-input text-input--mono"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Paste your key"
                  aria-describedby="gemini-api-key-hint"
                  value={apiKey}
                  onChange={(e) => onApiKeyChange(e.target.value)}
                />
                <button
                  type="button"
                  className="key-input-toggle"
                  aria-pressed={showApiKey}
                  aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                  title={showApiKey ? 'Hide' : 'Show'}
                  onClick={() => setShowApiKey((prev) => !prev)}
                >
                  {showApiKey ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>
              <p id="gemini-api-key-hint" className="field-hint">
                Kept in this browser only and never sent to the EchoMap server. It turns on Start
                live and the written captions for Quick pin.
              </p>
              {hasKey && (
                <button
                  type="button"
                  className="link-btn link-btn--danger"
                  onClick={() => {
                    onClearApiKey();
                    apiKeyInputRef.current?.focus();
                  }}
                >
                  Remove saved key
                </button>
              )}
            </div>
          </section>

          <section className="sheet-section" aria-labelledby="settings-capture">
            <div className="sheet-section-head">
              <h3 id="settings-capture" className="sheet-section-title">
                Capture
              </h3>
            </div>

            <label className="switch-row" htmlFor="save-thumbnails-checkbox">
              <span className="switch-text">
                <span className="switch-title">Save snapshots</span>
                <span className="switch-hint">Attach a small camera still to each pin.</span>
              </span>
              <input
                id="save-thumbnails-checkbox"
                name="saveThumbnails"
                type="checkbox"
                role="switch"
                className="switch"
                checked={saveThumbnails}
                onChange={(e) => onSaveThumbnailsChange(e.target.checked)}
              />
            </label>

            <label className="switch-row" htmlFor="simulate-mode-checkbox">
              <span className="switch-text">
                <span className="switch-title">Simulate GPS and camera</span>
                <span className="switch-hint">
                  Try the full capture-to-map flow on a laptop, no phone or HTTPS needed.
                </span>
              </span>
              <input
                id="simulate-mode-checkbox"
                name="simulateMode"
                type="checkbox"
                role="switch"
                className="switch"
                checked={simulateMode}
                onChange={(e) => onSimulateModeChange(e.target.checked)}
              />
            </label>

            {simulateMode && (
              <div className="field">
                <label htmlFor="sim-location-select" className="field-label">
                  Simulated place
                </label>
                <select
                  id="sim-location-select"
                  name="simPresetId"
                  className="text-input select-input"
                  value={simPresetId}
                  onChange={(e) => onSimPresetIdChange(e.target.value)}
                >
                  {SIMULATED_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
