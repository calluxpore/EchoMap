import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, KeyRound, ShieldCheck, Trash2, X } from 'lucide-react';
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
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const apiKeyInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;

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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, focusApiKeyOnOpen, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div className="settings-backdrop" onClick={onClose}>
      <aside
        id="echomap-settings-drawer"
        className="settings-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-drawer-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <div>
            <h2 id="settings-drawer-title" style={{ marginTop: 0 }}>
              EchoMap Settings
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close settings"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="api-key-field">
          <label htmlFor="gemini-api-key-input" className="api-key-label">
            <KeyRound size={16} aria-hidden="true" />
            <span>Gemini API Key</span>
          </label>
          <div className="api-key-row">
            <input
              ref={apiKeyInputRef}
              id="gemini-api-key-input"
              name="geminiApiKey"
              type={showApiKey ? 'text' : 'password'}
              className="api-key-input"
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste your Gemini API key…"
              value={apiKey}
              onChange={(e) => onApiKeyChange(e.target.value)}
            />
            <button
              type="button"
              className="capture-btn"
              aria-pressed={showApiKey}
              aria-label={showApiKey ? 'Hide Gemini API key' : 'Show Gemini API key'}
              onClick={() => setShowApiKey((prev) => !prev)}
            >
              {showApiKey ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              <span>{showApiKey ? 'Hide' : 'Show'}</span>
            </button>
            {apiKey && (
              <button
                type="button"
                className="capture-btn"
                aria-label="Clear Gemini API key"
                onClick={() => {
                  onClearApiKey();
                  apiKeyInputRef.current?.focus();
                }}
              >
                <Trash2 size={18} aria-hidden="true" />
                <span>Clear</span>
              </button>
            )}
          </div>
          <small className="toggle-subtext">
            Stored only in this browser for testing. Never written to the server.
          </small>
        </div>

        <label className="toggle-label" htmlFor="save-thumbnails-checkbox">
          <span>
            <ShieldCheck size={16} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 6 }} />
            Save Thumbnails
            <span className="toggle-subtext">
              On by default — saves a snapshot thumbnail with each pin
            </span>
          </span>
          <input
            id="save-thumbnails-checkbox"
            name="saveThumbnails"
            type="checkbox"
            checked={saveThumbnails}
            onChange={(e) => onSaveThumbnailsChange(e.target.checked)}
          />
        </label>

        <label className="toggle-label" htmlFor="simulate-mode-checkbox">
          <span>
            Simulate GPS &amp; Webcam
            <span className="toggle-subtext">
              Test full pipeline from a laptop without mobile HTTPS
            </span>
          </span>
          <input
            id="simulate-mode-checkbox"
            name="simulateMode"
            type="checkbox"
            checked={simulateMode}
            onChange={(e) => onSimulateModeChange(e.target.checked)}
          />
        </label>

        {simulateMode && (
          <label className="toggle-label" htmlFor="sim-location-select">
            <span>Simulated Location</span>
            <select
              id="sim-location-select"
              name="simPresetId"
              aria-label="Simulated Location Preset"
              className="sim-select"
              value={simPresetId}
              onChange={(e) => onSimPresetIdChange(e.target.value)}
            >
              {SIMULATED_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </aside>
    </div>
  );
}
