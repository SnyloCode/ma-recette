/* Ma Recette — accueil, comptage du jour, sommes rapides, fin de journée et sauvegarde locale */

(() => {
  'use strict';

  const MAX_ENTRY_DIGITS = 12;
  const MAX_QUICK_AMOUNTS = 9;
  const DEFAULT_QUICK_AMOUNTS = Object.freeze([100, 200, 500]);
  const STORAGE_KEY = 'ma-recette-state-v1';
  const SETTINGS_KEY = 'ma-recette-settings-v1';
  const STATE_VERSION = 2;
  const SETTINGS_VERSION = 1;
  const BACKUP_FORMAT = 'ma-recette-sauvegarde';
  const BACKUP_VERSION = 1;
  const MAX_BACKUP_FILE_BYTES = 5 * 1024 * 1024;
  const MAX_TIMESTAMP = 8640000000000000;
  const MAX_SHOP_NAME_LENGTH = 60;
  const MASKED_TOTAL = '••••••';
  const VALID_THEMES = Object.freeze(['green', 'dark', 'blue']);
  const THEME_LABELS = Object.freeze({
    green: 'Clair vert',
    dark: 'Sombre',
    blue: 'Bleu et blanc',
  });
  const THEME_META_COLORS = Object.freeze({
    green: '#ffffff',
    dark: '#101712',
    blue: '#ffffff',
  });

  const numberFormatter = new Intl.NumberFormat('fr-FR');
  const shareDateFormatter = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const timeFormatter = new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

  const formatNumber = (value) => numberFormatter.format(value);
  const formatFCFA = (value) => `${formatNumber(value)} F`;

  const SHORT_WEEKDAYS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
  const LONG_WEEKDAYS = [
    'Dimanche',
    'Lundi',
    'Mardi',
    'Mercredi',
    'Jeudi',
    'Vendredi',
    'Samedi',
  ];
  const SHORT_AMOUNT_UNITS = [
    { value: 1e15, suffix: 'Bd' },
    { value: 1e12, suffix: 'Bn' },
    { value: 1e9, suffix: 'Md' },
    { value: 1e6, suffix: 'M' },
    { value: 1e3, suffix: 'k' },
  ];

  /** Arrondit un montant à une décimale et retire « ,0 » si le résultat est entier. */
  function formatScaledAmount(scaled) {
    if (Number.isInteger(scaled)) {
      return String(scaled);
    }

    return scaled.toFixed(1).replace('.', ',');
  }

  /** Format court pour le graphique : 850, 2,2k, 77,5k… */
  function formatShortAmount(value) {
    if (value < 1000) {
      return String(Math.round(value));
    }

    for (let index = 0; index < SHORT_AMOUNT_UNITS.length; index++) {
      const unit = SHORT_AMOUNT_UNITS[index];

      if (value < unit.value) {
        continue;
      }

      let scaled = Math.round((value / unit.value) * 10) / 10;

      // 999 950 arrondi à 1 000k devient plus lisible en 1M.
      if (scaled >= 1000 && index > 0) {
        const nextUnit = SHORT_AMOUNT_UNITS[index - 1];
        scaled = Math.round((value / nextUnit.value) * 10) / 10;
        return `${formatScaledAmount(scaled)}${nextUnit.suffix}`;
      }

      return `${formatScaledAmount(scaled)}${unit.suffix}`;
    }

    return formatScaledAmount(value);
  }

  const isValidAmount = (value) => Number.isSafeInteger(value) && value > 0;
  const isValidTimestamp = (value) =>
    Number.isSafeInteger(value) && value >= 0 && value <= MAX_TIMESTAMP;
  const isValidId = (value) =>
    typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);

  /**
   * Valide les heures d'ajout optionnelles : un tableau de même longueur que
   * l'historique, avec un horodatage (ms) ou null pour une heure inconnue.
   */
  function parseHistoryTimes(value, historyLength) {
    if (!Array.isArray(value) || value.length !== historyLength) {
      return { valid: false, times: null };
    }

    let hasTime = false;
    const times = [];

    for (const timestamp of value) {
      if (timestamp === null) {
        times.push(null);
        continue;
      }

      if (!isValidTimestamp(timestamp)) {
        return { valid: false, times: null };
      }

      hasTime = true;
      times.push(timestamp);
    }

    return { valid: true, times: hasTime ? times : null };
  }

  function isValidDateString(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return false;
    }

    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));

    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }

  /** Ajuste la taille d'un texte pour qu'il reste dans son conteneur. */
  function fitText(text, maxCqw, budgetCqw) {
    let widthInEm = 0;

    for (const char of text) {
      if (/\s/.test(char)) {
        widthInEm += 0.26;
      } else if (/\d/.test(char)) {
        widthInEm += 0.6;
      } else if (char === 'F') {
        widthInEm += 0.64;
      } else {
        widthInEm += 0.54;
      }
    }

    return Math.min(maxCqw, budgetCqw / Math.max(widthInEm, 0.01));
  }

  function setFitVariable(element, variableName, text, maxCqw, budgetCqw) {
    element.style.setProperty(
      variableName,
      `${fitText(text, maxCqw, budgetCqw).toFixed(2)}cqw`
    );
  }

  function createDayId() {
    return `day-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
  }

  function getTodayString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  /* ---------- Sauvegarde locale ---------- */

  function createDefaultState() {
    return {
      version: STATE_VERSION,
      currentDay: null,
      days: [],
      quickAmounts: [...DEFAULT_QUICK_AMOUNTS],
    };
  }

  function parseQuickAmounts(value) {
    if (
      !Array.isArray(value) ||
      value.length > MAX_QUICK_AMOUNTS ||
      !value.every(isValidAmount) ||
      new Set(value).size !== value.length
    ) {
      return null;
    }

    return value.slice().sort((a, b) => a - b);
  }

  /** Valide le format actuel : journée en cours + historique des journées. */
  function parseNewState(data) {
    if (data.version !== STATE_VERSION) {
      return null;
    }

    const quickAmounts = parseQuickAmounts(data.quickAmounts);

    if (!quickAmounts || !Array.isArray(data.days)) {
      return null;
    }

    const days = [];
    const dayIds = new Set();

    for (const rawDay of data.days) {
      if (!rawDay || typeof rawDay !== 'object' || Array.isArray(rawDay)) {
        return null;
      }

      const { id, date, total } = rawDay;

      if (
        !isValidId(id) ||
        dayIds.has(id) ||
        !isValidDateString(date) ||
        !isValidAmount(total)
      ) {
        return null;
      }

      const savedDay = { id, date, total };
      if ('history' in rawDay) {
        if (!Array.isArray(rawDay.history) || !rawDay.history.every(isValidAmount)) return null;
        const historySum = rawDay.history.reduce((sum, amount) => sum + amount, 0);
        if (historySum !== total) return null;
        savedDay.history = rawDay.history.slice();
      }
      if ('historyTimes' in rawDay) {
        const parsedTimes = parseHistoryTimes(rawDay.historyTimes, savedDay.history?.length ?? 0);
        if (!parsedTimes.valid) return null;
        savedDay.historyTimes = parsedTimes.times;
      }
      for (const timeKey of ['startedAt', 'finishedAt']) {
        if (timeKey in rawDay) {
          if (!isValidTimestamp(rawDay[timeKey])) return null;
          savedDay[timeKey] = rawDay[timeKey];
        }
      }

      dayIds.add(id);
      days.push(savedDay);
    }

    let currentDay = null;

    if (data.currentDay !== null) {
      const rawDay = data.currentDay;

      if (!rawDay || typeof rawDay !== 'object' || Array.isArray(rawDay)) {
        return null;
      }

      const { id, total, history, status } = rawDay;
      if ('startedAt' in rawDay && !isValidTimestamp(rawDay.startedAt)) return null;

      if (!isValidId(id) || !Number.isSafeInteger(total) || total < 0) {
        return null;
      }

      if (!Array.isArray(history) || !history.every(isValidAmount)) {
        return null;
      }

      const historySum = history.reduce((sum, amount) => sum + amount, 0);

      if (!Number.isSafeInteger(historySum) || historySum !== total) {
        return null;
      }

      let historyTimes = null;

      if ('historyTimes' in rawDay) {
        const parsedTimes = parseHistoryTimes(
          rawDay.historyTimes,
          history.length
        );

        if (!parsedTimes.valid) {
          return null;
        }

        historyTimes = parsedTimes.times;
      }

      if (status !== 'active' && status !== 'finished') {
        return null;
      }

      const existingDay = days.find((entry) => entry.id === id);

      if (status === 'active') {
        // Une journée en cours ne figure pas dans l'historique des journées terminées.
        if (existingDay) {
          return null;
        }
      } else if (total === 0) {
        if (existingDay) {
          return null;
        }
      } else if (!existingDay || existingDay.total !== total) {
        return null;
      }

      currentDay = {
        id,
        total,
        history: history.slice(),
        status,
        ...(Number.isSafeInteger(rawDay.startedAt) ? { startedAt: rawDay.startedAt } : {}),
      };

      if (historyTimes) {
        currentDay.historyTimes = historyTimes;
      }
    }

    return {
      version: STATE_VERSION,
      currentDay,
      days,
      quickAmounts,
    };
  }

  /**
   * Ancien format (avant l'accueil et la fin de journée) :
   * { total, history, quickAmounts }. La journée en cours est conservée.
   */
  function parseLegacyState(data) {
    if (
      !data ||
      typeof data !== 'object' ||
      Array.isArray(data) ||
      !('total' in data) ||
      !('history' in data) ||
      !('quickAmounts' in data)
    ) {
      return null;
    }

    const { total, history, quickAmounts } = data;

    if (!Number.isSafeInteger(total) || total < 0) {
      return null;
    }

    if (!Array.isArray(history) || !history.every(isValidAmount)) {
      return null;
    }

    const historySum = history.reduce((sum, amount) => sum + amount, 0);

    if (!Number.isSafeInteger(historySum) || historySum !== total) {
      return null;
    }

    const parsedQuickAmounts = parseQuickAmounts(quickAmounts);

    if (!parsedQuickAmounts) {
      return null;
    }

    return {
      version: STATE_VERSION,
      currentDay:
        total > 0
          ? {
              id: createDayId(),
              total,
              history: history.slice(),
              status: 'active',
            }
          : null,
      days: [],
      quickAmounts: parsedQuickAmounts,
    };
  }

  /* ---------- Paramètres locaux ---------- */

  function createDefaultSettings() {
    return {
      version: SETTINGS_VERSION,
      theme: 'green',
      showRecord: true,
      hideTotal: false,
      vibration: false,
      shopName: '',
    };
  }

  /** Valide des paramètres complets ; renvoie null si un champ est invalide. */
  function parseSettings(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }

    if (raw.version !== SETTINGS_VERSION) {
      return null;
    }

    const { theme, showRecord, hideTotal, vibration, shopName } = raw;

    if (
      !VALID_THEMES.includes(theme) ||
      typeof showRecord !== 'boolean' ||
      typeof hideTotal !== 'boolean' ||
      typeof vibration !== 'boolean' ||
      typeof shopName !== 'string' ||
      shopName.length > MAX_SHOP_NAME_LENGTH
    ) {
      return null;
    }

    return {
      version: SETTINGS_VERSION,
      theme,
      showRecord,
      hideTotal,
      vibration,
      shopName,
    };
  }

  function loadSettings() {
    let raw = null;

    try {
      raw = window.localStorage.getItem(SETTINGS_KEY);
    } catch {
      return createDefaultSettings();
    }

    if (raw === null) {
      return createDefaultSettings();
    }

    try {
      return parseSettings(JSON.parse(raw)) || createDefaultSettings();
    } catch {
      return createDefaultSettings();
    }
  }

  function persistSettings() {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Stockage indisponible ou plein : les réglages restent en mémoire.
    }
  }

  function normalizeShopName(value) {
    return String(value).replace(/\s+/g, ' ').trim();
  }

  function applyTheme() {
    const theme = settings.theme;
    const root = document.documentElement;

    if (theme === 'dark' || theme === 'blue') {
      root.dataset.theme = theme;
    } else {
      delete root.dataset.theme;
    }

    const meta = document.querySelector('meta[name="theme-color"]');

    if (meta) {
      meta.setAttribute('content', THEME_META_COLORS[theme] || '#ffffff');
    }
  }

  function updateTotalToggleUi() {
    const hidden = settings.hideTotal;
    const label = hidden ? 'Afficher le total' : 'Masquer le total';

    toggleTotalBtn.setAttribute('aria-pressed', String(hidden));
    toggleTotalBtn.setAttribute('aria-label', label);
    toggleTotalBtn.title = label;
    toggleTotalBtn.classList.toggle('is-masked', hidden);
  }

  function syncSettingsUi() {
    for (const radio of themeRadios) {
      radio.checked = radio.value === settings.theme;
    }

    showRecordToggle.checked = settings.showRecord;
    hideTotalToggle.checked = settings.hideTotal;

    const vibrationSupported = typeof navigator.vibrate === 'function';
    vibrationToggle.disabled = !vibrationSupported;
    vibrationToggle.checked = vibrationSupported && settings.vibration;
    vibrationRow.classList.toggle('is-disabled', !vibrationSupported);
    vibrationHint.textContent = vibrationSupported
      ? 'Active une courte vibration à chaque montant ajouté.'
      : 'Non pris en charge sur cet appareil.';

    if (document.activeElement !== shopNameInput) {
      shopNameInput.value = settings.shopName;
    }

    updateTotalToggleUi();
  }

  function applySettings() {
    applyTheme();
    syncSettingsUi();
  }

  function parseStoredState(raw) {
    if (typeof raw !== 'string') {
      return null;
    }

    let data;

    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return null;
    }

    if (data.version === STATE_VERSION) {
      return parseNewState(data);
    }

    return parseLegacyState(data);
  }

  /** Crée le contenu JSON d'une sauvegarde complète (données et réglages). */
  function createBackupJson() {
    return JSON.stringify(
      {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        exportedAt: new Date().toISOString(),
        data: state,
        settings: { ...settings },
      },
      null,
      2
    );
  }

  /**
   * Valide un fichier de sauvegarde et renvoie l'état normalisé à restaurer,
   * accompagné des réglages s'ils sont présents dans le fichier.
   * Accepte le format exporté par l'application ainsi qu'un état Ma Recette seul.
   */
  function parseBackupPayload(raw) {
    if (typeof raw !== 'string' || raw.trim() === '') {
      return null;
    }

    let payload;

    try {
      payload = JSON.parse(raw);
    } catch {
      return null;
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return null;
    }

    let data = payload;
    let restoredSettings = null;

    if ('format' in payload) {
      if (
        payload.format !== BACKUP_FORMAT ||
        payload.version !== BACKUP_VERSION ||
        !payload.data ||
        typeof payload.data !== 'object' ||
        Array.isArray(payload.data)
      ) {
        return null;
      }

      if ('settings' in payload) {
        restoredSettings = parseSettings(payload.settings);

        if (!restoredSettings) {
          return null;
        }
      }

      data = payload.data;
    }

    const restoredState =
      data.version === STATE_VERSION
        ? parseNewState(data)
        : parseLegacyState(data);

    if (!restoredState) {
      return null;
    }

    return { state: restoredState, settings: restoredSettings };
  }

  function loadState() {
    let raw = null;

    try {
      raw = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      return createDefaultState();
    }

    if (raw === null) {
      return createDefaultState();
    }

    return parseStoredState(raw) || createDefaultState();
  }

  function persistState() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Stockage indisponible ou plein : l'application continue en mémoire.
    }
  }

  /* ---------- Éléments de l'interface ---------- */

  const app = document.getElementById('app');
  const liveRegion = document.getElementById('liveRegion');

  // Accueil
  const homeScreen = document.getElementById('homeScreen');
  const homeRecordCard = document.getElementById('homeRecordCard');
  const homeRecordValue = document.getElementById('homeRecordValue');
  const homeRecordHint = document.getElementById('homeRecordHint');
  const startDayBtn = document.getElementById('startDayBtn');
  const openStatsBtn = document.getElementById('openStatsBtn');
  const openSettingsBtn = document.getElementById('openSettingsBtn');
  const restoreFileInput = document.getElementById('restoreFileInput');
  const backupMessage = document.getElementById('backupMessage');

  // Écran Mes statistiques
  const statsScreen = document.getElementById('statsScreen');
  const closeStatsBtn = document.getElementById('closeStatsBtn');
  const allDaysScreen = document.getElementById('allDaysScreen');
  const closeAllDaysBtn = document.getElementById('closeAllDaysBtn');
  const allDaysTotal = document.getElementById('allDaysTotal');
  const allDaysCount = document.getElementById('allDaysCount');
  const allDaysList = document.getElementById('allDaysList');
  const allDaysEmpty = document.getElementById('allDaysEmpty');
  const menuSettingsBtn = document.getElementById('menuSettingsBtn');
  const menuAllDaysBtn = document.getElementById('menuAllDaysBtn');
  const appOptionsMenu = document.getElementById('appOptionsMenu');
  const weekChartCards = Array.from(
    document.querySelectorAll('.week-chart-card')
  );

  // Écran principal
  const dayScreen = document.getElementById('dayScreen');
  const ringWrap = document.getElementById('ringWrap');
  const ringProgress = document.getElementById('ringProgress');
  const ringDivider = document.getElementById('ringDivider');
  const totalDisplay = document.getElementById('totalDisplay');
  const toggleTotalBtn = document.getElementById('toggleTotalBtn');
  const recordStatus = document.getElementById('recordStatus');
  const undoBtn = document.getElementById('undoBtn');
  const undoAmount = document.getElementById('undoAmount');
  const openKeypadBtn = document.getElementById('openKeypadBtn');
  const openHistoryBtn = document.getElementById('openHistoryBtn');
  const finishDayBtn = document.getElementById('finishDayBtn');

  const quickTitle = document.getElementById('quickTitle');
  const quickCount = document.getElementById('quickCount');
  const editQuickBtn = document.getElementById('editQuickBtn');
  const quickEditActions = document.getElementById('quickEditActions');
  const addQuickBtn = document.getElementById('addQuickBtn');
  const doneEditBtn = document.getElementById('doneEditBtn');
  const quickAdds = document.getElementById('quickAdds');

  // Écran Journée terminée
  const summaryScreen = document.getElementById('summaryScreen');
  const summaryTotal = document.getElementById('summaryTotal');
  const summaryZeroNote = document.getElementById('summaryZeroNote');
  const summaryCount = document.getElementById('summaryCount');
  const summaryAverage = document.getElementById('summaryAverage');
  const summaryDiff = document.getElementById('summaryDiff');
  const summaryDiffArrow = document.getElementById('summaryDiffArrow');
  const summaryDiffText = document.getElementById('summaryDiffText');
  const summaryOldRecord = document.getElementById('summaryOldRecord');
  const summaryComparisonDivider = document.getElementById(
    'summaryComparisonDivider'
  );
  const summaryComparison = document.getElementById('summaryComparison');
  const shareDayBtn = document.getElementById('shareDayBtn');
  const shareMessage = document.getElementById('shareMessage');
  const closeSummaryBtn = document.getElementById('closeSummaryBtn');
  const resumeDayBtn = document.getElementById('resumeDayBtn');

  // Confirmation de fin de journée
  const finishOverlay = document.getElementById('finishOverlay');
  const finishDialog = document.getElementById('finishDialog');
  const finishDialogTotal = document.getElementById('finishDialogTotal');
  const finishDialogMessage = document.getElementById('finishDialogMessage');
  const finishCancelBtn = document.getElementById('finishCancelBtn');
  const finishSubmitBtn = document.getElementById('finishSubmitBtn');

  // Historique du jour et confirmation de modification/suppression
  const historyOverlay = document.getElementById('historyOverlay');
  const historyDialog = document.getElementById('historyDialog');
  const historySummary = document.getElementById('historySummary');
  const closeHistoryBtn = document.getElementById('closeHistoryBtn');
  const historyList = document.getElementById('historyList');
  const historyEmpty = document.getElementById('historyEmpty');
  const historyConfirmOverlay = document.getElementById(
    'historyConfirmOverlay'
  );
  const historyConfirmDialog = document.getElementById('historyConfirmDialog');
  const historyConfirmTitle = document.getElementById('historyConfirmTitle');
  const historyConfirmAmount = document.getElementById('historyConfirmAmount');
  const historyConfirmMessage = document.getElementById(
    'historyConfirmMessage'
  );
  const historyEditField = document.getElementById('historyEditField');
  const historyEditInput = document.getElementById('historyEditInput');
  const historyEditError = document.getElementById('historyEditError');
  const historyConfirmCancelBtn = document.getElementById(
    'historyConfirmCancelBtn'
  );
  const historyConfirmSubmitBtn = document.getElementById(
    'historyConfirmSubmitBtn'
  );

  // Confirmation de restauration
  const restoreOverlay = document.getElementById('restoreOverlay');
  const restoreDialog = document.getElementById('restoreDialog');
  const restoreFileName = document.getElementById('restoreFileName');
  const restoreSummary = document.getElementById('restoreSummary');
  const restoreCancelBtn = document.getElementById('restoreCancelBtn');
  const restoreSubmitBtn = document.getElementById('restoreSubmitBtn');

  // Paramètres
  const settingsOverlay = document.getElementById('settingsOverlay');
  const settingsDialog = document.getElementById('settingsDialog');
  const closeSettingsBtn = document.getElementById('closeSettingsBtn');
  const themeRadios = Array.from(
    document.querySelectorAll('input[name="theme"]')
  );
  const showRecordToggle = document.getElementById('showRecordToggle');
  const hideTotalToggle = document.getElementById('hideTotalToggle');
  const vibrationRow = document.getElementById('vibrationRow');
  const vibrationToggle = document.getElementById('vibrationToggle');
  const vibrationHint = document.getElementById('vibrationHint');
  const shopNameInput = document.getElementById('shopNameInput');
  const backupBtn = document.getElementById('backupBtn');
  const restoreBtn = document.getElementById('restoreBtn');
  const eraseDataBtn = document.getElementById('eraseDataBtn');

  // Double confirmation d'effacement des données
  const eraseOverlay = document.getElementById('eraseOverlay');
  const eraseDialog = document.getElementById('eraseDialog');
  const eraseCancelBtn = document.getElementById('eraseCancelBtn');
  const eraseContinueBtn = document.getElementById('eraseContinueBtn');
  const eraseConfirmOverlay = document.getElementById('eraseConfirmOverlay');
  const eraseConfirmDialog = document.getElementById('eraseConfirmDialog');
  const eraseConfirmCancelBtn = document.getElementById('eraseConfirmCancelBtn');
  const eraseConfirmSubmitBtn = document.getElementById(
    'eraseConfirmSubmitBtn'
  );

  // Clavier numérique
  const overlay = document.getElementById('keypadOverlay');
  const sheet = document.getElementById('keypadSheet');
  const keypadTitle = document.getElementById('keypadTitle');
  const closeKeypadBtn = document.getElementById('closeKeypadBtn');
  const keypadDisplay = document.getElementById('keypadDisplay');
  const keypadHint = document.getElementById('keypadHint');
  const keypadConfirm = document.getElementById('keypadConfirm');
  const keypadKeys = Array.from(document.querySelectorAll('.key'));

  /* ---------- État de l'interface ---------- */

  let state = loadState();
  let settings = loadSettings();

  let editMode = false;
  let keypadEntry = '';
  let keypadOpen = false;
  let keypadContext = 'total'; // « total » ou « quick »
  let lastFocusedBeforeKeypad = null;
  let finishConfirmOpen = false;
  let lastFocusedBeforeFinish = null;
  let historyOpen = false;
  let historyConfirmOpen = false;
  let historyConfirmMode = null;
  let historyConfirmIndex = -1;
  let lastFocusedBeforeHistory = null;
  let lastFocusedBeforeHistoryConfirm = null;
  let restoreConfirmOpen = false;
  let lastFocusedBeforeRestore = null;
  let pendingRestoreState = null;
  let settingsOpen = false;
  let lastFocusedBeforeSettings = null;
  let eraseOpen = false;
  let eraseConfirmOpen = false;
  let lastFocusedBeforeErase = null;
  let lastFocusedBeforeEraseConfirm = null;
  let shareInProgress = false;
  let statsOpen = false;
  let allDaysOpen = false;
  let allDaysReturnFocus = null;
  let liveMessageTimer = null;

  /* ---------- Journées et record ---------- */

  function activeDay() {
    return state.currentDay && state.currentDay.status === 'active'
      ? state.currentDay
      : null;
  }

  /** Meilleur total des journées terminées, en excluant éventuellement une journée. */
  function getRecord(excludeId = null) {
    let best = null;

    for (const day of state.days) {
      if (day.id === excludeId) {
        continue;
      }

      if (best === null || day.total > best) {
        best = day.total;
      }
    }

    return best;
  }

  function currentScreenName() {
    if (allDaysOpen) return 'all-days';
    if (!state.currentDay) {
      return statsOpen ? 'stats' : 'home';
    }

    return state.currentDay.status === 'finished' ? 'summary' : 'main';
  }

  function renderScreen() {
    const screen = currentScreenName();

    homeScreen.hidden = screen !== 'home';
    statsScreen.hidden = screen !== 'stats';
    allDaysScreen.hidden = screen !== 'all-days';
    dayScreen.hidden = screen !== 'main';
    summaryScreen.hidden = screen !== 'summary';
    app.dataset.screen = screen;
  }

  /* ---------- Sauvegarde et restauration ---------- */

  function showBackupMessage(message, type = 'success') {
    backupMessage.textContent = message;
    backupMessage.dataset.type = type;
    backupMessage.hidden = false;
  }

  function clearBackupMessage() {
    backupMessage.textContent = '';
    backupMessage.hidden = true;
    delete backupMessage.dataset.type;
  }

  function describeRestoreSummary(restored) {
    const dayCount = restored.days.length;
    const quickCount = restored.quickAmounts.length;
    const parts = [
      dayCount === 0
        ? 'Aucune journée enregistrée'
        : `${formatNumber(dayCount)} journée${dayCount > 1 ? 's' : ''} enregistrée${
            dayCount > 1 ? 's' : ''
          }`,
      `${formatNumber(quickCount)} somme${quickCount > 1 ? 's' : ''} rapide${
        quickCount > 1 ? 's' : ''
      }`,
    ];

    if (restored.currentDay) {
      parts.push(
        restored.currentDay.status === 'active'
          ? 'journée en cours incluse'
          : 'journée terminée non fermée incluse'
      );
    }

    return parts.join(' · ');
  }

  function downloadBackup() {
    let url = null;

    try {
      const filename = `ma-recette-${getTodayString()}.json`;
      const blob = new Blob([createBackupJson()], {
        type: 'application/json',
      });
      url = URL.createObjectURL(blob);

      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      document.body.append(link);
      link.click();
      link.remove();

      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showBackupMessage(`Sauvegarde téléchargée : ${filename}`, 'success');
    } catch {
      if (url) {
        URL.revokeObjectURL(url);
      }

      showBackupMessage('Impossible de créer la sauvegarde.', 'error');
    }
  }

  function openRestoreConfirm(restored, fileName) {
    if (
      keypadOpen ||
      finishConfirmOpen ||
      historyOpen ||
      historyConfirmOpen ||
      restoreConfirmOpen ||
      eraseOpen ||
      eraseConfirmOpen
    ) {
      return;
    }

    pendingRestoreState = restored;
    restoreFileName.textContent = fileName;
    restoreSummary.textContent = describeRestoreSummary(restored.state);
    restoreConfirmOpen = true;
    lastFocusedBeforeRestore =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : restoreBtn;

    if (settingsOpen) {
      settingsDialog.setAttribute('inert', '');
    }

    restoreOverlay.hidden = false;
    document.body.classList.add('is-modal-open');
    app.setAttribute('inert', '');

    window.requestAnimationFrame(() => {
      restoreCancelBtn.focus({ preventScroll: true });
    });
  }

  function closeRestoreConfirm({ restoreFocus = true } = {}) {
    if (!restoreConfirmOpen) {
      return;
    }

    restoreConfirmOpen = false;
    restoreOverlay.hidden = true;

    if (settingsOpen) {
      settingsDialog.removeAttribute('inert');
    } else {
      document.body.classList.remove('is-modal-open');
      app.removeAttribute('inert');
    }

    let focusTarget = lastFocusedBeforeRestore;
    lastFocusedBeforeRestore = null;

    if (!restoreFocus) {
      return;
    }

    if (!canReceiveFocus(focusTarget)) {
      focusTarget = restoreBtn;
    }

    if (canReceiveFocus(focusTarget)) {
      focusTarget.focus({ preventScroll: true });
    }
  }

  async function handleRestoreFileChange() {
    const file = restoreFileInput.files && restoreFileInput.files[0];
    restoreFileInput.value = '';

    if (!file || restoreConfirmOpen) {
      return;
    }

    if (file.size > MAX_BACKUP_FILE_BYTES) {
      showBackupMessage(
        'Fichier trop volumineux : ce n’est pas une sauvegarde Ma Recette valide.',
        'error'
      );
      return;
    }

    let raw;

    try {
      raw = await file.text();
    } catch {
      showBackupMessage('Impossible de lire ce fichier.', 'error');
      return;
    }

    const restored = parseBackupPayload(raw);

    if (!restored) {
      showBackupMessage(
        'Ce fichier n’est pas une sauvegarde Ma Recette valide.',
        'error'
      );
      announce('Fichier de sauvegarde invalide.');
      return;
    }

    clearBackupMessage();
    openRestoreConfirm(restored, file.name);
  }

  function confirmRestore() {
    if (!restoreConfirmOpen || !pendingRestoreState) {
      return;
    }

    const restored = pendingRestoreState;
    pendingRestoreState = null;

    closeRestoreConfirm({ restoreFocus: false });

    state = restored.state;

    if (restored.settings) {
      settings = { ...restored.settings };
      persistSettings();
      applySettings();
    }

    statsOpen = false;
    editMode = false;
    clearShareMessage();
    persistState();
    renderQuickMode();
    renderAll();

    if (settingsOpen) {
      showBackupMessage('Sauvegarde restaurée.', 'success');

      if (canReceiveFocus(restoreBtn)) {
        restoreBtn.focus({ preventScroll: true });
      }

      announce('Sauvegarde restaurée.');
      return;
    }

    const screen = currentScreenName();

    if (screen === 'main') {
      clearBackupMessage();
      dayScreen.focus({ preventScroll: true });
    } else if (screen === 'summary') {
      clearBackupMessage();
      summaryScreen.focus({ preventScroll: true });
    } else {
      showBackupMessage('Sauvegarde restaurée.', 'success');
      homeScreen.focus({ preventScroll: true });
    }

    announce('Sauvegarde restaurée.');
  }

  /* ---------- Affichage de l'accueil ---------- */

  function renderHome() {
    const record = getRecord();

    homeRecordCard.hidden = !settings.showRecord;

    if (record === null) {
      homeRecordValue.textContent = 'Aucun record';
      homeRecordValue.classList.add('is-empty');
      homeRecordValue.style.removeProperty('--home-record-size');
      homeRecordHint.hidden = false;
      return;
    }

    const recordText = formatFCFA(record);
    homeRecordValue.textContent = recordText;
    homeRecordValue.classList.remove('is-empty');
    homeRecordHint.hidden = true;
    setFitVariable(homeRecordValue, '--home-record-size', recordText, 20, 94);
  }

  /* ---------- Affichage de l'écran principal ---------- */

  function renderMain() {
    const day = state.currentDay;
    const total = day ? day.total : 0;
    const history = day ? day.history : [];
    const totalText = settings.hideTotal ? MASKED_TOTAL : formatFCFA(total);

    totalDisplay.textContent = totalText;

    // Record masqué ou total caché : anneau neutre, rien ne révèle le montant.
    const record =
      settings.showRecord && !settings.hideTotal
        ? getRecord(day && day.status === 'finished' ? day.id : null)
        : null;
    const hasRecord = record !== null;
    const isNewRecord = hasRecord && total > record;

    if (hasRecord) {
      const statusText = isNewRecord
        ? 'Nouveau record'
        : `Encore ${formatFCFA(Math.max(record - total, 0))}`;

      recordStatus.textContent = statusText;
      recordStatus.hidden = false;
      ringDivider.hidden = false;
      recordStatus.classList.toggle('is-record', isNewRecord);
      setFitVariable(recordStatus, '--status-size', statusText, 7.3, 58);
    } else {
      recordStatus.textContent = '';
      recordStatus.hidden = true;
      ringDivider.hidden = true;
      recordStatus.classList.remove('is-record');
    }

    ringWrap.classList.toggle('is-no-record', !hasRecord);
    ringWrap.classList.toggle('is-record', isNewRecord);

    setFitVariable(
      totalDisplay,
      '--total-size',
      totalText,
      hasRecord ? 16.5 : 20,
      hasRecord ? 66 : 68
    );

    const progress = hasRecord
      ? Math.max(0, Math.min(total / record, 1))
      : 0;

    ringProgress.style.strokeDashoffset = String(100 - progress * 100);
    ringProgress.style.opacity = progress === 0 ? '0' : '1';

    const lastAddition = history[history.length - 1];
    const canUndo = history.length > 0;

    undoBtn.disabled = !canUndo;
    undoBtn.classList.toggle('is-empty', !canUndo);

    if (canUndo) {
      const amountText = `+${formatNumber(lastAddition)}`;
      undoAmount.textContent = amountText;
      undoAmount.hidden = false;
      undoBtn.setAttribute(
        'aria-label',
        `Annuler le dernier ajout de ${formatFCFA(lastAddition)}`
      );

      if (amountText.length > 10) {
        undoBtn.dataset.amountSize = 'xlong';
      } else if (amountText.length > 7) {
        undoBtn.dataset.amountSize = 'long';
      } else {
        delete undoBtn.dataset.amountSize;
      }
    } else {
      undoAmount.textContent = '';
      undoAmount.hidden = true;
      undoBtn.setAttribute('aria-label', 'Annuler (aucun ajout à annuler)');
      delete undoBtn.dataset.amountSize;
    }
  }

  /* ---------- Historique des encaissements du jour ---------- */

  function formatHistoryTime(timestamp) {
    return timeFormatter.format(new Date(timestamp));
  }

  function getHistoryEntryTime(day, index) {
    if (!Array.isArray(day.historyTimes)) {
      return null;
    }

    const timestamp = day.historyTimes[index];
    return isValidTimestamp(timestamp) ? timestamp : null;
  }

  function renderHistory() {
    const day = activeDay();
    const history = day ? day.history : [];
    const count = history.length;
    const totalText = formatFCFA(day ? day.total : 0);

    historySummary.textContent = `${formatNumber(count)} encaissement${
      count > 1 ? 's' : ''
    } · ${totalText}`;

    if (count === 0) {
      historyList.replaceChildren();
      historyList.hidden = true;
      historyEmpty.hidden = false;
      return;
    }

    historyList.hidden = false;
    historyEmpty.hidden = true;

    const fragment = document.createDocumentFragment();

    // Du plus récent (dernier de l'historique) au plus ancien.
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const amount = history[index];
      const amountText = formatFCFA(amount);
      const item = document.createElement('li');
      item.className = 'history-item';
      item.dataset.historyIndex = String(index);

      const info = document.createElement('div');
      info.className = 'history-info';

      const amountElement = document.createElement('p');
      amountElement.className = 'history-amount';
      amountElement.textContent = amountText;
      info.append(amountElement);

      const timestamp = getHistoryEntryTime(day, index);

      if (timestamp !== null) {
        const timeElement = document.createElement('time');
        timeElement.className = 'history-time';
        timeElement.dateTime = new Date(timestamp).toISOString();
        timeElement.textContent = formatHistoryTime(timestamp);
        info.append(timeElement);
      }

      const actions = document.createElement('div');
      actions.className = 'history-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'history-icon-btn history-edit-btn';
      editBtn.dataset.historyIndex = String(index);
      editBtn.title = 'Modifier';
      editBtn.setAttribute(
        'aria-label',
        `Modifier l'encaissement de ${amountText}`
      );
      editBtn.innerHTML =
        '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 20h4.2L19.4 8.8a1.7 1.7 0 0 0 0-2.4l-1.8-1.8a1.7 1.7 0 0 0-2.4 0L4 15.8V20Z"/><path d="m13.8 6.2 4 4"/></svg>';

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'history-icon-btn history-delete-btn';
      deleteBtn.dataset.historyIndex = String(index);
      deleteBtn.title = 'Supprimer';
      deleteBtn.setAttribute(
        'aria-label',
        `Supprimer l'encaissement de ${amountText}`
      );
      deleteBtn.innerHTML =
        '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v5M14 11v5"/></svg>';

      actions.append(editBtn, deleteBtn);
      item.append(info, actions);
      fragment.append(item);
    }

    historyList.replaceChildren(fragment);
  }

  function openHistory() {
    if (
      !activeDay() ||
      historyOpen ||
      historyConfirmOpen ||
      keypadOpen ||
      finishConfirmOpen ||
      restoreConfirmOpen
    ) {
      return;
    }

    historyOpen = true;
    lastFocusedBeforeHistory =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : openHistoryBtn;

    renderHistory();
    historyOverlay.hidden = false;
    document.body.classList.add('is-modal-open');
    app.setAttribute('inert', '');

    window.requestAnimationFrame(() => {
      closeHistoryBtn.focus({ preventScroll: true });
    });
    announce('Historique du jour ouvert.');
  }

  function closeHistory() {
    if (!historyOpen || historyConfirmOpen) {
      return;
    }

    historyOpen = false;
    historyOverlay.hidden = true;
    document.body.classList.remove('is-modal-open');
    app.removeAttribute('inert');

    let focusTarget = lastFocusedBeforeHistory;
    lastFocusedBeforeHistory = null;

    if (!canReceiveFocus(focusTarget)) {
      focusTarget = openHistoryBtn;
    }

    if (canReceiveFocus(focusTarget)) {
      focusTarget.focus({ preventScroll: true });
    }

    announce('Historique fermé.');
  }

  function clearHistoryEditError() {
    historyEditError.textContent = '';
    historyEditError.hidden = true;
    historyEditInput.removeAttribute('aria-invalid');
  }

  function showHistoryEditError(message) {
    historyEditError.textContent = message;
    historyEditError.hidden = false;
    historyEditInput.setAttribute('aria-invalid', 'true');
  }

  function openHistoryConfirm(mode, index) {
    if (!historyOpen || historyConfirmOpen) {
      return;
    }

    const day = activeDay();

    if (
      !day ||
      (mode !== 'edit' && mode !== 'delete') ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= day.history.length
    ) {
      return;
    }

    const amountText = formatFCFA(day.history[index]);
    const isEdit = mode === 'edit';

    historyConfirmOpen = true;
    historyConfirmMode = mode;
    historyConfirmIndex = index;
    lastFocusedBeforeHistoryConfirm =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : closeHistoryBtn;

    historyConfirmDialog.dataset.mode = mode;
    historyConfirmTitle.textContent = isEdit
      ? 'Modifier cet encaissement ?'
      : 'Supprimer cet encaissement ?';
    historyConfirmAmount.textContent = amountText;
    setFitVariable(
      historyConfirmAmount,
      '--confirm-total-size',
      amountText,
      12,
      82
    );
    historyConfirmMessage.textContent = isEdit
      ? 'Saisissez le nouveau montant. Le total de la journée sera mis à jour.'
      : 'Ce montant sera retiré du total de la journée.';
    historyEditField.hidden = !isEdit;
    clearHistoryEditError();
    historyConfirmSubmitBtn.textContent = isEdit ? 'Enregistrer' : 'Supprimer';

    if (isEdit) {
      historyEditInput.value = String(day.history[index]);
    }

    historyDialog.setAttribute('inert', '');
    historyConfirmOverlay.hidden = false;
    document.body.classList.add('is-modal-open');

    window.requestAnimationFrame(() => {
      if (isEdit) {
        historyEditInput.focus({ preventScroll: true });
        historyEditInput.select();
      } else {
        historyConfirmCancelBtn.focus({ preventScroll: true });
      }
    });
  }

  function closeHistoryConfirm({ restoreFocus = true } = {}) {
    if (!historyConfirmOpen) {
      return;
    }

    historyConfirmOpen = false;
    historyConfirmMode = null;
    historyConfirmIndex = -1;
    historyConfirmOverlay.hidden = true;
    delete historyConfirmDialog.dataset.mode;
    historyEditField.hidden = true;
    clearHistoryEditError();
    historyDialog.removeAttribute('inert');

    let focusTarget = lastFocusedBeforeHistoryConfirm;
    lastFocusedBeforeHistoryConfirm = null;

    if (!restoreFocus) {
      return;
    }

    if (!canReceiveFocus(focusTarget)) {
      focusTarget = closeHistoryBtn;
    }

    if (canReceiveFocus(focusTarget)) {
      focusTarget.focus({ preventScroll: true });
    }
  }

  function focusHistoryRow(index) {
    if (index >= 0) {
      const button = historyList.querySelector(
        `.history-edit-btn[data-history-index="${index}"]`
      );

      if (canReceiveFocus(button)) {
        button.focus({ preventScroll: true });
        return;
      }
    }

    if (canReceiveFocus(closeHistoryBtn)) {
      closeHistoryBtn.focus({ preventScroll: true });
    }
  }

  function submitHistoryConfirm() {
    if (!historyConfirmOpen) {
      return;
    }

    const day = activeDay();

    if (!day || historyConfirmIndex < 0 || historyConfirmIndex >= day.history.length) {
      closeHistoryConfirm();
      return;
    }

    const index = historyConfirmIndex;

    if (historyConfirmMode === 'edit') {
      const raw = historyEditInput.value;
      let value = null;
      let error = '';

      if (!/^\d+$/.test(raw) || /^0+$/.test(raw)) {
        error = 'Le montant doit être supérieur à 0.';
      } else {
        value = Number(raw);

        if (!isValidAmount(value)) {
          error = 'Montant invalide.';
        } else if (
          !Number.isSafeInteger(day.total - day.history[index] + value)
        ) {
          error = 'Montant trop élevé.';
        }
      }

      if (error) {
        showHistoryEditError(error);
        historyEditInput.focus({ preventScroll: true });
        announce(error);
        return;
      }

      const oldAmount = day.history[index];
      const oldTotal = day.total;

      closeHistoryConfirm({ restoreFocus: false });
      day.history[index] = value;
      day.total = oldTotal - oldAmount + value;
      persistState();
      renderAll();
      renderHistory();
      focusHistoryRow(index);
      announce(
        `Montant modifié : ${formatFCFA(oldAmount)} remplacé par ${formatFCFA(
          value
        )}. ${describeTotal(day.total)}`
      );
      return;
    }

    const removedAmount = day.history[index];

    closeHistoryConfirm({ restoreFocus: false });
    day.history.splice(index, 1);

    if (Array.isArray(day.historyTimes)) {
      day.historyTimes.splice(index, 1);
      normalizeHistoryTimes(day);
    }

    day.total -= removedAmount;
    persistState();
    renderAll();
    renderHistory();
    focusHistoryRow(Math.min(index, day.history.length - 1));
    announce(
      `Encaissement de ${formatFCFA(removedAmount)} supprimé. ${describeTotal(
        day.total
      )}`
    );
  }

  /* ---------- Partage de la journée terminée ---------- */

  function getDayAverage(day) {
    const count = day.history.length;
    return count === 0 ? 0 : Math.round(day.total / count);
  }

  /** Date locale de la journée terminée (celle de l'historique si elle y figure). */
  function getFinishedDayDateString(day) {
    const entry = state.days.find((candidate) => candidate.id === day.id);
    return entry ? entry.date : getTodayString();
  }

  function formatShareDate(dateString) {
    const [year, month, day] = dateString.split('-').map(Number);
    const formatted = shareDateFormatter.format(
      new Date(year, month - 1, day, 12)
    );

    return formatted.charAt(0).toUpperCase() + formatted.slice(1);
  }

  function buildShareText(day) {
    const dateText = formatShareDate(getFinishedDayDateString(day));

    return [
      `Ma Recette — ${dateText}`,
      ...(settings.shopName ? [settings.shopName] : []),
      `Total : ${formatFCFA(day.total)}`,
      `Nombre d'encaissements : ${formatNumber(day.history.length)}`,
      `Montant moyen : ${formatFCFA(getDayAverage(day))}`,
    ].join('\n');
  }

  function showShareMessage(message, type = 'success') {
    shareMessage.textContent = message;
    shareMessage.dataset.type = type;
    shareMessage.hidden = false;
  }

  function clearShareMessage() {
    shareMessage.textContent = '';
    shareMessage.hidden = true;
    delete shareMessage.dataset.type;
  }

  async function copyShareText(text) {
    if (
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Le presse-papiers moderne a échoué : on tente l'ancienne méthode.
      }
    }

    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.setAttribute('aria-hidden', 'true');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.append(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);

    let copied = false;

    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }

    textarea.remove();

    if (canReceiveFocus(previousFocus)) {
      previousFocus.focus({ preventScroll: true });
    }

    return copied;
  }

  async function shareSummary() {
    const day = state.currentDay;

    if (!day || day.status !== 'finished' || shareInProgress) {
      return;
    }

    shareInProgress = true;
    clearShareMessage();

    const text = buildShareText(day);
    const dateText = formatShareDate(getFinishedDayDateString(day));
    const title = `Ma Recette — ${dateText}`;

    try {
      if (typeof navigator.share === 'function') {
        try {
          await navigator.share({ title, text });
          announce('Journée partagée.');
          return;
        } catch (error) {
          if (error && error.name === 'AbortError') {
            announce('Partage annulé.');
            return;
          }
          // Partage refusé ou indisponible : on copie le texte à la place.
        }
      }

      const copied = await copyShareText(text);

      if (copied) {
        showShareMessage('Texte copié dans le presse-papiers.', 'success');
        announce('Texte de la journée copié.');
      } else {
        showShareMessage(
          'Impossible de copier le texte sur cet appareil.',
          'error'
        );
        announce('Impossible de copier le texte.');
      }
    } finally {
      shareInProgress = false;
    }
  }

  async function downloadSummaryPng() {
    const day = state.currentDay;
    if (!day || day.status !== 'finished') return;
    const width = 1080;
    const height = 1350;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      showShareMessage("Impossible de créer l'image sur cet appareil.", 'error');
      return;
    }

    const rounded = (x, y, w, h, r, fill) => {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      ctx.fillStyle = fill;
      ctx.fill();
    };
    ctx.fillStyle = '#f4faf4';
    ctx.fillRect(0, 0, width, height);
    rounded(48, 48, 984, 1254, 48, '#ffffff');
    rounded(48, 48, 984, 20, 10, '#2fac49');

    // Logo boutique de l'application
    try {
      const logo = new Image();
      logo.src = './icons/icon-192.png';
      await new Promise((resolve, reject) => { logo.onload = resolve; logo.onerror = reject; });
      ctx.drawImage(logo, 105, 112, 120, 120);
    } catch {
      rounded(105, 112, 120, 120, 28, '#2fac49');
      ctx.fillStyle = '#fff'; ctx.font = 'bold 64px Arial'; ctx.fillText('M', 139, 194);
    }

    ctx.fillStyle = '#142019';
    ctx.font = 'bold 58px Arial';
    ctx.fillText('Ma Recette', 255, 190);
    if (settings.shopName) {
      ctx.fillStyle = '#52645a'; ctx.font = 'bold 34px Arial';
      ctx.fillText(settings.shopName.slice(0, 34), 110, 300);
    }
    const dateText = formatShareDate(getFinishedDayDateString(day));
    ctx.fillStyle = '#53645a'; ctx.font = '32px Arial';
    ctx.fillText(dateText, 110, settings.shopName ? 365 : 310);

    rounded(95, 425, 890, 400, 42, '#eaf8e8');
    ctx.fillStyle = '#287e39'; ctx.font = 'bold 36px Arial';
    ctx.textAlign = 'center'; ctx.fillText('RECETTE TOTALE', 540, 510);
    ctx.fillStyle = '#101712'; ctx.font = 'bold 108px Arial';
    ctx.fillText(formatFCFA(day.total), 540, 650);
    ctx.strokeStyle = '#b7dfb9'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(165, 700); ctx.lineTo(915, 700); ctx.stroke();

    const count = day.history.length;
    const average = getDayAverage(day);
    ctx.fillStyle = '#53645a'; ctx.font = 'bold 30px Arial';
    ctx.fillText("NOMBRE D'ENCAISSEMENTS", 330, 765);
    ctx.fillText('MONTANT MOYEN', 750, 765);
    ctx.fillStyle = '#142019'; ctx.font = 'bold 58px Arial';
    ctx.fillText(formatNumber(count), 330, 835);
    ctx.fillText(formatFCFA(average), 750, 835);

    const saved = state.days.find((entry) => entry.id === day.id);
    const started = day.startedAt || saved?.startedAt;
    const ended = saved?.finishedAt;
    ctx.fillStyle = '#53645a'; ctx.font = '30px Arial';
    if (started || ended) {
      ctx.fillText(`Début : ${started ? timeFormatter.format(new Date(started)) : '—'}     Fin : ${ended ? timeFormatter.format(new Date(ended)) : '—'}`, 540, 960);
    }
    ctx.fillStyle = '#6b7c70'; ctx.font = '26px Arial';
    ctx.fillText('Merci pour votre confiance !', 540, 1160);
    ctx.textAlign = 'start';

    canvas.toBlob((blob) => {
      if (!blob) {
        showShareMessage("La création de l'image a échoué.", 'error');
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `ma-recette-${getFinishedDayDateString(day)}.png`;
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      showShareMessage('Image PNG enregistrée.', 'success');
    }, 'image/png');
  }

  /* ---------- Affichage de Journée terminée ---------- */

  function renderSummary() {
    const day = state.currentDay;

    if (!day || day.status !== 'finished') {
      return;
    }

    const totalText = formatFCFA(day.total);
    summaryTotal.textContent = totalText;
    setFitVariable(summaryTotal, '--summary-total-size', totalText, 19.5, 90);
    summaryZeroNote.hidden = day.total !== 0;
    const summaryTiming = document.getElementById('summaryTiming');
    if (summaryTiming) {
      const saved = state.days.find((entry) => entry.id === day.id);
      const started = day.startedAt || saved?.startedAt;
      const ended = saved?.finishedAt;
      const dateText = formatShareDate(getFinishedDayDateString(day));
      summaryTiming.textContent = `${dateText}${started ? ` · Début ${timeFormatter.format(new Date(started))}` : ''}${ended ? ` · Fin ${timeFormatter.format(new Date(ended))}` : ''}`;
    }

    const count = day.history.length;
    const countText = formatNumber(count);
    summaryCount.textContent = countText;
    setFitVariable(summaryCount, '--summary-stat-size', countText, 9.2, 42);

    const averageText = formatFCFA(getDayAverage(day));
    summaryAverage.textContent = averageText;
    setFitVariable(
      summaryAverage,
      '--summary-stat-size',
      averageText,
      9.2,
      42
    );

    summaryComparison.hidden = !settings.showRecord;
    summaryComparisonDivider.hidden = !settings.showRecord;

    const oldRecord = getRecord(day.id);
    let trend = 'none';
    let diffText = 'Aucun ancien record';
    let oldRecordText = '';
    let arrowPath = 'M12 19V5M6 11l6-6 6 6';

    if (oldRecord !== null) {
      const difference = day.total - oldRecord;

      if (difference < 0) {
        trend = 'down';
        diffText = `-${formatFCFA(Math.abs(difference))}`;
        arrowPath = 'M12 5v14M6 13l6 6 6-6';
      } else if (difference > 0) {
        trend = 'up';
        diffText = `+${formatFCFA(difference)}`;
      } else {
        trend = 'up';
        diffText = '0 F';
      }

      oldRecordText = `(Ancien record : ${formatFCFA(oldRecord)})`;
    }

    summaryDiff.dataset.trend = trend;
    summaryDiffArrow.setAttribute('d', arrowPath);
    summaryDiffText.textContent = diffText;
    setFitVariable(summaryDiff, '--summary-diff-size', diffText, 11.5, 60);

    summaryOldRecord.textContent = oldRecordText;
    summaryOldRecord.hidden = oldRecordText === '';

    if (oldRecordText) {
      setFitVariable(
        summaryOldRecord,
        '--summary-old-size',
        oldRecordText,
        4.2,
        84
      );
    }
  }

  /* ---------- Graphique des 7 derniers jours ---------- */

  /**
   * Sept jours du calendrier local, du plus ancien à aujourd'hui.
   * Les journées terminées à la même date sont additionnées pour le graphique ;
   * le record, lui, reste calculé sur chaque journée séparément.
   */
  function getWeekData(referenceDate = new Date()) {
    const totalsByDate = new Map();

    for (const day of state.days) {
      totalsByDate.set(day.date, (totalsByDate.get(day.date) || 0) + day.total);
    }

    const week = [];

    for (let offset = 6; offset >= 0; offset--) {
      const date = new Date(
        referenceDate.getFullYear(),
        referenceDate.getMonth(),
        referenceDate.getDate() - offset
      );
      const dateString = getTodayString(date);

      week.push({
        date: dateString,
        weekday: date.getDay(),
        total: totalsByDate.get(dateString) || 0,
        isToday: offset === 0,
      });
    }

    return week;
  }

  function parseWeekData() {
    const week = getWeekData();
    const total = week.reduce((sum, day) => sum + day.total, 0);
    const maxTotal = week.reduce(
      (best, day) => (day.total > best ? day.total : best),
      0
    );

    // En cas d'égalité, le jour le plus récent est retenu.
    let bestIndex = -1;

    week.forEach((day, index) => {
      if (
        day.total > 0 &&
        (bestIndex === -1 || day.total >= week[bestIndex].total)
      ) {
        bestIndex = index;
      }
    });

    return {
      week,
      total,
      maxTotal,
      bestDay: bestIndex === -1 ? null : week[bestIndex],
    };
  }

  function renderWeekCharts() {
    const { week, total, maxTotal, bestDay } = parseWeekData();
    const totalText = formatFCFA(total);
    const bestText = bestDay
      ? `${SHORT_WEEKDAYS[bestDay.weekday]} · ${formatFCFA(bestDay.total)}`
      : 'Aucun';

    for (const card of weekChartCards) {
      const list = card.querySelector('.week-bars');
      const totalValue = card.querySelector('[data-week-total]');
      const bestValue = card.querySelector('[data-week-best]');

      if (!list || !totalValue || !bestValue) {
        continue;
      }

      const fragment = document.createDocumentFragment();

      for (const day of week) {
        const item = document.createElement('li');
        item.className = 'week-bar';
        item.classList.toggle('is-zero', day.total === 0);
        item.classList.toggle('is-today', day.isToday);

        const spoken = document.createElement('span');
        spoken.className = 'sr-only';
        spoken.textContent = `${LONG_WEEKDAYS[day.weekday]} : ${formatFCFA(
          day.total
        )}`;

        const shortText = formatShortAmount(day.total);
        const value = document.createElement('span');
        value.className = 'week-bar-value';
        value.setAttribute('aria-hidden', 'true');
        value.textContent = shortText;

        if (shortText.length >= 7) {
          value.dataset.size = 'xs';
        } else if (shortText.length >= 6) {
          value.dataset.size = 'sm';
        }

        const track = document.createElement('span');
        track.className = 'week-bar-track';
        track.setAttribute('aria-hidden', 'true');

        const fill = document.createElement('span');
        fill.className = 'week-bar-fill';
        const height =
          maxTotal > 0 && day.total > 0
            ? Math.max((day.total / maxTotal) * 100, 3)
            : 0;
        fill.style.height = `${height}%`;
        track.append(fill);

        const label = document.createElement('span');
        label.className = 'week-bar-day';
        label.setAttribute('aria-hidden', 'true');
        label.textContent = SHORT_WEEKDAYS[day.weekday];

        item.append(spoken, value, track, label);
        fragment.append(item);
      }

      list.replaceChildren(fragment);

      totalValue.textContent = totalText;
      setFitVariable(totalValue, '--week-total-size', totalText, 7.6, 42);

      bestValue.textContent = bestText;
      setFitVariable(bestValue, '--week-total-size', bestText, 7.6, 42);
    }
  }

  const allDaysDateFormatter = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
  });

  function renderAllDays() {
    const days = state.days.slice().sort((a, b) => {
      const dateOrder = b.date.localeCompare(a.date);
      if (dateOrder !== 0) return dateOrder;
      return (b.finishedAt || 0) - (a.finishedAt || 0);
    });
    const total = days.reduce((sum, day) => sum + day.total, 0);
    allDaysTotal.textContent = formatFCFA(total);
    allDaysCount.textContent = `${formatNumber(days.length)} journée${days.length > 1 ? 's' : ''} enregistrée${days.length > 1 ? 's' : ''}`;
    allDaysEmpty.hidden = days.length !== 0;
    allDaysList.hidden = days.length === 0;
    const fragment = document.createDocumentFragment();

    for (const day of days) {
      const item = document.createElement('li');
      item.className = 'all-days-item';
      const button = document.createElement('button');
      button.className = 'all-days-row';
      button.type = 'button';
      button.setAttribute('aria-expanded', 'false');
      const date = new Date(`${day.date}T12:00:00`);
      const dateText = allDaysDateFormatter.format(date).replace('.', '.');
      const info = document.createElement('span');
      info.className = 'all-days-info';
      const dateLabel = document.createElement('strong');
      dateLabel.textContent = dateText.charAt(0).toUpperCase() + dateText.slice(1);
      const timeLabel = document.createElement('span');
      timeLabel.className = 'all-days-time';
      const startText = Number.isFinite(day.startedAt) ? timeFormatter.format(new Date(day.startedAt)) : null;
      const endText = Number.isFinite(day.finishedAt) ? timeFormatter.format(new Date(day.finishedAt)) : null;
      timeLabel.textContent = startText && endText ? `${startText} – ${endText}` : (endText || 'Journée terminée');
      info.append(dateLabel, timeLabel);
      const amount = document.createElement('strong');
      amount.className = 'all-days-amount';
      amount.textContent = formatFCFA(day.total);
      const chevron = document.createElement('span');
      chevron.className = 'all-days-chevron';
      chevron.setAttribute('aria-hidden', 'true');
      chevron.textContent = '⌄';
      button.append(info, amount, chevron);

      const details = document.createElement('div');
      details.className = 'all-days-details';
      details.hidden = true;
      if (Array.isArray(day.history) && day.history.length) {
        const detailHeading = document.createElement('p');
        detailHeading.className = 'all-days-detail-heading';
        detailHeading.textContent = `${formatNumber(day.history.length)} encaissement${day.history.length > 1 ? 's' : ''}`;
        const entries = document.createElement('ol');
        entries.className = 'all-days-entries';
        day.history.forEach((entry, index) => {
          const row = document.createElement('li');
          const entryTime = document.createElement('span');
          entryTime.textContent = Array.isArray(day.historyTimes) && Number.isFinite(day.historyTimes[index])
            ? timeFormatter.format(new Date(day.historyTimes[index]))
            : `Encaissement ${index + 1}`;
          const entryAmount = document.createElement('strong');
          entryAmount.textContent = formatFCFA(entry);
          row.append(entryTime, entryAmount);
          entries.append(row);
        });
        details.append(detailHeading, entries);
      } else {
        const unavailable = document.createElement('p');
        unavailable.className = 'all-days-detail-unavailable';
        unavailable.textContent = 'Le détail des encaissements n’est pas disponible pour cette ancienne journée.';
        details.append(unavailable);
      }

      button.addEventListener('click', () => {
        const expanded = button.getAttribute('aria-expanded') === 'true';
        button.setAttribute('aria-expanded', String(!expanded));
        details.hidden = expanded;
        item.classList.toggle('is-expanded', !expanded);
      });
      item.append(button, details);
      fragment.append(item);
    }
    allDaysList.replaceChildren(fragment);
  }

  function openAllDays() {
    if (settingsOpen || keypadOpen || finishConfirmOpen || historyOpen || historyConfirmOpen) return;
    allDaysReturnFocus = openSettingsBtn;
    allDaysOpen = true;
    closeOptionsMenu();
    clearBackupMessage();
    renderAll();
    allDaysScreen.focus({ preventScroll: true });
    announce('Historique de toutes les journées.');
  }

  function closeAllDays() {
    if (!allDaysOpen) return;
    allDaysOpen = false;
    renderAll();
    const target = allDaysReturnFocus instanceof HTMLElement ? allDaysReturnFocus : openSettingsBtn;
    allDaysReturnFocus = null;
    target.focus({ preventScroll: true });
    announce('Retour à l’écran précédent.');
  }

  function closeOptionsMenu() {
    appOptionsMenu.hidden = true;
    openSettingsBtn.setAttribute('aria-expanded', 'false');
  }

  function toggleOptionsMenu() {
    const willOpen = appOptionsMenu.hidden;
    appOptionsMenu.hidden = !willOpen;
    openSettingsBtn.setAttribute('aria-expanded', String(willOpen));
  }

  function renderAll() {
    renderScreen();
    renderHome();
    renderMain();
    renderSummary();
    renderWeekCharts();
    renderAllDays();
  }

  function announce(message) {
    window.clearTimeout(liveMessageTimer);
    liveRegion.textContent = '';
    liveMessageTimer = window.setTimeout(() => {
      liveRegion.textContent = message;
    }, 40);
  }

  function describeRecordState() {
    const record = getRecord();

    if (record === null || !settings.showRecord) {
      return '';
    }

    const total = state.currentDay ? state.currentDay.total : 0;

    if (total > record) {
      return 'Nouveau record.';
    }

    return `Encore ${formatFCFA(Math.max(record - total, 0))}.`;
  }

  function describeTotal(total) {
    if (settings.hideTotal) {
      return '';
    }

    const recordState = describeRecordState();
    return `Total : ${formatFCFA(total)}.${recordState ? ` ${recordState}` : ''}`;
  }

  /* ---------- Ajouts et annulation ---------- */

  /** Supprime le champ d'heures s'il ne contient plus aucune heure connue. */
  function normalizeHistoryTimes(day) {
    if (
      !Array.isArray(day.historyTimes) ||
      !day.historyTimes.some((timestamp) => typeof timestamp === 'number')
    ) {
      delete day.historyTimes;
    }
  }

  /** Ajoute un encaissement en conservant les heures des anciens ajouts. */
  function appendHistoryEntry(day, amount, timestamp = Date.now()) {
    if (!Array.isArray(day.historyTimes)) {
      day.historyTimes = new Array(day.history.length).fill(null);
    }

    day.history.push(amount);
    day.historyTimes.push(timestamp);
  }

  function addAmount(amount) {
    const day = activeDay();

    if (!day || !isValidAmount(amount) || !Number.isSafeInteger(day.total + amount)) {
      return;
    }

    day.total += amount;
    appendHistoryEntry(day, amount);
    persistState();

    if (settings.vibration && typeof navigator.vibrate === 'function') {
      navigator.vibrate(40);
    }

    renderMain();
    announce(`${formatFCFA(amount)} ajoutés. ${describeTotal(day.total)}`);
  }

  function undoLastAddition() {
    const day = activeDay();

    if (!day || day.history.length === 0) {
      return;
    }

    const removedAmount = day.history.pop();

    if (Array.isArray(day.historyTimes)) {
      day.historyTimes.pop();
      normalizeHistoryTimes(day);
    }

    day.total = Math.max(0, day.total - removedAmount);
    persistState();
    renderMain();
    announce(
      `Ajout de ${formatFCFA(removedAmount)} annulé. ${describeTotal(day.total)}`
    );
  }

  /* ---------- Cycle de vie d'une journée ---------- */

  function startNewDay() {
    if (state.currentDay) {
      return;
    }

    state.currentDay = {
      id: createDayId(),
      total: 0,
      history: [],
      status: 'active',
      startedAt: Date.now(),
    };

    statsOpen = false;
    editMode = false;
    clearBackupMessage();
    renderQuickMode();
    persistState();
    renderAll();
    dayScreen.focus({ preventScroll: true });
    announce('Nouvelle journée commencée. Total : 0 F.');
  }

  function openFinishConfirm() {
    const day = activeDay();

    if (
      !day ||
      keypadOpen ||
      finishConfirmOpen ||
      historyOpen ||
      historyConfirmOpen ||
      restoreConfirmOpen
    ) {
      return;
    }

    finishConfirmOpen = true;
    lastFocusedBeforeFinish =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : finishDayBtn;

    const totalText = formatFCFA(day.total);
    finishDialogTotal.textContent = totalText;
    setFitVariable(
      finishDialogTotal,
      '--confirm-total-size',
      totalText,
      12,
      82
    );

    finishDialogMessage.textContent =
      day.total > 0
        ? "Le total de la journée sera enregistré dans l'historique."
        : "Cette journée est à 0 F : elle ne sera pas enregistrée dans l'historique.";

    finishOverlay.hidden = false;
    document.body.classList.add('is-modal-open');
    app.setAttribute('inert', '');

    window.requestAnimationFrame(() => {
      finishCancelBtn.focus({ preventScroll: true });
    });
  }

  function closeFinishConfirm({ restoreFocus = true } = {}) {
    if (!finishConfirmOpen) {
      return;
    }

    finishConfirmOpen = false;
    finishOverlay.hidden = true;
    document.body.classList.remove('is-modal-open');
    app.removeAttribute('inert');

    let focusTarget = lastFocusedBeforeFinish;
    lastFocusedBeforeFinish = null;

    if (!restoreFocus) {
      return;
    }

    if (!canReceiveFocus(focusTarget)) {
      focusTarget = finishDayBtn;
    }

    if (canReceiveFocus(focusTarget)) {
      focusTarget.focus({ preventScroll: true });
    }
  }

  function finishCurrentDay() {
    const day = activeDay();

    if (!day) {
      return;
    }

    if (editMode) {
      editMode = false;
      renderQuickMode();
    }

    // Une même journée n'est jamais comptée deux fois : on remplace son entrée éventuelle.
    const existingIndex = state.days.findIndex((entry) => entry.id === day.id);

    if (existingIndex !== -1) {
      state.days.splice(existingIndex, 1);
    }

    if (day.total > 0) {
      state.days.push({
        id: day.id,
        date: getTodayString(),
        total: day.total,
        history: day.history.slice(),
        ...(Array.isArray(day.historyTimes) ? { historyTimes: day.historyTimes.slice() } : {}),
        ...(Number.isSafeInteger(day.startedAt) ? { startedAt: day.startedAt } : {}),
        finishedAt: Date.now(),
      });
    }

    day.status = 'finished';
    clearShareMessage();
    persistState();
    renderAll();
    summaryScreen.focus({ preventScroll: true });
    announce(
      day.total > 0
        ? `Journée terminée. Total : ${formatFCFA(day.total)}.`
        : 'Journée terminée. Aucun montant enregistré.'
    );
  }

  function confirmFinishDay() {
    if (!finishConfirmOpen) {
      return;
    }

    closeFinishConfirm({ restoreFocus: false });
    finishCurrentDay();
  }

  function openStats() {
    if (state.currentDay || statsOpen) {
      return;
    }

    statsOpen = true;
    clearBackupMessage();
    renderAll();
    statsScreen.focus({ preventScroll: true });
    announce('Statistiques des 7 derniers jours.');
  }

  function closeStats() {
    if (!statsOpen) {
      return;
    }

    statsOpen = false;
    renderAll();
    openStatsBtn.focus({ preventScroll: true });
    announce("Retour à l'accueil.");
  }

  function closeSummary() {
    const day = state.currentDay;

    if (!day || day.status !== 'finished') {
      return;
    }

    state.currentDay = null;
    clearShareMessage();
    persistState();
    renderAll();
    startDayBtn.focus({ preventScroll: true });
    announce("Retour à l'accueil.");
  }

  function resumeCurrentDay() {
    const day = state.currentDay;

    if (!day || day.status !== 'finished') {
      return;
    }

    // La journée redevient « en cours » : elle sera enregistrée à nouveau à sa fermeture.
    state.days = state.days.filter((entry) => entry.id !== day.id);
    day.status = 'active';
    editMode = false;
    clearShareMessage();
    renderQuickMode();
    persistState();
    renderAll();
    dayScreen.focus({ preventScroll: true });
    announce(`Journée reprise. ${describeTotal(day.total)}`);
  }

  /* ---------- Sommes rapides personnalisables ---------- */

  function quickLabelSize(label) {
    if (label.length >= 14) {
      return 'xs';
    }

    if (label.length >= 11) {
      return 'sm';
    }

    if (label.length >= 8) {
      return 'md';
    }

    return 'normal';
  }

  function createQuickNode(amount) {
    const label = `+${formatNumber(amount)}`;
    const item = document.createElement('div');
    item.className = 'quick-item';

    if (editMode) {
      const tile = document.createElement('span');
      tile.className = 'quick-btn quick-btn--static';
      tile.dataset.size = quickLabelSize(label);
      tile.setAttribute('aria-hidden', 'true');
      tile.textContent = label;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'quick-remove-btn';
      removeBtn.dataset.remove = String(amount);
      removeBtn.setAttribute(
        'aria-label',
        `Supprimer le bouton ${formatFCFA(amount)}`
      );
      removeBtn.innerHTML =
        '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18"/></svg>';

      item.append(tile, removeBtn);
      return item;
    }

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quick-btn';
    button.dataset.amount = String(amount);
    button.dataset.size = quickLabelSize(label);
    button.setAttribute(
      'aria-label',
      `Ajouter ${formatNumber(amount)} francs CFA`
    );
    button.textContent = label;

    item.append(button);
    return item;
  }

  function renderQuickAmounts() {
    const fragment = document.createDocumentFragment();
    const count = state.quickAmounts.length;

    if (count === 0) {
      const empty = document.createElement('p');
      empty.className = 'quick-empty';
      empty.textContent = editMode
        ? 'Aucune somme rapide. Touchez « + Ajouter ».'
        : 'Aucune somme rapide. Touchez le crayon pour en ajouter.';
      fragment.append(empty);
    } else {
      for (const amount of state.quickAmounts) {
        fragment.append(createQuickNode(amount));
      }
    }

    quickAdds.replaceChildren(fragment);

    const rows = Math.max(1, Math.ceil(count / 3));
    app.dataset.quickRows = String(rows);
    quickCount.textContent = `${count}/${MAX_QUICK_AMOUNTS}`;

    const isFull = count >= MAX_QUICK_AMOUNTS;
    addQuickBtn.disabled = isFull;
    addQuickBtn.setAttribute(
      'aria-label',
      isFull
        ? 'Maximum de 9 sommes rapides atteint'
        : 'Ajouter une somme rapide'
    );

    if (isFull) {
      addQuickBtn.title = 'Maximum de 9 sommes rapides atteint';
    } else {
      addQuickBtn.removeAttribute('title');
    }
  }

  function renderQuickMode() {
    quickTitle.textContent = editMode ? 'Modifier' : 'Sommes rapides';
    quickCount.hidden = !editMode;
    editQuickBtn.hidden = editMode;
    quickEditActions.hidden = !editMode;
    app.dataset.editMode = editMode ? 'true' : 'false';
    renderQuickAmounts();
  }

  function addQuickAmount(amount) {
    if (
      !isValidAmount(amount) ||
      state.quickAmounts.includes(amount) ||
      state.quickAmounts.length >= MAX_QUICK_AMOUNTS
    ) {
      return false;
    }

    state.quickAmounts.push(amount);
    state.quickAmounts.sort((a, b) => a - b);
    persistState();
    renderQuickAmounts();
    announce(`Somme rapide de ${formatFCFA(amount)} ajoutée.`);
    return true;
  }

  function removeQuickAmount(amount) {
    const index = state.quickAmounts.indexOf(amount);

    if (index === -1) {
      return;
    }

    state.quickAmounts.splice(index, 1);
    persistState();
    renderQuickAmounts();

    const remainingRemoveButtons = Array.from(
      quickAdds.querySelectorAll('.quick-remove-btn')
    );

    let focusTarget;

    if (remainingRemoveButtons.length > 0) {
      focusTarget =
        remainingRemoveButtons[
          Math.min(index, remainingRemoveButtons.length - 1)
        ];
    } else if (!addQuickBtn.disabled) {
      focusTarget = addQuickBtn;
    } else {
      focusTarget = doneEditBtn;
    }

    focusTarget.focus({ preventScroll: true });
    announce(`Somme rapide de ${formatFCFA(amount)} supprimée.`);
  }

  function enterEditMode() {
    if (editMode) {
      return;
    }

    editMode = true;
    renderQuickMode();

    const focusTarget = addQuickBtn.disabled ? doneEditBtn : addQuickBtn;
    focusTarget.focus({ preventScroll: true });
    announce(
      'Mode modification. Touchez la croix pour supprimer un montant.'
    );
  }

  function exitEditMode() {
    if (!editMode) {
      return;
    }

    editMode = false;
    renderQuickMode();
    editQuickBtn.focus({ preventScroll: true });
    announce('Modification terminée.');
  }

  /* ---------- Clavier numérique ---------- */

  function entryValue() {
    return keypadEntry === '' ? 0 : Number(keypadEntry);
  }

  function getKeypadStatus() {
    const value = entryValue();
    const isEmpty = keypadEntry === '' || value === 0;
    const isQuick = keypadContext === 'quick';
    const isDuplicate =
      isQuick && value > 0 && state.quickAmounts.includes(value);
    const isFull =
      isQuick && state.quickAmounts.length >= MAX_QUICK_AMOUNTS;

    return {
      value,
      valueText: formatFCFA(value),
      isEmpty,
      isDuplicate,
      isFull,
      canConfirm: !isEmpty && !isDuplicate && !isFull,
    };
  }

  function renderKeypad() {
    const { value, valueText, isEmpty, isDuplicate, isFull, canConfirm } =
      getKeypadStatus();

    keypadDisplay.textContent = valueText;
    keypadDisplay.classList.toggle('is-empty', isEmpty);
    keypadDisplay.classList.toggle('is-invalid', !isEmpty && !canConfirm);

    if (valueText.length > 15) {
      keypadDisplay.dataset.size = 'xs';
    } else if (valueText.length > 12) {
      keypadDisplay.dataset.size = 'sm';
    } else if (valueText.length > 9) {
      keypadDisplay.dataset.size = 'md';
    } else {
      keypadDisplay.dataset.size = 'normal';
    }

    keypadConfirm.disabled = !canConfirm;

    if (isEmpty) {
      keypadConfirm.textContent = 'Ajouter';
    } else if (keypadContext === 'quick') {
      keypadConfirm.textContent = `Ajouter +${valueText}`;
    } else {
      keypadConfirm.textContent = `Ajouter ${valueText}`;
    }

    let hint;
    let isError = false;

    if (keypadEntry === '') {
      hint =
        keypadContext === 'quick'
          ? 'Saisissez une somme rapide en F CFA.'
          : 'Saisissez un montant en francs CFA.';
    } else if (value === 0) {
      hint = 'Le montant doit être supérieur à 0.';
      isError = true;
    } else if (isFull) {
      hint = 'Maximum de 9 sommes rapides atteint.';
      isError = true;
    } else if (isDuplicate) {
      hint = 'Ce montant est déjà dans la liste.';
      isError = true;
    } else {
      hint =
        keypadContext === 'quick'
          ? 'Nouvelle somme rapide en francs CFA.'
          : 'Montant en francs CFA (nombre entier).';
    }

    keypadHint.textContent = hint;
    keypadHint.classList.toggle('is-error', isError);
  }

  function pressDigit(digit) {
    if (!/^\d$/.test(digit) || keypadEntry.length >= MAX_ENTRY_DIGITS) {
      return;
    }

    if (keypadEntry === '0') {
      // Évite les zéros initiaux inutiles : « 0 » puis « 5 » donne « 5 ».
      keypadEntry = digit;
    } else {
      keypadEntry += digit;
    }

    renderKeypad();
  }

  function backspaceDigit() {
    keypadEntry = keypadEntry.slice(0, -1);
    renderKeypad();
  }

  function clearEntry() {
    keypadEntry = '';
    renderKeypad();
  }

  function openKeypad(context = 'total') {
    if (
      keypadOpen ||
      finishConfirmOpen ||
      historyOpen ||
      historyConfirmOpen ||
      restoreConfirmOpen
    ) {
      return;
    }

    if (context === 'total' && !activeDay()) {
      return;
    }

    if (
      context === 'quick' &&
      (!activeDay() ||
        !editMode ||
        state.quickAmounts.length >= MAX_QUICK_AMOUNTS)
    ) {
      return;
    }

    keypadOpen = true;
    keypadContext = context;
    keypadEntry = '';
    keypadTitle.textContent =
      context === 'quick' ? 'Nouvelle somme rapide' : 'Ajouter un montant';

    const fallbackOpener =
      context === 'quick' ? addQuickBtn : openKeypadBtn;
    lastFocusedBeforeKeypad =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : fallbackOpener;

    renderKeypad();
    overlay.hidden = false;
    document.body.classList.add('is-modal-open');
    app.setAttribute('inert', '');

    window.requestAnimationFrame(() => {
      sheet.focus({ preventScroll: true });
    });
  }

  function canReceiveFocus(element) {
    return (
      element instanceof HTMLElement &&
      document.contains(element) &&
      !element.disabled &&
      !element.hidden &&
      element.offsetParent !== null
    );
  }

  function closeKeypad(focusTargetOverride = null) {
    if (!keypadOpen) {
      return;
    }

    keypadOpen = false;
    overlay.hidden = true;
    document.body.classList.remove('is-modal-open');
    app.removeAttribute('inert');

    let focusTarget = focusTargetOverride;

    if (!canReceiveFocus(focusTarget)) {
      focusTarget = lastFocusedBeforeKeypad;
    }

    if (!canReceiveFocus(focusTarget)) {
      focusTarget = openKeypadBtn;
    }

    lastFocusedBeforeKeypad = null;
    focusTarget.focus({ preventScroll: true });
  }

  function confirmKeypadEntry() {
    const { value, canConfirm } = getKeypadStatus();

    if (!canConfirm) {
      return;
    }

    if (keypadContext === 'quick') {
      const added = addQuickAmount(value);

      if (!added) {
        renderKeypad();
        return;
      }

      const focusAfter = state.quickAmounts.length >= MAX_QUICK_AMOUNTS
        ? doneEditBtn
        : null;
      closeKeypad(focusAfter);
      return;
    }

    addAmount(value);
    closeKeypad();
  }

  function trapFocusWithin(container, event) {
    const focusable = Array.from(
      container.querySelectorAll(
        'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      )
    ).filter((element) => element.offsetParent !== null);

    if (focusable.length === 0) {
      event.preventDefault();
      container.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (!container.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
      return;
    }

    if (event.shiftKey) {
      if (document.activeElement === first || document.activeElement === container) {
        event.preventDefault();
        last.focus();
      }
      return;
    }

    if (document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /* ---------- Écouteurs ---------- */

  startDayBtn.addEventListener('click', startNewDay);
  openStatsBtn.addEventListener('click', openStats);
  closeStatsBtn.addEventListener('click', closeStats);
  closeAllDaysBtn.addEventListener('click', closeAllDays);
  openSettingsBtn.addEventListener('click', toggleOptionsMenu);
  menuSettingsBtn.addEventListener('click', () => { closeOptionsMenu(); openSettings(); });
  menuAllDaysBtn.addEventListener('click', openAllDays);
  document.addEventListener('click', (event) => {
    if (!appOptionsMenu.hidden && !event.target.closest('.topbar-menu-wrap')) closeOptionsMenu();
  });
  backupBtn.addEventListener('click', downloadBackup);
  restoreBtn.addEventListener('click', () => {
    if (
      keypadOpen ||
      finishConfirmOpen ||
      historyOpen ||
      historyConfirmOpen ||
      restoreConfirmOpen
    ) {
      return;
    }

    clearBackupMessage();
    restoreFileInput.click();
  });
  restoreFileInput.addEventListener('change', handleRestoreFileChange);
  restoreCancelBtn.addEventListener('click', () => closeRestoreConfirm());
  restoreSubmitBtn.addEventListener('click', confirmRestore);
  finishDayBtn.addEventListener('click', openFinishConfirm);
  finishCancelBtn.addEventListener('click', () => closeFinishConfirm());
  finishSubmitBtn.addEventListener('click', confirmFinishDay);
  openHistoryBtn.addEventListener('click', openHistory);
  closeHistoryBtn.addEventListener('click', closeHistory);
  historyConfirmCancelBtn.addEventListener('click', () =>
    closeHistoryConfirm()
  );
  historyConfirmSubmitBtn.addEventListener('click', submitHistoryConfirm);
  historyEditInput.addEventListener('input', () => {
    const digits = historyEditInput.value
      .replace(/\D/g, '')
      .slice(0, MAX_ENTRY_DIGITS);

    if (historyEditInput.value !== digits) {
      historyEditInput.value = digits;
    }

    if (!historyEditError.hidden) {
      clearHistoryEditError();
    }
  });
  historyEditInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitHistoryConfirm();
    }
  });
  historyList.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }

    const editBtn = event.target.closest('.history-edit-btn');
    if (editBtn) {
      openHistoryConfirm('edit', Number(editBtn.dataset.historyIndex));
      return;
    }

    const deleteBtn = event.target.closest('.history-delete-btn');
    if (deleteBtn) {
      openHistoryConfirm('delete', Number(deleteBtn.dataset.historyIndex));
    }
  });
  historyOverlay.addEventListener('click', (event) => {
    if (event.target === historyOverlay) {
      closeHistory();
    }
  });
  historyConfirmOverlay.addEventListener('click', (event) => {
    if (event.target === historyConfirmOverlay) {
      closeHistoryConfirm();
    }
  });
  shareDayBtn.addEventListener('click', shareSummary);
  const downloadPngBtn = document.getElementById('downloadPngBtn');
  if (downloadPngBtn) downloadPngBtn.addEventListener('click', downloadSummaryPng);
  closeSummaryBtn.addEventListener('click', closeSummary);
  resumeDayBtn.addEventListener('click', resumeCurrentDay);

  restoreOverlay.addEventListener('click', (event) => {
    if (event.target === restoreOverlay) {
      closeRestoreConfirm();
    }
  });

  finishOverlay.addEventListener('click', (event) => {
    if (event.target === finishOverlay) {
      closeFinishConfirm();
    }
  });

  quickAdds.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) {
      return;
    }

    const removeBtn = event.target.closest('.quick-remove-btn');

    if (removeBtn && editMode) {
      removeQuickAmount(Number(removeBtn.dataset.remove));
      return;
    }

    const quickBtn = event.target.closest('.quick-btn[data-amount]');

    if (quickBtn && !editMode) {
      addAmount(Number(quickBtn.dataset.amount));
    }
  });

  editQuickBtn.addEventListener('click', enterEditMode);
  doneEditBtn.addEventListener('click', exitEditMode);
  addQuickBtn.addEventListener('click', () => openKeypad('quick'));
  openKeypadBtn.addEventListener('click', () => openKeypad('total'));
  undoBtn.addEventListener('click', undoLastAddition);
  closeKeypadBtn.addEventListener('click', closeKeypad);
  keypadConfirm.addEventListener('click', confirmKeypadEntry);

  keypadKeys.forEach((key) => {
    key.addEventListener('click', () => {
      if (key.dataset.digit !== undefined) {
        pressDigit(key.dataset.digit);
        return;
      }

      if (key.dataset.action === 'clear') {
        clearEntry();
      } else if (key.dataset.action === 'backspace') {
        backspaceDigit();
      }
    });
  });

  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) {
      closeKeypad();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (eraseOpen || eraseConfirmOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeErase();
      } else if (event.key === 'Tab') {
        trapFocusWithin(eraseConfirmOpen ? eraseConfirmDialog : eraseDialog, event);
      }
      return;
    }

    if (historyConfirmOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeHistoryConfirm();
        return;
      }

      if (event.key === 'Tab') {
        trapFocusWithin(historyConfirmDialog, event);
      }
      return;
    }

    if (historyOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeHistory();
        return;
      }

      if (event.key === 'Tab') {
        trapFocusWithin(historyDialog, event);
      }
      return;
    }

    if (restoreConfirmOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRestoreConfirm();
        return;
      }

      if (event.key === 'Tab') {
        trapFocusWithin(restoreDialog, event);
      }
      return;
    }

    if (settingsOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeSettings();
      } else if (event.key === 'Tab') {
        trapFocusWithin(settingsDialog, event);
      }
      return;
    }

    if (finishConfirmOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeFinishConfirm();
        return;
      }

      if (event.key === 'Tab') {
        trapFocusWithin(finishDialog, event);
      }
      return;
    }

    if (!keypadOpen) {
      if (allDaysOpen && event.key === 'Escape') { event.preventDefault(); closeAllDays(); return; }
      if (!appOptionsMenu.hidden && event.key === 'Escape') { event.preventDefault(); closeOptionsMenu(); openSettingsBtn.focus(); return; }
      if (statsOpen && event.key === 'Escape') {
        event.preventDefault();
        closeStats();
        return;
      }

      if (editMode && event.key === 'Escape') {
        event.preventDefault();
        exitEditMode();
      }
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      closeKeypad();
      return;
    }

    if (event.key === 'Tab') {
      trapFocusWithin(sheet, event);
      return;
    }

    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }

    if (/^\d$/.test(event.key)) {
      event.preventDefault();
      pressDigit(event.key);
      return;
    }

    if (event.key === 'Backspace') {
      event.preventDefault();
      backspaceDigit();
      return;
    }

    if (event.key === 'Delete') {
      event.preventDefault();
      clearEntry();
      return;
    }

    if (event.key === 'Enter' && event.target === sheet) {
      event.preventDefault();
      confirmKeypadEntry();
    }
  });

  /* ---------- Paramètres ---------- */

  function openSettings() {
    settingsOpen = true;
    clearBackupMessage();
    syncSettingsUi();
    settingsOverlay.hidden = false;
    document.body.classList.add('is-modal-open');
    app.setAttribute('inert', '');
    closeSettingsBtn.focus({ preventScroll: true });
  }

  function closeSettings() {
    settingsOpen = false;
    settingsOverlay.hidden = true;
    clearBackupMessage();
    document.body.classList.remove('is-modal-open');
    app.removeAttribute('inert');
    openSettingsBtn.focus({ preventScroll: true });
  }

  function updateSetting(name, value) {
    settings[name] = value;
    persistSettings();
    applySettings();
    renderAll();
  }

  function closeErase() {
    eraseOpen = false;
    eraseConfirmOpen = false;
    eraseOverlay.hidden = true;
    eraseConfirmOverlay.hidden = true;
    settingsDialog.removeAttribute('inert');
    eraseDataBtn.focus({ preventScroll: true });
  }

  function eraseAllData() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      window.localStorage.removeItem(SETTINGS_KEY);
    } catch {
      // Stockage indisponible : seules les données en mémoire sont effacées.
    }

    state = createDefaultState();
    settings = createDefaultSettings();
    statsOpen = false;
    editMode = false;
    shopNameInput.value = '';
    clearShareMessage();
    applySettings();
    renderQuickMode();
    renderAll();
    closeErase();
    showBackupMessage('Toutes les données ont été effacées.');
  }

  closeSettingsBtn.addEventListener('click', closeSettings);
  settingsOverlay.addEventListener('click', (event) => {
    if (event.target === settingsOverlay) {
      closeSettings();
    }
  });
  themeRadios.forEach((radio) => {
    radio.addEventListener('change', () => updateSetting('theme', radio.value));
  });
  showRecordToggle.addEventListener('change', () =>
    updateSetting('showRecord', showRecordToggle.checked)
  );
  hideTotalToggle.addEventListener('change', () =>
    updateSetting('hideTotal', hideTotalToggle.checked)
  );
  toggleTotalBtn.addEventListener('click', () =>
    updateSetting('hideTotal', !settings.hideTotal)
  );
  vibrationToggle.addEventListener('change', () =>
    updateSetting('vibration', vibrationToggle.checked)
  );
  shopNameInput.addEventListener('input', () =>
    updateSetting('shopName', normalizeShopName(shopNameInput.value))
  );
  eraseDataBtn.addEventListener('click', () => {
    eraseOpen = true;
    settingsDialog.setAttribute('inert', '');
    eraseOverlay.hidden = false;
    eraseCancelBtn.focus({ preventScroll: true });
  });
  eraseContinueBtn.addEventListener('click', () => {
    eraseOverlay.hidden = true;
    eraseOpen = false;
    eraseConfirmOpen = true;
    eraseConfirmOverlay.hidden = false;
    eraseConfirmCancelBtn.focus({ preventScroll: true });
  });
  eraseCancelBtn.addEventListener('click', closeErase);
  eraseConfirmCancelBtn.addEventListener('click', closeErase);
  eraseConfirmSubmitBtn.addEventListener('click', eraseAllData);

  // Premier affichage : accueil, journée en cours ou journée terminée.
  applySettings();
  renderQuickMode();
  renderAll();

  /* ---------- PWA : service worker ---------- */

  // Les mises à jour du service worker ne touchent jamais aux données de localStorage.
  if (
    'serviceWorker' in navigator &&
    /^https?:$/.test(window.location.protocol)
  ) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .catch(() => {
          // Service worker indisponible : l'application reste pleinement fonctionnelle.
        });
    });
  }
})();
