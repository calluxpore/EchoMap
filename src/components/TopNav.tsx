import { Camera, Columns2, Contrast, MapPin, Radio, Settings } from 'lucide-react';
import { NavLink } from 'react-router-dom';

export interface TopNavProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  wsConnected: boolean;
  isGeminiLive: boolean;
  settingsOpen: boolean;
  hasApiKey: boolean;
  onToggleSettings: () => void;
}

export function TopNav({
  theme,
  onToggleTheme,
  wsConnected,
  isGeminiLive,
  settingsOpen,
  hasApiKey,
  onToggleSettings,
}: TopNavProps) {
  return (
    <header className="top-nav">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <MapPin size={18} />
        </span>
        <span>EchoMap</span>
        <span className="brand-sub">Spatial Memory</span>
      </div>

      <nav className="nav-links" aria-label="Workspace view">
        <NavLink
          end
          to="/"
          className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
        >
          <Columns2 size={17} aria-hidden="true" />
          <span>Split</span>
        </NavLink>
        <NavLink
          to="/capture"
          className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
        >
          <Camera size={17} aria-hidden="true" />
          <span>Capture</span>
        </NavLink>
        <NavLink
          to="/map"
          className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
        >
          <MapPin size={17} aria-hidden="true" />
          <span>Map</span>
        </NavLink>
      </nav>

      <div className="nav-actions">
        {isGeminiLive && (
          <div className="sync-pill gemini-live-pill" title="Gemini 4 Live session is active">
            <span className="sync-dot online" aria-hidden="true" />
            <span>Gemini Live</span>
          </div>
        )}

        <div
          className="sync-pill"
          title={wsConnected ? 'Real-time sync connected' : 'Reconnecting sync'}
        >
          <span
            className={`sync-dot${wsConnected ? ' online' : ''}`}
            aria-hidden="true"
          />
          <Radio size={14} aria-hidden="true" />
          <span className="sync-pill-text">
            {wsConnected ? 'Live Sync' : 'Reconnecting'}
          </span>
        </div>

        <button
          type="button"
          className="theme-toggle"
          onClick={onToggleTheme}
          aria-pressed={theme === 'light'}
          aria-label={
            theme === 'dark'
              ? 'Switch to high-contrast light mode'
              : 'Switch to high-contrast dark mode'
          }
        >
          <Contrast size={17} aria-hidden="true" />
          <span className="nav-btn-label">{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>

        <button
          type="button"
          className={`nav-settings-btn${settingsOpen ? ' active' : ''}`}
          onClick={onToggleSettings}
          aria-expanded={settingsOpen}
          aria-controls="echomap-settings-drawer"
          aria-label="Open EchoMap settings"
        >
          <Settings size={17} aria-hidden="true" />
          <span className="nav-btn-label">Settings</span>
          <span
            className={`settings-key-dot${hasApiKey ? ' ready' : ''}`}
            title={hasApiKey ? 'Gemini API key saved' : 'Gemini API key needed'}
            aria-hidden="true"
          />
        </button>
      </div>
    </header>
  );
}
