declare const __BUILD_ID__: string | undefined;
declare const __BUILD_TIME__: string | undefined;

/**
 * Какая сборка открыта: короткий номер коммита и время сборки по Москве
 * (подставляет vite.config.ts). Вне сборки, например в тестах, значений нет.
 */
export const BUILD_LABEL: string =
  typeof __BUILD_ID__ === 'string' && typeof __BUILD_TIME__ === 'string' ? `${__BUILD_ID__} · ${__BUILD_TIME__}` : 'local';
