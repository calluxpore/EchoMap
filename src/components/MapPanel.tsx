import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import L from 'leaflet';
import {
  Accessibility,
  ArrowLeft,
  Crosshair,
  Heart,
  Landmark,
  List,
  LocateFixed,
  Package,
  Search,
  Trash2,
  X,
  type LucideProps,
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

const CATEGORY_ICONS: Record<MemoryCategory, ComponentType<LucideProps>> = {
  accessibility: Accessibility,
  landmark: Landmark,
  object: Package,
  personal: Heart,
};

// Same Lucide glyphs as the list, as plain SVG strings for Leaflet's HTML markers
const glyph = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const MARKER_GLYPHS: Record<MemoryCategory, string> = {
  accessibility: glyph(
    '<circle cx="16" cy="4" r="1"/><path d="m18 19 1-7-6 1"/><path d="m5 8 3-3 5.5 3-2.36 3.5"/><path d="M4.24 14.5a5 5 0 0 0 6.88 6"/><path d="M13.76 17.5a5 5 0 0 0-6.88-6"/>'
  ),
  landmark: glyph(
    '<line x1="3" x2="21" y1="22" y2="22"/><line x1="6" x2="6" y1="18" y2="11"/><line x1="10" x2="10" y1="18" y2="11"/><line x1="14" x2="14" y1="18" y2="11"/><line x1="18" x2="18" y1="18" y2="11"/><polygon points="12 2 20 7 4 7"/>'
  ),
  object: glyph(
    '<path d="M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z"/><path d="M12 22V12"/><path d="m3.3 7 7.703 4.734a2 2 0 0 0 1.994 0L20.7 7"/><path d="m7.5 4.27 9 5.15"/>'
  ),
  personal: glyph(
    '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>'
  ),
};

function CategoryChip({ category }: { category: MemoryCategory }) {
  const Icon = CATEGORY_ICONS[category];
  return (
    <span className={`category-chip cat--${category}`}>
      <Icon size={13} aria-hidden="true" />
      <span>{CATEGORY_LABELS[category]}</span>
    </span>
  );
}

function createMarkerIcon(category: MemoryCategory, selected = false): L.DivIcon {
  return L.divIcon({
    className: 'echomap-marker',
    html: `<div class="echomap-marker-pin cat--${category}${selected ? ' is-selected' : ''}" role="img" aria-label="${CATEGORY_LABELS[category]} memory pin"><span class="echomap-marker-glyph">${MARKER_GLYPHS[category]}</span></div>`,
    iconSize: [34, 42],
    iconAnchor: [17, 40],
  });
}

function createLiveGpsIcon(): L.DivIcon {
  return L.divIcon({
    className: 'echomap-marker',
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
  const [deleteArmed, setDeleteArmed] = useState(false);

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
    const closingId = selectedMemoryId;
    onSelectMemoryId(null);
    const trigger = lastTriggerRef.current;
    lastTriggerRef.current = null;
    window.requestAnimationFrame(() => {
      if (trigger && trigger.isConnected) {
        trigger.focus();
        return;
      }
      if (closingId) {
        document
          .querySelector<HTMLElement>(`[data-memory-id="${CSS.escape(closingId)}"]`)
          ?.focus();
      }
    });
  }, [onSelectMemoryId, selectedMemoryId]);

  useEffect(() => {
    setDeleteArmed(false);
  }, [selectedMemoryId]);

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
      zoomControl: false,
    });
    L.control.zoom({ position: 'bottomright' }).addTo(map);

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
        color: '#4a9fe0',
        weight: 1.5,
        fillColor: '#4a9fe0',
        fillOpacity: 0.12,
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
    if (!deleteArmed) {
      setDeleteArmed(true);
      announce(`Press Delete again to remove ${memory.title}.`);
      return;
    }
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

  const panelVisible = sidebarOpen || selectedMemory !== null;

  const collapsePanel = () => {
    userToggledSidebarRef.current = true;
    if (selectedMemory) onSelectMemoryId(null);
    setSidebarOpen(false);
  };

  return (
    <section className="map-pane pane" aria-labelledby="map-pane-title">
      <h2 id="map-pane-title" className="sr-only">
        Map
      </h2>

      <div className="map-stage">
        <div ref={mapHostRef} className="leaflet-container-host" />

        {!panelVisible && (
          <div className="map-overlay map-overlay--top-left">
            <button
              type="button"
              className="map-fab"
              onClick={() => {
                userToggledSidebarRef.current = true;
                setSidebarOpen(true);
              }}
              aria-expanded={false}
              aria-controls="memory-panel"
            >
              <List size={17} aria-hidden="true" />
              <span>Memories</span>
              <span className="map-fab-count mono-num">{filteredMemories.length}</span>
            </button>
          </div>
        )}

        {liveGps && (
          <div className="map-overlay map-overlay--bottom-right">
            <button
              type="button"
              className="map-fab map-fab--icon"
              onClick={handleLocateMe}
              aria-label="Center map on my location"
              title="My location"
            >
              <LocateFixed size={18} aria-hidden="true" />
            </button>
          </div>
        )}

        <aside
          id="memory-panel"
          className={`memory-panel${panelVisible ? '' : ' is-hidden'}${selectedMemory ? ' is-detail' : ''}`}
          aria-label={selectedMemory ? 'Memory details' : 'Memories'}
          hidden={!panelVisible}
        >
          {/* List view stays mounted so its scroll position survives opening a memory */}
          <div className="memory-list-view" hidden={selectedMemory !== null}>
            <div className="panel-header">
              <div className="panel-title-row">
                <h3 className="panel-title">
                  Memories <span className="panel-count mono-num">{filteredMemories.length}</span>
                </h3>
                <button
                  type="button"
                  className="icon-btn icon-btn--sm"
                  onClick={collapsePanel}
                  aria-label="Hide memories list"
                  title="Hide list"
                >
                  <X size={17} aria-hidden="true" />
                </button>
              </div>

              <div className="search-field">
                <Search size={16} aria-hidden="true" className="search-icon" />
                <input
                  id="memory-search-input"
                  name="memorySearch"
                  type="search"
                  className="search-input"
                  placeholder="Search titles and transcripts"
                  aria-label="Search memories"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              <div className="filter-row" role="group" aria-label="Filter by category">
                <button
                  type="button"
                  className="filter-chip"
                  aria-pressed={activeCategory === 'all'}
                  onClick={() => setActiveCategory('all')}
                >
                  All <span className="mono-num">{categoryCounts.all}</span>
                </button>
                {MEMORY_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className="filter-chip"
                    aria-pressed={activeCategory === cat}
                    onClick={() => setActiveCategory(cat)}
                  >
                    {CATEGORY_LABELS[cat]} <span className="mono-num">{categoryCounts[cat]}</span>
                  </button>
                ))}
              </div>
            </div>

            <ul className="memory-list">
              {filteredMemories.length === 0 ? (
                <li className="memory-empty">
                  {memories.length === 0
                    ? 'Nothing pinned yet. Start live or press Quick pin to save your first place.'
                    : 'No memories match this search or filter.'}
                </li>
              ) : (
                filteredMemories.map((memory) => (
                  <li key={memory.id}>
                    <button
                      type="button"
                      data-memory-id={memory.id}
                      className={`memory-card${selectedMemoryId === memory.id ? ' is-selected' : ''}`}
                      onClick={(e) => openMemoryDrawer(memory, e.currentTarget)}
                    >
                      <span className="memory-card-thumb-frame" aria-hidden="true">
                        {memory.thumbnailDataUrl ? (
                          <img src={memory.thumbnailDataUrl} alt="" className="memory-card-thumb" />
                        ) : (
                          <span className={`memory-card-glyph cat--${memory.category}`}>
                            {(() => {
                              const Icon = CATEGORY_ICONS[memory.category];
                              return <Icon size={20} aria-hidden="true" />;
                            })()}
                          </span>
                        )}
                      </span>
                      <span className="memory-card-text">
                        <span className="memory-card-title">{memory.title}</span>
                        <span className="memory-card-desc">{memory.description}</span>
                        <span className="memory-card-meta">
                          <CategoryChip category={memory.category} />
                          <time className="mono-num" dateTime={memory.createdAt}>
                            {new Date(memory.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </time>
                        </span>
                      </span>
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>

          {selectedMemory && (
            <div
              className="memory-detail"
              role="region"
              aria-labelledby="memory-detail-title"
            >
              <div className="panel-header panel-header--detail">
                <button
                  ref={closeDrawerBtnRef}
                  type="button"
                  className="back-btn"
                  onClick={closeMemoryDrawer}
                >
                  <ArrowLeft size={17} aria-hidden="true" />
                  <span>All memories</span>
                </button>
                <button
                  type="button"
                  className="icon-btn icon-btn--sm"
                  onClick={collapsePanel}
                  aria-label="Close panel"
                  title="Close"
                >
                  <X size={17} aria-hidden="true" />
                </button>
              </div>

              <div className="memory-detail-body">
                {selectedMemory.thumbnailDataUrl && (
                  <div className="detail-photo">
                    <img
                      src={selectedMemory.thumbnailDataUrl}
                      alt={`Snapshot of ${selectedMemory.title}`}
                    />
                  </div>
                )}

                <div className="detail-heading">
                  <CategoryChip category={selectedMemory.category} />
                  <h3 id="memory-detail-title" className="detail-title">
                    {selectedMemory.title}
                  </h3>
                  <p className="detail-desc">{selectedMemory.description}</p>
                </div>

                <dl className="detail-rows">
                  {selectedMemory.spokenTranscript && (
                    <div className="detail-row">
                      <dt>You said</dt>
                      <dd className="detail-quote">“{selectedMemory.spokenTranscript}”</dd>
                    </div>
                  )}
                  <div className="detail-row">
                    <dt>Position</dt>
                    <dd className="mono-num">
                      {selectedMemory.lat.toFixed(5)}, {selectedMemory.lng.toFixed(5)}
                      {selectedMemory.accuracyMeters !== null
                        ? ` ±${selectedMemory.accuracyMeters}\u00a0m`
                        : ''}
                    </dd>
                  </div>
                  <div className="detail-row">
                    <dt>Saved</dt>
                    <dd className="mono-num">
                      {new Date(selectedMemory.createdAt).toLocaleString([], {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="detail-actions">
                <button
                  type="button"
                  className="btn btn--secondary btn--grow"
                  onClick={() => {
                    mapRef.current?.setView([selectedMemory.lat, selectedMemory.lng], 18, {
                      animate: true,
                    });
                  }}
                >
                  <Crosshair size={17} aria-hidden="true" />
                  <span>Center on map</span>
                </button>
                <button
                  type="button"
                  className={`btn btn--secondary btn--destructive${deleteArmed ? ' is-armed' : ''}`}
                  disabled={deleting}
                  onClick={() => void handleDelete(selectedMemory)}
                >
                  <Trash2 size={17} aria-hidden="true" />
                  <span>{deleting ? 'Deleting…' : deleteArmed ? 'Confirm delete' : 'Delete'}</span>
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
