(() => {
  'use strict';

  // ----------------------------------------------------------
  // Constants
  // ----------------------------------------------------------
  const STORAGE_KEY = 'wtflick_data';
  const PROXY_URL = 'https://api.allorigins.win/raw?url=';
  const MAX_PAGES = 50;
  const SCRAPE_DELAY = 350;

  const SPIN_TITLES = [
    'Mulholland Drive', 'In the Mood for Love', 'Parasite',
    'Spirited Away', 'Eternal Sunshine', 'Lost in Translation',
    'Amélie', "Pan's Labyrinth", 'City of God',
    'Oldboy', 'The Handmaiden', 'Moonlight',
    'Portrait of a Lady on Fire', 'Shoplifters', 'Roma',
    'Burning', 'The Lobster', 'Under the Skin',
    'A Separation', 'Caché', 'Yi Yi',
    'Talk to Her', 'The Florida Project', 'Hereditary',
    'The Witch', 'Midsommar', 'Uncut Gems',
    'Good Time', 'The Lighthouse', 'Drive',
    'Nightcrawler', 'Prisoners', 'Arrival',
    'Annihilation', 'Ex Machina', 'Her',
    'The Master', 'There Will Be Blood', 'Fargo',
    'Requiem for a Dream', 'Black Swan', 'The Tree of Life',
    'Dogville', 'Melancholia', 'Dancer in the Dark',
    'Blue Velvet', 'Holy Motors', 'Climax',
    'Amour', 'Funny Games', 'The Piano Teacher',
    'Memories of Murder', 'Perfect Blue', 'Paprika',
    'Akira', 'Ghost in the Shell', 'Chungking Express',
    'Fallen Angels', '2046', 'Happy Together',
    'Crouching Tiger Hidden Dragon', 'Hero',
    "Y Tu Mamá También", 'Amores Perros',
    'The Secret in Their Eyes', 'Wild Tales',
    'The Wailing', 'A Brighter Summer Day',
    'Certified Copy', 'Close-Up', 'Taste of Cherry',
    'Uncle Boonmee', 'Tropical Malady', 'Poetry',
    'The Salesman', 'Toni Erdmann', 'Leviathan',
    'Ida', 'Cold War', 'Son of Saul',
    'The White Ribbon', 'Force Majeure', 'The Square',
    'Another Round', 'Decision to Leave', 'Past Lives',
    'Aftersun', 'All of Us Strangers', 'The Zone of Interest',
  ];

  // ----------------------------------------------------------
  // State
  // ----------------------------------------------------------
  const state = {
    username: null,
    lovedFilms: [],
    hatedFilms: [],
    watchedSlugs: [],
    seenFilms: [],
    sessionExcluded: [],
    currentRec: null,
    slotInterval: null,
    busy: false,
  };

  // ----------------------------------------------------------
  // Helpers
  // ----------------------------------------------------------
  const $ = (sel) => document.querySelector(sel);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function shuffleArray(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function slugToTitle(slug) {
    return slug
      .split('-')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }

  function escapeHtml(str) {
    const d = document.createElement('div');
    d.textContent = str;
    return d.innerHTML;
  }

  function parseUsername(input) {
    input = input.trim().replace(/\/+$/, '');
    const match = input.match(/letterboxd\.com\/([a-zA-Z0-9_]+)/);
    if (match) return match[1].toLowerCase();
    if (/^[a-zA-Z0-9_]+$/.test(input)) return input.toLowerCase();
    return null;
  }

  // ----------------------------------------------------------
  // localStorage
  // ----------------------------------------------------------
  function saveData() {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        username: state.username,
        lovedFilms: state.lovedFilms,
        hatedFilms: state.hatedFilms,
        watchedSlugs: state.watchedSlugs,
        seenFilms: state.seenFilms,
        savedAt: Date.now(),
      })
    );
  }

  function loadData() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function clearData() {
    localStorage.removeItem(STORAGE_KEY);
    Object.assign(state, {
      username: null,
      lovedFilms: [],
      hatedFilms: [],
      watchedSlugs: [],
      seenFilms: [],
      sessionExcluded: [],
      currentRec: null,
    });
  }

  // ----------------------------------------------------------
  // Screen management
  // ----------------------------------------------------------
  function showScreen(name) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    const screen = $(`#screen-${name}`);
    if (screen) screen.classList.add('active');
  }

  let errorTimeout;
  function showError(msg) {
    const toast = $('#error-toast');
    toast.textContent = msg;
    toast.classList.remove('hidden');
    clearTimeout(errorTimeout);
    errorTimeout = setTimeout(() => toast.classList.add('hidden'), 5000);
  }

  // ----------------------------------------------------------
  // Letterboxd scraping
  // ----------------------------------------------------------
  async function fetchViaProxy(url) {
    const res = await fetch(`${PROXY_URL}${encodeURIComponent(url)}`);
    if (!res.ok) throw new Error(`Fetch failed (${res.status})`);
    return await res.text();
  }

  function extractFilmsFromDoc(doc) {
    const films = [];
    const containers = doc.querySelectorAll('.poster-container');

    containers.forEach((container) => {
      const poster =
        container.querySelector('[data-film-slug]') ||
        container.querySelector('.film-poster');
      if (!poster) return;

      const slug =
        poster.getAttribute('data-film-slug') ||
        poster.getAttribute('data-target-link')?.replace(/^\/film\/|\/$/g, '');
      if (!slug) return;

      const title =
        container.querySelector('.frame-title')?.textContent?.trim() ||
        poster.querySelector('img')?.getAttribute('alt')?.trim() ||
        slugToTitle(slug);

      const ratingEl = container.querySelector('[class*="rated-"]');
      let rating = null;
      if (ratingEl) {
        const cls = [...ratingEl.classList].find((c) => /^rated-\d+$/.test(c));
        if (cls) rating = parseInt(cls.split('-')[1], 10);
      }

      films.push({ title, slug, rating });
    });

    return films;
  }

  function hasNextPage(doc) {
    return !!doc.querySelector('.paginate-nextprev .next');
  }

  async function scrapeRatings(username, onProgress) {
    const allRatings = [];
    let page = 1;

    while (page <= MAX_PAGES) {
      onProgress(`Scanning ratings page ${page}...`);

      let html;
      try {
        html = await fetchViaProxy(
          `https://letterboxd.com/${username}/films/ratings/page/${page}/`
        );
      } catch (err) {
        if (page === 1) throw new Error('Could not access profile. Is it public?');
        break;
      }

      const doc = new DOMParser().parseFromString(html, 'text/html');

      if (page === 1) {
        const bodyClass = doc.querySelector('body')?.className || '';
        if (bodyClass.includes('error')) {
          throw new Error('Profile not found. Check the URL and try again.');
        }
      }

      const films = extractFilmsFromDoc(doc);
      if (films.length === 0) break;

      films.forEach((f) => {
        if (f.rating !== null) allRatings.push(f);
      });

      if (!hasNextPage(doc)) break;
      page++;
      await sleep(SCRAPE_DELAY);
    }

    return allRatings;
  }

  async function scrapeWatched(username, onProgress) {
    const slugs = new Set();
    let page = 1;

    while (page <= MAX_PAGES) {
      onProgress(`Scanning watched films page ${page}...`);

      let html;
      try {
        html = await fetchViaProxy(
          `https://letterboxd.com/${username}/films/page/${page}/`
        );
      } catch {
        break;
      }

      const doc = new DOMParser().parseFromString(html, 'text/html');
      const posters = doc.querySelectorAll('[data-film-slug]');
      if (posters.length === 0) break;

      posters.forEach((p) => slugs.add(p.getAttribute('data-film-slug')));

      if (!hasNextPage(doc)) break;
      page++;
      await sleep(SCRAPE_DELAY);
    }

    return [...slugs];
  }

  // ----------------------------------------------------------
  // Full scan flow
  // ----------------------------------------------------------
  async function scanProfile(username) {
    showScreen('scanning');
    const setStatus = (msg) => ($('#scan-status').textContent = msg);
    const setDetail = (msg) => ($('#scan-detail').textContent = msg);

    try {
      setStatus('Scanning your ratings...');
      const ratings = await scrapeRatings(username, setDetail);

      if (ratings.length === 0) {
        throw new Error('No rated films found. Rate some films on Letterboxd first!');
      }

      setStatus('Scanning your watched films...');
      const watchedSlugs = await scrapeWatched(username, setDetail);

      // Merge
      const allSlugs = new Set(watchedSlugs);
      ratings.forEach((r) => allSlugs.add(r.slug));

      // Categorize
      const loved = ratings.filter((r) => r.rating >= 8);
      const hated = ratings.filter((r) => r.rating <= 4);

      // Update state
      state.username = username;
      state.lovedFilms = loved;
      state.hatedFilms = hated;
      state.watchedSlugs = [...allSlugs];
      state.seenFilms = [];
      state.sessionExcluded = [];
      saveData();

      setStatus('Done!');
      setDetail(
        `${loved.length} loved / ${hated.length} disliked / ${allSlugs.size} watched`
      );
      await sleep(800);

      goToReady();
    } catch (err) {
      showError(err.message);
      showScreen('landing');
    }
  }

  // ----------------------------------------------------------
  // API
  // ----------------------------------------------------------
  async function getRecommendation() {
    const watchedTitles = state.watchedSlugs.map(slugToTitle);
    const seenTitles = state.seenFilms.map((f) => f.title);

    const res = await fetch('/api/recommend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        loved: state.lovedFilms.map((f) => f.title),
        hated: state.hatedFilms.map((f) => f.title),
        watched: watchedTitles,
        seen: seenTitles,
        excluded: state.sessionExcluded,
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Server error' }));
      throw new Error(err.error || 'Failed to get recommendation');
    }

    return await res.json();
  }

  // ----------------------------------------------------------
  // Slot machine animation
  // ----------------------------------------------------------
  function startSlotAnimation() {
    const textEl = $('#slot-text');
    const windowEl = $('#slot-window');

    textEl.classList.remove('revealed');
    windowEl.classList.remove('revealed');

    let idx = Math.floor(Math.random() * SPIN_TITLES.length);

    state.slotInterval = setInterval(() => {
      idx = (idx + 1) % SPIN_TITLES.length;
      textEl.textContent = SPIN_TITLES[idx];
    }, 65);
  }

  async function landSlotAnimation(title, year) {
    clearInterval(state.slotInterval);
    state.slotInterval = null;
    const textEl = $('#slot-text');
    const windowEl = $('#slot-window');

    // Deceleration
    const shuffled = shuffleArray([...SPIN_TITLES]).slice(0, 8);
    for (let i = 0; i < shuffled.length; i++) {
      textEl.style.opacity = '0.3';
      await sleep(30);
      textEl.textContent = shuffled[i];
      textEl.style.opacity = '1';
      await sleep(100 + i * 80);
    }

    // Reveal
    textEl.style.opacity = '0';
    await sleep(60);
    textEl.textContent = `${title} (${year})`;
    textEl.style.opacity = '1';
    textEl.classList.add('revealed');
    windowEl.classList.add('revealed');

    await sleep(600);
  }

  function stopSlotAnimation() {
    if (state.slotInterval) {
      clearInterval(state.slotInterval);
      state.slotInterval = null;
    }
  }

  // ----------------------------------------------------------
  // Spin flow
  // ----------------------------------------------------------
  async function doSpin() {
    if (state.busy) return;
    state.busy = true;

    showScreen('spinning');
    startSlotAnimation();

    try {
      const rec = await getRecommendation();
      state.currentRec = rec;

      await landSlotAnimation(rec.title, rec.year);
      showResult(rec);
    } catch (err) {
      stopSlotAnimation();
      showError(err.message);
      showScreen('ready');
    } finally {
      state.busy = false;
    }
  }

  // ----------------------------------------------------------
  // Result display
  // ----------------------------------------------------------
  function showResult(rec) {
    $('#result-title').textContent = `${rec.title} (${rec.year})`;
    $('#result-meta').textContent = `Directed by ${rec.director} · ${rec.country}`;

    $('#result-ratings').innerHTML = [
      { score: rec.imdbRating, label: 'IMDb' },
      { score: rec.letterboxdRating, label: 'Letterboxd' },
      { score: rec.rtRating, label: 'RT' },
    ]
      .map(
        (r) => `
        <div class="rating-badge">
          <span class="score">${escapeHtml(r.score || '—')}</span>
          <span class="label">${r.label}</span>
        </div>`
      )
      .join('');

    $('#result-synopsis').textContent = rec.synopsis;
    $('#result-starring').innerHTML = `<strong>Starring</strong> ${escapeHtml(rec.starring)}`;
    $('#result-reason').textContent = rec.reason;

    const slug =
      rec.letterboxdSlug ||
      rec.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    $('#result-link').href = `https://letterboxd.com/film/${slug}/`;

    showScreen('result');
  }

  // ----------------------------------------------------------
  // Ready screen
  // ----------------------------------------------------------
  function goToReady() {
    const loved = state.lovedFilms.length;
    const hated = state.hatedFilms.length;
    const watched = state.watchedSlugs.length;

    $('#welcome-msg').textContent = `Welcome back, ${state.username}`;
    $('#taste-summary').textContent = `${loved} loved / ${hated} disliked / ${watched} watched`;
    showScreen('ready');
  }

  // ----------------------------------------------------------
  // Event handlers
  // ----------------------------------------------------------
  function setupEvents() {
    $('#go-btn').addEventListener('click', () => {
      const input = $('#url-input').value;
      const username = parseUsername(input);
      if (!username) {
        showError('Enter a valid Letterboxd URL or username');
        return;
      }
      scanProfile(username);
    });

    $('#url-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('#go-btn').click();
    });

    $('#spin-btn').addEventListener('click', doSpin);

    $('#spin-again-btn').addEventListener('click', () => {
      if (state.currentRec) {
        state.sessionExcluded.push(state.currentRec.title);
      }
      doSpin();
    });

    $('#seen-this-btn').addEventListener('click', () => {
      if (state.currentRec) {
        const rec = state.currentRec;
        state.seenFilms.push({ title: rec.title, slug: rec.letterboxdSlug });
        state.sessionExcluded.push(rec.title);
        // Also add slug to watched so it persists
        if (rec.letterboxdSlug && !state.watchedSlugs.includes(rec.letterboxdSlug)) {
          state.watchedSlugs.push(rec.letterboxdSlug);
        }
        saveData();
      }
      doSpin();
    });

    $('#rescan-btn').addEventListener('click', () => {
      if (state.username) scanProfile(state.username);
    });

    $('#reset-btn').addEventListener('click', () => {
      clearData();
      $('#url-input').value = '';
      showScreen('landing');
    });
  }

  // ----------------------------------------------------------
  // Init
  // ----------------------------------------------------------
  function init() {
    setupEvents();

    const saved = loadData();
    if (saved && saved.username && saved.lovedFilms?.length > 0) {
      state.username = saved.username;
      state.lovedFilms = saved.lovedFilms;
      state.hatedFilms = saved.hatedFilms || [];
      state.watchedSlugs = saved.watchedSlugs || [];
      state.seenFilms = saved.seenFilms || [];
      goToReady();
    } else {
      showScreen('landing');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
