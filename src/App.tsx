import { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { Memory } from '../shared/types';
import { LiveAnnouncerProvider, useLiveAnnouncer } from './components/LiveAnnouncer';
import { TopNav } from './components/TopNav';
import { connectMemorySocket, fetchMemories } from './lib/api';
import { CapturePage } from './pages/CapturePage';
import { MapPage } from './pages/MapPage';

function EchoMapShell() {
  const { announce } = useLiveAnnouncer();
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [memories, setMemories] = useState<Memory[]>([]);
  const [wsConnected, setWsConnected] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#161c1a' : '#f7f9fa');
    }
  }, [theme]);

  const refreshMemories = useCallback(() => {
    void fetchMemories()
      .then((list) => setMemories(list))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    refreshMemories();

    const disconnect = connectMemorySocket({
      onStatusChange: (connected) => {
        setWsConnected(connected);
        if (connected) {
          refreshMemories();
        }
      },
      onMemoryCreated: (memory) => {
        setMemories((prev) => {
          if (prev.some((m) => m.id === memory.id)) return prev;
          return [memory, ...prev];
        });
        announce(`New memory pinned: ${memory.title}`);
      },
      onMemoryDeleted: (id) => {
        setMemories((prev) => prev.filter((m) => m.id !== id));
      },
    });

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshMemories();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [announce, refreshMemories]);

  const handleMemoryDeletedLocal = useCallback((id: string) => {
    setMemories((prev) => prev.filter((m) => m.id !== id));
  }, []);

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <TopNav
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        wsConnected={wsConnected}
      />

      <div className="main-workspace">
        <Routes>
          <Route path="/capture" element={<CapturePage />} />
          <Route
            path="/map"
            element={
              <MapPage
                memories={memories}
                onMemoryDeletedLocal={handleMemoryDeletedLocal}
              />
            }
          />
          <Route path="/" element={<Navigate to="/map" replace />} />
          <Route path="*" element={<Navigate to="/map" replace />} />
        </Routes>
      </div>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <LiveAnnouncerProvider>
        <EchoMapShell />
      </LiveAnnouncerProvider>
    </BrowserRouter>
  );
}

export default App;
