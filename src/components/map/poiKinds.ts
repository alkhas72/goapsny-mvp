/**
 * Заведения OpenStreetMap на подложке: какой значок у какого вида.
 *
 * Вид (`kind`) в нашем файле карты равен значению тега OSM, как и `slug`
 * в классификаторе мест (`src/shared/placeTypes.ts`). Значки взяты из Lucide,
 * тот же набор, что в интерфейсе; рисует их `poiImages.ts`.
 *
 * Природа и ориентиры (пляж, парк, вершина) сюда не входят: они остаются
 * тихой подписью без значка, см. `NATURE_KINDS`.
 */
export const POI_ICON_BY_KIND: Record<string, string> = {
  // Еда и напитки
  cafe: 'coffee',
  restaurant: 'utensils',
  fast_food: 'utensils',
  bar: 'beer',
  pub: 'beer',
  bakery: 'croissant',
  confectionery: 'croissant',
  // Магазины
  supermarket: 'shopping-cart',
  convenience: 'shopping-bag',
  clothes: 'shirt',
  hardware: 'hammer',
  doityourself: 'hammer',
  marketplace: 'store',
  mall: 'store',
  kiosk: 'store',
  alcohol: 'shopping-bag',
  wine: 'shopping-bag',
  butcher: 'shopping-bag',
  greengrocer: 'shopping-bag',
  florist: 'shopping-bag',
  books: 'shopping-bag',
  electronics: 'shopping-bag',
  furniture: 'shopping-bag',
  mobile_phone: 'shopping-bag',
  gift: 'shopping-bag',
  cosmetics: 'shopping-bag',
  jewelry: 'shopping-bag',
  car_parts: 'shopping-bag',
  beauty: 'scissors',
  hairdresser: 'scissors',
  // Здоровье
  pharmacy: 'pill',
  clinic: 'stethoscope',
  hospital: 'hospital',
  dentist: 'stethoscope',
  doctors: 'stethoscope',
  laboratory: 'flask-conical',
  ambulance_station: 'ambulance',
  // Обучение
  school: 'school',
  kindergarten: 'baby',
  university: 'graduation-cap',
  college: 'graduation-cap',
  library: 'library',
  // Госучреждения
  townhall: 'building-2',
  government: 'building-2',
  public_building: 'building-2',
  courthouse: 'scale',
  police: 'shield',
  fire_station: 'flame',
  toilets: 'toilet',
  // Финансы и почта
  bank: 'landmark',
  atm: 'banknote',
  post_office: 'mail',
  // Культура
  theatre: 'drama',
  cinema: 'film',
  museum: 'ticket',
  community_centre: 'ticket',
  // Достопримечательности
  attraction: 'camera',
  monument: 'camera',
  memorial: 'camera',
  viewpoint: 'binoculars',
  place_of_worship: 'church',
  // Гостиницы
  hotel: 'bed',
  guest_house: 'bed',
  hostel: 'bed',
  motel: 'bed',
  resort: 'bed',
  apartment: 'bed',
  // Транспорт
  bus_stop: 'bus',
  bus_station: 'bus',
  station: 'train-front',
  ferry_terminal: 'ship',
  parking: 'square-parking',
  fuel: 'fuel',
  charging_station: 'plug-zap',
  car_repair: 'wrench',
  car_wash: 'car',
  // Спорт
  stadium: 'trophy',
  sports_centre: 'dumbbell',
  swimming_pool: 'waves-ladder',
};

/** Виды заведений, которые показываем значком и названием. */
export const POI_KINDS: readonly string[] = Object.keys(POI_ICON_BY_KIND);

/** Значки, которые нужны слою заведений, без повторов. */
export const POI_ICONS: readonly string[] = [...new Set(Object.values(POI_ICON_BY_KIND))];

/** Природа и ориентиры: только тихая подпись, как было. */
export const NATURE_KINDS: readonly string[] = [
  'beach',
  'forest',
  'marina',
  'park',
  'peak',
  'zoo',
  'garden',
  'aerodrome',
];

const ID_PREFIX = 'gopoi';

/** Имя картинки значка: в нём вид и два цвета, чтобы смена вида карты брала новую. */
export function poiImageId(icon: string, background: string, glyph: string): string {
  return `${ID_PREFIX}|${icon}|${background}|${glyph}`;
}

export interface PoiImageSpec {
  icon: string;
  background: string;
  glyph: string;
}

/** Разбор имени картинки; чужое имя — null. */
export function parsePoiImageId(id: string): PoiImageSpec | null {
  const [prefix, icon, background, glyph, ...rest] = id.split('|');
  if (prefix !== ID_PREFIX || !icon || !background || !glyph || rest.length) return null;
  return { icon, background, glyph };
}
