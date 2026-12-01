import type { AccessibilityStatus, RampType, ToiletAccessible, YesNoUnknown } from '../shared/index';
import { placeTypeByName } from '../shared/index';
import { getSupabaseClient, isSupabaseConfigured } from './supabase';

export const PLACE_COLUMNS =
  'id,name,category,lat,lng,status,steps_count,step_height_cm,ramp_type,door_width_cm,entrance_notes,address,toilet_exists,toilet_accessible,parking,comment,osm_tags,details,moderation_status,source,created_by,created_at,updated_at';

/** Explicit photo metadata fields for anon read (published parents only). */
export const PHOTO_COLUMNS = 'id,place_id,storage_path,kind,created_at';

/** Upper bound for anonymous published-place reads (full-map MVP). */
export const PUBLIC_PLACES_FETCH_LIMIT = 500;

export const WELCOME_STORAGE_KEY = 'goapsny_welcome_seen_v1';

export interface PlaceDetailsV1 {
  schema_version?: number;
  address?: string;
  elevator?: 'yes' | 'no' | 'unknown';
  verification?: {
    verified_at?: string;
    verified_by_role?: string;
  };
  external_links?: {
    yandex?: string;
    google?: string;
    apple?: string;
    osm?: string;
  };
}

export interface PlaceRow {
  id: string;
  name: string;
  category: string;
  lat: number;
  lng: number;
  status: AccessibilityStatus;
  steps_count: number | null;
  step_height_cm: number | null;
  ramp_type: RampType;
  door_width_cm: number | null;
  entrance_notes: string | null;
  /** Адрес строкой (колонка с 01.10; картограф пишет её с миграции 30.11). */
  address?: string | null;
  toilet_exists: YesNoUnknown;
  toilet_accessible: ToiletAccessible;
  parking: YesNoUnknown;
  comment: string | null;
  osm_tags: Record<string, string>;
  details: PlaceDetailsV1;
  moderation_status: 'published' | 'pending' | 'hidden';
  source: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublicPlace {
  id: string;
  name: string;
  category: string;
  lat: number;
  lng: number;
  status: AccessibilityStatus;
  stepsCount: number | null;
  stepHeightCm: number | null;
  rampType: RampType;
  doorWidthCm: number | null;
  entranceNotes: string | null;
  toiletExists: YesNoUnknown;
  toiletAccessible: ToiletAccessible;
  parking: YesNoUnknown;
  comment: string | null;
  osmTags: Record<string, string>;
  details: PlaceDetailsV1;
  moderationStatus: PlaceRow['moderation_status'];
  source: string;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  facadePhotoUrl?: string | null;
  facadePhotoError?: boolean;
  /** Фото 2–5 (вид extra), по порядку съёмки; читаются только в карточке места. */
  extraPhotoUrls?: string[];
  /** Тип OSM (slug из PLACE_TYPES), если картограф его указал. */
  placeType?: string | null;
}

export type StatusFilter = AccessibilityStatus | 'all';

export interface PlaceFilters {
  /** Группы (slug из CATEGORIES). */
  categories: string[];
  /** Типы внутри выбранной группы (slug из PLACE_TYPES); пусто — вся группа. */
  types?: string[];
  /** Только места, где есть доступный туалет. */
  accessibleToilet?: boolean;
  /** Только места с приставным пандусом (пурпурная точка легенды). */
  portableRamp?: boolean;
  status: StatusFilter;
  query: string;
}

/** Фильтр что-то отбирает: на кнопке с лупой горит точка. */
export function hasActiveFilters(filters: PlaceFilters): boolean {
  return (
    filters.query.trim() !== '' ||
    filters.categories.length > 0 ||
    (filters.types?.length ?? 0) > 0 ||
    filters.accessibleToilet === true ||
    filters.portableRamp === true ||
    filters.status !== 'all'
  );
}

export function hasSeenWelcome(): boolean {
  if (typeof localStorage === 'undefined') return false;
  return localStorage.getItem(WELCOME_STORAGE_KEY) === 'true';
}

export function markWelcomeSeen(): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(WELCOME_STORAGE_KEY, 'true');
}

export function mapPlaceRow(row: PlaceRow, facadePhotoUrl?: string | null): PublicPlace {
  const details = (row.details ?? { schema_version: 1 }) as PlaceDetailsV1;
  return {
    id: row.id,
    name: row.name?.trim() || 'Без названия',
    category: row.category,
    lat: row.lat,
    lng: row.lng,
    status: row.status,
    stepsCount: row.steps_count,
    stepHeightCm: row.step_height_cm,
    rampType: row.ramp_type,
    doorWidthCm: row.door_width_cm,
    entranceNotes: row.entrance_notes,
    toiletExists: row.toilet_exists,
    toiletAccessible: row.toilet_accessible,
    parking: row.parking,
    comment: row.comment,
    osmTags: row.osm_tags ?? {},
    details: {
      schema_version: details.schema_version ?? 1,
      // Колонка главнее: прежние карточки держали адрес в details.
      address: row.address?.trim() || details.address,
      elevator: details.elevator,
      verification: details.verification,
      external_links: details.external_links,
    },
    moderationStatus: row.moderation_status,
    source: row.source,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    facadePhotoUrl: facadePhotoUrl ?? null,
    placeType: placeTypeOfRow(row),
  };
}

/** Тип места: картограф пишет его названием в `details.mapper.subtype`. */
function placeTypeOfRow(row: PlaceRow): string | null {
  const mapper = (row.details as { mapper?: { subtype?: unknown } } | null)?.mapper;
  const name = typeof mapper?.subtype === 'string' ? mapper.subtype : null;
  return placeTypeByName(name)?.slug ?? null;
}

export function isPartialPlace(place: PublicPlace): boolean {
  const missingAddress = !place.details.address?.trim();
  const missingPhoto = !place.facadePhotoUrl;
  const missingAudit =
    place.status !== 'gray' &&
    !place.details.verification?.verified_at &&
    !place.entranceNotes &&
    place.stepsCount == null;
  return missingAddress || missingPhoto || missingAudit;
}

/** Minimal client snapshot of a just-submitted gray pin (real form data, not placeholders). */
export interface SubmittedPlaceSnapshot {
  placeId: string;
  name: string;
  category: string;
  lat: number;
  lng: number;
}

/** Build a map-visible place from the submission the user just confirmed. */
export function publicPlaceFromSubmission(snapshot: SubmittedPlaceSnapshot): PublicPlace {
  const now = new Date().toISOString();
  return mapPlaceRow({
    id: snapshot.placeId,
    name: snapshot.name.trim(),
    category: snapshot.category,
    lat: snapshot.lat,
    lng: snapshot.lng,
    status: 'gray',
    steps_count: null,
    step_height_cm: null,
    ramp_type: 'none',
    door_width_cm: null,
    entrance_notes: null,
    toilet_exists: 'unknown',
    toilet_accessible: 'unknown',
    parking: 'unknown',
    comment: null,
    osm_tags: {},
    details: { schema_version: 1 },
    moderation_status: 'published',
    source: 'public',
    created_by: null,
    created_at: now,
    updated_at: now,
  });
}

/** Insert or replace one place in the in-memory published list. */
export function upsertPublicPlace(places: PublicPlace[], place: PublicPlace): PublicPlace[] {
  return [place, ...places.filter((item) => item.id !== place.id)];
}

export function applyPlaceFilters(places: PublicPlace[], filters: PlaceFilters): PublicPlace[] {
  const query = filters.query.trim().toLowerCase();
  const types = filters.types ?? [];
  return places.filter((place) => {
    if (filters.status !== 'all' && place.status !== filters.status) return false;
    if (filters.categories.length > 0 && !filters.categories.includes(place.category)) return false;
    if (types.length > 0 && !(place.placeType && types.includes(place.placeType))) return false;
    if (filters.accessibleToilet && place.toiletAccessible !== 'yes') return false;
    // Пурпурная точка бывает только у зелёного и жёлтого места: с приставным
    // пандусом место уже доступно хотя бы частично (Алхас, 1.12).
    if (
      filters.portableRamp &&
      ((place.rampType !== 'portable_available' && place.rampType !== 'portable_on_request') ||
        (place.status !== 'green' && place.status !== 'yellow'))
    )
      return false;
    if (!query) return true;
    const haystack = [
      place.name,
      place.details.address ?? '',
      place.comment ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });
}

async function signFacadePhoto(storagePath: string): Promise<string | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.storage
    .from('place-photos')
    .createSignedUrl(storagePath, 300);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export async function fetchPublishedPlaces(): Promise<PublicPlace[]> {
  if (!isSupabaseConfigured()) {
    throw new Error('Live Supabase configuration is required for public map data');
  }

  const supabase = getSupabaseClient();
  const { data: rows, error } = await supabase
    .from('places')
    .select(PLACE_COLUMNS)
    .eq('moderation_status', 'published')
    .order('created_at', { ascending: false })
    .range(0, PUBLIC_PLACES_FETCH_LIMIT - 1);

  if (error) {
    throw new Error(`Failed to load published places: ${error.message}`);
  }

  const placeRows = (rows ?? []) as PlaceRow[];
  if (placeRows.length === 0) return [];

  const ids = placeRows.map((row) => row.id);
  const { data: photos, error: photosError } = await supabase
    .from('photos')
    .select(PHOTO_COLUMNS)
    .in('place_id', ids)
    .eq('kind', 'facade');

  if (photosError) {
    throw new Error(`Failed to load facade photos: ${photosError.message}`);
  }

  const facadeByPlace = new Map<string, string>();
  for (const photo of photos ?? []) {
    if (!facadeByPlace.has(photo.place_id)) {
      facadeByPlace.set(photo.place_id, photo.storage_path);
    }
  }

  return Promise.all(
    placeRows.map(async (row) => {
      const storagePath = facadeByPlace.get(row.id);
      let facadePhotoUrl: string | null = null;
      if (storagePath) {
        try {
          facadePhotoUrl = await signFacadePhoto(storagePath);
        } catch {
          facadePhotoUrl = null;
        }
      }
      const mapped = mapPlaceRow(row, facadePhotoUrl ?? undefined);
      return {
        ...mapped,
        facadePhotoError: Boolean(storagePath && !facadePhotoUrl),
      };
    }),
  );
}

export async function fetchPlaceById(placeId: string): Promise<PublicPlace | null> {
  if (!isSupabaseConfigured()) {
    throw new Error('Live Supabase configuration is required for public map data');
  }

  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('places')
    .select(PLACE_COLUMNS)
    .eq('id', placeId)
    .eq('moderation_status', 'published')
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to load place: ${error.message}`);
  }
  if (!data) return null;

  const row = data as PlaceRow;
  const { data: photoRows } = await supabase
    .from('photos')
    .select(PHOTO_COLUMNS)
    .eq('place_id', placeId)
    .in('kind', ['facade', 'extra']);
  const photos = (photoRows ?? []) as { storage_path: string; kind?: string }[];

  const facade = photos.find((photo) => photo.kind === 'facade');
  let facadePhotoUrl: string | null = null;
  if (facade?.storage_path) {
    facadePhotoUrl = await signFacadePhoto(facade.storage_path);
  }
  // extra-1.jpg … extra-4.jpg: по имени это и есть порядок съёмки.
  const extraPaths = photos
    .filter((photo) => photo.kind === 'extra')
    .map((photo) => photo.storage_path)
    .sort();
  const extraPhotoUrls = (await Promise.all(extraPaths.map((path) => signFacadePhoto(path).catch(() => null)))).filter(
    (url): url is string => !!url,
  );

  return { ...mapPlaceRow(row, facadePhotoUrl ?? undefined), extraPhotoUrls };
}

export function rampLabel(rampType: RampType): string {
  switch (rampType) {
    case 'permanent':
      return 'Стационарный пандус';
    case 'portable_available':
      return 'Приставной пандус';
    case 'portable_on_request':
      return 'Пандус по запросу';
    case 'lift':
      return 'Подъёмник у входа';
    default:
      return 'Без пандуса';
  }
}

export function hasPortableRamp(rampType: RampType): boolean {
  return rampType === 'portable_available' || rampType === 'portable_on_request';
}
