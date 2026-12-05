import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Crosshair,
  List,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { MEMORY_CATEGORIES, type Memory, type MemoryCategory } from '../../shared/types';
import { deleteMemory } from '../lib/api';
import { useLiveAnnouncer } from '../components/LiveAnnouncer';

export interface MapPageProps {
  memories: Memory[];
  onMemoryDeletedLocal: (id: string) => void;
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

function createMarkerIcon(category: MemoryCategory): L.DivIcon {
  return L.divIcon({
    className: '',
    html: `<div class="echomap-marker-pin ${category}" role="img" aria-label="${CATEGORY_LABELS[category]} memory pin">${CATEGORY_CODES[category]}</div>`,
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });
}

export function MapPage({ memories, onMemoryDeletedLocal }: MapPageProps) {
  const { announce } = useLiveAnnouncer();

  const mapHostRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const closeDrawerBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastTriggerRef = useRef<HTMLElement | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<'all' | MemoryCategory>('all');
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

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

  const openMemoryDrawer = useCallback((memory: Memory, triggerEl?: HTMLElement | null) => {
    if (triggerEl) {
      lastTriggerRef.current = triggerEl;
    }
    setSelectedMemoryId(memory.id);
    mapRef.current?.setView([memory.lat, memory.lng], 17, { animate: true });
    announce(`Opened details for ${memory.title}`);
  }, [announce]);

  const closeMemoryDrawer = useCallback(() => {
    setSelectedMemoryId(null);
    const trigger = lastTriggerRef.current;
    lastTriggerRef.current = null;
    if (trigger) {
      window.requestAnimationFrame(() => trigger.focus());
    }
  }, []);

  // Initialize Leaflet + OpenStreetMap
  useEffect(() => {
    if (!mapHostRef.current || mapRef.current) return;

    const initialCenter: [number, number] =
      memories.length > 0 ? [memories[0].lat, memories[0].lng] : [30.2689, 78.0061];

    const map = L.map(mapHostRef.current, {
      center: initialCenter,
      zoom: 16,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const layerGroup = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = layerGroup;

    return () => {
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  // Sync markers whenever filteredMemories changes
  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    for (const memory of filteredMemories) {
      const marker = L.marker([memory.lat, memory.lng], {
        icon: createMarkerIcon(memory.category),
        title: memory.title,
        alt: `${memory.title} (${CATEGORY_LABELS[memory.category]})`,
        keyboard: true,
      });

      marker.on('click', () => {
        openMemoryDrawer(memory);
      });

      marker.addTo(layer);
    }
  }, [filteredMemories, openMemoryDrawer]);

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

  // Reflow Leaflet size when sidebar toggles
  useEffect(() => {
    const timer = window.setTimeout(() => {
      mapRef.current?.invalidateSize();
    }, 50);
    return () => window.clearTimeout(timer);
  }, [sidebarOpen]);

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

  return (
    <main id="main-content" className="map-layout" aria-label="Desktop Map Mode">
      <aside
        id="timeline-panel"
        aria-label="Pinned memories timeline"
        className={`timeline-sidebar${sidebarOpen ? '' : ' collapsed'}`}
      >
        <div className="sidebar-header">
          <div className="sidebar-title-row">
            <h1>
              Spatial Memories <span className="sidebar-count">({filteredMemories.length})</span>
            </h1>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setSidebarOpen(false)}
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
                    <span className={`category-badge ${memory.category}`}>
                      {CATEGORY_LABELS[memory.category]}
                    </span>
                    <time className="mono-num" dateTime={memory.createdAt}>
                      {new Date(memory.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </div>
                  {memory.thumbnailDataUrl && (
                    <div className="memory-card-thumb-frame">
                      <img
                        src={memory.thumbnailDataUrl}
                        alt={`Snapshot for ${memory.title}`}
                        className="memory-card-thumb"
                      />
                    </div>
                  )}
                  <p className="memory-card-title">{memory.title}</p>
                  <p className="memory-card-desc">{memory.description}</p>
                </button>
              </li>
            ))
          )}
        </ul>
      </aside>

      <section className="map-stage" aria-label="Interactive OpenStreetMap">
        {!sidebarOpen && (
          <button
            type="button"
            className="sidebar-toggle-fab"
            onClick={() => setSidebarOpen(true)}
            aria-expanded={sidebarOpen}
            aria-controls="timeline-panel"
          >
            <List size={18} aria-hidden="true" />
            <span>Timeline ({filteredMemories.length})</span>
          </button>
        )}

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
                <span className={`category-badge ${selectedMemory.category}`}>
                  {CATEGORY_LABELS[selectedMemory.category]}
                </span>
                <h2 id="drawer-title" style={{ marginTop: 8 }}>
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

            <div className="drawer-section">
              <div className="drawer-label">Visual Description</div>
              <div>{selectedMemory.description}</div>
            </div>

            {selectedMemory.spokenTranscript && (
              <div className="drawer-section">
                <div className="drawer-label">Spoken Transcript</div>
                <div>“{selectedMemory.spokenTranscript}”</div>
              </div>
            )}

            <div className="drawer-section">
              <div className="drawer-label">Coordinates &amp; Time</div>
              <div className="mono-num">
                {selectedMemory.lat.toFixed(5)}, {selectedMemory.lng.toFixed(5)}
                {selectedMemory.accuracyMeters !== null
                  ? ` (±${selectedMemory.accuracyMeters}m)`
                  : ''}
              </div>
              <div className="mono-num" style={{ color: 'var(--text-secondary)', marginTop: 4, fontSize: '0.85rem' }}>
                {new Date(selectedMemory.createdAt).toLocaleString()}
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
      </section>
    </main>
  );
}
