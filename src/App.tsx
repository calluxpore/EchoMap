import { useCallback, useEffect, useState } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import type { Memory } from '../shared/types';
import { CapturePanel } from './components/CapturePanel';
import { LiveAnnouncerProvider, useLiveAnnouncer } from './components/LiveAnnouncer';
import { MapPanel, type WorkspaceViewMode } from './components/MapPanel';
import { SettingsDrawer } from './components/SettingsDrawer';
import { TopNav } from './components/TopNav';
import { connectMemorySocket, fetchMemories } from './lib/api';
import { SIMULATED_PRESETS, type GpsFix } from './lib/media';

const API_KEY_STORAGE_KEY = 'echomap_gemini_api_key';

function readStoredApiKey(): string {
  try {
    return window.localStorage.getItem(API_KEY_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function getViewMode(pathname: string): WorkspaceViewMode {
  if (pathname === '/capture') return 'capture';
  if (pathname === '/map') return 'map';
  return 'split';
}

function EchoMapShell() {
  const { announce } = useLiveAnnouncer();
  const location = useLocation();
  const navigate = useNavigate();

  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [memories, setMemories] = useState<Memory[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [liveGps, setLiveGps] = useState<GpsFix | null>(null);
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(null);
  const [isGeminiLive, setIsGeminiLive] = useState(false);

  const [apiKey, setApiKey] = useState<string>(() => readStoredApiKey());
  const [saveThumbnails, setSaveThumbnails] = useState<boolean>(true);
  const [simulateMode, setSimulateMode] = useState<boolean>(false);
  const [simPresetId, setSimPresetId] = useState<string>(SIMULATED_PRESETS[0].id);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [focusApiKeyOnOpen, setFocusApiKeyOnOpen] = useState<boolean>(false);

  const viewMode = getViewMode(location.pathname);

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

  const addMemoryUnique = useCallback((memory: Memory) => {
    setMemories((prev) => {
      if (prev.some((m) => m.id === memory.id)) return prev;
      return [memory, ...prev];
    });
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
        addMemoryUnique(memory);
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
  }, [addMemoryUnique, announce, refreshMemories]);

  const handleApiKeyChange = useCallback((nextKey: string) => {
    setApiKey(nextKey);
    try {
      if (nextKey.trim()) {
        window.localStorage.setItem(API_KEY_STORAGE_KEY, nextKey);
      } else {
        window.localStorage.removeItem(API_KEY_STORAGE_KEY);
      }
    } catch {
      // Ignore storage failures
    }
  }, []);

  const handleClearApiKey = useCallback(() => {
    setApiKey('');
    try {
      window.localStorage.removeItem(API_KEY_STORAGE_KEY);
    } catch {
      // Ignore storage failures
    }
    announce('Cleared Gemini API key.');
  }, [announce]);

  const handleOpenSettings = useCallback((focusApiKey = false) => {
    setFocusApiKeyOnOpen(focusApiKey);
    setSettingsOpen(true);
  }, []);

  const handleMemoryDeletedLocal = useCallback((id: string) => {
    setMemories((prev) => prev.filter((m) => m.id !== id));
  }, []);

  const handleInspectMemoryOnMap = useCallback(
    (memory: Memory) => {
      addMemoryUnique(memory);
      setSelectedMemoryId(memory.id);
      if (viewMode === 'capture') {
        navigate('/');
      }
    },
    [addMemoryUnique, navigate, viewMode]
  );

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <TopNav
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        wsConnected={wsConnected}
        isGeminiLive={isGeminiLive}
        settingsOpen={settingsOpen}
        hasApiKey={apiKey.trim().length > 0}
        onToggleSettings={() => {
          setFocusApiKeyOnOpen(false);
          setSettingsOpen((prev) => !prev);
        }}
      />

      {/* Keep CapturePanel & MapPanel persistently mounted across /, /capture, /map */}
      <main
        id="main-content"
        className={`unified-workspace workspace--${viewMode}`}
        aria-label="EchoMap Unified Capture and Map Workspace"
      >
        <CapturePanel
          apiKey={apiKey}
          saveThumbnails={saveThumbnails}
          simulateMode={simulateMode}
          simPresetId={simPresetId}
          onOpenSettings={handleOpenSettings}
          onGpsChange={setLiveGps}
          onMemoryCreatedLocal={addMemoryUnique}
          onInspectMemoryOnMap={handleInspectMemoryOnMap}
          onLiveStatusChange={setIsGeminiLive}
        />

        <MapPanel
          memories={memories}
          selectedMemoryId={selectedMemoryId}
          onSelectMemoryId={setSelectedMemoryId}
          onMemoryDeletedLocal={handleMemoryDeletedLocal}
          liveGps={liveGps}
          viewMode={viewMode}
        />
      </main>

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        apiKey={apiKey}
        onApiKeyChange={handleApiKeyChange}
        onClearApiKey={handleClearApiKey}
        saveThumbnails={saveThumbnails}
        onSaveThumbnailsChange={setSaveThumbnails}
        simulateMode={simulateMode}
        onSimulateModeChange={setSimulateMode}
        simPresetId={simPresetId}
        onSimPresetIdChange={setSimPresetId}
        focusApiKeyOnOpen={focusApiKeyOnOpen}
      />

      {/* Keep router aware of valid paths while redirecting unknown routes to / */}
      <Routes>
        <Route path="/" element={null} />
        <Route path="/capture" element={null} />
        <Route path="/map" element={null} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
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
