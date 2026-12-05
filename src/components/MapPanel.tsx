import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Crosshair,
  List,
  LocateFixed,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { MEMORY_CATEGORIES, type Memory, type MemoryCategory } from '../../shared/types';
import { deleteMemory } from '../lib/api';
import type { GpsFix } from '../lib/media';
import { useLiveAnnouncer } from './LiveAnnouncer';

export type WorkspaceViewMode = 'split' | 'capture' | 'map';

export interface MapPanelProps {
  memories: Memory[];
  selectedMemoryId: string | null;
  onSelectMemoryId: (id: string | null) => void;
  onMemoryDeletedLocal: (id: string) => void;
  liveGps: GpsFix | null;
  viewMode: WorkspaceViewMode;
}

const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  accessibility: 'Accessibility',
  landmark: 'Landmark',
  object: 'Object',
  personal: 'Personal',
};

const CATEGORY_CODES: Record<MemoryCategory, string> = {
  accessibility: 'A',
  landmark: 'L',
  object: 'O',
  personal: 'P',
};

function createMarkerIcon(category: MemoryCategory, selected = false): L.DivIcon {
  return L.divIcon({
    className: '',
    html: `<div class="echomap-marker-pin ${category}${selected ? ' is-selected' : ''}" role="img" aria-label="${CATEGORY_LABELS[category]} memory pin">${CATEGORY_CODES[category]}</div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });
}

function createLiveGpsIcon(): L.DivIcon {
  return L.divIcon({
    className: '',
    html: '<div class="echomap-live-gps-dot" role="img" aria-label="Your current live location"></div>',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

function getInitialSidebarState(viewMode: WorkspaceViewMode): boolean {
  if (typeof window === 'undefined') return true;
  if (viewMode === 'map') return window.innerWidth >= 768;
  return window.innerWidth >= 1380;
}

export function MapPanel({
  memories,
  selectedMemoryId,
  onSelectMemoryId,
  onMemoryDeletedLocal,
  liveGps,
  viewMode,
}: MapPanelProps) {
  const { announce } = useLiveAnnouncer();

  const mapHostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const liveGpsLayerRef = useRef<L.LayerGroup | null>(null);
  const closeDrawerBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastTriggerRef = useRef<HTMLElement | null>(null);
  const prevTopMemoryIdRef = useRef<string | null>(memories[0]?.id ?? null);
  const userToggledSidebarRef = useRef(false);

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => getInitialSidebarState(viewMode));
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<'all' | MemoryCategory>('all');
  const [deleting, setDeleting] = useState(false);

  // Smart sidebar auto-adjustment when switching view modes unless user explicitly toggled it
  useEffect(() => {
    if (userToggledSidebarRef.current) return;
    setSidebarOpen(getInitialSidebarState(viewMode));
  }, [viewMode]);

  const filteredMemories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return memories.filter((mem) => {
      if (activeCategory !== 'all' && mem.category !== activeCategory) {
        return false;
      }
      if (!q) return true;
      return (
        mem.title.toLowerCase().includes(q) ||
        mem.description.toLowerCase().includes(q) ||
        mem.spokenTranscript.toLowerCase().includes(q)
      );
    });
  }, [memories, activeCategory, searchQuery]);

  const selectedMemory = useMemo(
    () => memories.find((m) => m.id === selectedMemoryId) ?? null,
    [memories, selectedMemoryId]
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<'all' | MemoryCategory, number> = {
      all: memories.length,
      accessibility: 0,
      landmark: 0,
      object: 0,
      personal: 0,
    };
    for (const m of memories) {
      counts[m.category] += 1;
    }
    return counts;
  }, [memories]);

  const openMemoryDrawer = useCallback(
    (memory: Memory, triggerEl?: HTMLElement | null) => {
      if (triggerEl) {
        lastTriggerRef.current = triggerEl;
      }
      onSelectMemoryId(memory.id);
      mapRef.current?.setView([memory.lat, memory.lng], 17, { animate: true });
      announce(`Opened details for ${memory.title}`);
    },
    [announce, onSelectMemoryId]
  );

  const closeMemoryDrawer = useCallback(() => {
    onSelectMemoryId(null);
    const trigger = lastTriggerRef.current;
    lastTriggerRef.current = null;
    if (trigger) {
      window.requestAnimationFrame(() => trigger.focus());
    }
  }, [onSelectMemoryId]);

  // Initialize Leaflet + OpenStreetMap
  useEffect(() => {
    if (!mapHostRef.current || mapRef.current) return;

    const initialCenter: [number, number] = liveGps
      ? [liveGps.lat, liveGps.lng]
      : memories.length > 0
        ? [memories[0].lat, memories[0].lng]
        : [30.2689, 78.0061];

    const map = L.map(mapHostRef.current, {
      center: initialCenter,
      zoom: 16,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const markersLayer = L.layerGroup().addTo(map);
    const liveLayer = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = markersLayer;
    liveGpsLayerRef.current = liveLayer;

    const ro = new ResizeObserver(() => {
      map.invalidateSize();
    });
    ro.observe(mapHostRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
      liveGpsLayerRef.current = null;
    };
  }, []);

  // Sync memory pins whenever filteredMemories or selectedMemoryId changes
  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    for (const memory of filteredMemories) {
      const marker = L.marker([memory.lat, memory.lng], {
        icon: createMarkerIcon(memory.category, memory.id === selectedMemoryId),
        title: memory.title,
        alt: `${memory.title} (${CATEGORY_LABELS[memory.category]})`,
        keyboard: true,
      });

      marker.on('click', () => {
        openMemoryDrawer(memory);
      });

      marker.addTo(layer);
    }
  }, [filteredMemories, selectedMemoryId, openMemoryDrawer]);

  // Sync live GPS dot + accuracy circle
  useEffect(() => {
    const layer = liveGpsLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!liveGps) return;

    if (liveGps.accuracyMeters !== null && liveGps.accuracyMeters > 0) {
      L.circle([liveGps.lat, liveGps.lng], {
        radius: liveGps.accuracyMeters,
        color: '#9fc7b8',
        weight: 1.5,
        fillColor: '#9fc7b8',
        fillOpacity: 0.14,
      }).addTo(layer);
    }

    L.marker([liveGps.lat, liveGps.lng], {
      icon: createLiveGpsIcon(),
      title: liveGps.simulated ? 'Simulated Current Location' : 'Current Live GPS Location',
      interactive: false,
    }).addTo(layer);
  }, [liveGps]);

  // Pan smoothly to newly arrived memory or externally selected memory
  useEffect(() => {
    if (selectedMemory) {
      mapRef.current?.setView([selectedMemory.lat, selectedMemory.lng], 17, { animate: true });
    }
  }, [selectedMemory]);

  useEffect(() => {
    const top = memories[0];
    if (top && prevTopMemoryIdRef.current && top.id !== prevTopMemoryIdRef.current) {
      mapRef.current?.setView([top.lat, top.lng], 17, { animate: true });
    }
    prevTopMemoryIdRef.current = top?.id ?? null;
  }, [memories]);

  // Focus management and Escape key for the accessible detail drawer
  useEffect(() => {
    if (!selectedMemory) return;
    window.requestAnimationFrame(() => {
      closeDrawerBtnRef.current?.focus();
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMemoryDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedMemory, closeMemoryDrawer]);

  // Reflow Leaflet size when sidebar or viewMode changes
  useEffect(() => {
    const timer = window.setTimeout(() => {
      mapRef.current?.invalidateSize();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [sidebarOpen, viewMode]);

  const handleDelete = async (memory: Memory) => {
    setDeleting(true);
    try {
      await deleteMemory(memory.id);
      onMemoryDeletedLocal(memory.id);
      announce(`Deleted memory ${memory.title}`);
      closeMemoryDrawer();
    } catch (err) {
      announce(err instanceof Error ? err.message : 'Failed to delete memory');
    } finally {
      setDeleting(false);
    }
  };

  const handleLocateMe = () => {
    if (!liveGps) return;
    mapRef.current?.setView([liveGps.lat, liveGps.lng], 17, { animate: true });
    announce('Centered map on your current location.');
  };

  return (
    <section className="map-pane" aria-label="Interactive OpenStreetMap and Timeline">
      <aside
        id="timeline-panel"
        aria-label="Pinned memories timeline"
        className={`timeline-sidebar${sidebarOpen ? '' : ' collapsed'}`}
      >
        <div className="sidebar-header">
          <div className="sidebar-title-row">
            <h2>
              Spatial memories <span className="sidebar-count">({filteredMemories.length})</span>
            </h2>
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                userToggledSidebarRef.current = true;
                setSidebarOpen(false);
              }}
              aria-label="Collapse timeline sidebar"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <div className="search-wrap">
            <Search size={16} aria-hidden="true" className="search-icon" />
            <input
              id="memory-search-input"
              name="memorySearch"
              type="search"
              className="search-input"
              placeholder="Search pins or transcripts…"
              aria-label="Search memories"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="filter-row" role="group" aria-label="Filter by memory category">
            <button
              type="button"
              className="filter-chip"
              aria-pressed={activeCategory === 'all'}
              onClick={() => setActiveCategory('all')}
            >
              All ({categoryCounts.all})
            </button>
            {MEMORY_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                className="filter-chip"
                aria-pressed={activeCategory === cat}
                onClick={() => setActiveCategory(cat)}
              >
                {CATEGORY_LABELS[cat]} ({categoryCounts[cat]})
              </button>
            ))}
          </div>
        </div>

        <ul className="memory-list">
          {filteredMemories.length === 0 ? (
            <li style={{ padding: 16, color: 'var(--text-secondary)' }}>
              No memories match your current filter.
            </li>
          ) : (
            filteredMemories.map((memory) => (
              <li key={memory.id}>
                <button
                  type="button"
                  className={`memory-card-btn${selectedMemoryId === memory.id ? ' selected' : ''}`}
                  onClick={(e) => openMemoryDrawer(memory, e.currentTarget)}
                >
                  <div className="memory-card-meta">
                    <span className="category-chip">
                      <span className={`cat-dot ${memory.category}`} aria-hidden="true" />
                      <span>{CATEGORY_LABELS[memory.category]}</span>
                    </span>
                    <time className="mono-num" dateTime={memory.createdAt}>
                      {new Date(memory.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </div>
                  <div className="memory-card-body">
                    {memory.thumbnailDataUrl && (
                      <div className="memory-card-thumb-frame">
                        <img
                          src={memory.thumbnailDataUrl}
                          alt={`Snapshot for ${memory.title}`}
                          className="memory-card-thumb"
                        />
                      </div>
                    )}
                    <div className="memory-card-text">
                      <p className="memory-card-title">{memory.title}</p>
                      <p className="memory-card-desc">{memory.description}</p>
                    </div>
                  </div>
                </button>
              </li>
            ))
          )}
        </ul>
      </aside>

      <div className="map-stage">
        <div className="map-floating-controls">
          {!sidebarOpen && (
            <button
              type="button"
              className="map-fab-btn"
              onClick={() => {
                userToggledSidebarRef.current = true;
                setSidebarOpen(true);
              }}
              aria-expanded={sidebarOpen}
              aria-controls="timeline-panel"
            >
              <List size={17} aria-hidden="true" />
              <span>Memories ({filteredMemories.length})</span>
            </button>
          )}

          {liveGps && (
            <button
              type="button"
              className="map-fab-btn"
              onClick={handleLocateMe}
              aria-label="Center map on current GPS location"
            >
              <LocateFixed size={17} aria-hidden="true" />
              <span>Locate Me</span>
            </button>
          )}
        </div>

        <div ref={mapHostRef} className="leaflet-container-host" />

        {selectedMemory && (
          <aside
            className="detail-drawer"
            role="dialog"
            aria-modal="false"
            aria-labelledby="drawer-title"
          >
            <div className="drawer-header">
              <div>
                <span className="category-chip">
                  <span className={`cat-dot ${selectedMemory.category}`} aria-hidden="true" />
                  <span>{CATEGORY_LABELS[selectedMemory.category]}</span>
                </span>
                <h2 id="drawer-title">
                  {selectedMemory.title}
                </h2>
              </div>

              <button
                ref={closeDrawerBtnRef}
                type="button"
                className="icon-btn"
                onClick={closeMemoryDrawer}
                aria-label="Close memory details"
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            {selectedMemory.thumbnailDataUrl && (
              <div className="drawer-thumb-frame">
                <img
                  src={selectedMemory.thumbnailDataUrl}
                  alt={`Captured snapshot for ${selectedMemory.title}`}
                  className="drawer-thumb-img"
                />
              </div>
            )}

            <div className="drawer-rows">
              <div className="drawer-row">
                <div className="drawer-label">Visual description</div>
                <div className="drawer-value">{selectedMemory.description}</div>
              </div>

              {selectedMemory.spokenTranscript && (
                <div className="drawer-row">
                  <div className="drawer-label">Spoken transcript</div>
                  <div className="drawer-value drawer-quote">“{selectedMemory.spokenTranscript}”</div>
                </div>
              )}

              <div className="drawer-row">
                <div className="drawer-label">Coordinates &amp; time</div>
                <div className="drawer-value mono-num">
                  {selectedMemory.lat.toFixed(5)}, {selectedMemory.lng.toFixed(5)}
                  {selectedMemory.accuracyMeters !== null
                    ? ` (±${selectedMemory.accuracyMeters}m)`
                    : ''}
                </div>
                <div className="drawer-meta mono-num">
                  {new Date(selectedMemory.createdAt).toLocaleString()}
                </div>
              </div>
            </div>

            <div className="drawer-actions">
              <button
                type="button"
                className="btn-secondary"
                style={{ flex: 1 }}
                onClick={() => {
                  mapRef.current?.setView([selectedMemory.lat, selectedMemory.lng], 18, {
                    animate: true,
                  });
                }}
              >
                <Crosshair size={18} aria-hidden="true" />
                <span>Center</span>
              </button>
              <button
                type="button"
                className="btn-danger"
                disabled={deleting}
                onClick={() => void handleDelete(selectedMemory)}
              >
                <Trash2 size={18} aria-hidden="true" />
                <span>{deleting ? 'Deleting…' : 'Delete'}</span>
              </button>
            </div>
          </aside>
        )}
      </div>
    </section>
  );
}
