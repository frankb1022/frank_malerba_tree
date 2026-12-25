(() => {
  const MAGIC = [0x46, 0x48, 0x45, 0x31]; // FHE1
  const VERSION = 1;
  const KDF_PBKDF2_SHA256 = 1;
  const ITERATIONS = 600000;
  const HEADER_LEN = 38;
  const REMEMBER_KEY = 'fha.remember.passphrase';
  const SESSION_KEY = 'fha.session.passphrase';
  const MAIL_SUBJECT = 'Family Tree Update';
  const MAIL_BODY = [
    'Hello,',
    '',
    'Please use this note to share a family tree update.',
    '',
    'Your name:',
    'Relationship to the family:',
    'Person(s), dates, or places:',
    'Correction, missing relative, or story:',
    '',
    'Photos, scanned records, and PDFs can be attached to this email.',
    '',
    'Thank you',
  ].join('\n');
  // Keep this fallback aligned with the ?v= query strings in index.html.
  // Bump both on every deploy so Safari and other browsers fetch fresh assets.
  const ASSET_VERSION = (() => {
    const script = document.currentScript;
    if (script && script.src) {
      try {
        return new URL(script.src, window.location.href).searchParams.get('v') || '43';
      } catch {
        return '43';
      }
    }
    return '43';
  })();

  function assetUrl(relativePath) {
    return `${relativePath}?v=${encodeURIComponent(ASSET_VERSION)}`;
  }

  const FILES = {
    tree: assetUrl('./data/tree.html.enc'),
    heritage: assetUrl('./data/heritage.html.enc'),
    history: assetUrl('./data/history.html.enc'),
    map: assetUrl('./data/map.html.enc'),
    contribute: assetUrl('./data/contribute.html.enc'),
    pdf: assetUrl('./data/compendium.pdf.enc'),
    ged: assetUrl('./data/family.ged.enc'),
  };

  const lockScreen = document.getElementById('lock-screen');
  const portal = document.getElementById('portal');
  const form = document.getElementById('unlock-form');
  const passphraseInput = document.getElementById('passphrase');
  const toggleVisibility = document.getElementById('toggle-visibility');
  const rememberInput = document.getElementById('remember');
  const unlockError = document.getElementById('unlock-error');
  const unlockButton = document.getElementById('unlock-button');
  const unlockStatus = document.getElementById('unlock-status');
  const portalStatus = document.getElementById('portal-status');
  const treeFrame = document.getElementById('tree-frame');
  const heritageFrame = document.getElementById('heritage-frame');
  const mapFrame = document.getElementById('map-frame');
  const historyFrame = document.getElementById('history-frame');
  const contributePanel = document.getElementById('contribute-panel');
  const contributeMailto = document.getElementById('contribute-mailto');
  const contributeCopy = document.getElementById('contribute-copy');
  const contributeEmail = document.getElementById('contribute-email');
  const contributeCopyStatus = document.getElementById('contribute-copy-status');
  const contributeLog = document.getElementById('contribute-log');
  const contributeLogList = document.getElementById('contribute-log-list');
  const downloadPdf = document.getElementById('download-pdf');
  const downloadGed = document.getElementById('download-ged');
  const lockButton = document.getElementById('lock-button');
  const menuToggle = document.getElementById('menu-toggle');
  const navClose = document.getElementById('nav-close');
  const navBackdrop = document.getElementById('nav-backdrop');
  const portalNav = document.getElementById('portal-nav');
  const mobileTitle = document.getElementById('mobile-title');
  const tabButtons = Array.from(document.querySelectorAll('[data-tab]'));
  const frames = {
    tree: treeFrame,
    heritage: heritageFrame,
    map: mapFrame,
    history: historyFrame,
  };
  const TAB_LABELS = {
    tree: 'Family Tree',
    heritage: 'Heritage',
    map: 'Locations Map',
    history: 'Full History',
    contribute: 'Contribute',
  };
  const MOBILE_NAV_QUERY = window.matchMedia('(max-width: 859px)');
  let navOpen = false;
  let lastFocused = null;
  let copyResetTimer = 0;

  const state = {
    passphrase: '',
    plain: {},
    urls: {},
    contribute: null,
    gedcomText: '',
    activeTab: 'tree',
  };

  function showError(message) {
    unlockError.hidden = !message;
    unlockError.textContent = message || '';
  }

  function setUnlockBusy(busy) {
    unlockButton.disabled = busy;
    passphraseInput.disabled = busy;
    toggleVisibility.disabled = busy;
    rememberInput.disabled = busy;
    unlockStatus.hidden = !busy;
  }

  function setPortalStatus(message) {
    portalStatus.hidden = !message;
    portalStatus.textContent = message || '';
  }

  function bytesEqualPrefix(bytes, prefix) {
    return prefix.every((value, index) => bytes[index] === value);
  }

  async function deriveKey(passphrase, salt) {
    const material = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(passphrase),
      'PBKDF2',
      false,
      ['deriveKey'],
    );
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt,
        iterations: ITERATIONS,
        hash: 'SHA-256',
      },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
  }

  async function decryptBlob(passphrase, buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes.length < HEADER_LEN + 16 || !bytesEqualPrefix(bytes, MAGIC)) {
      throw new Error('bad-header');
    }
    const view = new DataView(buffer);
    const version = view.getUint8(4);
    const kdf = view.getUint8(5);
    const iterations = view.getUint32(6, false);
    if (version !== VERSION || kdf !== KDF_PBKDF2_SHA256 || iterations !== ITERATIONS) {
      throw new Error('bad-params');
    }
    const salt = bytes.slice(10, 26);
    const iv = bytes.slice(26, 38);
    const ciphertext = bytes.slice(HEADER_LEN);
    const key = await deriveKey(passphrase, salt);
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  }

  async function fetchAndDecrypt(passphrase, url) {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) {
      throw new Error('missing-file');
    }
    const buffer = await response.arrayBuffer();
    return decryptBlob(passphrase, buffer);
  }

  function revokeUrls() {
    Object.values(state.urls).forEach((url) => URL.revokeObjectURL(url));
    state.urls = {};
  }

  function mountFrame(frame, key, mime) {
    if (state.urls[key]) {
      URL.revokeObjectURL(state.urls[key]);
    }
    const blob = new Blob([state.plain[key]], { type: mime });
    const url = URL.createObjectURL(blob);
    state.urls[key] = url;
    frame.src = url;
  }

  function gedcomTextFromPlain() {
    if (state.gedcomText) return state.gedcomText;
    if (!state.plain.ged) return '';
    state.gedcomText = new TextDecoder('utf-8').decode(state.plain.ged);
    return state.gedcomText;
  }

  function postGedcomToHeritage() {
    const gedcom = gedcomTextFromPlain();
    if (!gedcom || !heritageFrame.contentWindow) return;
    heritageFrame.contentWindow.postMessage({ type: 'LOAD_GEDCOM', gedcom }, '*');
  }

  function isMobileNav() {
    return MOBILE_NAV_QUERY.matches;
  }

  function navFocusable() {
    return Array.from(portalNav.querySelectorAll('button:not([disabled])'));
  }

  function setNavOpen(open) {
    const shouldOpen = Boolean(open) && isMobileNav() && !portal.hidden;
    navOpen = shouldOpen;
    document.body.classList.toggle('nav-open', shouldOpen);
    portalNav.classList.toggle('is-open', shouldOpen);
    menuToggle.setAttribute('aria-expanded', shouldOpen ? 'true' : 'false');
    menuToggle.setAttribute('aria-label', shouldOpen ? 'Close archive menu' : 'Open archive menu');
    navBackdrop.hidden = !shouldOpen;
    if (shouldOpen) {
      lastFocused = document.activeElement;
      portalNav.setAttribute('aria-modal', 'true');
      portalNav.setAttribute('role', 'dialog');
      const closeOrFirst = navClose || navFocusable()[0];
      if (closeOrFirst) closeOrFirst.focus();
    } else {
      portalNav.removeAttribute('aria-modal');
      portalNav.removeAttribute('role');
      if (lastFocused && typeof lastFocused.focus === 'function' && document.contains(lastFocused)) {
        lastFocused.focus();
      }
      lastFocused = null;
    }
  }

  function closeNav() {
    if (navOpen) setNavOpen(false);
  }

  function setTab(tab) {
    state.activeTab = tab;
    Object.entries(frames).forEach(([key, frame]) => {
      frame.hidden = key !== tab;
    });
    contributePanel.hidden = tab !== 'contribute';
    tabButtons.forEach((button) => {
      const active = button.getAttribute('data-tab') === tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (mobileTitle) mobileTitle.textContent = TAB_LABELS[tab] || 'Family History Archive';
    if (tab === 'map' && mapFrame.contentWindow) {
      mapFrame.contentWindow.postMessage({ type: 'map-resize' }, '*');
    }
    if (tab === 'heritage') {
      postGedcomToHeritage();
    }
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function statusClass(status) {
    if (status === 'Researching') return 'is-researching';
    if (status === 'Added to Tree') return 'is-added';
    return 'is-received';
  }

  function attachmentsText(entry) {
    if (Array.isArray(entry.attachments) && entry.attachments.length) {
      return entry.attachments.join(', ');
    }
    return entry.attachments ? String(entry.attachments) : '—';
  }

  function topicNotes(entry) {
    const topic = entry.topic || '';
    const notes = entry.notes || '';
    if (topic && notes && notes !== topic) return `${topic} — ${notes}`;
    return topic || notes;
  }

  function parseContributeConfig(buffer) {
    const text = new TextDecoder().decode(buffer).trim();
    if (text.startsWith('{')) {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed.email !== 'string' || !parsed.email.includes('@')) {
        throw new Error('bad-config');
      }
      return {
        email: parsed.email.trim(),
        branches: Array.isArray(parsed.branches) ? parsed.branches : [],
        submissions: Array.isArray(parsed.submissions) ? parsed.submissions : [],
      };
    }
    if (text.includes('@') && !text.includes('<')) {
      return { email: text, branches: [], submissions: [] };
    }
    throw new Error('bad-config');
  }

  function mailtoUrl(email) {
    return `mailto:${email}?subject=${encodeURIComponent(MAIL_SUBJECT)}&body=${encodeURIComponent(MAIL_BODY)}`;
  }

  function resetCopyButton() {
    if (copyResetTimer) {
      window.clearTimeout(copyResetTimer);
      copyResetTimer = 0;
    }
    contributeCopy.textContent = 'Copy Email Address';
    contributeCopy.classList.remove('is-copied');
    contributeCopyStatus.hidden = true;
    contributeCopyStatus.textContent = '';
  }

  function clearContributeCard() {
    resetCopyButton();
    contributeMailto.setAttribute('href', '#');
    contributeEmail.hidden = true;
    contributeEmail.textContent = '';
    contributeLog.hidden = true;
    contributeLogList.innerHTML = '';
    state.contribute = null;
  }

  function renderContributeLog(submissions) {
    if (!submissions.length) {
      contributeLog.hidden = true;
      contributeLogList.innerHTML = '';
      return;
    }
    contributeLogList.innerHTML = submissions.map((entry) => (
      '<article class="contribute-log-entry">'
      + `<h3>${escapeHtml(entry.topic || 'Submission')}</h3>`
      + `<p><strong>Date:</strong> ${escapeHtml(entry.date || '')}</p>`
      + `<p><strong>Submitted By:</strong> ${escapeHtml(entry.submittedBy || '')}</p>`
      + `<p><strong>Branch:</strong> ${escapeHtml(entry.branch || '')}</p>`
      + `<p><strong>Topic &amp; Notes:</strong> ${escapeHtml(topicNotes(entry))}</p>`
      + `<p><strong>Attachments:</strong> ${escapeHtml(attachmentsText(entry))}</p>`
      + `<p><strong>Status:</strong> <span class="contribute-badge ${statusClass(entry.status)}">${escapeHtml(entry.status || '')}</span></p>`
      + `<p><strong>Research Outcome:</strong> ${escapeHtml(entry.outcome || '')}</p>`
      + '</article>'
    )).join('');
    contributeLog.hidden = false;
  }

  function renderContributeCard(config) {
    state.contribute = config;
    contributeEmail.textContent = config.email;
    contributeEmail.hidden = false;
    contributeMailto.setAttribute('href', mailtoUrl(config.email));
    renderContributeLog(config.submissions);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fall through to the textarea copy path.
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }

  async function openContributeTab() {
    if (!state.contribute) {
      setPortalStatus('Decrypting Contribute…');
      try {
        const plain = await fetchAndDecrypt(state.passphrase, FILES.contribute);
        renderContributeCard(parseContributeConfig(plain));
      } catch {
        setPortalStatus('The Contribute page could not be decrypted.');
        return;
      } finally {
        if (state.contribute) setPortalStatus('');
      }
    }
    setTab('contribute');
  }

  function persistPassphrase(passphrase, remember) {
    sessionStorage.setItem(SESSION_KEY, passphrase);
    if (remember) {
      localStorage.setItem(REMEMBER_KEY, passphrase);
    } else {
      localStorage.removeItem(REMEMBER_KEY);
    }
  }

  function clearStoredPassphrase() {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(REMEMBER_KEY);
  }

  function resetFrames() {
    Object.values(frames).forEach((frame) => {
      frame.removeAttribute('src');
      frame.hidden = true;
    });
    contributePanel.hidden = true;
  }

  function showLocked() {
    closeNav();
    portal.hidden = true;
    lockScreen.hidden = false;
    resetFrames();
    revokeUrls();
    clearContributeCard();
    state.passphrase = '';
    state.plain = {};
    state.gedcomText = '';
    passphraseInput.value = '';
    rememberInput.checked = false;
    setUnlockBusy(false);
    setPortalStatus('');
    passphraseInput.focus();
  }

  function showUnlocked() {
    lockScreen.hidden = true;
    portal.hidden = false;
    mountFrame(treeFrame, 'tree', 'text/html');
    mountFrame(heritageFrame, 'heritage', 'text/html');
    mountFrame(mapFrame, 'map', 'text/html');
    mountFrame(historyFrame, 'history', 'text/html');
    setTab('tree');
  }

  async function unlockWith(passphrase, remember) {
    showError('');
    setUnlockBusy(true);
    try {
      const tree = await fetchAndDecrypt(passphrase, FILES.tree);
      const [heritage, history, map, ged] = await Promise.all([
        fetchAndDecrypt(passphrase, FILES.heritage),
        fetchAndDecrypt(passphrase, FILES.history),
        fetchAndDecrypt(passphrase, FILES.map),
        fetchAndDecrypt(passphrase, FILES.ged),
      ]);
      state.passphrase = passphrase;
      state.plain.tree = tree;
      state.plain.heritage = heritage;
      state.plain.history = history;
      state.plain.map = map;
      state.plain.ged = ged;
      state.gedcomText = new TextDecoder('utf-8').decode(ged);
      persistPassphrase(passphrase, remember);
      showUnlocked();
    } catch (error) {
      state.passphrase = '';
      state.plain = {};
      state.gedcomText = '';
      if (error && error.message === 'missing-file') {
        showError('The encrypted archive files could not be loaded.');
      } else {
        showError('That passphrase did not unlock the archive. Please try again.');
      }
      portal.hidden = true;
      lockScreen.hidden = false;
    } finally {
      setUnlockBusy(false);
    }
  }

  async function ensurePlain(key) {
    if (state.plain[key]) return state.plain[key];
    setPortalStatus('Decrypting download…');
    try {
      state.plain[key] = await fetchAndDecrypt(state.passphrase, FILES[key]);
      return state.plain[key];
    } finally {
      setPortalStatus('');
    }
  }

  function triggerDownload(buffer, filename, mime) {
    const blob = new Blob([buffer], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return url;
  }

  toggleVisibility.addEventListener('click', () => {
    const hidden = passphraseInput.type === 'password';
    passphraseInput.type = hidden ? 'text' : 'password';
    toggleVisibility.textContent = hidden ? 'Hide' : 'Show';
    toggleVisibility.setAttribute('aria-pressed', hidden ? 'true' : 'false');
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const passphrase = passphraseInput.value;
    if (!passphrase) {
      showError('Enter the family passphrase to continue.');
      return;
    }
    await unlockWith(passphrase, rememberInput.checked);
  });

  tabButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const tab = button.getAttribute('data-tab');
      closeNav();
      if (tab === 'contribute') {
        openContributeTab();
        return;
      }
      setTab(tab);
    });
  });

  contributeCopy.addEventListener('click', async () => {
    if (!state.contribute || !state.contribute.email) return;
    const ok = await copyText(state.contribute.email);
    resetCopyButton();
    if (ok) {
      contributeCopy.textContent = 'Copied!';
      contributeCopy.classList.add('is-copied');
      contributeCopyStatus.hidden = false;
      contributeCopyStatus.textContent = 'Copied!';
      copyResetTimer = window.setTimeout(() => {
        resetCopyButton();
      }, 1800);
    } else {
      contributeCopyStatus.hidden = false;
      contributeCopyStatus.textContent = 'Select the address and copy it manually.';
    }
  });

  contributeMailto.addEventListener('click', (event) => {
    const href = contributeMailto.getAttribute('href') || '';
    if (!href.startsWith('mailto:')) {
      event.preventDefault();
    }
  });

  menuToggle.addEventListener('click', () => {
    setNavOpen(!navOpen);
  });
  navClose.addEventListener('click', () => closeNav());
  navBackdrop.addEventListener('click', () => closeNav());

  document.addEventListener('keydown', (event) => {
    if (!navOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeNav();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = navFocusable();
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  const onNavBreakpointChange = () => {
    if (!isMobileNav()) closeNav();
  };
  if (typeof MOBILE_NAV_QUERY.addEventListener === 'function') {
    MOBILE_NAV_QUERY.addEventListener('change', onNavBreakpointChange);
  } else if (typeof MOBILE_NAV_QUERY.addListener === 'function') {
    MOBILE_NAV_QUERY.addListener(onNavBreakpointChange);
  }

  downloadPdf.addEventListener('click', async () => {
    closeNav();
    downloadPdf.disabled = true;
    try {
      const bytes = await ensurePlain('pdf');
      const url = triggerDownload(bytes, 'Family-History-Compendium.pdf', 'application/pdf');
      window.open(url, '_blank', 'noopener');
    } catch {
      setPortalStatus('The PDF could not be decrypted.');
    } finally {
      downloadPdf.disabled = false;
    }
  });

  downloadGed.addEventListener('click', async () => {
    closeNav();
    downloadGed.disabled = true;
    try {
      const bytes = await ensurePlain('ged');
      triggerDownload(bytes, 'family-history.ged', 'text/plain');
    } catch {
      setPortalStatus('The GEDCOM file could not be decrypted.');
    } finally {
      downloadGed.disabled = false;
    }
  });

  lockButton.addEventListener('click', () => {
    closeNav();
    clearStoredPassphrase();
    showError('');
    showLocked();
  });

  mapFrame.addEventListener('load', () => {
    if (state.activeTab === 'map' && mapFrame.contentWindow) {
      mapFrame.contentWindow.postMessage({ type: 'map-resize' }, '*');
    }
  });

  heritageFrame.addEventListener('load', () => {
    postGedcomToHeritage();
  });

  window.addEventListener('message', async (event) => {
    if (!heritageFrame.contentWindow || event.source !== heritageFrame.contentWindow) return;
    const data = event.data;
    if (!data || data.type !== 'REQUEST_GEDCOM') return;
    if (!gedcomTextFromPlain() && state.passphrase) {
      try {
        setPortalStatus('Decrypting Heritage data…');
        state.plain.ged = await fetchAndDecrypt(state.passphrase, FILES.ged);
        state.gedcomText = new TextDecoder('utf-8').decode(state.plain.ged);
      } catch {
        setPortalStatus('The Heritage charts could not load the GEDCOM file.');
        return;
      } finally {
        if (state.gedcomText) setPortalStatus('');
      }
    }
    postGedcomToHeritage();
  });

  const remembered = localStorage.getItem(REMEMBER_KEY);
  const session = sessionStorage.getItem(SESSION_KEY);
  const existing = remembered || session;
  if (existing) {
    rememberInput.checked = Boolean(remembered);
    unlockWith(existing, Boolean(remembered));
  } else {
    passphraseInput.focus();
  }
})();
