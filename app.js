/* Ma Recette — comptage du jour, sommes rapides personnalisables et sauvegarde locale */

(() => {
  'use strict';

  const RECORD = 85000;
  const MAX_ENTRY_DIGITS = 12;
  const MAX_QUICK_AMOUNTS = 9;
  const DEFAULT_QUICK_AMOUNTS = Object.freeze([100, 200, 500]);
  const STORAGE_KEY = 'ma-recette-state-v1';

  const numberFormatter = new Intl.NumberFormat('fr-FR');

  const formatNumber = (value) => numberFormatter.format(value);
  const formatFCFA = (value) => `${formatNumber(value)} F`;

  const isValidAmount = (value) => Number.isSafeInteger(value) && value > 0;

  /** Ajuste la taille d'un texte pour qu'il reste dans l'anneau. */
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

  /* ---------- Sauvegarde locale ---------- */

  function createDefaultState() {
    return {
      total: 0,
      history: [],
      quickAmounts: [...DEFAULT_QUICK_AMOUNTS],
    };
  }

  /**
   * Lit et valide les données sauvegardées.
   * Retourne null dès qu'une partie est illisible ou incohérente.
   */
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

    if (
      !Array.isArray(quickAmounts) ||
      quickAmounts.length > MAX_QUICK_AMOUNTS ||
      !quickAmounts.every(isValidAmount) ||
      new Set(quickAmounts).size !== quickAmounts.length
    ) {
      return null;
    }

    return {
      total,
      history: history.slice(),
      quickAmounts: quickAmounts.slice().sort((a, b) => a - b),
    };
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

  /* ---------- Éléments de l'écran principal ---------- */

  const app = document.getElementById('app');
  const ringWrap = document.getElementById('ringWrap');
  const ringProgress = document.getElementById('ringProgress');
  const totalDisplay = document.getElementById('totalDisplay');
  const recordStatus = document.getElementById('recordStatus');
  const undoBtn = document.getElementById('undoBtn');
  const undoAmount = document.getElementById('undoAmount');
  const openKeypadBtn = document.getElementById('openKeypadBtn');
  const liveRegion = document.getElementById('liveRegion');

  const quickTitle = document.getElementById('quickTitle');
  const quickCount = document.getElementById('quickCount');
  const editQuickBtn = document.getElementById('editQuickBtn');
  const quickEditActions = document.getElementById('quickEditActions');
  const addQuickBtn = document.getElementById('addQuickBtn');
  const doneEditBtn = document.getElementById('doneEditBtn');
  const quickAdds = document.getElementById('quickAdds');

  /* ---------- Éléments du clavier numérique ---------- */

  const overlay = document.getElementById('keypadOverlay');
  const sheet = document.getElementById('keypadSheet');
  const keypadTitle = document.getElementById('keypadTitle');
  const closeKeypadBtn = document.getElementById('closeKeypadBtn');
  const keypadDisplay = document.getElementById('keypadDisplay');
  const keypadHint = document.getElementById('keypadHint');
  const keypadConfirm = document.getElementById('keypadConfirm');
  const keypadKeys = Array.from(document.querySelectorAll('.key'));

  /* ---------- État ---------- */

  const state = loadState();

  let editMode = false;
  let keypadEntry = '';
  let keypadOpen = false;
  let keypadContext = 'total'; // « total » ou « quick »
  let lastFocusedBeforeKeypad = null;
  let liveMessageTimer = null;

  /* ---------- Affichage principal ---------- */

  function render() {
    const totalText = formatFCFA(state.total);
    totalDisplay.textContent = totalText;
    totalDisplay.style.setProperty(
      '--total-size',
      `${fitText(totalText, 16.5, 66).toFixed(2)}cqw`
    );

    const isNewRecord = state.total > RECORD;
    const statusText = isNewRecord
      ? 'Nouveau record'
      : `Encore ${formatFCFA(Math.max(RECORD - state.total, 0))}`;

    recordStatus.textContent = statusText;
    recordStatus.classList.toggle('is-record', isNewRecord);
    recordStatus.style.setProperty(
      '--status-size',
      `${fitText(statusText, 7.3, 58).toFixed(2)}cqw`
    );

    const progress = Math.max(0, Math.min(state.total / RECORD, 1));
    ringProgress.style.strokeDashoffset = String(100 - progress * 100);
    ringProgress.style.opacity = progress === 0 ? '0' : '1';
    ringWrap.classList.toggle('is-record', isNewRecord);

    const lastAddition = state.history[state.history.length - 1];
    const canUndo = state.history.length > 0;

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

  function announce(message) {
    window.clearTimeout(liveMessageTimer);
    liveRegion.textContent = '';
    liveMessageTimer = window.setTimeout(() => {
      liveRegion.textContent = message;
    }, 40);
  }

  function describeRecordState() {
    return state.total > RECORD
      ? 'Nouveau record.'
      : `Encore ${formatFCFA(Math.max(RECORD - state.total, 0))}.`;
  }

  function addAmount(amount) {
    if (!isValidAmount(amount)) {
      return;
    }

    state.total += amount;
    state.history.push(amount);
    persistState();
    render();
    announce(
      `${formatFCFA(amount)} ajoutés. Total : ${formatFCFA(state.total)}. ${describeRecordState()}`
    );
  }

  function undoLastAddition() {
    if (state.history.length === 0) {
      return;
    }

    const removedAmount = state.history.pop();
    state.total = Math.max(0, state.total - removedAmount);
    persistState();
    render();
    announce(
      `Ajout de ${formatFCFA(removedAmount)} annulé. Total : ${formatFCFA(state.total)}. ${describeRecordState()}`
    );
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
    if (keypadOpen) {
      return;
    }

    if (
      context === 'quick' &&
      (!editMode || state.quickAmounts.length >= MAX_QUICK_AMOUNTS)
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

  function trapFocus(event) {
    const focusable = Array.from(
      sheet.querySelectorAll(
        'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      )
    ).filter((element) => element.offsetParent !== null);

    if (focusable.length === 0) {
      event.preventDefault();
      sheet.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (!sheet.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
      return;
    }

    if (event.shiftKey) {
      if (document.activeElement === first || document.activeElement === sheet) {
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
    if (!keypadOpen) {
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
      trapFocus(event);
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

  // Premier affichage : état sauvegardé ou valeurs par défaut.
  render();
  renderQuickMode();
})();
