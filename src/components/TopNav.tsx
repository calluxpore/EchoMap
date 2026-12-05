import { Camera, Contrast, MapPin, Radio } from 'lucide-react';
import { NavLink } from 'react-router-dom';

export interface TopNavProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  wsConnected: boolean;
}

export function TopNav({ theme, onToggleTheme, wsConnected }: TopNavProps) {
  return (
    <header className="top-nav">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <MapPin size={18} />
        </span>
        <span>EchoMap</span>
        <span className="brand-sub">Spatial Memory</span>
      </div>

      <nav className="nav-links" aria-label="Primary">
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
          <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>
      </div>
    </header>
  );
}
