/* Ma Recette — Étape 1 : comptage de la recette du jour */

(() => {
  'use strict';

  const RECORD = 85000;
  const MAX_ENTRY_DIGITS = 12;

  const numberFormatter = new Intl.NumberFormat('fr-FR');

  const formatNumber = (value) => numberFormatter.format(value);
  const formatFCFA = (value) => `${formatNumber(value)} F`;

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

  /* ---------- Éléments de l'écran principal ---------- */

  const app = document.getElementById('app');
  const ringWrap = document.getElementById('ringWrap');
  const ringProgress = document.getElementById('ringProgress');
  const totalDisplay = document.getElementById('totalDisplay');
  const recordStatus = document.getElementById('recordStatus');
  const undoBtn = document.getElementById('undoBtn');
  const undoAmount = document.getElementById('undoAmount');
  const openKeypadBtn = document.getElementById('openKeypadBtn');
  const quickButtons = Array.from(document.querySelectorAll('.quick-btn'));
  const liveRegion = document.getElementById('liveRegion');

  /* ---------- Éléments du clavier numérique ---------- */

  const overlay = document.getElementById('keypadOverlay');
  const sheet = document.getElementById('keypadSheet');
  const closeKeypadBtn = document.getElementById('closeKeypadBtn');
  const keypadDisplay = document.getElementById('keypadDisplay');
  const keypadHint = document.getElementById('keypadHint');
  const keypadConfirm = document.getElementById('keypadConfirm');
  const keypadKeys = Array.from(document.querySelectorAll('.key'));

  /* ---------- État ---------- */

  const state = {
    total: 0,
    history: [], // chaque ajout est empilé pour pouvoir être annulé un par un
  };

  let keypadEntry = '';
  let keypadOpen = false;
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
    if (!Number.isInteger(amount) || amount <= 0) {
      return;
    }

    state.total += amount;
    state.history.push(amount);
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
    render();
    announce(
      `Ajout de ${formatFCFA(removedAmount)} annulé. Total : ${formatFCFA(state.total)}. ${describeRecordState()}`
    );
  }

  /* ---------- Clavier numérique ---------- */

  function entryValue() {
    return keypadEntry === '' ? 0 : Number(keypadEntry);
  }

  function renderKeypad() {
    const value = entryValue();
    const isEmpty = keypadEntry === '' || value === 0;
    const valueText = formatFCFA(value);

    keypadDisplay.textContent = valueText;
    keypadDisplay.classList.toggle('is-empty', isEmpty);

    if (valueText.length > 15) {
      keypadDisplay.dataset.size = 'xs';
    } else if (valueText.length > 12) {
      keypadDisplay.dataset.size = 'sm';
    } else if (valueText.length > 9) {
      keypadDisplay.dataset.size = 'md';
    } else {
      keypadDisplay.dataset.size = 'normal';
    }

    keypadConfirm.disabled = isEmpty;
    keypadConfirm.textContent = isEmpty ? 'Ajouter' : `Ajouter ${valueText}`;

    keypadHint.classList.toggle('is-error', keypadEntry === '0');

    if (keypadEntry === '') {
      keypadHint.textContent = 'Saisissez un montant en francs CFA.';
    } else if (value === 0) {
      keypadHint.textContent = 'Le montant doit être supérieur à 0.';
    } else {
      keypadHint.textContent = 'Montant en francs CFA (nombre entier).';
    }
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

  function openKeypad() {
    if (keypadOpen) {
      return;
    }

    keypadOpen = true;
    keypadEntry = '';
    lastFocusedBeforeKeypad =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : openKeypadBtn;

    renderKeypad();
    overlay.hidden = false;
    document.body.classList.add('is-modal-open');
    app.setAttribute('inert', '');

    window.requestAnimationFrame(() => {
      sheet.focus({ preventScroll: true });
    });
  }

  function closeKeypad() {
    if (!keypadOpen) {
      return;
    }

    keypadOpen = false;
    overlay.hidden = true;
    document.body.classList.remove('is-modal-open');
    app.removeAttribute('inert');

    const focusTarget =
      lastFocusedBeforeKeypad && document.contains(lastFocusedBeforeKeypad)
        ? lastFocusedBeforeKeypad
        : openKeypadBtn;

    lastFocusedBeforeKeypad = null;
    focusTarget.focus({ preventScroll: true });
  }

  function confirmKeypadEntry() {
    const value = entryValue();

    if (value <= 0) {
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

  quickButtons.forEach((button) => {
    button.addEventListener('click', () => {
      addAmount(Number(button.dataset.amount));
    });
  });

  undoBtn.addEventListener('click', undoLastAddition);
  openKeypadBtn.addEventListener('click', openKeypad);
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

  // Premier affichage : total à 0 F, aucun ajout à annuler.
  render();
})();
