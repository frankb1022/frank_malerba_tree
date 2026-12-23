(() => {
  const MAGIC = [0x46, 0x48, 0x45, 0x31]; // FHE1
  const VERSION = 1;
  const KDF_PBKDF2_SHA256 = 1;
  const ITERATIONS = 600000;
  const HEADER_LEN = 38;
  const REMEMBER_KEY = 'fha.remember.passphrase';
  const SESSION_KEY = 'fha.session.passphrase';
  // Keep this fallback aligned with the ?v= query strings in index.html.
  // Bump both on every deploy so Safari and other browsers fetch fresh assets.
  const ASSET_VERSION = (() => {
    const script = document.currentScript;
    if (script && script.src) {
      try {
        return new URL(script.src, window.location.href).searchParams.get('v') || '9';
      } catch {
        return '9';
      }
    }
    return '9';
  })();

  function assetUrl(relativePath) {
    return `${relativePath}?v=${encodeURIComponent(ASSET_VERSION)}`;
  }

  const FILES = {
    tree: assetUrl('./data/tree.html.enc'),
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
  const mapFrame = document.getElementById('map-frame');
  const historyFrame = document.getElementById('history-frame');
  const contributeFrame = document.getElementById('contribute-frame');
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
    map: mapFrame,
    history: historyFrame,
    contribute: contributeFrame,
  };
  const TAB_LABELS = {
    tree: 'Family Tree',
    map: 'Locations Map',
    history: 'Full History',
    contribute: 'Contribute',
  };
  const MOBILE_NAV_QUERY = window.matchMedia('(max-width: 859px)');
  let navOpen = false;
  let lastFocused = null;

  const state = {
    passphrase: '',
    plain: {},
    urls: {},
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
    tabButtons.forEach((button) => {
      const active = button.getAttribute('data-tab') === tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (mobileTitle) mobileTitle.textContent = TAB_LABELS[tab] || 'Family History Archive';
    if (tab === 'map' && mapFrame.contentWindow) {
      mapFrame.contentWindow.postMessage({ type: 'map-resize' }, '*');
    }
  }

  async function openContributeTab() {
    if (!state.plain.contribute) {
      setPortalStatus('Decrypting Contribute…');
      try {
        state.plain.contribute = await fetchAndDecrypt(state.passphrase, FILES.contribute);
        mountFrame(contributeFrame, 'contribute', 'text/html');
      } catch {
        setPortalStatus('The Contribute page could not be decrypted.');
        return;
      } finally {
        if (state.plain.contribute) setPortalStatus('');
      }
    } else if (!contributeFrame.getAttribute('src')) {
      mountFrame(contributeFrame, 'contribute', 'text/html');
    }
    setTab('contribute');
  }

  function openMailto(url) {
    if (typeof url !== 'string' || !url.startsWith('mailto:')) return;
    const link = document.createElement('a');
    link.href = url;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async function copyFromContribute(text) {
    if (typeof text !== 'string') return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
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
  }

  function showLocked() {
    closeNav();
    portal.hidden = true;
    lockScreen.hidden = false;
    resetFrames();
    revokeUrls();
    state.passphrase = '';
    state.plain = {};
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
    mountFrame(mapFrame, 'map', 'text/html');
    mountFrame(historyFrame, 'history', 'text/html');
    setTab('tree');
  }

  async function unlockWith(passphrase, remember) {
    showError('');
    setUnlockBusy(true);
    try {
      const tree = await fetchAndDecrypt(passphrase, FILES.tree);
      const [history, map] = await Promise.all([
        fetchAndDecrypt(passphrase, FILES.history),
        fetchAndDecrypt(passphrase, FILES.map),
      ]);
      state.passphrase = passphrase;
      state.plain.tree = tree;
      state.plain.history = history;
      state.plain.map = map;
      persistPassphrase(passphrase, remember);
      showUnlocked();
    } catch (error) {
      state.passphrase = '';
      state.plain = {};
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

  window.addEventListener('message', (event) => {
    if (event.source !== contributeFrame.contentWindow) return;
    if (event.origin !== window.location.origin && event.origin !== 'null') return;
    const data = event.data || {};
    if (data.type === 'contribute-mailto') {
      openMailto(data.url);
    }
    if (data.type === 'contribute-copy') {
      copyFromContribute(data.text);
    }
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
