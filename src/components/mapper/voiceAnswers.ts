/**
 * Разбор голосовых ответов в пошаговом режиме «Нового объекта».
 *
 * Распознавание речи отдаёт то цифры («12 см»), то слова («двенадцать
 * сантиметров»), с любым регистром, знаками и «ё». Здесь только чистые
 * функции: строка на входе, поле анкеты или null на выходе. Null значит
 * «не разобрал»: экран переспросит или покажет варианты для нажатия.
 */
import type { RampType } from '../../shared/index';
import { CATEGORIES, PLACE_TYPES } from '../../shared/index';

export type GuideCommand = 'skip' | 'back' | 'repeat' | 'stop';

export interface InsideBarriers {
  insideSteps: boolean;
  narrowDoors: boolean;
  noElevator: boolean;
}

// ---- Общее: слова фразы ----

/** Нижний регистр, «ё» как «е». */
function lower(said: string): string {
  return said.toLowerCase().replace(/ё/g, 'е');
}

/** Слова фразы без знаков препинания. */
function words(said: string): string[] {
  return lower(said).match(/[a-zа-я0-9]+/g) ?? [];
}

/** То же, но запятая и точка остаются отдельным словом «|»: «нет, ступени» не равно «нет ступеней». */
function wordsWithBreaks(said: string): string[] {
  return (
    lower(said)
      .replace(/[,.;:!?()]+/g, ' | ')
      .match(/[a-zа-я0-9]+|\|/g) ?? []
  );
}

const startsWithAny = (word: string | undefined, stems: readonly string[]) =>
  word != null && stems.some((stem) => word.startsWith(stem));

const hasStem = (list: readonly string[], stems: readonly string[]) => list.some((word) => startsWithAny(word, stems));

const hasWord = (list: readonly string[], exact: readonly string[]) => list.some((word) => exact.includes(word));

// ---- Команды ----

/** Слова, которые команду не меняют: «повтори, пожалуйста, вопрос». */
const COMMAND_FILLERS = new Set([
  'ну', 'пожалуйста', 'давай', 'давайте', 'а', 'вопрос', 'шаг', 'этот', 'это', 'пока', 'просто', 'я', 'тогда',
  'ладно', 'точно', 'его', 'ее',
]);

const one = (alternatives: string) => new RegExp(`^(?:${alternatives})(?: (?:${alternatives}))*$`);

const COMMANDS: [GuideCommand, RegExp][] = [
  [
    'skip',
    one(
      'дальше|далее|пропус\\S*|не знаю|незнаю|следующ\\S*|не мерил\\S*|не измерял\\S*|не помню|без названия|названия нет',
    ),
  ],
  ['back', one('назад|вернись|вернуться|верни|обратно|предыдущ\\S*')],
  ['repeat', one('повтор\\S*|еще раз|что|чего|не понял\\S*|не расслышал\\S*|не услышал\\S*')],
  [
    'stop',
    one(
      'стоп|хватит|достаточно|сам\\S? заполню|заполню сам\\S?|сам|сама|вручную|выйти|выход|закрой|закрыть|останов\\S*|прекрати',
    ),
  ],
];

/** Команда вместо ответа. Только когда вся короткая фраза и есть команда. */
export function parseCommand(said: string): GuideCommand | null {
  const kept = words(said).filter((word) => !COMMAND_FILLERS.has(word));
  if (kept.length === 0 || kept.length > 4) return null;
  const phrase = kept.join(' ');
  return COMMANDS.find(([, pattern]) => pattern.test(phrase))?.[0] ?? null;
}

// ---- Да и нет ----

const YES_WORDS = [
  'да', 'ага', 'угу', 'конечно', 'верно', 'правильно', 'так', 'есть', 'точно', 'окей', 'ок', 'ok', 'yes', 'хорошо',
  'именно', 'ладно', 'годится', 'давай',
];
const YES_STEMS = ['отправ', 'подтвержд', 'соглас'];
const NO_WORDS = ['нет', 'неа', 'нету', 'no', 'ошибка', 'ошибся', 'ошиблась'];
const NO_STEMS = ['неверн', 'неправильн', 'неточн', 'измен', 'исправ', 'поправ'];
/** После «не» это тоже отказ: «не надо», «не то», «не совсем». */
const AFTER_NOT = ['надо', 'нужно', 'то', 'стоит', 'совсем'];

const isYesWord = (word: string | undefined) =>
  word != null && (YES_WORDS.includes(word) || startsWithAny(word, YES_STEMS));

/** Да или нет. «Нет» побеждает: «да нет» значит нет. */
export function parseYesNo(said: string): 'yes' | 'no' | null {
  const list = words(said);
  const denied =
    hasWord(list, NO_WORDS) ||
    hasStem(list, NO_STEMS) ||
    list.some((word, i) => word === 'не' && (isYesWord(list[i + 1]) || AFTER_NOT.includes(list[i + 1] ?? '')));
  if (denied) return 'no';
  return list.some(isYesWord) ? 'yes' : null;
}

// ---- Числа ----

const UNITS: Record<string, number> = {
  ноль: 0, нуль: 0,
  один: 1, одна: 1, одну: 1, одно: 1, одного: 1, одной: 1,
  два: 2, две: 2, двух: 2,
  три: 3, трех: 3,
  четыре: 4, четырех: 4,
  пять: 5, пяти: 5,
  шесть: 6, шести: 6,
  семь: 7, семи: 7,
  восемь: 8, восьми: 8,
  девять: 9, девяти: 9,
};
const TEENS: Record<string, number> = {
  десять: 10, одиннадцать: 11, двенадцать: 12, тринадцать: 13, четырнадцать: 14, пятнадцать: 15,
  шестнадцать: 16, семнадцать: 17, восемнадцать: 18, девятнадцать: 19,
};
const TENS: Record<string, number> = {
  двадцать: 20, тридцать: 30, сорок: 40, пятьдесят: 50, шестьдесят: 60, семьдесят: 70, восемьдесят: 80,
  девяносто: 90,
};
const HUNDREDS: Record<string, number> = {
  сто: 100, двести: 200, триста: 300, четыреста: 400, пятьсот: 500, шестьсот: 600, семьсот: 700, восемьсот: 800,
  девятьсот: 900,
};

/** Слова и числа; «12,5» остаётся одним куском. */
function numberTokens(said: string): string[] {
  return lower(said).match(/\d+(?:[.,]\d+)?|[a-zа-я]+/g) ?? [];
}

const isMeterWord = (token: string | undefined) => token != null && /^метр(а|ов|у|е|ом|ы)?$/.test(token);
const isMeterUnit = (token: string | undefined) => token === 'м' || isMeterWord(token);
const isCmUnit = (token: string | undefined) => token != null && (token === 'см' || token.startsWith('сантим'));
const isMmUnit = (token: string | undefined) => token != null && (token === 'мм' || token.startsWith('миллим'));
const isStepWord = (token: string | undefined) => token != null && token.startsWith('ступен');

interface Plain {
  value: number;
  /** Индекс слова сразу за числом. */
  end: number;
}

/** Число, начинающееся ровно с этого слова: цифры, «полтора» или слова до 999. */
function plainNumberAt(tokens: string[], i: number): Plain | null {
  const token = tokens[i];
  if (token == null) return null;
  if (/^\d/.test(token)) return { value: Number(token.replace(',', '.')), end: i + 1 };
  if (token === 'полтора' || token === 'полторы') return { value: 1.5, end: i + 1 };
  let j = i;
  let value = 0;
  if (tokens[j] in HUNDREDS) value += HUNDREDS[tokens[j++]];
  if (tokens[j] in TEENS) value += TEENS[tokens[j++]];
  else {
    if (tokens[j] in TENS) value += TENS[tokens[j++]];
    if (tokens[j] in UNITS) value += UNITS[tokens[j++]];
  }
  return j > i ? { value, end: j } : null;
}

interface Found extends Plain {
  /** Число названо в метрах и уже пересчитано в сантиметры. */
  meters: boolean;
}

/** «…метр двадцать»: сантиметры после метров, если это не счёт ступеней. */
function withMeterTail(tokens: string[], base: number, from: number): Found {
  const tail = plainNumberAt(tokens, from);
  if (tail && tail.value < 100 && !isStepWord(tokens[tail.end])) {
    return { value: base + tail.value, end: tail.end, meters: true };
  }
  return { value: base, end: from, meters: true };
}

/** Число, начинающееся с этого слова, с пересчётом метров в сантиметры. */
function numberAt(tokens: string[], i: number): Found | null {
  const token = tokens[i];
  if (token === 'полметра') return { value: 50, end: i + 1, meters: true };
  if (token === 'пол' && isMeterWord(tokens[i + 1])) return { value: 50, end: i + 2, meters: true };
  if (isMeterWord(token)) return withMeterTail(tokens, 100, i + 1);
  const plain = plainNumberAt(tokens, i);
  if (!plain) return null;
  if (isMeterUnit(tokens[plain.end])) return withMeterTail(tokens, plain.value * 100, plain.end + 1);
  return { ...plain, meters: false };
}

/** Все числа фразы по порядку. */
function numbersIn(tokens: string[]): Found[] {
  const found: Found[] = [];
  for (let i = 0; i < tokens.length; ) {
    const number = numberAt(tokens, i);
    if (number) {
      found.push(number);
      i = number.end;
    } else {
      i += 1;
    }
  }
  return found;
}

const whole = (value: number, min: number, max: number) => {
  const n = Math.round(value);
  return n >= min && n <= max ? n : null;
};

/** Первое число фразы, 0…999. Метры пересчитываются в сантиметры, дроби округляются. */
export function parseNumberRu(said: string): number | null {
  const first = numbersIn(numberTokens(said))[0];
  return first ? whole(first.value, 0, 999) : null;
}

const NO_STEPS_WORDS = ['нет', 'нету', 'неа', 'ровно', 'ровный', 'ровная', 'ровное', 'вровень', 'отсутствуют', 'отсутствует'];

/** Сколько ступеней, 0…30. Замер в сантиметрах за счёт не принимается, порог нулём не считается. */
export function parseSteps(said: string): number | null {
  const tokens = numberTokens(said);
  // «Ни одной» — это ноль, а не одна.
  if (tokens.some((token, i) => token === 'ни' && /^(одной|одного|единой)$/.test(tokens[i + 1] ?? ''))) return 0;
  const count = numbersIn(tokens).find(
    (number) => !number.meters && !isCmUnit(tokens[number.end]) && !isMmUnit(tokens[number.end]),
  );
  if (count) return whole(count.value, 0, 30);
  if (hasWord(tokens, ['пара', 'пару', 'парочка', 'парочку'])) return 2;
  if (hasStem(tokens, ['порог', 'порож'])) return null;
  const without = tokens.some((token, i) => token === 'без' && isStepWord(tokens[i + 1]));
  return without || hasWord(tokens, NO_STEPS_WORDS) ? 0 : null;
}

/** Сантиметры в границах. Из нескольких чисел берётся то, что названо с единицей, затем то, что не счёт ступеней. */
export function parseCmSaid(said: string, range: readonly [number, number]): number | null {
  const tokens = numberTokens(said);
  const numbers = numbersIn(tokens);
  const measured = numbers.find(
    (number) => number.meters || isCmUnit(tokens[number.end]) || isMmUnit(tokens[number.end]),
  );
  const picked = measured ?? numbers.find((number) => !isStepWord(tokens[number.end])) ?? numbers[0];
  if (!picked) return null;
  const cm = !picked.meters && isMmUnit(tokens[picked.end]) ? picked.value / 10 : picked.value;
  return whole(cm, range[0], range[1]);
}

// ---- Категория и тип ----

/** Окончания, с которыми короткая основа (до трёх букв) остаётся тем же словом: «бар» и «баре», но не «барьер». */
const SHORT_ENDINGS = new Set(['', 'а', 'у', 'е', 'ы', 'и', 'ом', 'ов', 'ам', 'ах', 'ой', 'ами']);
/** Окончания для основ в четыре-пять букв: «парк» и «парке», но не «паркет» и не «парковка». */
const ENDINGS = new Set([
  '', 'а', 'я', 'у', 'ю', 'е', 'ы', 'и', 'о', 'ь', 'й', 'ом', 'ем', 'ов', 'ев', 'ей', 'ам', 'ям', 'ах', 'ях', 'ой',
  'ою', 'ею', 'ью', 'ами', 'ями', 'ая', 'яя', 'ое', 'ее', 'ый', 'ий', 'ые', 'ие', 'ую', 'юю', 'ого', 'его', 'ому',
  'ему', 'ым', 'им', 'ых', 'их', 'ия', 'ию', 'ии', 'ием', 'ией', 'иях', 'иям',
]);

/** Слово в любом падеже против основы. */
function wordHasStem(word: string, stem: string): boolean {
  if (!word.startsWith(stem)) return false;
  const tail = word.slice(stem.length);
  if (stem.length <= 3) return SHORT_ENDINGS.has(tail);
  if (stem.length <= 5) return ENDINGS.has(tail);
  return tail.length <= 6;
}

/** Основа слова из названия типа: «Аптека» → «аптек», «Стоматология» → «стоматолог». */
function stemOf(word: string): string {
  const cut = word.replace(
    /(ого|ому|ыми|ими|ый|ий|ой|ая|яя|ое|ее|ые|ие|ую|юю|ия|ию|ии|а|я|ы|и|у|ю|е|о|ь|й)$/,
    '',
  );
  return cut.length >= 3 ? cut : word;
}

interface PlaceWord {
  /** Все основы должны встретиться во фразе. */
  stems: string[];
  category: string;
  subtype: string | null;
}

const place = (category: string, subtype: string | null, ...stems: string[]): PlaceWord => ({
  stems,
  category,
  subtype,
});

/**
 * Разговорные названия. Тип здесь только из классификатора
 * (`src/shared/placeTypes.ts`), иначе null: группу человек назвал, тип выберет сам.
 */
const SPOKEN: PlaceWord[] = [
  // Группы по своим названиям.
  place('shops', null, 'магазин'),
  place('shops', null, 'торгов', 'центр'),
  place('shops', null, 'тц'),
  place('food', null, 'ед'),
  place('food', null, 'напитк'),
  place('food', null, 'общепит'),
  place('public_transport', null, 'транспорт'),
  place('leisure', null, 'культур'),
  place('education', null, 'обучен'),
  place('education', null, 'образован'),
  place('government', 'Государственное учреждение', 'госучрежден'),
  place('health', null, 'здоровь'),
  place('health', null, 'медицин'),
  place('health', null, 'медпункт'),
  place('bank_post', null, 'финанс'),
  place('sport', null, 'спорт'),
  place('sport', null, 'спортивн'),
  // Еда.
  place('food', 'Кафе', 'кафешк'),
  place('food', 'Кафе', 'кофейн'),
  place('food', 'Ресторан', 'апацх'),
  place('food', null, 'столов'),
  place('food', null, 'пиццери'),
  place('food', null, 'кондитерск'),
  place('food', 'Быстрое питание', 'фастфуд'),
  place('food', 'Быстрое питание', 'закусочн'),
  place('food', 'Быстрое питание', 'шаурм'),
  place('food', 'Бар', 'паб'),
  place('food', 'Бар', 'пивн'),
  place('food', 'Пекарня', 'булочн'),
  // Магазины.
  place('shops', 'Продукты', 'минимаркет'),
  place('shops', 'Супермаркет', 'гипермаркет'),
  place('shops', 'Супермаркет', 'универсам'),
  place('shops', 'Одежда', 'бутик'),
  place('shops', 'Хозяйственный', 'хозтовар'),
  place('shops', 'Хозяйственный', 'хозмаг'),
  place('shops', 'Хозяйственный', 'стройматериал'),
  place('shops', 'Рынок', 'рынк'),
  place('shops', 'Рынок', 'базар'),
  // Здоровье.
  place('health', 'Аптека', 'аптечн'),
  place('health', 'Поликлиника', 'клиник'),
  place('health', 'Больница', 'госпитал'),
  place('health', 'Больница', 'роддом'),
  place('health', 'Стоматология', 'стоматологич'),
  place('health', 'Стоматология', 'зубн'),
  place('health', 'Стоматология', 'дантист'),
  place('health', 'Врач', 'доктор'),
  place('health', 'Лаборатория', 'анализ'),
  // Обучение.
  place('education', 'Школа', 'гимнази'),
  place('education', 'Школа', 'лице'),
  place('education', 'Детский сад', 'садик'),
  place('education', 'Детский сад', 'детсад'),
  place('education', 'Университет', 'вуз'),
  place('education', 'Университет', 'институт'),
  place('education', 'Колледж', 'техникум'),
  place('education', 'Колледж', 'училищ'),
  // Госучреждения.
  place('government', 'Государственное учреждение', 'министерств'),
  place('government', 'Государственное учреждение', 'мфц'),
  place('government', 'Государственное учреждение', 'загс'),
  place('government', 'Государственное учреждение', 'паспортн'),
  place('government', 'Полиция', 'милици'),
  place('government', 'Полиция', 'овд'),
  place('government', 'Пожарная часть', 'пожарн'),
  place('government', 'Общественный туалет', 'туалет'),
  // Финансы и почта.
  place('bank_post', 'Банк', 'сбер'),
  place('bank_post', 'Банк', 'сбербанк'),
  place('bank_post', 'Почта', 'почтов'),
  // Культура и достопримечательности.
  place('leisure', 'Кинотеатр', 'кино'),
  place('leisure', 'Дом культуры', 'дк'),
  place('leisure', 'Парк', 'сквер'),
  place('tourism', 'Храм', 'церков'),
  place('tourism', 'Храм', 'церкв'),
  place('tourism', 'Храм', 'собор'),
  place('tourism', 'Храм', 'мечет'),
  place('tourism', 'Храм', 'монастыр'),
  place('tourism', 'Храм', 'часовн'),
  place('tourism', 'Смотровая площадка', 'смотров'),
  // Гостиницы.
  place('accommodation', 'Гостиница', 'отел'),
  place('accommodation', null, 'санатори'),
  place('accommodation', null, 'пансионат'),
  place('accommodation', null, 'турбаз'),
  // Транспорт.
  place('public_transport', 'Автовокзал', 'автостанци'),
  place('public_transport', 'Причал', 'пирс'),
  place('public_transport', 'Причал', 'пристан'),
  place('public_transport', 'Парковка', 'паркинг'),
  place('public_transport', 'Парковка', 'стоянк'),
  place('public_transport', 'АЗС', 'заправк'),
  place('public_transport', 'АЗС', 'бензоколонк'),
  place('public_transport', 'Автосервис', 'шиномонтаж'),
  place('public_transport', 'Автосервис', 'автомастерск'),
  // Спорт.
  place('sport', 'Спортзал', 'спортивн', 'зал'),
  place('sport', 'Спортзал', 'тренажерн'),
  place('sport', 'Спортзал', 'фитнес'),
];

/** Каждый тип классификатора узнаётся по своему названию, синонимы добавляются сверху. */
const PLACE_WORDS: PlaceWord[] = [
  ...PLACE_TYPES.map((type) => place(type.group, type.ru, ...words(type.ru).map(stemOf))),
  ...SPOKEN,
];

interface PlaceHit {
  entry: PlaceWord;
  /** Где во фразе стоит первое из совпавших слов. */
  at: number;
}

/** Совпавшие названия: раньше во фразе, затем точнее (больше слов, длиннее основа). */
function placeHits(list: string[], entries: readonly PlaceWord[]): PlaceHit[] {
  const hits: PlaceHit[] = [];
  for (const entry of entries) {
    const positions = entry.stems.map((stem) => list.findIndex((word) => wordHasStem(word, stem)));
    if (positions.every((position) => position >= 0)) hits.push({ entry, at: Math.min(...positions) });
  }
  const weight = (entry: PlaceWord) => entry.stems.length * 100 + entry.stems.join('').length;
  return hits.sort((a, b) => a.at - b.at || weight(b.entry) - weight(a.entry));
}

/** Группа и, если назван, тип места. Тип — только точная строка из классификатора. */
export function matchCategory(said: string): { category: string; subtype: string | null } | null {
  const list = words(said);
  if (list.length === 0) return null;
  // Группа названа своим именем: тип не выдумываем («Финансы и почта» — не «Почта»).
  const phrase = list.join(' ');
  const group = CATEGORIES.find((item) => words(item.ru).join(' ') === phrase);
  if (group) return { category: group.slug, subtype: null };
  const hits = placeHits(list, PLACE_WORDS);
  const first = hits[0];
  if (!first) return null;
  const { category } = first.entry;
  // «Магазин одежды»: группа названа раньше, тип уточняется следом.
  const subtype = first.entry.subtype ?? hits.find((hit) => hit.entry.category === category && hit.entry.subtype)?.entry.subtype;
  return { category, subtype: subtype ?? null };
}

/** Тип внутри уже выбранной группы: точная строка из классификатора или null. */
export function matchSubtype(said: string, category: string): string | null {
  const entries = PLACE_WORDS.filter((entry) => entry.category === category && entry.subtype != null);
  return placeHits(words(said), entries)[0]?.entry.subtype ?? null;
}

// ---- Пандус ----

const RAMP_KEEP = ['только', 'но', 'зато', 'есть', 'а'];

/** Какой пандус. Тип важнее «нет»: «нет, только приставной» — приставной; «приставного нет» — нет. */
export function parseRamp(said: string): RampType | null {
  const list = words(said);
  const denied =
    hasWord(list, ['нет', 'нету', 'неа', 'без']) ||
    hasStem(list, ['отсутств']) ||
    list.some((word, i) => word === 'не' && /^(имеется|видно|вижу|оборудован\S*)$/.test(list[i + 1] ?? ''));
  const onRequest = hasStem(list, ['просьб', 'вынос', 'звонк', 'позвон', 'попрос', 'запрос', 'требовани']);
  let type: RampType | null = null;
  if (onRequest) type = 'portable_on_request';
  else if (hasStem(list, ['приставн', 'переносн', 'съемн', 'складн', 'откидн', 'мобильн'])) type = 'portable_available';
  else if (hasStem(list, ['подъемн', 'платформ'])) type = 'lift';
  else if (hasStem(list, ['постоянн', 'стационарн', 'бетонн', 'капитальн'])) type = 'permanent';
  if (type) return denied && !hasWord(list, RAMP_KEEP) ? 'none' : type;
  if (denied) return 'none';
  if (hasWord(list, ['есть', 'да', 'ага', 'угу', 'имеется', 'конечно']) || hasStem(list, ['пандус'])) return 'permanent';
  return null;
}

// ---- Что мешает внутри ----

const STEP_STEMS = ['ступен', 'лестниц', 'порог', 'порож'];
const NARROW_STEMS = ['узк', 'тесн'];
const LIFT_STEMS = ['лифт'];
const NOT_BEFORE = ['нет', 'без', 'нету', 'не'];
const NOT_AFTER = ['нет', 'нету', 'отсутствуют', 'отсутствует'];
const NOTHING_WORDS = ['нет', 'нету', 'неа', 'ничего', 'ничто', 'никаких', 'нормально', 'свободно', 'порядок'];
const FINE_WORDS = ['хорошо', 'нормально', 'отлично', 'порядке', 'ок', 'окей', 'доступно', 'ровно', 'свободно'];

const isBarrierWord = (word: string | undefined) =>
  startsWithAny(word, STEP_STEMS) || startsWithAny(word, NARROW_STEMS) || startsWithAny(word, LIFT_STEMS);

/** «Ступеней нет», «лифта нет»: родительный падеж значит, что «нет» относится к этому слову. */
const isGenitive = (word: string | undefined) =>
  word != null && (/(ей|ек|ов)$/.test(word) || ['лифта', 'порога', 'лестницы', 'лестниц'].includes(word));

/** Что мешает в здании; все false — ничего не мешает; null — не понял. */
export function parseInsideBarriers(said: string): InsideBarriers | null {
  const list = wordsWithBreaks(said);
  // «Ступени нет лифта» без запятой: «нет» относится к слову в родительном падеже.
  const negated = (i: number) => {
    const before =
      NOT_BEFORE.includes(list[i - 1] ?? '') &&
      !(list[i - 1] === 'нет' && isBarrierWord(list[i - 2]) && isGenitive(list[i - 2]));
    const after = NOT_AFTER.includes(list[i + 1] ?? '') && (isGenitive(list[i]) || !isBarrierWord(list[i + 2]));
    return before || after;
  };
  const at = (stems: readonly string[]) =>
    list.map((word, i) => (startsWithAny(word, stems) ? i : -1)).filter((i) => i >= 0);

  const steps = at(STEP_STEMS);
  const narrow = at(NARROW_STEMS);
  const lift = at(LIFT_STEMS);
  // «Лифт есть», «лифт работает» — не барьер; «лифт не работает» — барьер.
  const liftWorks = list.some(
    (word, i) => /^(есть|работает|имеется|исправен)$/.test(word) && list[i - 1] !== 'не',
  );
  const barriers: InsideBarriers = {
    insideSteps: steps.some((i) => !negated(i)),
    narrowDoors: narrow.some((i) => !negated(i)),
    noElevator: lift.some((i) => negated(i) || !liftWorks),
  };
  if (steps.length + narrow.length + lift.length > 0) return barriers;

  const nothing =
    hasWord(list, NOTHING_WORDS) ||
    (hasWord(list, ['все']) && hasWord(list, FINE_WORDS)) ||
    list.some((word, i) => word === 'не' && startsWithAny(list[i + 1], ['меша'])) ||
    list.some((word, i) => word === 'без' && startsWithAny(list[i + 1], ['проблем', 'барьер', 'препятств']));
  return nothing ? barriers : null;
}

// ---- Туалет ----

/** Доступен ли туалет на коляске. «Частично» важнее «нет», «нет» важнее «да». */
export function parseToiletAccess(said: string): 'yes' | 'partial' | 'no' | null {
  const list = words(said);
  const after = (first: string, stems: readonly string[]) =>
    list.some((word, i) => word === first && startsWithAny(list[i + 1], stems));
  const partial =
    hasStem(list, ['частичн', 'отчасти', 'наполовину', 'тесновато']) ||
    after('не', ['совсем', 'очень', 'полностью']) ||
    after('с', ['трудом', 'помощью']);
  if (partial) return 'partial';
  const denied =
    hasWord(list, ['нет', 'нету', 'неа', 'нельзя', 'невозможно']) ||
    hasStem(list, ['недоступ', 'узк', 'тесн']) ||
    after('не', ['доступ', 'проех', 'заех', 'прой', 'проход', 'помест', 'влез']);
  if (denied) return 'no';
  const allowed =
    hasWord(list, ['да', 'ага', 'угу', 'есть', 'можно', 'конечно']) || hasStem(list, ['доступ', 'заезжа', 'проезжа']);
  return allowed ? 'yes' : null;
}

// ---- Какое поле поправить ----

/** Поле, которое человек назвал: «исправь высоту». Первое совпавшее в порядке списка. */
export function matchField(
  said: string,
  fields: readonly { key: string; words: readonly string[] }[],
): string | null {
  const list = words(said);
  if (list.length === 0) return null;
  const hit = fields.find((field) =>
    field.words.some((raw) => {
      const stem = lower(raw).trim();
      if (!stem) return false;
      return list.some((word) => (stem.length <= 2 ? word === stem : word.startsWith(stem)));
    }),
  );
  return hit?.key ?? null;
}
