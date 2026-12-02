import { lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapLegend } from './map/MapLegend';
import { MapLibreMap } from './map/MapLibreMap';
import { MapHeader } from './MapHeader';
import { MapFooter } from './MapFooter';
import { ControlNameTips, MapTour, hasSeenTour, type TourShow } from './MapTour';
import { MapFilters } from './MapFilters';
import { MenuOverlay } from './MenuOverlay';
import { PlaceSheet, type PlaceSheetState } from './PlaceSheet';
import { EmailOtpSheet } from './EmailOtpSheet';
import { PublicAddSheet } from './PublicAddSheet';
import { readDay, type DayEntry } from './mapper/dayLog';
import {
  applyPlaceFilters,
  fetchPlaceById,
  fetchPublishedPlaces,
  publicPlaceFromSubmission,
  upsertPublicPlace,
  type PlaceFilters,
  type PublicPlace,
  type StatusFilter,
  hasActiveFilters,
} from '../services/places';
import type { SubmitPublicPlaceResult } from '../services/submit-place';
import {
  maskEmailDomain,
  rememberedIdentity,
  signOutPublicUser,
  subscribePublicAuth,
} from '../services/publicAuth';
import {
  canModerate,
  countMyPending,
  fetchMapperAccount,
  fetchModerationQueue,
  type MapperAccount,
} from '../services/moderation';
import { getMapperOutbox } from '../services/mapper-outbox';
import { isSupabaseConfigured } from '../services/supabase';
import type { Place } from '../types';
import { MOOD_EVENT, currentMood, currentSkin, setMapScreen } from '../utils/skin';
import { canUseLive } from '../services/assistantApi';
import { BrandMark } from './BrandMark';
import { ModuleBoundary } from '../modules/ModuleBoundary';
import { useModuleFlags } from '../modules/useModuleFlags';
import type { MapperScreen } from '../modules/mapper/MapperModule';

// Модули грузятся отдельными кусками кода: основа открывается и без них.
const MapperModule = lazy(() => import('../modules/mapper/MapperModule'));

function toMapPlace(place: PublicPlace): Place {
  return {
    id: place.id,
    name: place.name,
    category: place.category,
    lat: place.lat,
    lng: place.lng,
    status: place.status,
    stepsCount: place.stepsCount,
    stepHeightCm: place.stepHeightCm,
    rampType: place.rampType,
    doorWidthCm: place.doorWidthCm,
    entranceNotes: place.entranceNotes,
    toiletExists: place.toiletExists,
    toiletAccessible: place.toiletAccessible,
    parking: place.parking,
    comment: place.comment,
    osmTags: place.osmTags,
    moderationStatus: place.moderationStatus,
    source: place.source as Place['source'],
    createdBy: place.createdBy,
    createdAt: place.createdAt,
    updatedAt: place.updatedAt,
    mainPhoto: place.facadePhotoUrl ?? undefined,
  };
}

export function PublicMap() {
  // В оболочке «живой интерфейс» светлое по умолчанию, тёмное — только настроение «Ночь».
  const livingSkin = currentSkin() === 'living';
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (livingSkin) return currentMood() === 'night' ? 'dark' : 'light';
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  });

  useEffect(() => {
    if (!livingSkin) return;
    const onMood = () => setTheme(currentMood() === 'night' ? 'dark' : 'light');
    window.addEventListener(MOOD_EVENT, onMood);
    return () => window.removeEventListener(MOOD_EVENT, onMood);
  }, [livingSkin]);
  const [places, setPlaces] = useState<PublicPlace[]>([]);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [sheetPlace, setSheetPlace] = useState<PublicPlace | null>(null);
  const [sheetState, setSheetState] = useState<PlaceSheetState>('idle');
  const [sheetError, setSheetError] = useState<string | undefined>();
  const [menuOpen, setMenuOpen] = useState(false);
  // Путеводитель при первом входе: ждёт, пока карта поставит свои кнопки.
  const [tourOpen, setTourOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<PlaceFilters>(() => ({
    categories: [],
    status: 'all',
    query: typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('q')?.trim() ?? '' : '',
  }));
  const [cabinetNote, setCabinetNote] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  // Модули включаются и выключаются флагом (src/modules/registry.ts); выключенный модуль основа не рисует.
  const moduleFlags = useModuleFlags();
  // «Пандусы» — отдельное приложение Stopgap; флаг гасит ссылки на него.
  const rampsOn = moduleFlags.ramps;
  // Путь картографа — единственный путь добавления (решение Алхаса 25.11, два
  // сценария). Раньше он открывался только адресом ?mapper=1, и без этой
  // приставки (возврат из Stopgap, своя закладка) всплывал старый мастер в
  // четыре шага (Алхас, 1.12). Теперь его выключает только флаг модуля.
  const mapperEnabled = moduleFlags.mapper;
  // Какой экран модуля «картограф» открыт: путь, кабинет или очередь проверки.
  const [mapperScreen, setMapperScreen] = useState<MapperScreen | null>(null);
  const mapperOpen = mapperScreen === 'flow';
  const dayOpen = mapperScreen === 'day';
  const queueOpen = mapperScreen === 'queue';
  const [dayEntries, setDayEntries] = useState<DayEntry[]>(() => (mapperEnabled ? readDay() : []));
  const [flowKey, setFlowKey] = useState(0);
  // Предварительный замер из разговора координатора с помощником.
  const getCenterRef = useRef<(() => { lat: number; lng: number } | null) | null>(null);
  // Кто входил на этом устройстве и не выходил, известно сразу, без сети: окно
  // входа такому человеку не показывается (слово Алхаса 30.11).
  const [authEmail, setAuthEmail] = useState<string | null>(() => rememberedIdentity()?.email ?? null);
  // Идентификатор вошедшего: к нему привязаны объекты, ждущие отправки на устройстве.
  const [authUserId, setAuthUserId] = useState<string | null>(() => rememberedIdentity()?.id ?? null);
  // Сессия прочитана и годна: до этого сервер о человеке не спрашиваем.
  const [sessionLive, setSessionLive] = useState(false);
  // Первое слово о входе получено: «ещё читаем» и «нет связи» теперь различимы.
  const [authSettled, setAuthSettled] = useState(false);
  const [waitingCount, setWaitingCount] = useState(0);
  // Свои объекты на проверке: число на кнопке «Кабинет».
  const [reviewCount, setReviewCount] = useState(0);
  const [reviewTick, setReviewTick] = useState(0);
  const [outboxNote, setOutboxNote] = useState<string | null>(null);
  const [pendingAddAfterAuth, setPendingAddAfterAuth] = useState(false);
  // Путь картографа: куда вести после входа и кто вошёл.
  const [pendingMapperAfterAuth, setPendingMapperAfterAuth] = useState<'flow' | 'cabinet' | null>(null);
  const [account, setAccount] = useState<MapperAccount | null>(null);
  const [accountFailed, setAccountFailed] = useState(false);
  // Профиль не загрузился: следующее открытие кабинета читает его заново.
  const [profileAttempt, setProfileAttempt] = useState(0);
  const [queueCount, setQueueCount] = useState<number | null>(null);
  const [authSheetKey, setAuthSheetKey] = useState(0);
  const [addSheetKey, setAddSheetKey] = useState(0);

  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const filterButtonRef = useRef<HTMLButtonElement | null>(null);
  const markerButtonsRef = useRef<Record<string, HTMLButtonElement>>({});
  const pendingMarkerFocusRef = useRef<string | null>(null);

  useEffect(() => {
    document.documentElement.className = theme;
  }, [theme]);

  useEffect(
    () =>
      subscribePublicAuth(({ identity, live }) => {
        setAuthEmail(identity?.email ?? null);
        setAuthUserId(identity?.id ?? null);
        setSessionLive(live);
        setAuthSettled(true);
        // Вход пропал: кабинет и очередь без человека не показываются.
        if (!identity) setMapperScreen((screen) => (screen === 'flow' ? screen : null));
      }),
    [],
  );

  // Профиль нужен только пути картографа: роль решает, показывать ли очередь проверки.
  useEffect(() => {
    if (!mapperEnabled || !authEmail || !sessionLive) return;
    let cancelled = false;
    void fetchMapperAccount()
      .then(async (next) => {
        if (cancelled) return;
        setAccount(next);
        setAccountFailed(next == null);
        if (!canModerate(next?.role)) {
          setQueueCount(null);
          return;
        }
        const queue = await fetchModerationQueue();
        if (!cancelled) setQueueCount(queue.length);
      })
      .catch(() => {
        // Кабинет скажет, что не загрузился; путь добавления от этого не зависит.
        if (!cancelled) {
          setAccount(null);
          setAccountFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [mapperEnabled, authEmail, sessionLive, profileAttempt]);

  // Отложенные объекты уходят сами: при открытии карты, при возврате связи
  // и когда сессия обновилась после слабой сети.
  useEffect(() => {
    if (!mapperEnabled || !authUserId || !sessionLive) return;
    let cancelled = false;
    const flush = () => {
      void getMapperOutbox()
        .flush(authUserId, { auto: true })
        .then((result) => {
          if (cancelled) return;
          setWaitingCount(result.left.length);
          if (result.sent > 0) {
            setOutboxNote(`Ушло на проверку: ${result.sent}`);
            setReviewTick((n) => n + 1);
          }
        })
        .catch(() => undefined);
    };
    flush();
    window.addEventListener('online', flush);
    return () => {
      cancelled = true;
      window.removeEventListener('online', flush);
    };
  }, [mapperEnabled, authUserId, sessionLive]);

  // Счётчик на кнопке кабинета обновляется, когда человек вернулся на карту.
  useEffect(() => {
    if (!mapperEnabled || !authUserId || mapperOpen || dayOpen) return;
    let cancelled = false;
    void getMapperOutbox()
      .list(authUserId)
      .then((list) => {
        if (!cancelled) setWaitingCount(list.length);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mapperEnabled, authUserId, mapperOpen, dayOpen]);

  // Сколько своих объектов на проверке. Пересчитывается при входе, при возврате
  // на карту из шагов, кабинета и очереди и когда отложенное ушло само.
  useEffect(() => {
    if (!mapperEnabled || !authUserId || !sessionLive || mapperOpen || dayOpen || queueOpen) return;
    let cancelled = false;
    void countMyPending(authUserId)
      .then((count) => {
        if (!cancelled) setReviewCount(count);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mapperEnabled, authUserId, sessionLive, mapperOpen, dayOpen, queueOpen, reviewTick]);

  const shownWaiting = authUserId ? waitingCount : 0;
  const shownReview = authUserId ? reviewCount : 0;

  // После выхода прежний профиль не показывается, даже пока состояние не сброшено.
  const shownAccount = authEmail ? account : null;
  const shownQueueCount = authEmail ? queueCount : null;

  const reloadPlaces = useCallback(async () => {
    const data = await fetchPublishedPlaces();
    setPlaces(data);
    setLoadState('ready');
    setLoadError(null);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadPlaces() {
      if (!isSupabaseConfigured()) {
        if (!cancelled) {
          setLoadState('error');
          setLoadError('Нет конфигурации Supabase. Проверьте VITE_SUPABASE_URL и VITE_SUPABASE_ANON_KEY.');
        }
        return;
      }

      if (!cancelled) setLoadState('loading');
      try {
        const data = await fetchPublishedPlaces();
        if (!cancelled) {
          setPlaces(data);
          setLoadState('ready');
          setLoadError(null);
        }
      } catch (error) {
        if (!cancelled) {
          setLoadState('error');
          setLoadError(error instanceof Error ? error.message : 'Не удалось загрузить карту');
        }
      }
    }

    void loadPlaces();
    return () => {
      cancelled = true;
    };
  }, [loadAttempt]);

  const visiblePlaces = useMemo(
    () => applyPlaceFilters(places, filters).map(toMapPlace),
    [places, filters],
  );

  useEffect(() => {
    const placeId = pendingMarkerFocusRef.current;
    if (!placeId || selectedPlaceId !== null) return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const marker = markerButtonsRef.current[placeId];
        if (!marker) return;
        pendingMarkerFocusRef.current = null;
        marker.focus();
      });
    });
  }, [selectedPlaceId, visiblePlaces]);

  const closeSheet = useCallback(() => {
    setSelectedPlaceId(null);
    setSheetPlace(null);
    setSheetState('idle');
    setSheetError(undefined);
  }, []);

  const openPlaceSheet = useCallback(async (placeId: string) => {
    setSelectedPlaceId(placeId);
    setSheetState('loading');
    setSheetError(undefined);
    const cached = places.find((item) => item.id === placeId) ?? null;
    setSheetPlace(cached);
    try {
      const fresh = await fetchPlaceById(placeId);
      if (!fresh) {
        setSheetState('error');
        setSheetError('Место не найдено или скрыто');
        return;
      }
      setSheetPlace(fresh);
      setSheetState(fresh.facadePhotoError ? 'partial' : 'idle');
    } catch (error) {
      if (cached) {
        setSheetPlace(cached);
        setSheetState('partial');
      } else {
        setSheetState('error');
        setSheetError(error instanceof Error ? error.message : 'Не удалось загрузить место');
      }
    }
  }, [places]);


  const handleMarkerButton = useCallback((placeId: string, button: HTMLButtonElement | null) => {
    if (button) {
      markerButtonsRef.current[placeId] = button;
    } else {
      delete markerButtonsRef.current[placeId];
    }
  }, []);

  const handleApplyStatus = (status: StatusFilter) => {
    setFilters((current) => ({ ...current, status }));
    setFiltersOpen(false);
    filterButtonRef.current?.focus();
  };

  const beginAddFlow = useCallback(() => {
    if (authEmail) {
      setAddSheetKey((key) => key + 1);
      setAddOpen(true);
      return;
    }
    setPendingAddAfterAuth(true);
    setAuthSheetKey((key) => key + 1);
    setAuthOpen(true);
  }, [authEmail]);

  const requestMapperSignIn = useCallback((target: 'flow' | 'cabinet') => {
    setPendingMapperAfterAuth(target);
    setAuthSheetKey((key) => key + 1);
    setAuthOpen(true);
  }, []);

  const beginMapperFlow = useCallback(() => {
    // Объект уходит на сервер от имени человека, поэтому вход нужен до первого шага:
    // иначе картограф заполнит карточку и упрётся в отказ на последнем.
    if (authEmail) {
      setMapperScreen('flow');
      return;
    }
    requestMapperSignIn('flow');
  }, [authEmail, requestMapperSignIn]);

  /** «Добавить локацию» из меню: сразу добавление. */
  const handleMenuAddLocation = useCallback(() => {
    setMenuOpen(false);
    if (mapperEnabled) beginMapperFlow();
    else beginAddFlow();
  }, [beginAddFlow, beginMapperFlow, mapperEnabled]);

  // Карта во весь экран: пока открыта сама карта, полосы браузера берут её цвет.
  const mapOnScreen = livingSkin && loadState === 'ready' && mapperScreen === null;
  useEffect(() => {
    if (!mapOnScreen) return;
    setMapScreen(true);
    return () => setMapScreen(false);
  }, [mapOnScreen]);

  const handleCabinet = useCallback(() => {
    if (mapperEnabled) {
      // Слово Алхаса 30.11: промежуточного экрана «Войдите…» нет, без входа
      // «Кабинет» сразу открывает окно входа, после кода ведёт в кабинет.
      if (authEmail) {
        // Профиль в прошлый раз не загрузился: открытие кабинета читает его заново.
        if (accountFailed) {
          setAccountFailed(false);
          setProfileAttempt((n) => n + 1);
        }
        setMapperScreen('day');
      } else {
        requestMapperSignIn('cabinet');
      }
      return;
    }
    // Уже вошёл — сразу открываем форму: добавить место можно один раз,
    // и человек, зашедший в кабинет, приходит именно за этим.
    if (authEmail) {
      setAddSheetKey((key) => key + 1);
      setAddOpen(true);
      return;
    }
    // Вход ради самого входа никому не нужен: после подтверждения кода
    // ведём к форме, а не оставляем на карте без пути дальше.
    setPendingAddAfterAuth(true);
    setAuthSheetKey((key) => key + 1);
    setAuthOpen(true);
  }, [accountFailed, authEmail, mapperEnabled, requestMapperSignIn]);

  // Знакомство: кружок на шаге открывается по-настоящему и показывает своё.
  // Знакомство начинается, когда карта и места уже на экране.
  useEffect(() => {
    if (loadState !== 'ready' || hasSeenTour()) return;
    const id = window.setTimeout(() => setTourOpen(true), 1500);
    return () => window.clearTimeout(id);
  }, [loadState]);

  const tourShow = useCallback(
    (show: TourShow, target: HTMLElement | null) => {
      if (show === 'place') {
        // Открывается то самое место, на которое показывала выноска.
        const shownId = target?.dataset.placeId;
        const place = visiblePlaces.find((item) => String(item.id) === shownId) ?? visiblePlaces[0];
        if (place) void openPlaceSheet(place.id);
      } else if (show === 'search') setFiltersOpen(true);
      else if (show === 'menu') setMenuOpen(true);
      else if (show === 'view') {
        const toggle = document.querySelector<HTMLButtonElement>('.map-view-controls:not(.is-open) .map-view-toggle');
        toggle?.click();
      } else if (show === 'add') handleMenuAddLocation();
      else if (show === 'cabinet') handleCabinet();
    },
    [handleCabinet, handleMenuAddLocation, openPlaceSheet, visiblePlaces],
  );

  const tourHide = useCallback(() => {
    setMenuOpen(false);
    setFiltersOpen(false);
    closeSheet();
    setAuthOpen(false);
    setAddOpen(false);
    setPendingAddAfterAuth(false);
    setPendingMapperAfterAuth(null);
    setMapperScreen(null);
    document.querySelector<HTMLButtonElement>('.map-view-controls.is-open .map-view-toggle')?.click();
  }, [closeSheet]);

  const handleAuthVerified = useCallback(() => {
    setAuthOpen(false);
    if (pendingMapperAfterAuth) {
      const target = pendingMapperAfterAuth;
      setPendingMapperAfterAuth(null);
      if (target === 'flow') setMapperScreen('flow');
      else setMapperScreen('day');
      return;
    }
    if (pendingAddAfterAuth) {
      setPendingAddAfterAuth(false);
      setAddSheetKey((key) => key + 1);
      setAddOpen(true);
    }
  }, [pendingAddAfterAuth, pendingMapperAfterAuth]);

  const handlePlaceSubmitted = useCallback(
    async (result: SubmitPublicPlaceResult) => {
      setAddOpen(false);
      const immediatePlace = result.place ?? publicPlaceFromSubmission(result.snapshot);

      // Карта должна обновиться сразу: ждать полной перезагрузки списка нельзя.
      // Берём подтверждённые данные подачи (RPC-строка или снимок формы), не заглушки.
      setPlaces((current) => upsertPublicPlace(current, immediatePlace));

      try {
        await reloadPlaces();
      } catch {
        // DG-3: координаты и название — те, что человек только что отправил, не выдумка.
        setCabinetNote(
          'Место отправлено. Синхронизировать список сейчас не удалось — метка на карте по вашим данным.',
        );
      }

      setSelectedPlaceId(result.placeId);
      setSheetPlace(immediatePlace);
      setSheetState('loading');
      setSheetError(undefined);
      try {
        const fresh = await fetchPlaceById(result.placeId);
        if (!fresh) {
          setSheetState('partial');
          return;
        }
        setSheetPlace(fresh);
        setPlaces((current) => upsertPublicPlace(current, fresh));
        setSheetState(fresh.facadePhotoError ? 'partial' : 'idle');
      } catch {
        setSheetState('partial');
      }
    },
    [reloadPlaces],
  );

  if (loadState === 'loading') {
    return (
      <div className="public-loading" role="status">
        Загрузка карты…
      </div>
    );
  }

  if (loadState === 'error') {
    return (
      <div className="public-error" role="alert">
        <p>{loadError}</p>
        <button type="button" className="primary-btn" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
          Повторить
        </button>
      </div>
    );
  }

  return (
    <div className="public-map-shell">
      <MapHeader
        onOpenMenu={() => {
          setMenuOpen((open) => !open);
          setFiltersOpen(false);
        }}
        onOpenFilters={() => {
          setFiltersOpen(true);
          setMenuOpen(false);
        }}
        filterActive={hasActiveFilters(filters)}
        menuOpen={menuOpen}
        menuButtonRef={menuButtonRef}
        filterButtonRef={filterButtonRef}
      />

      <main className="public-map-main">
        <MapLibreMap
          places={visiblePlaces}
          selectedPlaceId={selectedPlaceId}
          theme={theme}
          onSelectPlace={(id) => void openPlaceSheet(id)}
          onClearSelection={closeSheet}
          useBrowserGeolocation
          onMarkerButton={handleMarkerButton}
          onCenterApi={(fn) => {
            getCenterRef.current = fn;
          }}
        />
        <MapLegend filters={filters} onChange={setFilters} />
        {/* В живой оболочке объект добавляет центральная кнопка, а число ждущих видно у входа в кабинет. */}
        {!livingSkin && mapperEnabled && !mapperOpen && !dayOpen && !queueOpen && (
          <div className="mapper-fab-row">
            <button type="button" className="mapper-day-btn" onClick={handleCabinet}>
              Сегодня · {dayEntries.length}
              {shownWaiting > 0 && <span className="mapper-day-wait"> · ждут {shownWaiting}</span>}
            </button>
            <button type="button" className="mapper-fab" onClick={beginMapperFlow}>
              + Добавить объект
            </button>
          </div>
        )}
        {mapperEnabled && mapperScreen && (
          <ModuleBoundary id="mapper" title="Добавить локацию" onDismiss={() => setMapperScreen(null)}>
            <MapperModule
              screen={mapperScreen}
              theme={theme}
              flowKey={flowKey}
              ownerId={authUserId}
              canLive={canUseLive(shownAccount?.role)}
              account={shownAccount}
              // Сессия не обновилась из-за связи: кабинет говорит об этом, а не ждёт молча.
              accountFailed={accountFailed || (authSettled && !sessionLive)}
              accountLabel={authEmail ? maskEmailDomain(authEmail) : null}
              queueCount={shownQueueCount}
              getCenter={() => getCenterRef.current?.() ?? null}
              onScreen={setMapperScreen}
              onAnother={() => setFlowKey((k) => k + 1)}
              onSaved={setDayEntries}
              onSignOut={() => {
                setMapperScreen(null);
                void signOutPublicUser();
              }}
              onQueueChanged={(left, published) => {
                setQueueCount(left);
                // Опубликованное сразу должно появиться на карте под очередью.
                if (published) void reloadPlaces().catch(() => undefined);
              }}
            />
          </ModuleBoundary>
        )}
        <MenuOverlay
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          onAddLocation={handleMenuAddLocation}
          rampsAvailable={rampsOn}
          returnFocusRef={menuButtonRef}
        />
        <MapFilters
          open={filtersOpen}
          filters={filters}
          onChange={setFilters}
          onClose={() => setFiltersOpen(false)}
          onApplyStatus={handleApplyStatus}
          returnFocusRef={filterButtonRef}
        />
        <PlaceSheet
          open={Boolean(selectedPlaceId)}
          place={sheetPlace}
          state={sheetState}
          errorMessage={sheetError}
          onClose={() => {
            pendingMarkerFocusRef.current = selectedPlaceId;
            closeSheet();
          }}
          onRetry={() => selectedPlaceId && void openPlaceSheet(selectedPlaceId)}
          showMeasure={rampsOn && mapperEnabled}
        />
        <EmailOtpSheet
          // Префикс обязателен: оба счётчика стартуют с нуля, и без него
          // соседние листы получают одинаковый key=0 — React ругается
          // на дубль, а сброс состояния одного задевает другой.
          key={`auth-${authSheetKey}`}
          open={authOpen}
          onClose={() => {
            setAuthOpen(false);
            setPendingAddAfterAuth(false);
            setPendingMapperAfterAuth(null);
          }}
          onVerified={handleAuthVerified}
        />
        <PublicAddSheet
          key={`add-${addSheetKey}`}
          open={addOpen}
          theme={theme}
          onClose={() => setAddOpen(false)}
          onSubmitted={(result) => void handlePlaceSubmitted(result)}
        />
      </main>

      {/* Одна кнопка на карте: она начинает тот же путь, что «Добавить локацию» в меню. */}
      {livingSkin && (
        <button type="button" className="lv-dome" aria-label="Добавить объект" onClick={handleMenuAddLocation}>
          <BrandMark size={34} />
        </button>
      )}

      <MapFooter
        onCabinet={handleCabinet}
        review={livingSkin && mapperEnabled ? shownReview : 0}
        waiting={livingSkin && mapperEnabled ? shownWaiting : 0}
      />

      {outboxNote && (
        <div className="public-toast" role="status">
          {outboxNote}
          <button type="button" className="public-toast-close" onClick={() => setOutboxNote(null)}>
            Закрыть
          </button>
        </div>
      )}

      {cabinetNote && (
        <div className="public-toast" role="status">
          {cabinetNote}
          {authEmail && (
            <button
              type="button"
              className="public-toast-close"
              onClick={() => void signOutPublicUser().then(() => setCabinetNote(null))}
            >
              Выйти
            </button>
          )}
          <button type="button" className="public-toast-close" onClick={() => setCabinetNote(null)}>
            Закрыть
          </button>
        </div>
      )}
      <ControlNameTips />
      {tourOpen && <MapTour onShow={tourShow} onHide={tourHide} onDone={() => setTourOpen(false)} />}
    </div>
  );
}
