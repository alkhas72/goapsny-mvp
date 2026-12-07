import { describe, expect, it } from 'vitest';
import { CATEGORIES, PLACE_TYPES } from '../../shared/index';
import { DOOR_WIDTH_RANGE, STEP_HEIGHT_RANGE, SUBTYPES } from './assistant';
import {
  matchCategory,
  matchField,
  matchSubtype,
  parseCmSaid,
  parseCommand,
  parseInsideBarriers,
  parseNumberRu,
  parseRamp,
  parseSteps,
  parseToiletAccess,
  parseYesNo,
} from './voiceAnswers';

describe('parseCommand: команда вместо ответа', () => {
  it.each([
    ['дальше', 'skip'],
    ['Дальше.', 'skip'],
    ['пропусти', 'skip'],
    ['пропустить', 'skip'],
    ['Пропусти, пожалуйста', 'skip'],
    ['не знаю', 'skip'],
    ['Я не знаю', 'skip'],
    ['ну не знаю, дальше', 'skip'],
    ['следующий вопрос', 'skip'],
    ['не мерил', 'skip'],
    ['без названия', 'skip'],
    ['назад', 'back'],
    ['Вернись', 'back'],
    ['шаг назад', 'back'],
    ['предыдущий вопрос', 'back'],
    ['повтори', 'repeat'],
    ['Повтори, пожалуйста, вопрос', 'repeat'],
    ['ещё раз', 'repeat'],
    ['Что?', 'repeat'],
    ['не понял', 'repeat'],
    ['стоп', 'stop'],
    ['Хватит!', 'stop'],
    ['сам заполню', 'stop'],
    ['я сама заполню', 'stop'],
    ['выйти', 'stop'],
    ['закрой', 'stop'],
  ] as const)('«%s» → %s', (said, command) => {
    expect(parseCommand(said)).toBe(command);
  });

  it.each([
    [''],
    ['   '],
    ['да'],
    ['нет'],
    ['две ступени'],
    ['аптека'],
    ['магазин, не знаю, как называется'],
    ['кафе Дальше некуда на набережной'],
    ['стоп-кран у двери справа, название не знаю'],
    ['что это за место я не знаю но там аптека'],
  ])('«%s» не команда', (said) => {
    expect(parseCommand(said)).toBeNull();
  });
});

describe('parseYesNo: да или нет', () => {
  it.each([
    ['да', 'yes'],
    ['Да.', 'yes'],
    ['верно', 'yes'],
    ['всё верно', 'yes'],
    ['Всё так', 'yes'],
    ['ага', 'yes'],
    ['угу', 'yes'],
    ['конечно', 'yes'],
    ['правильно', 'yes'],
    ['так', 'yes'],
    ['есть', 'yes'],
    ['да, есть', 'yes'],
    ['отправляй', 'yes'],
    ['Отправить', 'yes'],
    ['подтверждаю', 'yes'],
    ['нет', 'no'],
    ['Нет!', 'no'],
    ['неверно', 'no'],
    ['не верно', 'no'],
    ['не так', 'no'],
    ['неправильно', 'no'],
    ['не правильно', 'no'],
    ['не надо', 'no'],
    ['нету', 'no'],
    ['изменить', 'no'],
    ['исправь', 'no'],
    ['Поправь высоту', 'no'],
    ['да нет', 'no'],
    ['да нет, не так', 'no'],
    ['не отправляй', 'no'],
    ['да, но исправь дверь', 'no'],
  ] as const)('«%s» → %s', (said, answer) => {
    expect(parseYesNo(said)).toBe(answer);
  });

  it.each([[''], ['не знаю'], ['двенадцать'], ['аптека'], ['вернись']])('«%s» → не разобрал', (said) => {
    expect(parseYesNo(said)).toBeNull();
  });
});

describe('parseNumberRu: число цифрами или словами', () => {
  it.each([
    ['0', 0],
    ['ноль', 0],
    ['1', 1],
    ['один', 1],
    ['одна', 1],
    ['одну', 1],
    ['два', 2],
    ['Две', 2],
    ['три', 3],
    ['четыре', 4],
    ['пять', 5],
    ['шесть', 6],
    ['семь', 7],
    ['восемь', 8],
    ['девять', 9],
    ['десять', 10],
    ['одиннадцать', 11],
    ['двенадцать', 12],
    ['Двенадцать сантиметров', 12],
    ['пятнадцать', 15],
    ['девятнадцать', 19],
    ['двадцать', 20],
    ['двадцать пять', 25],
    ['сорок', 40],
    ['семьдесят пять', 75],
    ['восемьдесят', 80],
    ['девяносто', 90],
    ['сто', 100],
    ['сто двадцать', 120],
    ['сто пять', 105],
    ['двести', 200],
    ['девятьсот девяносто девять', 999],
    ['12 см', 12],
    ['90', 90],
    ['примерно 85 сантиметров', 85],
    ['где-то 10-12', 10],
    ['12,4', 12],
    ['12,5', 13],
    ['12.5 см', 13],
    ['метр', 100],
    ['метр двадцать', 120],
    ['метр 20', 120],
    ['один метр десять', 110],
    ['1 метр', 100],
    ['1,2 метра', 120],
    ['1.5 м', 150],
    ['два метра', 200],
    ['полметра', 50],
    ['полтора метра', 150],
    ['две ступени по пятнадцать', 2],
    ['Ёлки, сорок два!', 42],
  ] as const)('«%s» → %d', (said, n) => {
    expect(parseNumberRu(said)).toBe(n);
  });

  it.each([[''], ['не знаю'], ['много'], ['аптека'], ['1000'], ['12345'], ['десять метров']])(
    '«%s» → нет числа',
    (said) => {
      expect(parseNumberRu(said)).toBeNull();
    },
  );
});

describe('parseSteps: сколько ступеней', () => {
  it.each([
    ['две', 2],
    ['2', 2],
    ['Две ступени', 2],
    ['одна ступенька', 1],
    ['три ступеньки', 3],
    ['ноль', 0],
    ['0', 0],
    ['нет', 0],
    ['нету', 0],
    ['Без ступеней', 0],
    ['ни одной', 0],
    ['ступеней нет', 0],
    ['нет ступеней', 0],
    ['ровно', 0],
    ['вход ровный', 0],
    ['ровно две', 2],
    ['да, две', 2],
    ['пара ступенек', 2],
    ['2 ступени по 15 см', 2],
    ['порог 3 см и две ступени', 2],
    ['тридцать', 30],
  ] as const)('«%s» → %d', (said, n) => {
    expect(parseSteps(said)).toBe(n);
  });

  it.each([
    [''],
    ['порог'],
    ['только порог'],
    ['нет, только порог'],
    ['порог 3 см'],
    ['много'],
    ['31'],
    ['сто'],
    ['да'],
    ['12 сантиметров'],
  ])('«%s» → не число ступеней', (said) => {
    expect(parseSteps(said)).toBeNull();
  });
});

describe('parseCmSaid: сантиметры в границах', () => {
  it.each([
    ['12', STEP_HEIGHT_RANGE, 12],
    ['двенадцать сантиметров', STEP_HEIGHT_RANGE, 12],
    ['сантиметров пятнадцать', STEP_HEIGHT_RANGE, 15],
    ['0', STEP_HEIGHT_RANGE, 0],
    ['100', STEP_HEIGHT_RANGE, 100],
    ['2 ступени по 15 см', STEP_HEIGHT_RANGE, 15],
    ['две ступени по пятнадцать', STEP_HEIGHT_RANGE, 15],
    ['50 миллиметров', STEP_HEIGHT_RANGE, 5],
    ['90', DOOR_WIDTH_RANGE, 90],
    ['девяносто', DOOR_WIDTH_RANGE, 90],
    ['метр двадцать', DOOR_WIDTH_RANGE, 120],
    ['метр', DOOR_WIDTH_RANGE, 100],
    ['80 см', DOOR_WIDTH_RANGE, 80],
    ['30', DOOR_WIDTH_RANGE, 30],
    ['500', DOOR_WIDTH_RANGE, 500],
  ] as const)('«%s» в %j → %d', (said, range, n) => {
    expect(parseCmSaid(said, range)).toBe(n);
  });

  it.each([
    ['101', STEP_HEIGHT_RANGE],
    ['два метра', STEP_HEIGHT_RANGE],
    ['29', DOOR_WIDTH_RANGE],
    ['501', DOOR_WIDTH_RANGE],
    ['не знаю', DOOR_WIDTH_RANGE],
    ['', STEP_HEIGHT_RANGE],
  ] as const)('«%s» в %j → null', (said, range) => {
    expect(parseCmSaid(said, range)).toBeNull();
  });
});

describe('matchCategory: что это за место', () => {
  it.each([
    ['аптека', 'health', 'Аптека'],
    ['В аптеке', 'health', 'Аптека'],
    ['Аптеку.', 'health', 'Аптека'],
    ['это аптека', 'health', 'Аптека'],
    ['аптека в торговом центре', 'health', 'Аптека'],
    ['магазин', 'shops', null],
    ['продукты', 'shops', 'Продукты'],
    ['продуктовый магазин', 'shops', 'Продукты'],
    ['магазин одежды', 'shops', 'Одежда'],
    ['супермаркет', 'shops', 'Супермаркет'],
    ['рынок', 'shops', 'Рынок'],
    ['на рынке', 'shops', 'Рынок'],
    ['кафе', 'food', 'Кафе'],
    ['кофейня', 'food', 'Кафе'],
    ['ресторан', 'food', 'Ресторан'],
    ['в ресторане', 'food', 'Ресторан'],
    ['столовая', 'food', null],
    ['пекарня', 'food', 'Пекарня'],
    ['бар', 'food', 'Бар'],
    ['гостиница', 'accommodation', 'Гостиница'],
    ['отель', 'accommodation', 'Гостиница'],
    ['гостевой дом', 'accommodation', 'Гостевой дом'],
    ['хостел', 'accommodation', 'Хостел'],
    ['школа', 'education', 'Школа'],
    ['садик', 'education', 'Детский сад'],
    ['детский сад', 'education', 'Детский сад'],
    ['в детском саду', 'education', 'Детский сад'],
    ['библиотека', 'education', 'Библиотека'],
    ['больница', 'health', 'Больница'],
    ['поликлиника', 'health', 'Поликлиника'],
    ['стоматология', 'health', 'Стоматология'],
    ['банк', 'bank_post', 'Банк'],
    ['в банке', 'bank_post', 'Банк'],
    ['банкомат', 'bank_post', 'Банкомат'],
    ['почта', 'bank_post', 'Почта'],
    ['почтовое отделение', 'bank_post', 'Почта'],
    ['музей', 'leisure', 'Музей'],
    ['театр', 'leisure', 'Театр'],
    ['кинотеатр', 'leisure', 'Кинотеатр'],
    ['дом культуры', 'leisure', 'Дом культуры'],
    ['культура', 'leisure', null],
    ['парк', 'leisure', 'Парк'],
    ['парковка', 'public_transport', 'Парковка'],
    ['остановка', 'public_transport', 'Остановка'],
    ['вокзал', 'public_transport', 'Вокзал'],
    ['автовокзал', 'public_transport', 'Автовокзал'],
    ['заправка', 'public_transport', 'АЗС'],
    ['администрация', 'government', 'Администрация'],
    ['здание администрации', 'government', 'Администрация'],
    ['общественный туалет', 'government', 'Общественный туалет'],
    ['туалет', 'government', 'Общественный туалет'],
    ['храм', 'tourism', 'Храм'],
    ['церковь', 'tourism', 'Храм'],
    ['памятник', 'tourism', 'Памятник'],
    ['спортзал', 'sport', 'Спортзал'],
    ['стадион', 'sport', 'Стадион'],
    ['бассейн', 'sport', 'Бассейн'],
  ] as const)('«%s» → %s / %s', (said, category, subtype) => {
    expect(matchCategory(said)).toEqual({ category, subtype });
  });

  it.each([[''], ['привет'], ['не знаю'], ['две ступени'], ['паркет и барьер']])('«%s» → не место', (said) => {
    expect(matchCategory(said)).toBeNull();
  });

  it('каждый тип классификатора узнаётся по своему названию', () => {
    for (const type of PLACE_TYPES) {
      expect(matchCategory(type.ru), type.ru).toEqual({ category: type.group, subtype: type.ru });
    }
  });

  it('каждая группа узнаётся по своему названию, тип при этом не выдумывается', () => {
    for (const group of CATEGORIES) {
      expect(matchCategory(group.ru), group.ru).toEqual({ category: group.slug, subtype: null });
    }
  });

  it('тип всегда из списка своей группы', () => {
    const said = ['аптека', 'кофейня', 'отель', 'садик', 'заправка', 'церковь', 'сбербанк', 'фитнес', 'базар', 'вуз'];
    for (const phrase of said) {
      const found = matchCategory(phrase);
      expect(found, phrase).not.toBeNull();
      if (found?.subtype) expect(SUBTYPES[found.category], phrase).toContain(found.subtype);
    }
  });
});

describe('matchSubtype: тип внутри выбранной группы', () => {
  it.each([
    ['аптека', 'health', 'Аптека'],
    ['в поликлинике', 'health', 'Поликлиника'],
    ['зубной', 'health', 'Стоматология'],
    ['кофейня', 'food', 'Кафе'],
    ['быстрое питание', 'food', 'Быстрое питание'],
    ['продуктовый', 'shops', 'Продукты'],
    ['одежда', 'shops', 'Одежда'],
    ['отель', 'accommodation', 'Гостиница'],
    ['садик', 'education', 'Детский сад'],
    ['банкомат', 'bank_post', 'Банкомат'],
    ['парковка', 'public_transport', 'Парковка'],
    ['парк', 'leisure', 'Парк'],
  ] as const)('«%s» в %s → %s', (said, category, subtype) => {
    expect(matchSubtype(said, category)).toBe(subtype);
  });

  it.each([
    ['аптека', 'food'],
    ['кафе', 'health'],
    ['магазин', 'shops'],
    ['не знаю', 'health'],
    ['аптека', 'нет такой группы'],
    ['', 'health'],
  ] as const)('«%s» в %s → null', (said, category) => {
    expect(matchSubtype(said, category)).toBeNull();
  });
});

describe('parseRamp: есть ли пандус', () => {
  it.each([
    ['нет', 'none'],
    ['нету', 'none'],
    ['без пандуса', 'none'],
    ['пандуса нет', 'none'],
    ['не имеется', 'none'],
    ['да нет', 'none'],
    ['постоянный', 'permanent'],
    ['стационарный', 'permanent'],
    ['бетонный', 'permanent'],
    ['есть', 'permanent'],
    ['да', 'permanent'],
    ['есть пандус', 'permanent'],
    ['приставной', 'portable_available'],
    ['переносной', 'portable_available'],
    ['съёмный', 'portable_available'],
    ['Приставной, на месте', 'portable_available'],
    ['приставной по просьбе', 'portable_on_request'],
    ['выносят по просьбе', 'portable_on_request'],
    ['переносной, по звонку', 'portable_on_request'],
    ['подъёмник', 'lift'],
    ['Подъемник', 'lift'],
    ['платформа', 'lift'],
    ['нет, только приставной', 'portable_available'],
    ['постоянного нет, есть приставной', 'portable_available'],
    ['нет, но есть подъёмник', 'lift'],
    ['приставного нет', 'none'],
  ] as const)('«%s» → %s', (said, ramp) => {
    expect(parseRamp(said)).toBe(ramp);
  });

  it.each([[''], ['не знаю'], ['двенадцать'], ['аптека']])('«%s» → не разобрал', (said) => {
    expect(parseRamp(said)).toBeNull();
  });
});

describe('parseInsideBarriers: что мешает внутри', () => {
  const none = { insideSteps: false, narrowDoors: false, noElevator: false };

  it.each([
    ['ступени', { ...none, insideSteps: true }],
    ['да, ступени', { ...none, insideSteps: true }],
    ['лестница на второй этаж', { ...none, insideSteps: true }],
    ['порог', { ...none, insideSteps: true }],
    ['высокий порожек', { ...none, insideSteps: true }],
    ['узкие двери', { ...none, narrowDoors: true }],
    ['дверь узкая', { ...none, narrowDoors: true }],
    ['нет лифта', { ...none, noElevator: true }],
    ['без лифта', { ...none, noElevator: true }],
    ['лифта нет', { ...none, noElevator: true }],
    ['лифт не работает', { ...none, noElevator: true }],
    ['ступени и узкие двери', { ...none, insideSteps: true, narrowDoors: true }],
    ['Ступени, нет лифта', { ...none, insideSteps: true, noElevator: true }],
    ['ступени нет лифта', { ...none, insideSteps: true, noElevator: true }],
    ['ступени, узкие двери и нет лифта', { insideSteps: true, narrowDoors: true, noElevator: true }],
    ['ступеней нет, но двери узкие', { ...none, narrowDoors: true }],
    ['нет', none],
    ['Ничего', none],
    ['ничего не мешает', none],
    ['всё хорошо', none],
    ['да нет, всё нормально', none],
    ['ступеней нет, лифт есть', none],
    ['ступеней нет лифт есть', none],
    ['нет ступеней', none],
    ['двери не узкие', none],
  ] as const)('«%s»', (said, barriers) => {
    expect(parseInsideBarriers(said)).toEqual(barriers);
  });

  it.each([[''], ['да'], ['не знаю'], ['аптека'], ['двенадцать']])('«%s» → не понял', (said) => {
    expect(parseInsideBarriers(said)).toBeNull();
  });
});

describe('parseToiletAccess: доступен ли туалет', () => {
  it.each([
    ['да', 'yes'],
    ['доступен', 'yes'],
    ['Да, доступен', 'yes'],
    ['частично', 'partial'],
    ['не совсем', 'partial'],
    ['с трудом', 'partial'],
    ['да, но с трудом', 'partial'],
    ['нет', 'no'],
    ['недоступен', 'no'],
    ['не доступен', 'no'],
    ['узко', 'no'],
    ['там узко, не заехать', 'no'],
    ['да нет', 'no'],
  ] as const)('«%s» → %s', (said, access) => {
    expect(parseToiletAccess(said)).toBe(access);
  });

  it.each([[''], ['не знаю'], ['двенадцать']])('«%s» → не разобрал', (said) => {
    expect(parseToiletAccess(said)).toBeNull();
  });
});

describe('matchField: какое поле поправить', () => {
  const fields = [
    { key: 'steps', words: ['ступен'] },
    { key: 'stepHeight', words: ['высот'] },
    { key: 'door', words: ['двер', 'ширин'] },
    { key: 'ramp', words: ['пандус', 'подъёмник'] },
  ] as const;

  it.each([
    ['исправь высоту', 'stepHeight'],
    ['Высота не та', 'stepHeight'],
    ['дверь не та', 'door'],
    ['ширину поправь', 'door'],
    ['ступени', 'steps'],
    ['ступенек не две, а три', 'steps'],
    ['пандус', 'ramp'],
    ['Подъемник!', 'ramp'],
    ['высоту и дверь', 'stepHeight'],
  ] as const)('«%s» → %s', (said, key) => {
    expect(matchField(said, fields)).toBe(key);
  });

  it.each([[''], ['нет'], ['изменить'], ['название']])('«%s» → null', (said) => {
    expect(matchField(said, fields)).toBeNull();
  });
});
