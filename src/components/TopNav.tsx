import { Camera, Columns2, Map as MapIcon, Moon, Settings, Sun } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';

export interface TopNavProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  wsConnected: boolean;
  isGeminiLive: boolean;
  settingsOpen: boolean;
  hasApiKey: boolean;
  onToggleSettings: () => void;
}

const VIEWS = [
  { to: '/', label: 'Split', Icon: Columns2 },
  { to: '/capture', label: 'Capture', Icon: Camera },
  { to: '/map', label: 'Map', Icon: MapIcon },
] as const;

export function TopNav({
  theme,
  onToggleTheme,
  wsConnected,
  isGeminiLive,
  settingsOpen,
  hasApiKey,
  onToggleSettings,
}: TopNavProps) {
  const { pathname } = useLocation();
  const activeIndex = Math.max(
    0,
    VIEWS.findIndex((v) => v.to === pathname)
  );

  return (
    <header className="top-nav">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 32 32" width="28" height="28">
            <rect width="32" height="32" rx="8" fill="currentColor" />
            <path
              d="M16 7.5c-3.6 0-6.5 2.8-6.5 6.4 0 4.6 5.3 9.6 6 10.2.3.3.7.3 1 0 .7-.6 6-5.6 6-10.2 0-3.6-2.9-6.4-6.5-6.4Z"
              fill="var(--bg-app)"
            />
            <circle cx="16" cy="14" r="2.4" fill="var(--accent)" />
          </svg>
        </span>
        <span className="brand-name">EchoMap</span>
      </div>

      <nav className="view-switch" aria-label="Workspace view">
        <span
          className="view-switch-indicator"
          aria-hidden="true"
          style={{ transform: `translateX(${activeIndex * 100}%)` }}
        />
        {VIEWS.map(({ to, label, Icon }) => (
          <NavLink
            key={to}
            end
            to={to}
            className={({ isActive }) => `view-switch-link${isActive ? ' active' : ''}`}
          >
            <Icon size={16} aria-hidden="true" />
            <span className="view-switch-label">{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="nav-actions">
        <div className="status-group" aria-label="Connection status">
          {isGeminiLive && (
            <span className="status-item status-item--live" title="Gemini Live session is running">
              <span className="status-dot status-dot--live" aria-hidden="true" />
              <span className="status-text">Live</span>
            </span>
          )}
          <span
            className="status-item"
            title={wsConnected ? 'Map sync connected' : 'Map sync reconnecting'}
          >
            <span
              className={`status-dot${wsConnected ? ' status-dot--ok' : ' status-dot--warn'}`}
              aria-hidden="true"
            />
            <span className="status-text">{wsConnected ? 'Synced' : 'Reconnecting'}</span>
          </span>
        </div>

        <button
          type="button"
          className="icon-btn"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
        >
          {theme === 'dark' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
        </button>

        <button
          type="button"
          className={`icon-btn settings-btn${settingsOpen ? ' is-open' : ''}`}
          onClick={onToggleSettings}
          aria-expanded={settingsOpen}
          aria-controls="echomap-settings-drawer"
          aria-label={hasApiKey ? 'Open settings' : 'Open settings (Gemini API key needed)'}
          title="Settings"
        >
          <Settings size={18} aria-hidden="true" />
          {!hasApiKey && <span className="settings-badge" aria-hidden="true" />}
        </button>
      </div>
    </header>
  );
}
