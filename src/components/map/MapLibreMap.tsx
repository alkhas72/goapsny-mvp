import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import { locationHelp, type LocationHelp } from '../../utils/locationHelp';
import type { AccessibilityStatus } from '../../shared/index';
import type { Place } from '../../types';
import { getBrowserLocation } from '../../utils/location';
import { RAMP_COLOR, statusColor, statusLabel } from '../../utils/status';
import { telegram } from '../../utils/telegram';
import type { PinMarkupInput } from './pinMarkup';
import type { MapViewProps } from './types';
import { MapViewControls } from './MapViewControls';
import {
  BASEMAP_MODES,
  BASEMAP_PALETTES,
  defaultLightPreset,
  LIGHT_PRESETS,
  type BasemapMode,
  type BasemapPalette,
  type LightPreset,
} from './goapsnyBasemap';
import {
  ABKHAZIA_BOUNDS,
  DEFAULT_MAP_ZOOM,
  DRAFT_ZOOM,
  getVectorStyle,
  MAP_ATTRIBUTION,
  SELECTED_ZOOM,
  SUKHUM_CENTER,
} from './vectorStyle';

// maplibre-gl 6 is ESM-only; Vite cannot resolve the worker unless we set it.
maplibregl.setWorkerUrl(maplibreWorkerUrl);

// Register PMTiles protocol for offline-first vector tile archives.
import * as pmtiles from 'pmtiles';
import { attachPoiImages } from './poiImages';

let pmtilesProtocolRegistered = false;
function ensurePmtilesProtocol(): void {
  if (pmtilesProtocolRegistered) return;
  try {
    const protocol = new pmtiles.Protocol();
    maplibregl.addProtocol('pmtiles', protocol.tile);
    pmtilesProtocolRegistered = true;
  } catch (err) {
    console.warn('Could not register pmtiles protocol', err);
  }
}
ensurePmtilesProtocol();

// The viewer's map look is a per-device convenience; storage may be absent.
const LOOK_KEY = 'goapsny.mapLook';

interface MapLook {
  palette: BasemapPalette;
  preset: LightPreset | null;
  threeD: boolean;
  mode: BasemapMode;
}

function readLook(): MapLook {
  const fallback: MapLook = { palette: 'gray', preset: null, threeD: false, mode: 'map' };
  try {
    const raw = window.localStorage.getItem(LOOK_KEY);
    if (!raw) return fallback;
    const v = JSON.parse(raw) as Partial<MapLook>;
    return {
      palette: BASEMAP_PALETTES.includes(v.palette as BasemapPalette) ? (v.palette as BasemapPalette) : 'gray',
      preset: LIGHT_PRESETS.includes(v.preset as LightPreset) ? (v.preset as LightPreset) : null,
      threeD: v.threeD === true,
      mode: BASEMAP_MODES.includes(v.mode as BasemapMode) ? (v.mode as BasemapMode) : 'map',
    };
  } catch {
    return fallback;
  }
}

function writeLook(look: MapLook): void {
  try {
    window.localStorage.setItem(LOOK_KEY, JSON.stringify(look));
  } catch {
    // Private mode or blocked storage: the choice just is not remembered.
  }
}

const PITCH_3D = 60;

interface MarkerHandle {
  marker: maplibregl.Marker;
  release: () => void;
}

function pinStatusMeta(status: string): { color: string; label: string } {
  if (status === 'green' || status === 'yellow' || status === 'red' || status === 'gray') {
    return {
      color: statusColor(status as AccessibilityStatus),
      label: statusLabel(status as AccessibilityStatus),
    };
  }
  return { color: '#A0A8B0', label: status };
}

function createMarkerRoot({
  placeName,
  status,
  rampType,
  isSelected,
  placeId,
}: PinMarkupInput): HTMLDivElement {
  const { color: statusColorValue, label: statusText } = pinStatusMeta(status);
  const hasPortableRamp = rampType === 'portable_available' || rampType === 'portable_on_request';
  const isCoralCenter = hasPortableRamp && (status === 'green' || status === 'yellow');

  const root = document.createElement('div');
  root.className = 'goapsny-maplibre-marker';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = `map-pin-button${isSelected ? ' is-selected' : ''}`;
  button.dataset.placeId = placeId;
  button.setAttribute('aria-label', `${placeName}, ${statusText}`);

  const wrapper = document.createElement('span');
  wrapper.className = `map-pin-wrapper${isSelected ? ' is-selected' : ''}`;
  wrapper.setAttribute('aria-hidden', 'true');

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '28');
  svg.setAttribute('height', '36');
  svg.setAttribute('viewBox', '0 0 28 36');
  svg.setAttribute('fill', 'none');

  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M14 36C14 36 27 24 27 14C27 6.8 21.2 1 14 1C6.8 1 1 6.8 1 14C1 24 14 36 14 36Z');
  path.setAttribute('fill', statusColorValue);
  path.setAttribute('stroke', '#FFFFFF');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linejoin', 'round');

  const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  circle.setAttribute('cx', '14');
  circle.setAttribute('cy', '14');
  circle.setAttribute('r', '8.5');
  circle.setAttribute('fill', isCoralCenter ? RAMP_COLOR : '#FFFFFF');
  if (isCoralCenter) {
    circle.setAttribute('stroke', '#FFFFFF');
    circle.setAttribute('stroke-width', '2.5');
  }

  svg.append(path, circle);
  wrapper.append(svg);
  button.append(wrapper);
  root.append(button);
  return root;
}

function wireMarkerButton(
  root: HTMLDivElement,
  placeId: string,
  onSelectPlace: MapViewProps['onSelectPlace'],
  onMarkerButton: MapViewProps['onMarkerButton'],
): () => void {
  const button = root.querySelector('button.map-pin-button') as HTMLButtonElement | null;
  if (!button) return () => undefined;

  onMarkerButton?.(placeId, button);

  const activate = (event: Event) => {
    event.stopPropagation();
    onSelectPlace?.(placeId);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      activate(event);
    }
  };

  button.addEventListener('click', activate);
  button.addEventListener('keydown', onKeyDown);

  return () => {
    button.removeEventListener('click', activate);
    button.removeEventListener('keydown', onKeyDown);
    onMarkerButton?.(placeId, null);
  };
}

/**
 * MapLibre adapter. Drop-in behind the same props/events as `LeafletMap`.
 *
 * Boundary guarantees:
 *  - initial public load fits Abkhazia bounds and NEVER requests geolocation
 *    (no automatic permission prompt);
 *  - location tracking is opt-in via an explicit user control, and a precise
 *    fix overrides the default bounds via `flyTo`;
 *  - theme toggles restyle the map in place (`setStyle`) without recreating it.
 *
 * This module is intentionally NOT wired into the application shell until the
 * Leaflet parity gate is green.
 */
export function MapLibreMap({
  places,
  selectedPlaceId,
  theme,
  onSelectPlace,
  onClearSelection,
  dragMode,
  useBrowserGeolocation = false,
  onMarkerButton,
  onCenterApi,
  initialCenter,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<MarkerHandle[]>([]);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const draggableMarkerRef = useRef<maplibregl.Marker | null>(null);

  const [locating, setLocating] = useState(false);
  // Почему не вышло определить место: без строки кнопка молча ничего не делает.
  const [locateHelp, setLocateHelp] = useState<LocationHelp | null>(null);
  const [userLocationActive, setUserLocationActive] = useState(false);
  const [look, setLook] = useState<MapLook>(readLook);
  // Мини-карта точки места всегда плоская: в маленьком окне пин ставить
  // точнее сверху (Алхас, 1.12).
  const threeD = dragMode ? false : look.threeD;
  const styleOptions = {
    palette: look.palette,
    preset: look.preset ?? undefined,
    threeD,
    mode: look.mode,
  };
  const updateLook = (patch: Partial<MapLook>) => {
    setLook((prev) => {
      const next = { ...prev, ...patch };
      writeLook(next);
      return next;
    });
  };

  // 1. Initialize map + Abkhazia default bounds. No geolocation here.
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: getVectorStyle(theme, styleOptions),
      pitch: threeD ? PITCH_3D : 0,
      maxPitch: dragMode ? 0 : 70,
      center: [SUKHUM_CENTER.lng, SUKHUM_CENTER.lat],
      zoom: DEFAULT_MAP_ZOOM,
      attributionControl: false,
    });

    attachPoiImages(map);
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.addControl(
      new maplibregl.AttributionControl({ compact: true, customAttribution: MAP_ATTRIBUTION }),
      'bottom-left',
    );
    // MapLibre раскрывает подпись при загрузке и сворачивает после первого
    // движения карты. Держим её свёрнутой сразу: кнопка «i» остаётся, текст
    // открывается по нажатию.
    map
      .getContainer()
      .querySelector('.maplibregl-ctrl-attrib.maplibregl-compact-show')
      ?.classList.remove('maplibregl-compact-show');

    if (onClearSelection) {
      map.on('click', onClearSelection);
    }

    mapRef.current = map;
    onCenterApi?.(() => {
      const c = mapRef.current?.getCenter();
      return c ? { lat: c.lat, lng: c.lng } : null;
    });
    // Dev-only handle for visual checks from the browser console.
    if (import.meta.env.DEV) (window as unknown as { __goapsnyMap?: maplibregl.Map }).__goapsnyMap = map;

    // Fit the default Abkhazia frame once the style is ready. Precise live
    // geolocation is never requested here — see the locate control below.
    map.once('load', () => {
      // A draft pin opens close to the entrance, not on the whole country.
      if (dragMode) {
        map.jumpTo({ center: [dragMode.lng, dragMode.lat], zoom: DRAFT_ZOOM });
        return;
      }
      if (initialCenter) {
        map.jumpTo({ center: [initialCenter.lng, initialCenter.lat], zoom: DRAFT_ZOOM });
        return;
      }
      map.fitBounds(ABKHAZIA_BOUNDS as maplibregl.LngLatBoundsLike, { animate: false });
    });

    const resizeObserver = new ResizeObserver(() => {
      requestAnimationFrame(() => {
        map.resize();
      });
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      if (onClearSelection) {
        map.off('click', onClearSelection);
      }
      markersRef.current.forEach(({ marker, release }) => {
        release();
        marker.remove();
      });
      markersRef.current = [];
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      draggableMarkerRef.current?.remove();
      draggableMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theme/onClear applied via dedicated effects; never recreate the map on prop change
  }, []);

  // 2. Dynamic theme and map look — restyle in place, do not recreate the map.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.setStyle(getVectorStyle(theme, styleOptions));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- styleOptions is derived from look
  }, [theme, look.palette, look.preset, threeD, look.mode]);

  // 3D view tilts the camera; 2D returns it flat. The initial pitch is set
  // at construction, so only react to the user's toggle.
  const pitchReadyRef = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!pitchReadyRef.current) {
      pitchReadyRef.current = true;
      return;
    }
    map.easeTo({ pitch: threeD ? PITCH_3D : 0, duration: 600 });
  }, [threeD]);

  // 3. Render POI markers (skipped while a draft pin is being placed).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || dragMode) return;

    markersRef.current.forEach(({ marker, release }) => {
      release();
      marker.remove();
    });
    markersRef.current = [];

    places.forEach((place) => {
      const isSelected = place.id === selectedPlaceId;
      const root = createMarkerRoot({
        placeName: place.name,
        status: place.status,
        rampType: place.rampType || 'none',
        isSelected,
        placeId: place.id,
      });
      const marker = new maplibregl.Marker({ element: root, anchor: 'bottom' })
        .setLngLat([place.lng, place.lat])
        .addTo(map);
      const release = wireMarkerButton(root, place.id, onSelectPlace, onMarkerButton);
      markersRef.current.push({ marker, release });
    });
  }, [places, selectedPlaceId, onSelectPlace, dragMode, onMarkerButton]);

  // 4. Re-center on selection (skipped while placing a draft pin).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || dragMode) return;

    const selectedPlace = places.find((place) => place.id === selectedPlaceId);
    if (selectedPlace) {
      map.flyTo({
        center: [selectedPlace.lng, selectedPlace.lat],
        zoom: SELECTED_ZOOM,
        essential: true,
      });
    }
  }, [selectedPlaceId, places, dragMode]);

  // 5. Draft pin during place creation.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (dragMode) {
      // Hide POI markers to avoid overlap confusion while placing a draft.
      markersRef.current.forEach(({ marker, release }) => {
        release();
        marker.remove();
      });
      markersRef.current = [];

      map.jumpTo({ center: [dragMode.lng, dragMode.lat], zoom: DRAFT_ZOOM });

      if (draggableMarkerRef.current) {
        draggableMarkerRef.current.setLngLat([dragMode.lng, dragMode.lat]);
      } else {
        const root = createMarkerRoot({
          placeName: 'Новое место',
          status: 'yellow',
          rampType: 'none',
          isSelected: true,
          placeId: 'draft',
        });
        const marker = new maplibregl.Marker({
          element: root,
          anchor: 'bottom',
          draggable: true,
        })
          .setLngLat([dragMode.lng, dragMode.lat])
          .addTo(map);
        marker.on('dragend', () => {
          const lngLat = marker.getLngLat();
          dragMode.onChange(lngLat.lat, lngLat.lng);
        });
        draggableMarkerRef.current = marker;
      }
      return;
    }

    if (draggableMarkerRef.current) {
      draggableMarkerRef.current.remove();
      draggableMarkerRef.current = null;
    }
  }, [dragMode]);

  // 6. Explicit location control — opt-in only.
  const handleLocate = async (event: React.MouseEvent) => {
    event.stopPropagation();
    const map = mapRef.current;
    if (!map) return;

    // Deactivate path: remove the user marker and stop tracking. No re-fetch.
    if (userLocationActive && userMarkerRef.current) {
      userMarkerRef.current.remove();
      userMarkerRef.current = null;
      setUserLocationActive(false);
      return;
    }

    setLocating(true);
    setLocateHelp(null);
    try {
      const pos = useBrowserGeolocation
        ? await getBrowserLocation()
        : await telegram.getUserLocation();

      // На мини-карте места кнопка переносит пин туда, где человек стоит.
      if (dragMode) {
        map.flyTo({ center: [pos.lng, pos.lat], zoom: Math.max(map.getZoom(), DRAFT_ZOOM), essential: true });
        draggableMarkerRef.current?.setLngLat([pos.lng, pos.lat]);
        dragMode.onChange(pos.lat, pos.lng);
        return;
      }
      // A precise live fix overrides the default Abkhazia bounds.
      map.flyTo({ center: [pos.lng, pos.lat], zoom: SELECTED_ZOOM, essential: true });

      userMarkerRef.current?.remove();
      // Внешний контейнер остаётся без position: relative, чтобы не перебивать
      // .maplibregl-marker { position: absolute; top: 0; left: 0 } (на iPhone
      // без обёртки точка «Где я» уползала в поток документа).
      const wrapper = document.createElement('div');
      wrapper.className = 'goapsny-user-marker';
      const pulse = document.createElement('div');
      pulse.className = 'user-marker-pulse';
      wrapper.appendChild(pulse);
      userMarkerRef.current = new maplibregl.Marker({ element: wrapper, anchor: 'center' })
        .setLngLat([pos.lng, pos.lat])
        .addTo(map);
      setUserLocationActive(true);
    } catch (error) {
      console.warn('Could not retrieve geolocation on manual trigger', error);
      setLocateHelp(
        locationHelp(error, {
          userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
          inTelegram: !useBrowserGeolocation && telegram.isTelegram(),
        }),
      );
    } finally {
      setLocating(false);
    }
  };

  return (
    <div className="map-wrapper map-wrapper--maplibre" ref={containerRef}>
      {!dragMode && (
        <MapViewControls
          palette={look.palette}
          preset={look.preset ?? defaultLightPreset(theme)}
          threeD={look.threeD}
          mode={look.mode}
          onMode={(mode) => updateLook({ mode })}
          onPalette={(palette) => updateLook({ palette })}
          onPreset={(preset) => updateLook({ preset })}
          onThreeD={(threeD) => updateLook({ threeD })}
        />
      )}
      {(
        <button
          type="button"
          className={`gps-locate-btn ${locating ? 'locating' : ''} ${userLocationActive ? 'is-active' : ''}`}
          onClick={handleLocate}
          style={{ pointerEvents: 'auto' }}
          data-touch-target="44"
          title={userLocationActive ? 'Скрыть моё местоположение' : 'Показать моё местоположение'}
          aria-label={userLocationActive ? 'Скрыть моё местоположение' : 'Показать моё местоположение'}
          aria-pressed={userLocationActive}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.5">
            <circle cx="12" cy="12" r="10" />
            <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
          </svg>
        </button>
      )}
      {locateHelp && (
        <div className="gps-locate-note" role="status">
          <button type="button" className="gps-locate-note-close" aria-label="Закрыть" onClick={() => setLocateHelp(null)}>
            ×
          </button>
          <b>{locateHelp.title}</b>
          <ol>
            {locateHelp.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

// Re-export shared surface so the shell can swap Leaflet→MapLibre by import.
export type { MapViewProps } from './types';
export type { Place };
