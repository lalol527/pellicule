/* Pellicule — catalogue TMDB + journal personnel, stocké sur l'appareil. */
'use strict';

/* ================= Utilitaires ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IMG = 'https://image.tmdb.org/t/p/';
// Une image ratée (réseau faible, trop de demandes d'un coup) est relancée deux fois, puis masquée proprement.
document.addEventListener('error', (e) => {
  const im = e.target;
  if (!(im instanceof HTMLImageElement) || !im.src.startsWith(IMG)) return;
  const n = +(im.dataset.retry || 0);
  if (n < 2) {
    im.dataset.retry = n + 1;
    const src = im.src;
    setTimeout(() => { im.removeAttribute('src'); im.src = src; }, 1200 * (n + 1) + Math.random() * 600);
  } else im.style.visibility = 'hidden';
}, true);
const img = (path, size) => (path ? IMG + size + path : '');
const pad = (n) => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const uid = () => Math.random().toString(36).slice(2, 10);
const fmtDate = (iso, opts = { day: 'numeric', month: 'long', year: 'numeric' }) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('fr-FR', opts).format(new Date(y, (m || 1) - 1, d || 1));
};
const fmtRuntime = (min) => (!min ? '' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${pad(min % 60)}`);
const nf = new Intl.NumberFormat('fr-FR');
const ratingTxt = (v) => (v == null ? '' : String(v).replace('.', ','));
// Notes sur 10 (champ « note »). L'ancienne note sur 5 (« rating ») reste gardée telle quelle dans les données :
// tant qu'un film n'a pas été renoté, on affiche son équivalent sur 10, arrondi.
const noteOf = (f) => (f?.note ? f.note : f?.rating ? Math.max(1, f.rating * 2) : null);
const needsRenote = (f) => f?.seen && f.rating && !f.note;
const noteHTML = (v, cls = '') => (v ? `<span class="note10 ${cls}" aria-label="${ratingTxt(v)} sur 10"><b class="num">${ratingTxt(v)}</b><small>/10</small></span>` : '');
// Notes de 1 à 10 par demi-point : le bouton « ,5 » transforme les boutons 1…9 en 1,5…9,5.
const noteButtons = (cur, half = false) => Array.from({ length: 10 }, (_, i) => i + 1).map((n) => { const v = half ? n + 0.5 : n; const off = half && n === 10; return `<button type="button" role="radio" class="nb num" data-note="${v}" aria-checked="${cur === v}" aria-label="${ratingTxt(v)} sur 10" ${off ? 'disabled' : ''}>${off ? '10' : ratingTxt(v)}</button>`; }).join('');
const halfBtn = (on) => `<button type="button" class="half-btn num" data-half aria-pressed="${!!on}" title="Ajouter un demi-point">,5<span class="hb-l"> · demi-point</span></button>`;
const rateValHTML = (m) => (m.note ? `<b>${ratingTxt(m.note)}</b><small> /10</small>` : m.rating ? `<small>Ancienne note ${ratingTxt(m.rating)}/5 · choisis sur 10</small>` : '<small>Touche une note</small>');
const fmtTotal =(min) => { if (!min) return '0 h'; const h = Math.floor(min / 60), m = min % 60; return h ? `${nf.format(h)} h${m ? ' ' + pad(m) : ''}` : `${m} min`; };
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const ICON = {
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5 10 17 19 7"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  bookmark: '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7.5-4.6-9.3-9.2C1.6 7.6 3.7 4.5 7 4.5c2 0 3.6 1.1 5 3 1.4-1.9 3-3 5-3 3.3 0 5.4 3.1 4.3 6.3C19.5 15.4 12 20 12 20z"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg>',
  reel: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="7.5" r="1.6"/><circle cx="16.3" cy="10.6" r="1.6"/><circle cx="14.6" cy="15.6" r="1.6"/><circle cx="9.4" cy="15.6" r="1.6"/><circle cx="7.7" cy="10.6" r="1.6"/></svg>',
  ticket: '<svg viewBox="0 0 24 24"><path d="M3 8a2 2 0 0 0 0 4v0a2 2 0 0 1 0 4v2h18v-2a2 2 0 0 1 0-4v0a2 2 0 0 0 0-4V6H3z"/><path d="M14 6v12" stroke-dasharray="2 2"/></svg>',
  replay: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
};

/* ================= Stockage local ================= */
const DB_KEY = 'pellicule.data.v1';
const KEY_KEY = 'pellicule.tmdbkey';
const PREF_KEY = 'pellicule.prefs';
const fresh = () => ({ version: 1, films: {}, deleted: {}, meta: { createdAt: Date.now(), lastBackup: null } });
function readJSON(k, fallback) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; } }
function writeJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } }

const S = {
  data: readJSON(DB_KEY, null) || fresh(),
  key: (() => { try { return localStorage.getItem(KEY_KEY) || ''; } catch { return ''; } })(),
  prefs: Object.assign({ region: 'FR', journalMode: 'grid', journalSort: 'recent', wlSort: 'added' }, readJSON(PREF_KEY, {})),
  q: '',
  view: 'decouvrir',
  cache: new Map(),
  genres: null,
  openedSheet: false,
};
if (!S.data.films) S.data = fresh();
if (!S.data.deleted) S.data.deleted = {};

function save({ local = false } = {}) {
  S.data.meta.savedAt = Date.now();
  if (!writeJSON(DB_KEY, S.data)) toast('Enregistrement impossible sur cet appareil. Exporte une sauvegarde.', 'err');
  if (!local) scheduleSync();
}
// Retire un film en gardant une trace datée, pour que la suppression se propage aux autres appareils.
function forget(id) { delete S.data.films[id]; S.data.deleted[id] = Date.now(); }
function restore(film) { film.updatedAt = Date.now(); S.data.films[film.id] = film; delete S.data.deleted[film.id]; }
const savePrefs = () => writeJSON(PREF_KEY, S.prefs);
const films = () => Object.values(S.data.films);
const seenFilms = () => films().filter((f) => f.seen);
const wlFilms = () => films().filter((f) => f.watchlist && !f.seen);
const views = (f) => (f.viewings?.length || 0) + (f.extraViews || 0);
const lastView = (f) => (f.viewings || []).reduce((m, v) => (v.date > m ? v.date : m), '');

// Demande au navigateur de ne pas effacer les données (protège contre le ménage automatique).
try { navigator.storage?.persist?.(); } catch {}

/* ================= TMDB ================= */
class ApiError extends Error { constructor(code, msg) { super(msg || code); this.code = code; } }
async function tmdb(path, params = {}, { ttl = 30 * 60e3 } = {}) {
  if (!S.key) throw new ApiError('nokey');
  const u = new URL('https://api.themoviedb.org/3' + path);
  const p = { language: 'fr-FR', ...params };
  const headers = { accept: 'application/json' };
  if (S.key.length > 40) headers.Authorization = 'Bearer ' + S.key; else p.api_key = S.key;
  Object.entries(p).forEach(([k, v]) => v != null && v !== '' && u.searchParams.set(k, v));
  const id = u.href;
  const hit = S.cache.get(id);
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  let r;
  try { r = await fetch(u, { headers }); } catch { throw new ApiError('offline', 'Pas de connexion internet.'); }
  if (r.status === 401) throw new ApiError('badkey', 'La clé TMDB est refusée.');
  if (r.status === 404) throw new ApiError('notfound', 'Introuvable sur TMDB.');
  if (r.status === 429) throw new ApiError('rate', 'Trop de requêtes, réessaie dans quelques secondes.');
  if (!r.ok) throw new ApiError('http', `TMDB a répondu ${r.status}.`);
  const v = await r.json();
  S.cache.set(id, { t: Date.now(), v });
  if (S.cache.size > 300) S.cache.delete(S.cache.keys().next().value);
  return v;
}
async function getGenres() {
  if (S.genres) return S.genres;
  const r = await tmdb('/genre/movie/list', {}, { ttl: 864e5 });
  S.genres = r.genres || [];
  return S.genres;
}
async function getMovie(id) {
  const d = await tmdb(`/movie/${id}`, {
    append_to_response: 'credits,videos,release_dates,watch/providers,recommendations,similar,images,keywords,external_ids,reviews,alternative_titles',
    include_video_language: 'fr,en,null',
    include_image_language: 'fr,en,null',
  });
  // Les critiques TMDB sont surtout en anglais : on les ajoute si la version française n'en a pas.
  if (!d.reviews?.results?.length) {
    try { d.reviews = await tmdb(`/movie/${id}/reviews`, { language: 'en-US' }); } catch {}
  }
  if (!d.overview || !d.tagline) {
    try {
      const en = await tmdb(`/movie/${id}`, { language: 'en-US' });
      d._overviewEn = !d.overview && en.overview ? true : false;
      d.overview = d.overview || en.overview;
    } catch {}
  }
  return d;
}
function pickTrailer(videos) {
  const list = (videos?.results || []).filter((v) => v.site === 'YouTube');
  const score = (v) => (v.type === 'Trailer' ? 40 : v.type === 'Teaser' ? 20 : 0) + (v.iso_639_1 === 'fr' ? 10 : v.iso_639_1 === 'en' ? 5 : 0) + (v.official ? 3 : 0);
  return list.sort((a, b) => score(b) - score(a))[0] || null;
}
function certification(d) {
  const rel = d.release_dates?.results || [];
  for (const c of ['FR', 'US']) {
    const r = rel.find((x) => x.iso_3166_1 === c);
    const cert = r?.release_dates?.map((x) => x.certification).find(Boolean);
    if (cert) return c === 'FR' ? (cert === 'U' || cert === 'TP' ? 'Tous publics' : cert) : cert;
  }
  return '';
}
function snapshot(d) {
  const crew = d.credits?.crew || [];
  return {
    id: d.id,
    title: d.title,
    originalTitle: d.original_title,
    year: (d.release_date || '').slice(0, 4),
    releaseDate: d.release_date || '',
    poster: d.poster_path || null,
    backdrop: d.backdrop_path || null,
    runtime: d.runtime || 0,
    genres: (d.genres || []).map((g) => g.name),
    directors: crew.filter((c) => c.job === 'Director').map((c) => ({ id: c.id, name: c.name })),
    cast: (d.credits?.cast || []).slice(0, 8).map((c) => ({ id: c.id, name: c.name })),
    countries: (d.production_countries || []).map((c) => c.iso_3166_1),
    lang: d.original_language || '',
    collection: d.belongs_to_collection ? { id: d.belongs_to_collection.id, name: d.belongs_to_collection.name } : null,
    votes: d.vote_count || 0,
    voteAvg: d.vote_average || 0,
  };
}

/* ================= Toasts ================= */
function toast(msg, kind = '', action) {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { action.fn(); el.remove(); };
    el.appendChild(b);
  }
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), action ? 6000 : 3200);
}

/* ================= Routage ================= */
const TABS = ['decouvrir', 'journal', 'avoir', 'stats', 'reglages'];
function parseHash() {
  const h = decodeURIComponent(location.hash.slice(1)) || 'decouvrir';
  let m;
  if ((m = h.match(/^film-(\d+)$/))) return { sheet: +m[1] };
  if ((m = h.match(/^personne-(\d+)$/))) return { view: 'personne', id: +m[1] };
  if ((m = h.match(/^genre-(\d+)$/))) return { view: 'genre', id: +m[1] };
  if ((m = h.match(/^motcle-(\d+)$/))) return { view: 'motcle', id: +m[1] };
  if ((m = h.match(/^liste-([a-z-]+)$/))) return { view: 'liste', id: m[1] };
  if (h === 'recherche') return { view: 'recherche' };
  if (h === 'pour-toi') return { view: 'pourtoi' };
  if (h === 'classiques') return { view: 'classiques' };
  return { view: TABS.includes(h) ? h : 'decouvrir' };
}
let lastViewKey = null;
function route() {
  const r = parseHash();
  if (r.sheet) {
    if (!lastViewKey) renderView({ view: S.q ? 'recherche' : 'decouvrir' });
    openSheet(r.sheet);
    return;
  }
  closeSheetUI();
  const key = r.view + (r.id || '');
  if (key !== lastViewKey || r.view === 'journal' || r.view === 'avoir' || r.view === 'stats') renderView(r);
}
function renderView(r) {
  lastViewKey = r.view + (r.id || '');
  S.view = r.view;
  const tab = ['personne', 'genre', 'liste', 'recherche', 'pourtoi', 'motcle', 'classiques'].includes(r.view) ? 'decouvrir' : r.view;
  $$('[data-tab]').forEach((a) => (a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const v = $('#view');
  v.innerHTML = '';
  window.scrollTo(0, 0);
  ({
    decouvrir: viewDiscover, recherche: viewSearch, journal: viewJournal, avoir: viewWatchlist,
    stats: viewStats, reglages: viewSettings, personne: viewPerson, genre: viewGenre, liste: viewList, motcle: viewKeyword, pourtoi: viewForYou, classiques: viewClassics,
  }[r.view] || viewDiscover)(v, r.id);
}
const go = (hash) => { if (location.hash.slice(1) === hash) route(); else location.hash = hash; };

/* ================= Cartes d'affiches ================= */
function cardHTML(m, { showRating = true, journal = false } = {}) {
  const mine = S.data.films[m.id];
  const title = m.title || m.name || '';
  const year = (m.release_date || m.releaseDate || '').slice(0, 4) || m.year || '';
  const poster = m.poster_path || m.poster;
  let badges = '';
  if (mine?.seen && journal) badges += '<span></span>';
  else if (mine?.seen) badges += `<span class="badge seen" title="Vu">${ICON.check}</span>`;
  else if (mine?.watchlist) badges += `<span class="badge wl" title="À voir">${ICON.bookmark}</span>`;
  else badges += '<span></span>';
  if (mine?.seen && views(mine) > 1) badges += `<span class="badge num">×${views(mine)}</span>`;
  let foot = '';
  if (showRating && mine?.seen && (noteOf(mine) || mine.fav)) {
    foot = `<div class="poster-foot">${noteOf(mine) ? noteHTML(noteOf(mine)) : '<span></span>'}${mine.fav ? `<span class="badge heart" style="background:none">${ICON.heart}</span>` : ''}</div>`;
  }
  return `<a class="card" href="#film-${m.id}" aria-label="${esc(title)}${year ? ' (' + year + ')' : ''}">
    <div class="poster">${poster ? `<img src="${img(poster, 'w342')}" alt="" loading="lazy" decoding="async">` : `<div class="ph">${esc(title)}</div>`}
      <div class="badges">${badges}</div>${foot}</div>
    <div class="card-title">${esc(title)}</div>
    <div class="card-meta num">${esc(year)}${m.vote_average && !mine?.seen ? ` · ★ ${m.vote_average.toFixed(1).replace('.', ',')}` : ''}</div>
  </a>`;
}
const skeletonCards = (n, rail) => `<div class="${rail ? 'rail' : 'grid'}">${Array.from({ length: n }, () => '<div class="card"><div class="poster skel"></div><div class="skel" style="height:12px;width:80%"></div></div>').join('')}</div>`;

function errorHTML(e) {
  if (e.code === 'nokey') return setupHTML();
  if (e.code === 'badkey') return `<div class="error-box">La clé TMDB enregistrée est refusée. <a href="#reglages">Vérifie-la dans les réglages</a>.</div>`;
  return `<div class="error-box">${esc(e.message || 'Une erreur est survenue.')} <button class="btn sm ghost" onclick="route()">Réessayer</button></div>`;
}

/* ================= Accueil : configuration de la clé ================= */
function setupHTML() {
  return `<section class="setup">
    <div>
      <span class="eyebrow">Première ouverture</span>
      <h1 class="h1" style="margin-top:8px">Branche le catalogue</h1>
      <p class="sub">Les fiches de films viennent de TMDB, une base gratuite et collaborative. Il faut une clé personnelle, une seule fois.</p>
      <ol>
        <li><span>Crée un compte gratuit sur <a href="https://www.themoviedb.org/signup" target="_blank" rel="noopener">themoviedb.org</a>, puis confirme ton e-mail.</span></li>
        <li><span>Va dans <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">Paramètres → API</a>, demande une clé « Developer », usage personnel.</span></li>
        <li><span>Copie la « Clé d'API » (32 caractères) et colle-la ici.</span></li>
      </ol>
    </div>
    <form class="keybox" data-keyform>
      <label class="field"><span>Clé TMDB</span>
        <input class="input" id="setupKey" type="text" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Colle ta clé ici"></label>
      <div class="row"><button class="btn primary" type="submit" style="flex:1">Valider la clé</button></div>
      <p class="key-status" aria-live="polite"></p>
      <p class="note">La clé reste sur cet appareil. Elle n'est jamais envoyée ailleurs qu'à TMDB. Ton journal fonctionne déjà sans elle.</p>
      <p class="note"><b>Déjà installé ailleurs ?</b> Va dans <a href="#reglages">Réglages → Synchronisation</a> et colle ta clé GitHub : ton journal et ta clé TMDB reviennent tout seuls.</p>
    </form>
  </section>`;
}
async function trySaveKey(value, statusEl) {
  const k = (value || '').trim();
  if (!k) { statusEl.className = 'key-status err'; statusEl.textContent = 'Colle d’abord ta clé.'; return false; }
  statusEl.className = 'key-status'; statusEl.textContent = 'Vérification…';
  const old = S.key; S.key = k; S.cache.clear();
  try {
    await tmdb('/configuration', {}, { ttl: 0 });
    try { localStorage.setItem(KEY_KEY, k); } catch {}
    if (old !== k) scheduleSync();
    statusEl.className = 'key-status ok'; statusEl.textContent = 'Clé valide, catalogue branché.';
    return true;
  } catch (e) {
    S.key = old;
    statusEl.className = 'key-status err';
    statusEl.textContent = e.code === 'badkey' ? 'Clé refusée par TMDB. Vérifie qu’elle est complète.' : e.message;
    return false;
  }
}
document.addEventListener('submit', async (ev) => {
  const f = ev.target.closest('[data-keyform]');
  if (!f) return;
  ev.preventDefault();
  const ok = await trySaveKey(f.querySelector('input').value, f.querySelector('.key-status'));
  if (ok) { toast('Catalogue branché'); lastViewKey = null; setTimeout(route, 500); }
});

/* ================= Découvrir ================= */
async function viewDiscover(v) {
  if (S.q) { renderView({ view: 'recherche' }); return; }
  if (!S.key) { v.innerHTML = setupHTML() + journalTeaser(); return; }
  v.innerHTML = `<div id="heroSlot"><div class="hero skel" style="min-height:340px"></div></div>
    <div class="section"><div class="chips" id="genreChips"></div></div>
    ${seenFilms().length + wlFilms().length ? railShell('Recommandé pour toi', 'recs', '#pour-toi') : ''}
    ${railShell('Les grands classiques', 'classics', '#classiques')}
    ${wlFilms().length ? railShell('Dans ta liste à voir', 'wl', '#avoir') : ''}
    ${railShell('Tendances de la semaine', 'trending', '#liste-tendances')}
    ${railShell(S.prefs.region === 'US' ? 'En salle aux États-Unis' : 'En salle en France', 'now', '#liste-en-salle')}
    ${railShell('Les plus populaires', 'popular', '#liste-populaires')}
    ${railShell('Les mieux notés de tous les temps', 'top', '#liste-mieux-notes')}
    ${railShell('Bientôt au cinéma', 'upcoming', '#liste-bientot')}`;
  if (wlFilms().length) $('[data-rail="wl"]', v).innerHTML = wlFilms().sort((a, b) => (b.watchlistAt || 0) - (a.watchlistAt || 0)).slice(0, 20).map((f) => cardHTML(f)).join('');
  fillRecs(v);
  fillClassics(v);
  getGenres().then((g) => {
    const el = $('#genreChips', v); if (!el) return;
    el.innerHTML = g.map((x) => `<a class="chip" href="#genre-${x.id}">${esc(x.name)}</a>`).join('');
  }).catch(() => {});
  const fill = async (name, path, params) => {
    const el = $(`[data-rail="${name}"]`, v);
    try {
      const r = await tmdb(path, params);
      if (!el.isConnected) return r;
      el.innerHTML = (r.results || []).filter((m) => m.poster_path).slice(0, 20).map((m) => cardHTML(m)).join('');
      return r;
    } catch (e) { if (el.isConnected) el.outerHTML = errorHTML(e); throw e; }
  };
  fill('trending', '/trending/movie/week').then((r) => {
    const m = (r.results || []).find((x) => x.backdrop_path);
    const slot = $('#heroSlot', v);
    if (!m || !slot) return;
    slot.innerHTML = `<a class="hero" href="#film-${m.id}">
      <img class="bd" src="${img(m.backdrop_path, 'w1280')}" alt="">
      <div class="hero-in"><span class="eyebrow">Le film de la semaine</span>
        <h2>${esc(m.title)}</h2>
        <div class="meta num">${esc((m.release_date || '').slice(0, 4))} · ★ ${m.vote_average?.toFixed(1).replace('.', ',')} sur TMDB</div>
        <p>${esc(m.overview)}</p>
        <span class="btn">Voir la fiche</span></div></a>`;
  }).catch((e) => { const s = $('#heroSlot', v); if (s) s.innerHTML = errorHTML(e); });
  fill('now', '/movie/now_playing', { region: S.prefs.region }).catch(() => {});
  fill('popular', '/movie/popular', { region: S.prefs.region }).catch(() => {});
  fill('top', '/movie/top_rated').catch(() => {});
  fill('upcoming', '/movie/upcoming', { region: S.prefs.region }).catch(() => {});
}
const railShell = (title, name, more) => `<section class="section"><div class="section-head"><h2 class="h2">${esc(title)}</h2>${more ? `<a class="more" href="${more}">Tout voir</a>` : ''}</div>
  <div class="rail" data-rail="${name}">${Array.from({ length: 8 }, () => '<div class="card"><div class="poster skel"></div></div>').join('')}</div></section>`;
function journalTeaser() {
  const s = seenFilms();
  if (!s.length) return '';
  return `<section class="section"><div class="section-head"><h2 class="h2">Derniers films vus</h2><a class="more" href="#journal">Mon journal</a></div>
    <div class="rail">${s.sort((a, b) => lastView(b).localeCompare(lastView(a))).slice(0, 20).map((f) => cardHTML(f)).join('')}</div></section>`;
}

/* ================= Recommandé pour toi ================= */
// 1) On dresse ton profil à partir du journal : genres que tu notes bien (ou mal), niveau de popularité
//    des films que tu regardes (gros succès ou films confidentiels), époque, langue.
// 2) On ramasse des candidats : films populaires et bien notés de tes genres, sorties du moment,
//    et recommandations TMDB de tes films préférés.
// 3) Chaque candidat reçoit une note de ressemblance avec ton profil ; les meilleurs sortent, en variant les genres.
const LANGS = { en: 'anglais', fr: 'français', ja: 'japonais', ko: 'coréen', es: 'espagnol', it: 'italien', de: 'allemand', hi: 'hindi', zh: 'chinois' };
function wQuantile(pairs, q) { // pairs : [valeur, poids]
  const a = pairs.filter((p) => p[1] > 0 && Number.isFinite(p[0])).sort((x, y) => x[0] - y[0]);
  const tot = a.reduce((s, p) => s + p[1], 0); if (!tot) return null;
  let acc = 0; for (const [v, w] of a) { acc += w; if (acc >= q * tot) return v; } return a[a.length - 1][0];
}
function tasteProfile() {
  const items = [];
  for (const f of seenFilms()) {
    const n = noteOf(f);
    let w = n ? n - 5.5 : 0.8; // 10 → +4,5 ; 7 → +1,5 ; 5 → −0,5 ; 3 → −2,5 ; vu sans note → +0,8
    if (f.fav) w += 2;
    items.push({ f, w });
  }
  for (const f of wlFilms()) items.push({ f, w: 1.2 });
  const pos = items.filter((x) => x.w > 0), neg = items.filter((x) => x.w < 0);
  const P = pos.reduce((s, x) => s + x.w, 0) || 1;
  const aff = new Map();
  pos.forEach(({ f, w }) => (f.genres || []).forEach((g) => aff.set(g, (aff.get(g) || 0) + w / P)));
  neg.forEach(({ f, w }) => (f.genres || []).forEach((g) => aff.set(g, (aff.get(g) || 0) + (0.6 * w) / P)));
  const lang = new Map();
  pos.forEach(({ f, w }) => f.lang && lang.set(f.lang, (lang.get(f.lang) || 0) + w / P));
  const popPairs = pos.filter((x) => x.f.votes > 0).map((x) => [Math.log10(x.f.votes + 1), x.w]);
  const yearPairs = pos.filter((x) => +x.f.year).map((x) => [+x.f.year, x.w]);
  return {
    count: items.length, pos, neg, aff, lang,
    popMed: wQuantile(popPairs, 0.5) ?? 3.6, popLo: wQuantile(popPairs, 0.15) ?? 3.0, popKnown: popPairs.length,
    yLo: wQuantile(yearPairs, 0.1) ?? 1995, yMed: wQuantile(yearPairs, 0.5) ?? 2010, yHi: wQuantile(yearPairs, 0.9) ?? 2025,
    topGenres: [...aff].filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]),
  };
}
function profileText(pr) {
  const g = pr.topGenres.slice(0, 4).map(([n, v]) => `${n} <small>${Math.round(v * 100)} %</small>`).join(', ');
  const pop = pr.popMed >= 3.9 ? 'surtout de gros succès' : pr.popMed >= 3.2 ? 'surtout des films connus' : 'plutôt des films confidentiels';
  const lg = [...pr.lang].sort((a, b) => b[1] - a[1])[0];
  return `<b>Tes genres :</b> ${g || '–'}<br><b>Ton style :</b> ${pop}, sortis surtout entre ${pr.yLo} et ${pr.yHi}${lg && lg[1] > 0.5 ? `, en majorité en ${LANGS[lg[0]] || lg[0]}` : ''}`;
}
let recCache = null;
async function getRecommendations() {
  if (films().some(needsMeta)) await backfillCollections();
  const pr = tasteProfile();
  const hidden = new Set(S.prefs.recHidden || []);
  const sig = [...pr.pos, ...pr.neg].map((x) => x.f.id + ':' + x.w).join(',') + '|' + hidden.size;
  if (recCache && recCache.sig === sig) return recCache;
  if (!pr.pos.length) return { sig, list: [], pr };
  const genres = await getGenres();
  const gid = new Map(genres.map((g) => [g.name, g.id])), gname = new Map(genres.map((g) => [g.id, g.name]));
  const top = pr.topGenres.filter(([n]) => gid.has(n)).slice(0, 4);
  const minVotes = Math.round(Math.min(5000, Math.max(300, Math.pow(10, pr.popLo) * 0.7)));
  const since = `${Math.max(1950, pr.yLo - 3)}-01-01`;
  const D = (params) => tmdb('/discover/movie', { include_adult: false, 'vote_count.gte': minVotes, 'primary_release_date.gte': since, ...params }, { ttl: 864e5 }).then((r) => r.results || []).catch(() => []);
  const jobs = [];
  top.forEach(([n]) => { jobs.push(D({ with_genres: gid.get(n), sort_by: 'popularity.desc' }), D({ with_genres: gid.get(n), sort_by: 'popularity.desc', page: 2 }), D({ with_genres: gid.get(n), sort_by: 'vote_average.desc', 'vote_count.gte': Math.max(minVotes, 2000) })); });
  if (top.length >= 2) jobs.push(D({ with_genres: `${gid.get(top[0][0])},${gid.get(top[1][0])}`, sort_by: 'popularity.desc' }));
  jobs.push(tmdb('/trending/movie/week').then((r) => r.results || []).catch(() => []));
  jobs.push(tmdb('/movie/now_playing', { region: S.prefs.region }).then((r) => r.results || []).catch(() => []));
  // Recommandations TMDB de tes 6 films préférés : un simple bonus, pas la base du choix.
  const fav = [...pr.pos].filter((x) => x.f.seen).sort((a, b) => b.w - a.w).slice(0, 6);
  const recLists = await Promise.all(fav.map((x) => tmdb(`/movie/${x.f.id}/recommendations`, {}, { ttl: 864e5 }).then((r) => [x.f, r.results || []]).catch(() => [x.f, []])));
  const pools = await Promise.all(jobs);
  const known = new Set(Object.keys(S.data.films).map(Number));
  const cand = new Map();
  const add = (m) => { if (!known.has(m.id) && !hidden.has(m.id) && m.poster_path && !m.adult && !cand.has(m.id)) cand.set(m.id, { m, recBy: [] }); };
  pools.flat().forEach(add);
  recLists.forEach(([f, list]) => list.forEach((m) => { add(m); cand.get(m.id)?.recBy.push(f); }));
  const scored = [];
  for (const c of cand.values()) {
    const m = c.m, votes = m.vote_count || 0;
    if (votes < 80) continue;
    const gs = (m.genre_ids || []).map((id) => gname.get(id)).filter(Boolean);
    let genre = 0; gs.forEach((g) => { const a = pr.aff.get(g) || 0; genre += a > 0.03 ? a : a - 0.12; });
    genre = (genre / Math.sqrt(gs.length || 1)) * 6;
    const lv = Math.log10(votes + 1);
    let pop = -Math.abs(lv - pr.popMed) * 1.3; if (lv < pr.popLo - 0.3) pop -= 1.5;
    const y = +(m.release_date || '').slice(0, 4) || pr.yMed;
    const era = y < pr.yLo - 4 ? -(pr.yLo - 4 - y) / 6 : 0;
    const lang = ((pr.lang.get(m.original_language) || 0) - 0.3) * 2;
    const quality = ((m.vote_average || 0) - 6.8) * 0.9;
    const rec = Math.min(3, c.recBy.length) * 0.7;
    const score = genre + pop + era + lang + quality + rec;
    const liked = gs.filter((g) => (pr.aff.get(g) || 0) > 0.08).sort((a, b) => pr.aff.get(b) - pr.aff.get(a));
    scored.push({ m, score, main: liked[0] || gs[0] || '', src: c.recBy[0]?.id || 0, why: c.recBy.length ? `Proche de ${c.recBy[0].title}` : liked.length ? `Tu aimes : ${liked.slice(0, 2).join(', ')}` : 'Très bien noté' });
  }
  scored.sort((a, b) => b.score - a.score);
  // Variété : chaque nouveau film du même genre principal compte un peu moins.
  const list = [], per = new Map();
  while (scored.length && list.length < 60) {
    let bi = 0, bv = -Infinity;
    for (let i = 0; i < Math.min(scored.length, 150); i++) { const r = scored[i]; const v = r.score - 0.45 * (per.get(r.main) || 0) - (r.src ? 0.9 * (per.get('s' + r.src) || 0) : 0); if (v > bv) { bv = v; bi = i; } }
    const r = scored.splice(bi, 1)[0]; per.set(r.main, (per.get(r.main) || 0) + 1); if (r.src) per.set('s' + r.src, (per.get('s' + r.src) || 0) + 1); list.push(r);
  }
  recCache = { sig, list, pr };
  return recCache;
}
// Petit bouton « pas pour moi » sur chaque proposition : le film disparaît des recommandations.
const recCardHTML = (r) => cardHTML(r.m)
  .replace(/<div class="card-meta num">[\s\S]*?<\/div>/, `<div class="card-meta num">${esc((r.m.release_date || '').slice(0, 4))}${r.m.vote_average ? ` · ★ ${r.m.vote_average.toFixed(1).replace('.', ',')}` : ''}</div><div class="card-why">${esc(r.why)}</div>`)
  .replace('<div class="badges">', `<button class="rec-x" type="button" data-hiderec="${r.m.id}" aria-label="Pas pour moi" title="Pas pour moi">×</button><div class="badges">`);
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-hiderec]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  S.prefs.recHidden = [...new Set([...(S.prefs.recHidden || []), +b.dataset.hiderec])].slice(-500); savePrefs();
  b.closest('.card')?.remove();
  toast('Retiré des recommandations');
}, true);
async function fillRecs(v) {
  const el = $('[data-rail="recs"]', v); if (!el) return;
  try {
    const { list } = await getRecommendations();
    if (!el.isConnected) return;
    if (!list.length) { el.closest('.section').remove(); return; }
    el.innerHTML = list.slice(0, 20).map(recCardHTML).join('');
  } catch { el.closest('.section')?.remove(); }
}
async function viewForYou(v) {
  if (!S.key) { v.innerHTML = setupHTML(); return; }
  v.innerHTML = `<div class="view-head"><div><a class="more" href="#decouvrir" style="text-decoration:none;color:var(--muted);font-weight:600;font-size:13px">← Découvrir</a><h1 class="h1" style="margin-top:6px">Recommandé pour toi</h1>
    <p class="sub" id="recProfile">Analyse de ton journal…</p></div></div>${skeletonCards(12)}`;
  try {
    const { list, pr } = await getRecommendations();
    if (S.view !== 'pourtoi') return;
    $('#recProfile', v).innerHTML = pr.pos.length ? `${profileText(pr)}<br><span class="muted">Touche × sur un film qui ne te dit rien : il disparaît. Plus tu notes de films, plus c'est précis.</span>` : '';
    v.querySelector('.grid').outerHTML = list.length ? `<div class="grid">${list.map(recCardHTML).join('')}</div>` : `<div class="empty"><p>Note quelques films dans ton journal ou ajoute des films à voir : les recommandations apparaîtront ici.</p></div>`;
  } catch (e) { const g = v.querySelector('.grid'); if (g) g.outerHTML = errorHTML(e); }
}

/* ================= Les grands classiques ================= */
// Les films qui ont marqué l'histoire : énormément vus (nombre de votes TMDB) ET très bien notés,
// avec une part réservée aux vieux chefs-d'œuvre pour couvrir toutes les époques.
async function getClassics() {
  const D = (p) => tmdb('/discover/movie', { include_adult: false, sort_by: 'vote_count.desc', ...p }, { ttl: 7 * 864e5 }).then((r) => r.results || []).catch(() => []);
  const pools = await Promise.all([
    D({ 'vote_average.gte': 7.6, 'vote_count.gte': 8000, 'primary_release_date.lte': '2016-12-31' }),
    D({ 'vote_average.gte': 7.6, 'vote_count.gte': 8000, 'primary_release_date.lte': '2016-12-31', page: 2 }),
    D({ 'vote_average.gte': 7.6, 'vote_count.gte': 8000, 'primary_release_date.lte': '2016-12-31', page: 3 }),
    D({ 'vote_average.gte': 7.8, 'vote_count.gte': 2500, 'primary_release_date.lte': '1989-12-31' }),
    D({ 'vote_average.gte': 7.8, 'vote_count.gte': 2500, 'primary_release_date.lte': '1989-12-31', page: 2 }),
  ]);
  const seenIds = new Set(), list = [];
  for (const m of pools.flat()) if (m.poster_path && !seenIds.has(m.id)) { seenIds.add(m.id); list.push(m); }
  // Notoriété (votes) et qualité (note) comptent autant l'une que l'autre.
  const score = (m) => Math.log10(m.vote_count + 1) * 1.6 + m.vote_average;
  return list.sort((a, b) => score(b) - score(a)).slice(0, 80);
}
const classicCard = (m) => cardHTML(m).replace(/<div class="card-meta num">[\s\S]*?<\/div>/, `<div class="card-meta num">${esc((m.release_date || '').slice(0, 4))} · ★ ${(m.vote_average || 0).toFixed(1).replace('.', ',')}</div>`);
async function fillClassics(v) {
  const el = $('[data-rail="classics"]', v); if (!el) return;
  const list = await getClassics();
  if (!el.isConnected) return;
  if (!list.length) { el.closest('.section').remove(); return; }
  // Dans la ligne : d'abord ceux que tu n'as pas encore vus.
  const seen = (m) => !!S.data.films[m.id]?.seen;
  const n = list.filter(seen).length;
  const head = el.closest('.section').querySelector('.h2');
  if (head && n) head.insertAdjacentHTML('beforeend', ` <small class="num classics-count">${n}/${list.length} vus</small>`);
  el.innerHTML = [...list.filter((m) => !seen(m)), ...list.filter(seen)].slice(0, 20).map(classicCard).join('');
}
async function viewClassics(v) {
  if (!S.key) { v.innerHTML = setupHTML(); return; }
  v.innerHTML = `<div class="view-head"><div><a class="more" href="#decouvrir" style="text-decoration:none;color:var(--muted);font-weight:600;font-size:13px">← Découvrir</a><h1 class="h1" style="margin-top:6px">Les grands classiques</h1>
    <p class="sub" id="clSub">Les films qui ont marqué l'histoire du cinéma : vus par des millions de gens et parmi les mieux notés.</p></div>
    <div class="seg" role="group" aria-label="Afficher"><button type="button" data-cl="all" aria-pressed="true">Tous</button><button type="button" data-cl="todo" aria-pressed="false">Pas encore vus</button></div></div>${skeletonCards(12)}`;
  const list = await getClassics();
  if (S.view !== 'classiques') return;
  const n = list.filter((m) => S.data.films[m.id]?.seen).length;
  $('#clSub', v).insertAdjacentHTML('beforeend', ` <b class="num" style="color:var(--accent)">Tu en as vu ${n} sur ${list.length}.</b>`);
  const draw = (mode) => {
    const l = mode === 'todo' ? list.filter((m) => !S.data.films[m.id]?.seen) : list;
    const g = v.querySelector('.grid, .empty');
    g.outerHTML = l.length ? `<div class="grid">${l.map((m, i) => classicCard(m).replace('<div class="card-title">', `<div class="card-title"><span class="num" style="color:var(--muted)">${list.indexOf(m) + 1}.</span> `)).join('')}</div>` : '<div class="empty"><p>Tu les as tous vus. Respect.</p></div>';
  };
  $$('[data-cl]', v).forEach((b) => (b.onclick = () => { $$('[data-cl]', v).forEach((x) => x.setAttribute('aria-pressed', x === b)); draw(b.dataset.cl); }));
  draw('all');
}

/* Listes complètes (tendances, populaires…) */
const LISTS = {
  'tendances': ['Tendances de la semaine', '/trending/movie/week', {}],
  'en-salle': ['En salle', '/movie/now_playing', () => ({ region: S.prefs.region })],
  'populaires': ['Les plus populaires', '/movie/popular', () => ({ region: S.prefs.region })],
  'mieux-notes': ['Les mieux notés', '/movie/top_rated', {}],
  'bientot': ['Bientôt au cinéma', '/movie/upcoming', () => ({ region: S.prefs.region })],
};
function viewList(v, id) {
  const L = LISTS[id] || LISTS['tendances'];
  const params = typeof L[2] === 'function' ? L[2]() : L[2];
  pagedGrid(v, `<div class="view-head"><div><a class="more" href="#decouvrir" style="text-decoration:none;color:var(--muted);font-weight:600;font-size:13px">← Découvrir</a><h1 class="h1" style="margin-top:6px">${esc(L[0])}</h1></div></div>`, (page) => tmdb(L[1], { ...params, page }));
}
async function viewGenre(v, id) {
  let name = 'Genre';
  try { name = (await getGenres()).find((g) => g.id === id)?.name || name; } catch {}
  pagedGrid(v, `<div class="view-head"><div><a href="#decouvrir" style="text-decoration:none;color:var(--muted);font-weight:600;font-size:13px">← Découvrir</a><h1 class="h1" style="margin-top:6px">${esc(name)}</h1><p class="sub">Les films les plus populaires du genre.</p></div></div>`,
    (page) => tmdb('/discover/movie', { with_genres: id, sort_by: 'popularity.desc', 'vote_count.gte': 150, include_adult: false, page }));
}
async function viewKeyword(v, id) {
  let name = 'Thème';
  try { name = (await tmdb(`/keyword/${id}`, {}, { ttl: 864e5 })).name || name; } catch {}
  pagedGrid(v, `<div class="view-head"><div><a href="javascript:history.back()" style="text-decoration:none;color:var(--muted);font-weight:600;font-size:13px">← Retour</a><span class="eyebrow" style="display:block;margin-top:8px">Mot-clé</span><h1 class="h1" style="margin-top:6px">${esc(name)}</h1><p class="sub">Les films qui partagent ce thème, du plus populaire au moins connu.</p></div></div>`,
    (page) => tmdb('/discover/movie', { with_keywords: id, sort_by: 'popularity.desc', include_adult: false, page }));
}
function pagedGrid(v, head, fetchPage) {
  v.innerHTML = head + `<div class="grid" id="pg"></div><div class="load-more"><button class="btn" id="pgMore" hidden>Afficher plus</button></div>`;
  const grid = $('#pg', v), more = $('#pgMore', v);
  let page = 0, total = 1;
  const load = async () => {
    more.disabled = true;
    try {
      const r = await fetchPage(++page);
      total = r.total_pages || 1;
      grid.insertAdjacentHTML('beforeend', (r.results || []).map((m) => cardHTML(m)).join(''));
      if (!grid.children.length) grid.outerHTML = `<div class="empty"><p>Aucun film ici pour l'instant.</p></div>`;
      more.hidden = page >= Math.min(total, 500);
    } catch (e) { grid.insertAdjacentHTML('afterend', errorHTML(e)); more.hidden = true; }
    more.disabled = false;
  };
  more.onclick = load;
  load();
}

/* ================= Recherche ================= */
const qInput = $('#q');
const runSearch = debounce(() => {
  const val = qInput.value.trim();
  S.q = val;
  $('#qClear').hidden = !val;
  if (val && S.view !== 'recherche') { if (location.hash !== '#recherche') location.hash = 'recherche'; else renderView({ view: 'recherche' }); }
  else if (val) renderView({ view: 'recherche' });
  else if (S.view === 'recherche') go('decouvrir');
}, 320);
qInput.addEventListener('input', runSearch);
$('#searchForm').addEventListener('submit', (e) => { e.preventDefault(); qInput.blur(); runSearch(); });
$('#qClear').addEventListener('click', () => { qInput.value = ''; S.q = ''; $('#qClear').hidden = true; qInput.focus(); if (S.view === 'recherche') go('decouvrir'); });

function viewSearch(v) {
  const q = S.q;
  if (!q) { renderView({ view: 'decouvrir' }); return; }
  if (!S.key) { v.innerHTML = setupHTML(); return; }
  // Accepte « titre 1999 » pour filtrer par année.
  const m = q.match(/^(.*?)[\s,(]+((?:19|20)\d{2})\)?$/);
  const query = m ? m[1] : q, year = m ? m[2] : '';
  const mineHits = films().filter((f) => (f.title + ' ' + (f.originalTitle || '')).toLowerCase().includes(q.toLowerCase())).slice(0, 12);
  const head = `<div class="view-head"><div><span class="eyebrow">Recherche</span><h1 class="h1" style="margin-top:6px">« ${esc(q)} »</h1></div></div>
    ${mineHits.length ? `<section style="margin-bottom:30px"><div class="section-head"><h2 class="h2">Dans ton journal</h2></div><div class="rail">${mineHits.map((f) => cardHTML(f)).join('')}</div></section>` : ''}
    <div class="section-head"><h2 class="h2">Catalogue</h2></div>`;
  pagedGrid(v, head, (page) => tmdb('/search/movie', { query, year, include_adult: false, page }, { ttl: 5 * 60e3 }));
}

/* ================= Fiche film ================= */
let sheetToken = 0;
async function openSheet(id) {
  const sheet = $('#sheet'), body = $('#sheetBody'), panel = $('.sheet-panel');
  const token = ++sheetToken;
  const mine = S.data.films[id];
  sheet.hidden = false;
  document.documentElement.style.overflow = 'hidden';
  panel.scrollTop = 0;
  body.innerHTML = `<div class="f-backdrop skel" style="border-radius:0"></div>
    <div class="f-head"><div class="f-poster">${mine?.poster ? `<img src="${img(mine.poster, 'w342')}" alt="">` : ''}</div>
    <div class="f-titles"><h2 id="sheetTitle">${esc(mine?.title || 'Chargement…')}</h2><div class="skel" style="height:14px;width:60%"></div></div></div>
    <div class="f-body" style="margin-top:24px"><div class="skel" style="height:120px"></div></div>`;
  panel.focus({ preventScroll: true });
  if (!S.key && mine) { renderSheet(null, mine); return; }
  try {
    const d = await getMovie(id);
    if (token !== sheetToken) return;
    // Rafraîchit la copie locale si le film est dans le journal (titre, affiche à jour).
    if (S.data.films[id]) { Object.assign(S.data.films[id], snapshot(d)); save(); }
    renderSheet(d, S.data.films[id]);
  } catch (e) {
    if (token !== sheetToken) return;
    if (mine) { renderSheet(null, mine); toast(e.code === 'offline' ? 'Hors ligne : fiche réduite' : e.message, 'err'); }
    else body.innerHTML = `<div style="padding:72px 32px 40px">${errorHTML(e)}</div>`;
  }
}
function closeSheetUI() {
  const sheet = $('#sheet');
  if (sheet.hidden) return;
  sheetToken++;
  sheet.hidden = true;
  $('#sheetBody').innerHTML = '';
  document.documentElement.style.overflow = '';
  // Met à jour les badges de la vue en dessous.
  if (['journal', 'avoir', 'stats'].includes(S.view)) renderView({ view: S.view });
  else $$('#view .card').forEach((c) => {
    const id = +c.getAttribute('href').slice(6);
    const mine = S.data.films[id];
    const badges = c.querySelector('.badges');
    if (badges) {
      badges.innerHTML = (mine?.seen ? `<span class="badge seen">${ICON.check}</span>` : mine?.watchlist ? `<span class="badge wl">${ICON.bookmark}</span>` : '<span></span>') + (mine?.seen && views(mine) > 1 ? `<span class="badge num">×${views(mine)}</span>` : '');
    }
  });
}
function closeSheet() {
  if (S.openedSheet && history.length > 1) { S.openedSheet = false; history.back(); }
  else { location.hash = lastViewKey && TABS.includes(lastViewKey) ? lastViewKey : (S.q ? 'recherche' : 'decouvrir'); }
}
$('#sheet').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="#film-"]');
  if (a && $('#sheet').hidden) S.openedSheet = true;
});

function renderSheet(d, mine) {
  const body = $('#sheetBody');
  const f = d ? snapshot(d) : mine;
  const id = f.id;
  const trailer = d ? pickTrailer(d.videos) : null;
  const cert = d ? certification(d) : '';
  const dirs = f.directors || [];
  const recos = (d?.recommendations?.results || []).filter((m) => m.poster_path).slice(0, 20);
  const similar = (d?.similar?.results || []).filter((m) => m.poster_path && !recos.some((r) => r.id === m.id)).slice(0, 20);
  const castFull = d?.credits?.cast?.slice(0, 18) || [];
  const videos = sortVideos(d?.videos);
  const kws = d?.keywords?.keywords || [];
  body.innerHTML = `
    <div class="f-backdrop">${f.backdrop ? `<img src="${img(f.backdrop, 'w1280')}" alt="">` : ''}</div>
    <div class="f-head">
      <div class="f-poster">${f.poster ? `<img src="${img(f.poster, 'w500')}" alt="Affiche de ${esc(f.title)}">` : ''}</div>
      <div class="f-titles">
        <h2 id="sheetTitle">${esc(f.title)}</h2>
        ${f.originalTitle && f.originalTitle !== f.title ? `<div class="f-orig">${esc(f.originalTitle)}</div>` : ''}
        <div class="f-meta num">
          ${f.year ? `<span>${esc(f.year)}</span>` : ''}
          ${f.runtime ? `<span>${fmtRuntime(f.runtime)}</span>` : ''}
          ${cert ? `<span class="cert">${esc(cert)}</span>` : ''}
          ${f.genres?.length ? `<span>${f.genres.map(esc).join(', ')}</span>` : ''}
        </div>
        ${dirs.length ? `<div class="f-by">Réalisé par ${dirs.map((p) => `<a href="#personne-${p.id}">${esc(p.name)}</a>`).join(', ')}</div>` : ''}
        ${d?.vote_count ? `<div class="f-score"><b class="num">${d.vote_average.toFixed(1).replace('.', ',')}</b> / 10 sur TMDB · ${nf.format(d.vote_count)} votes</div>` : ''}
      </div>
    </div>
    <div class="f-actions" id="fActions"></div>
    <div class="f-body">
      <div id="mineSlot"></div>
      <section>
        ${d?.tagline ? `<p class="f-tagline">${esc(d.tagline)}</p>` : ''}
        <h3 class="h2" style="margin-bottom:10px">Synopsis</h3>
        <p class="f-overview">${d ? (esc(d.overview) || '<span style="color:var(--muted)">Pas encore de résumé sur TMDB.</span>') : '<span style="color:var(--muted)">Résumé indisponible hors connexion.</span>'}</p>
        ${d?._overviewEn ? '<p class="credit">Résumé en anglais : pas encore de version française sur TMDB.</p>' : ''}
        ${kws.length ? `<div class="kws">${kws.slice(0, 14).map((k) => `<a class="kw" href="#motcle-${k.id}">${esc(k.name)}</a>`).join('')}</div>` : ''}
      </section>
      ${d ? providersHTML(d['watch/providers']?.results || {}) : ''}
      ${trailer ? `<section id="trailer"><div class="section-head"><h3 class="h2">Bande-annonce et vidéos</h3><span class="credit num" style="margin:0">${videos.length} vidéo${videos.length > 1 ? 's' : ''}</span></div>
        <div class="trailer" id="player"><button type="button" data-yt="${esc(trailer.key)}" aria-label="Lire la vidéo">
          <img src="https://i.ytimg.com/vi/${esc(trailer.key)}/hqdefault.jpg" alt="" loading="lazy"><span class="play">${ICON.play}</span></button></div>
        <div class="trailer-meta"><span id="playerName">${esc(videoLabel(trailer))}</span>
          <a id="playerLink" href="https://www.youtube.com/watch?v=${esc(trailer.key)}" target="_blank" rel="noopener">Ouvrir sur YouTube</a></div>
        ${videos.length > 1 ? `<div class="vids">${videos.map((v) => `<button type="button" class="vid ${v.key === trailer.key ? 'on' : ''}" data-vid="${esc(v.key)}" data-name="${esc(videoLabel(v))}">
          <span class="vthumb"><img src="https://i.ytimg.com/vi/${esc(v.key)}/mqdefault.jpg" alt="" loading="lazy"></span>
          <b>${esc(v.name)}</b><span>${esc(videoLabel(v, true))}</span></button>`).join('')}</div>` : ''}
      </section>` : ''}
      ${castFull.length ? `<section><div class="section-head"><h3 class="h2">Casting</h3>${d ? `<button class="more" type="button" data-act="fullcredits">Casting et équipe complets (${(d.credits.cast?.length || 0) + (d.credits.crew?.length || 0)})</button>` : ''}</div>
        <div class="cast">${castFull.map((c) => personHTML(c, c.character)).join('')}</div>
        <div id="fullCredits"></div></section>` : ''}
      ${d?.belongs_to_collection ? `<section id="saga" data-cid="${d.belongs_to_collection.id}"><div class="section-head"><h3 class="h2">${esc(d.belongs_to_collection.name)}</h3><span class="credit num" id="sagaCount" style="margin:0"></span></div>
        <div id="sagaBtns"></div>
        <div class="rail" id="sagaRail">${Array.from({ length: 4 }, () => '<div class="card"><div class="poster skel"></div></div>').join('')}</div></section>` : ''}
      ${d ? galleryHTML(d) : ''}
      ${d ? numbersHTML(d) : ''}
      ${d ? releasesHTML(d) : ''}
      ${d ? factsHTML(d) : ''}
      ${recos.length ? `<section><h3 class="h2" style="margin-bottom:12px">Recommandés</h3><div class="rail">${recos.map((m) => cardHTML(m)).join('')}</div></section>` : ''}
      ${similar.length ? `<section><h3 class="h2" style="margin-bottom:12px">Films similaires</h3><div class="rail">${similar.map((m) => cardHTML(m)).join('')}</div></section>` : ''}
      ${d ? `<p class="credit">Données et images : TMDB. Offres de diffusion : JustWatch. <a href="https://www.themoviedb.org/movie/${id}" target="_blank" rel="noopener">Corriger ou compléter cette fiche sur TMDB</a></p>` : ''}
    </div>`;
  body._snap = f;
  body._detail = d;
  renderActions(f);
  renderMine(id);
  if (d?.belongs_to_collection) loadSaga(d.belongs_to_collection.id, id);
}

/* --- Sections de la fiche --- */
const VTYPES = { Trailer: 'Bande-annonce', Teaser: 'Teaser', Clip: 'Extrait', 'Behind the Scenes': 'Coulisses', Featurette: 'Making-of', Bloopers: 'Bêtisier', 'Opening Credits': 'Générique' };
function sortVideos(videos) {
  const order = ['Trailer', 'Teaser', 'Clip', 'Featurette', 'Behind the Scenes', 'Bloopers', 'Opening Credits'];
  return (videos?.results || []).filter((v) => v.site === 'YouTube')
    .sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || (a.iso_639_1 === 'fr' ? -1 : 0) - (b.iso_639_1 === 'fr' ? -1 : 0) || (b.official ? 1 : 0) - (a.official ? 1 : 0));
}
const videoLabel = (v, short) => [VTYPES[v.type] || v.type, v.iso_639_1 ? (v.iso_639_1 === 'fr' ? 'VF' : v.iso_639_1 === 'en' ? 'VO anglaise' : v.iso_639_1.toUpperCase()) : '', short ? '' : v.name].filter(Boolean).join(' · ');
const personHTML = (c, role) => `<a class="person" href="#personne-${c.id}"><div class="ph">${c.profile_path ? `<img src="${img(c.profile_path, 'w185')}" alt="" loading="lazy">` : esc((c.name || '?')[0])}</div>
  <b>${esc(c.name)}</b><span>${esc(role || '')}</span></a>`;

function providersHTML(all) {
  const regions = [['FR', 'France'], ['US', 'États-Unis']];
  const cur = S.prefs.region === 'US' ? 'US' : 'FR';
  const row = (label, list) => (list?.length ? `<div class="prov-row"><span>${label}</span><div class="prov-logos">${list.map((x) => `<span class="prov"><img src="${img(x.logo_path, 'w92')}" alt="" loading="lazy"><small>${esc(x.provider_name)}</small></span>`).join('')}</div></div>` : '');
  const panel = ([code, name]) => {
    const p = all[code];
    const inner = p && (p.flatrate || p.free || p.ads || p.rent || p.buy)
      ? `${row('Abonnement', p.flatrate)}${row('Gratuit', [...(p.free || []), ...(p.ads || [])])}${row('Location', p.rent)}${row('Achat', p.buy)}
         <p class="credit"><a href="${esc(p.link || '#')}" target="_blank" rel="noopener">Voir les prix et les liens</a></p>`
      : `<p class="credit" style="margin:0">Aucune offre connue en ${code === 'US' ? 'ligne aux États-Unis' : 'ligne en France'} pour l'instant.</p>`;
    return `<div class="providers" data-preg="${code}" ${code === cur ? '' : 'hidden'}>${inner}</div>`;
  };
  return `<section id="watch"><div class="section-head"><h3 class="h2">Où le regarder</h3>
    <div class="seg" role="group" aria-label="Pays">${regions.map(([c, n]) => `<button type="button" data-pregbtn="${c}" aria-pressed="${c === cur}">${n}</button>`).join('')}</div></div>
    ${regions.map(panel).join('')}<p class="credit">Offres fournies par JustWatch via TMDB, mises à jour chaque jour.</p></section>`;
}

function galleryHTML(d) {
  const bd = d.images?.backdrops || [], po = d.images?.posters || [];
  if (bd.length + po.length < 2) return '';
  const pics = [...bd.slice(0, 24).map((x) => ({ ...x, k: 'bd' })), ...po.slice(0, 16).map((x) => ({ ...x, k: 'po' }))];
  galleryList = pics.map((x) => x.file_path);
  return `<section><div class="section-head"><h3 class="h2">Images</h3><span class="credit num" style="margin:0">${bd.length} image${bd.length > 1 ? 's' : ''} du film · ${po.length} affiche${po.length > 1 ? 's' : ''}</span></div>
    <div class="gallery">${pics.map((x, i) => `<button type="button" class="shot ${x.k}" data-shot="${i}" aria-label="Agrandir l'image ${i + 1}"><img src="${img(x.file_path, x.k === 'bd' ? 'w500' : 'w185')}" alt="" loading="lazy"></button>`).join('')}</div></section>`;
}
let galleryList = [];

function numbersHTML(d) {
  const ratio = d.budget && d.revenue ? d.revenue / d.budget : 0;
  const reviews = d.reviews?.results || [];
  const kpi = (v, l) => `<div class="fig"><b class="num">${v}</b><span>${l}</span></div>`;
  return `<section><h3 class="h2" style="margin-bottom:12px">Notes et chiffres</h3>
    <div class="figs">
      ${d.vote_count ? kpi(d.vote_average.toFixed(1).replace('.', ',') + '<small> /10</small>', `note TMDB · ${nf.format(d.vote_count)} votes`) : ''}
      ${d.budget ? kpi(money(d.budget), 'budget') : ''}
      ${d.revenue ? kpi(money(d.revenue), 'recettes mondiales') : ''}
      ${ratio ? kpi('×' + (Math.round(ratio * 10) / 10).toString().replace('.', ','), ratio >= 1 ? 'recettes / budget' : 'recettes / budget (déficit)') : ''}
      ${d.popularity ? kpi(nf.format(Math.round(d.popularity)), 'popularité TMDB du moment') : ''}
    </div>
    ${reviews.length ? `<div class="reviews">${reviews.slice(0, 3).map((r) => `<article class="review">
      <header><b>${esc(r.author)}</b>${r.author_details?.rating ? `<span class="num">${esc(String(r.author_details.rating).replace('.', ','))}/10</span>` : ''}<time>${r.created_at ? fmtDate(r.created_at.slice(0, 10), { month: 'short', year: 'numeric' }) : ''}</time></header>
      <p>${esc(r.content.replace(/[*_#>]+/g, '').slice(0, 420))}${r.content.length > 420 ? '…' : ''}</p>
      <a href="${esc(r.url)}" target="_blank" rel="noopener">Lire la critique en entier</a></article>`).join('')}</div>
      <p class="credit">${nf.format(d.reviews.total_results || reviews.length)} critique${(d.reviews.total_results || 0) > 1 ? 's' : ''} d'utilisateurs TMDB${reviews.some((r) => /[a-z]/i.test(r.content) && !/[éèàç]/.test(r.content)) ? ', souvent en anglais' : ''}.</p>` : ''}
  </section>`;
}
const money = (n) => (n >= 1e9 ? (Math.round(n / 1e8) / 10).toString().replace('.', ',') + ' Md$' : nf.format(Math.round(n / 1e6)) + ' M$');

const RTYPES = { 1: 'Avant-première', 2: 'Sortie limitée', 3: 'Cinéma', 4: 'Numérique', 5: 'DVD / Blu-ray', 6: 'Télévision' };
function releasesHTML(d) {
  const list = d.release_dates?.results || [];
  if (!list.length) return '';
  const rows = [];
  for (const c of list) {
    for (const r of c.release_dates || []) rows.push({ c: c.iso_3166_1, date: (r.release_date || '').slice(0, 10), type: r.type, cert: r.certification, note: r.note });
  }
  const prio = (c) => (c === 'FR' ? 0 : c === 'US' ? 1 : 2);
  rows.sort((a, b) => prio(a.c) - prio(b.c) || countryName(a.c).localeCompare(countryName(b.c), 'fr') || a.date.localeCompare(b.date));
  const tr = (r) => `<tr><td>${esc(countryName(r.c))}</td><td class="num">${r.date ? fmtDate(r.date, { day: 'numeric', month: 'short', year: 'numeric' }) : ''}</td><td>${esc(RTYPES[r.type] || '')}${r.note ? ` <small>${esc(r.note)}</small>` : ''}</td><td>${esc(r.cert === 'U' || r.cert === 'TP' ? 'Tous publics' : r.cert || '')}</td></tr>`;
  const main = rows.filter((r) => prio(r.c) < 2), rest = rows.filter((r) => prio(r.c) === 2);
  return `<section><div class="section-head"><h3 class="h2">Sorties</h3><span class="credit num" style="margin:0">${list.length} pays</span></div>
    <div class="table-wrap"><table class="rel"><thead><tr><th>Pays</th><th>Date</th><th>Type</th><th>Âge</th></tr></thead>
    <tbody>${main.map(tr).join('')}</tbody>
    ${rest.length ? `<tbody data-more hidden>${rest.map(tr).join('')}</tbody>` : ''}</table></div>
    ${rest.length ? `<button class="btn sm ghost" type="button" data-act="morerel" style="margin-top:10px">Voir les ${list.length - new Set(main.map((r) => r.c)).size} autres pays</button>` : ''}</section>`;
}

function factsHTML(d) {
  const ext = d.external_ids || {};
  const links = [
    d.homepage && `<a href="${esc(d.homepage)}" target="_blank" rel="noopener">Site officiel</a>`,
    d.imdb_id && `<a href="https://www.imdb.com/title/${esc(d.imdb_id)}/" target="_blank" rel="noopener">IMDb</a>`,
    `<a href="https://www.themoviedb.org/movie/${d.id}" target="_blank" rel="noopener">TMDB</a>`,
    ext.wikidata_id && `<a href="https://www.wikidata.org/wiki/${esc(ext.wikidata_id)}" target="_blank" rel="noopener">Wikidata</a>`,
    `<a href="https://letterboxd.com/tmdb/${d.id}/" target="_blank" rel="noopener">Letterboxd</a>`,
    ext.instagram_id && `<a href="https://www.instagram.com/${esc(ext.instagram_id)}/" target="_blank" rel="noopener">Instagram</a>`,
  ].filter(Boolean).filter((l) => /href="https:\/\//.test(l));
  const STATUS = { Released: 'Sorti', 'Post Production': 'En post-production', 'In Production': 'En tournage', Planned: 'Annoncé', Rumored: 'Rumeur', Canceled: 'Annulé' };
  const altFR = (d.alternative_titles?.titles || []).filter((t) => t.iso_3166_1 === 'FR' && t.title !== d.title).map((t) => t.title);
  const item = (k, v) => (v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : '');
  return `<section><h3 class="h2" style="margin-bottom:12px">Fiche technique</h3><dl class="f-facts">
    ${item('Titre original', esc(d.original_title))}
    ${item('Autres titres en France', altFR.slice(0, 3).map(esc).join(', '))}
    ${item('Statut', esc(STATUS[d.status] || d.status))}
    ${item('Sortie', d.release_date ? fmtDate(d.release_date) : '')}
    ${item('Durée', d.runtime ? `${fmtRuntime(d.runtime)} <small class="num">(${d.runtime} min)</small>` : '')}
    ${item("Langue d'origine", esc(langName(d.original_language)))}
    ${item('Langues parlées', (d.spoken_languages || []).map((l) => esc(langName(l.iso_639_1))).join(', '))}
    ${item('Pays', (d.production_countries || []).map((c) => esc(countryName(c.iso_3166_1))).join(', '))}
    ${item('Production', (d.production_companies || []).slice(0, 6).map((c) => esc(c.name)).join(', '))}
    ${item('Liens', links.join(' · '))}
  </dl></section>`;
}

const DEPTS = { Directing: 'Réalisation', Writing: 'Scénario', Production: 'Production', Camera: 'Image', Editing: 'Montage', Sound: 'Son et musique', Art: 'Décors', 'Costume & Make-Up': 'Costumes et maquillage', 'Visual Effects': 'Effets visuels', Lighting: 'Lumière', Crew: 'Équipe technique' };
const JOBS = { Director: 'Réalisation', Screenplay: 'Scénario', Writer: 'Scénario', Story: 'Histoire', Novel: 'Roman original', Characters: 'Personnages', Producer: 'Production', 'Executive Producer': 'Production exécutive', 'Co-Producer': 'Coproduction', 'Director of Photography': 'Directeur de la photo', Editor: 'Montage', 'Original Music Composer': 'Musique originale', Music: 'Musique', Casting: 'Casting', 'Production Design': 'Chef décorateur', 'Art Direction': 'Direction artistique', 'Costume Design': 'Costumes', 'Makeup Artist': 'Maquillage', 'Visual Effects Supervisor': 'Supervision des effets visuels', 'Sound Designer': 'Création sonore', 'Stunt Coordinator': 'Cascades' };
function fullCreditsHTML(d) {
  const cast = d.credits?.cast || [], crew = d.credits?.crew || [];
  const groups = new Map();
  for (const c of crew) {
    const k = c.department || 'Crew';
    if (!groups.has(k)) groups.set(k, new Map());
    const g = groups.get(k);
    const prev = g.get(c.id);
    const job = JOBS[c.job] || c.job;
    if (prev) { if (!prev.jobs.includes(job)) prev.jobs.push(job); } else g.set(c.id, { ...c, jobs: [job] });
  }
  const order = Object.keys(DEPTS);
  const sortedGroups = [...groups].sort((a, b) => (order.indexOf(a[0]) + 1 || 99) - (order.indexOf(b[0]) + 1 || 99));
  return `<div class="credits">
    <h4>Distribution <span class="num">${cast.length}</span></h4>
    <div class="clist">${cast.map((c) => `<a href="#personne-${c.id}"><b>${esc(c.name)}</b><span>${esc(c.character || '')}</span></a>`).join('')}</div>
    ${sortedGroups.map(([dep, g]) => `<h4>${esc(DEPTS[dep] || dep)} <span class="num">${g.size}</span></h4>
      <div class="clist">${[...g.values()].map((c) => `<a href="#personne-${c.id}"><b>${esc(c.name)}</b><span>${esc(c.jobs.join(', '))}</span></a>`).join('')}</div>`).join('')}
  </div>`;
}

/* ================= Sagas ================= */
// Liste des films de chaque saga, gardée une semaine sur l'appareil (évite de redemander à TMDB).
const SAGA_KEY = 'pellicule.sagas';
const sagaCache = readJSON(SAGA_KEY, {});
async function getSaga(cid) {
  const hit = sagaCache[cid];
  if (hit && Date.now() - hit.t < 7 * 864e5) return hit;
  const c = await tmdb(`/collection/${cid}`);
  const parts = (c.parts || [])
    .filter((p) => p.release_date || p.poster_path) // écarte les projets fantômes sans date ni affiche
    .sort((a, b) => (a.release_date || '9999').localeCompare(b.release_date || '9999'))
    .map((p) => ({ id: p.id, title: p.title, original_title: p.original_title, release_date: p.release_date || '', poster_path: p.poster_path, backdrop_path: p.backdrop_path, vote_average: p.vote_average, original_language: p.original_language }));
  const s = { id: c.id, name: c.name, parts, t: Date.now() };
  sagaCache[cid] = s; writeJSON(SAGA_KEY, sagaCache);
  return s;
}
const isReleased = (p) => p.release_date && p.release_date <= todayISO();
// Fiche complète d'un film de la saga (durée, genres…), avec repli sur les infos de base si TMDB ne répond pas.
async function partSnapshot(p, saga) {
  try { return snapshot(await getMovie(p.id)); } catch {
    return { id: p.id, title: p.title, originalTitle: p.original_title, year: (p.release_date || '').slice(0, 4), releaseDate: p.release_date, poster: p.poster_path, backdrop: p.backdrop_path, runtime: 0, genres: [], directors: [], cast: [], countries: [], lang: p.original_language || '', collection: { id: saga.id, name: saga.name } };
  }
}
let sagaBusy = false;
async function sagaAction(cid, kind, btns = []) {
  if (sagaBusy) return; sagaBusy = true;
  btns.forEach((b) => (b.disabled = true));
  try {
    const saga = await getSaga(cid);
    const parts = saga.parts.filter(isReleased);
    if (kind === 'seen') {
      const todo = parts.filter((p) => !S.data.films[p.id]?.seen);
      if (todo.length) toast(`Ajout de ${todo.length} film${todo.length > 1 ? 's' : ''} à ton journal…`);
      for (const p of todo) {
        const m = ensure(await partSnapshot(p, saga));
        m.seen = true; m.watchlist = false; m.seenAt = Date.now();
        // Vu « avant, sans date précise » : on ne connaît pas le jour.
        if (!m.viewings.length && !m.extraViews) m.extraViews = 1;
        m.updatedAt = Date.now();
      }
      save();
      const toRate = parts.map((p) => p.id).filter((id) => !S.data.films[id]?.note);
      refreshSagaUI(cid);
      if (toRate.length) openRateQueue(toRate, { title: `Note la saga · ${saga.name}`, intro: 'Donne une note sur 10 à chaque film. « Passer » si tu ne t’en souviens plus.' });
      else toast('Toute la saga est dans ton journal');
    } else {
      const todo = parts.filter((p) => !S.data.films[p.id]?.seen && !S.data.films[p.id]?.watchlist);
      for (const p of todo) {
        const m = ensure(await partSnapshot(p, saga));
        m.watchlist = true; m.watchlistAt = Date.now(); m.updatedAt = Date.now();
      }
      save(); refreshSagaUI(cid);
      toast(todo.length ? `${todo.length} film${todo.length > 1 ? 's' : ''} ajouté${todo.length > 1 ? 's' : ''} à ta liste À voir` : 'Tous les films non vus sont déjà dans ta liste');
    }
  } catch (e) { toast(e.message || 'Impossible de charger la saga', 'err'); }
  finally { sagaBusy = false; btns.forEach((b) => b.isConnected && (b.disabled = false)); }
}
function refreshSagaUI(cid) {
  const f = !$('#sheet').hidden && $('#sheetBody')._snap;
  if (f) { renderActions(f); renderMine(f.id); if ($('#saga')?.dataset.cid == cid) loadSaga(cid, f.id); }
  else if (['journal', 'avoir'].includes(S.view)) renderView({ view: S.view });
}
function sagaRailHTML(saga, currentId) {
  return saga.parts.map((p, i) => {
    const mine = S.data.films[p.id];
    return cardHTML(mine ? { ...p, ...mine } : p).replace('<a class="card"', `<a class="card${mine?.seen ? '' : ' unseen'}"`)
      .replace('<div class="card-title">', `<div class="card-title">${p.id === currentId ? '<span style="color:var(--accent)">● </span>' : ''}${i + 1}. `);
  }).join('');
}
function sagaButtonsHTML(saga) {
  const rel = saga.parts.filter(isReleased);
  const seen = rel.filter((p) => S.data.films[p.id]?.seen).length;
  const wlLeft = rel.filter((p) => !S.data.films[p.id]?.seen && !S.data.films[p.id]?.watchlist).length;
  return `<div class="saga-btns">
    <button class="btn sm ${seen === rel.length ? 'on' : ''}" type="button" data-saga="seen" data-cid="${saga.id}">${ICON.check}${seen === rel.length ? 'Toute la saga vue · noter' : 'J’ai vu toute la saga'}</button>
    ${seen < rel.length ? `<button class="btn sm ${wlLeft ? '' : 'on'}" type="button" data-saga="wl" data-cid="${saga.id}">${ICON.bookmark}${wlLeft ? 'Tout mettre à voir' : 'Tout est dans ma liste'}</button>` : ''}
  </div>`;
}
const sagaCountTxt = (saga) => { const rel = saga.parts.filter(isReleased); const n = rel.filter((p) => S.data.films[p.id]?.seen).length; return `${n}/${rel.length} vu${n > 1 ? 's' : ''}${saga.parts.length > rel.length ? ` · ${saga.parts.length - rel.length} à venir` : ''}`; };
// Un seul écouteur pour tous les boutons de saga (fiche et journal).
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-saga]'); if (!b) return;
  e.preventDefault();
  sagaAction(+b.dataset.cid, b.dataset.saga, $$(`[data-saga][data-cid="${b.dataset.cid}"]`));
});

async function loadSaga(cid, currentId) {
  const rail = $('#sagaRail'); if (!rail) return;
  try {
    const saga = await getSaga(cid);
    if (!rail.isConnected) return;
    $('#sagaCount').textContent = sagaCountTxt(saga);
    $('#sagaBtns').innerHTML = sagaButtonsHTML(saga);
    rail.innerHTML = sagaRailHTML(saga, currentId);
  } catch { $('#saga')?.remove(); }
}

/* Visionneuse d'images */
function openLightbox(i) {
  let lb = $('#lightbox');
  if (!lb) {
    lb = document.createElement('div');
    lb.id = 'lightbox'; lb.className = 'lightbox'; lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-label', 'Image agrandie');
    lb.innerHTML = `<img alt=""><button class="lb-btn lb-close" type="button" aria-label="Fermer">×</button>
      <button class="lb-btn lb-prev" type="button" aria-label="Image précédente">‹</button><button class="lb-btn lb-next" type="button" aria-label="Image suivante">›</button><span class="lb-count num"></span>`;
    document.body.appendChild(lb);
    lb.addEventListener('click', (e) => {
      if (e.target.closest('.lb-prev')) show(lb._i - 1);
      else if (e.target.closest('.lb-next')) show(lb._i + 1);
      else if (e.target.closest('.lb-close') || e.target === lb) lb.hidden = true;
    });
    let x0 = null;
    lb.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    lb.addEventListener('touchend', (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) show(lb._i + (dx < 0 ? 1 : -1)); x0 = null; });
  }
  const show = (k) => {
    const n = galleryList.length; lb._i = (k + n) % n;
    lb.querySelector('img').src = img(galleryList[lb._i], 'original');
    lb.querySelector('.lb-count').textContent = `${lb._i + 1} / ${n}`;
  };
  lb.hidden = false; show(i); lb.querySelector('.lb-close').focus();
  lb._show = show;
}
document.addEventListener('keydown', (e) => {
  const lb = $('#lightbox');
  if (!lb || lb.hidden) return;
  if (e.key === 'ArrowRight') lb._show(lb._i + 1);
  if (e.key === 'ArrowLeft') lb._show(lb._i - 1);
  if (e.key === 'Escape') { e.stopImmediatePropagation(); lb.hidden = true; }
}, true);
const langNames = new Intl.DisplayNames(['fr'], { type: 'language' });
const regionNames = new Intl.DisplayNames(['fr'], { type: 'region' });
const langName = (c) => { try { const n = langNames.of(c); return n.charAt(0).toUpperCase() + n.slice(1); } catch { return c; } };
const countryName = (c) => { try { return regionNames.of(c); } catch { return c; } };

function renderActions(f) {
  const el = $('#fActions'); if (!el) return;
  const mine = S.data.films[f.id];
  const n = mine?.seen ? views(mine) : 0;
  el.innerHTML = `
    <button class="btn ${mine?.seen ? 'on' : 'primary'}" data-act="seen">${ICON.check}${mine?.seen ? (n > 1 ? `Vu ${n} fois` : 'Vu') : "J'ai vu ce film"}</button>
    ${mine?.seen ? `<button class="btn" data-act="again">${ICON.replay}Revu aujourd'hui</button>` : `<button class="btn ${mine?.watchlist ? 'on' : ''}" data-act="wl">${ICON.bookmark}${mine?.watchlist ? 'Dans ma liste' : 'À voir'}</button>`}
    ${$('#trailer') ? `<button class="btn ghost" data-act="trailer">${ICON.play}Bande-annonce</button>` : ''}`;
}
function ensure(f) {
  if (!S.data.films[f.id]) S.data.films[f.id] = { ...f, seen: false, watchlist: false, rating: null, note: null, fav: false, review: '', viewings: [], extraViews: 0, addedAt: Date.now(), updatedAt: Date.now() };
  delete S.data.deleted[f.id];
  return S.data.films[f.id];
}
$('#sheet').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  const play = (k) => { $('#player').innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(k)}?autoplay=1&playsinline=1&rel=0" title="Vidéo" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`; };
  if (!b) {
    const yt = e.target.closest('[data-yt]');
    if (yt) { play(yt.dataset.yt); return; }
    const vid = e.target.closest('[data-vid]');
    if (vid) {
      play(vid.dataset.vid);
      $('#playerName').textContent = vid.dataset.name;
      $('#playerLink').href = 'https://www.youtube.com/watch?v=' + encodeURIComponent(vid.dataset.vid);
      $$('.vid', $('#sheet')).forEach((x) => x.classList.toggle('on', x === vid));
      $('#trailer')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const shot = e.target.closest('[data-shot]');
    if (shot) { openLightbox(+shot.dataset.shot); return; }
    const rg = e.target.closest('[data-pregbtn]');
    if (rg) {
      const c = rg.dataset.pregbtn;
      $$('[data-pregbtn]', $('#sheet')).forEach((x) => x.setAttribute('aria-pressed', x === rg));
      $$('[data-preg]', $('#sheet')).forEach((x) => (x.hidden = x.dataset.preg !== c));
    }
    return;
  }
  const f = $('#sheetBody')._snap; if (!f) return;
  const act = b.dataset.act;
  if (act === 'fullcredits') {
    const box = $('#fullCredits');
    if (box.innerHTML) { box.innerHTML = ''; b.textContent = b.dataset.label; return; }
    box.innerHTML = fullCreditsHTML($('#sheetBody')._detail);
    b.dataset.label = b.textContent; b.textContent = 'Masquer';
    return;
  }
  if (act === 'morerel') { const t = $('[data-more]', $('#sheet')); if (t) t.hidden = false; b.remove(); return; }
  if (act === 'seen') {
    const m = ensure(f);
    if (m.seen) { $('#mine')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    m.seen = true; m.watchlist = false; m.seenAt = Date.now(); m.updatedAt = Date.now();
    if (!m.viewings.length) m.viewings.push({ id: uid(), date: todayISO(), where: '' });
    save(); renderActions(f); renderMine(f.id);
    toast('Ajouté à ton journal. Note-le !');
    setTimeout(() => $('#mine')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
  } else if (act === 'again') {
    const m = ensure(f);
    m.viewings.push({ id: uid(), date: todayISO(), where: '' }); m.updatedAt = Date.now();
    save(); renderActions(f); renderMine(f.id);
    toast(`Visionnage n° ${views(m)} ajouté`);
  } else if (act === 'wl') {
    const m = ensure(f);
    m.watchlist = !m.watchlist; m.watchlistAt = Date.now(); m.updatedAt = Date.now();
    if (!m.watchlist && !m.seen) forget(f.id);
    save(); renderActions(f);
    toast(m.watchlist ? 'Ajouté à ta liste à voir' : 'Retiré de ta liste');
  } else if (act === 'trailer') {
    $('#trailer')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
});

/* Bloc « Mon journal » dans la fiche */
const WHERE = ['', 'Au cinéma', 'En streaming', 'À la télé', 'En DVD / Blu-ray', 'En avion', 'Ailleurs'];
function renderMine(id) {
  const slot = $('#mineSlot'); if (!slot) return;
  const m = S.data.films[id];
  if (!m?.seen) { slot.innerHTML = ''; slot.hidden = true; return; }
  slot.hidden = false;
  const vs = [...m.viewings].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  slot.innerHTML = `<section class="mine" id="mine" aria-label="Mon journal pour ce film">
    <div class="mine-top">
      <div class="rate">
        <div class="rate-head"><span class="rate-lbl">Ma note</span><span class="rate-val num" id="rateVal"></span></div>
        <div class="note-row"><div class="note-pick" id="notePick" role="radiogroup" aria-label="Ma note sur 10">${noteButtons(m.note, m.note % 1 !== 0)}</div>${halfBtn(m.note % 1 !== 0)}</div>
      </div>
      <button class="fav" id="favBtn" type="button" aria-pressed="${!!m.fav}" aria-label="Coup de cœur">${ICON.heart}</button>
      <div class="count-box"><b class="num">${views(m)}</b><span>visionnage${views(m) > 1 ? 's' : ''}<br>au total</span></div>
    </div>
    <label class="field"><span>Mon avis</span>
      <textarea class="textarea" id="review" placeholder="Ce que tu en as pensé, une scène, une réplique…">${esc(m.review || '')}</textarea></label>
    <div class="save-state" id="saveState"></div>
    <div class="field"><span>Mes séances</span>
      <div class="tickets">
        ${vs.map((v) => `<div class="ticket" data-v="${v.id}">
          <span class="t-label">Séance</span>
          <input type="date" value="${esc(v.date)}" max="${todayISO()}" aria-label="Date du visionnage" id="d-${v.id}">
          <select aria-label="Où" id="w-${v.id}">${WHERE.map((w) => `<option value="${esc(w)}" ${w === (v.where || '') ? 'selected' : ''}>${w || 'Où ? (facultatif)'}</option>`).join('')}</select>
          <button class="t-del" type="button" aria-label="Supprimer cette séance" data-del="${v.id}">×</button>
        </div>`).join('')}
        <button class="add-ticket" type="button" id="addView">${ICON.plus}Ajouter une séance</button>
      </div>
    </div>
    <div class="mine-foot">
      <div class="extra">Vu avant, sans date précise :
        <span class="stepper"><button type="button" data-extra="-1" aria-label="Retirer un">−</button><output class="num" id="extraOut">${m.extraViews || 0}</output><button type="button" data-extra="1" aria-label="Ajouter un">+</button></span> fois</div>
      <button class="btn danger sm" type="button" id="removeFilm">Retirer du journal</button>
    </div>
  </section>`;
  bindMine(id);
}
function bindMine(id) {
  const m = S.data.films[id];
  const f = $('#sheetBody')._snap;
  const touch = () => { m.updatedAt = Date.now(); save(); };
  // Note sur 10 : un bouton par note ; retoucher la même note l'enlève.
  const np = $('#notePick');
  const showVal = () => { $('#rateVal').innerHTML = rateValHTML(m); };
  showVal();
  let half = !!m.note && m.note % 1 !== 0;
  const hb = np.parentElement.querySelector('[data-half]');
  const redraw = () => { np.innerHTML = noteButtons(m.note, half); hb.setAttribute('aria-pressed', half); showVal(); };
  hb.onclick = () => {
    half = !half;
    // Si une note est déjà mise, le « ,5 » l'ajuste tout de suite (6 → 6,5 et inversement).
    if (m.note) { const base = Math.floor(m.note); if (!(half && base >= 10)) { m.note = base + (half ? 0.5 : 0); touch(); toast(`Noté ${ratingTxt(m.note)} / 10`); } }
    redraw();
  };
  np.addEventListener('click', (e) => {
    const b = e.target.closest('[data-note]'); if (!b) return;
    const v = +b.dataset.note;
    // Retoucher la note déjà choisie l'enlève (et l'ancienne note sur 5 avec, sinon elle reviendrait).
    if (m.note === v) { m.note = null; m.rating = null; } else m.note = v;
    touch(); redraw();
    if (m.note) toast(`Noté ${ratingTxt(m.note)} / 10`);
  });
  $('#favBtn').onclick = (e) => { m.fav = !m.fav; touch(); e.currentTarget.setAttribute('aria-pressed', m.fav); toast(m.fav ? 'Coup de cœur ♥' : 'Coup de cœur retiré'); };
  // Avis : enregistrement automatique.
  const rv = $('#review'), st = $('#saveState');
  const saveReview = () => { if (m.review !== rv.value) { m.review = rv.value; touch(); st.textContent = 'Avis enregistré'; setTimeout(() => (st.textContent = ''), 1800); } };
  rv.addEventListener('input', debounce(saveReview, 600));
  rv.addEventListener('blur', saveReview);
  // Séances
  $$('.ticket', $('#mine')).forEach((t) => {
    const v = m.viewings.find((x) => x.id === t.dataset.v);
    t.querySelector('input[type=date]').addEventListener('change', (e) => { if (e.target.value) { v.date = e.target.value; touch(); toast('Date enregistrée'); } });
    t.querySelector('select').addEventListener('change', (e) => { v.where = e.target.value; touch(); });
  });
  $('#mine').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      if (!del.classList.contains('armed')) { del.classList.add('armed'); del.textContent = '✓'; del.setAttribute('aria-label', 'Confirmer la suppression'); setTimeout(() => { if (del.isConnected) { del.classList.remove('armed'); del.textContent = '×'; } }, 2500); return; }
      m.viewings = m.viewings.filter((x) => x.id !== del.dataset.del); touch();
      renderMine(id); renderActions(f); return;
    }
    const ex = e.target.closest('[data-extra]');
    if (ex) { m.extraViews = Math.max(0, (m.extraViews || 0) + +ex.dataset.extra); touch(); renderMine(id); renderActions(f); }
  });
  $('#addView').onclick = () => {
    m.viewings.push({ id: uid(), date: todayISO(), where: '' }); touch(); renderMine(id); renderActions(f);
    toast('Séance ajoutée : change la date si besoin');
  };
  const rm = $('#removeFilm');
  rm.onclick = () => {
    if (!rm.classList.contains('armed')) { rm.classList.add('armed'); rm.textContent = 'Confirmer le retrait'; setTimeout(() => { if (rm.isConnected) { rm.classList.remove('armed'); rm.textContent = 'Retirer du journal'; } }, 3000); return; }
    const backup = JSON.parse(JSON.stringify(m));
    forget(id); save(); renderMine(id); renderActions(f);
    toast('Film retiré du journal', '', { label: 'Annuler', fn: () => { restore(backup); save(); renderMine(id); renderActions(f); } });
  };
}

/* ================= Noter à la suite (renotation sur 10, saga vue) ================= */
const renoteIds = () => seenFilms().filter(needsRenote).sort((a, b) => (b.rating || 0) - (a.rating || 0) || a.title.localeCompare(b.title, 'fr')).map((f) => f.id);
function openRateQueue(ids, { title = 'Renote tes films sur 10', intro = '' } = {}) {
  ids = ids.filter((id) => S.data.films[id]);
  if (!ids.length) return;
  let rq = $('#rq');
  if (!rq) {
    rq = document.createElement('div');
    rq.id = 'rq'; rq.className = 'rq'; rq.setAttribute('role', 'dialog'); rq.setAttribute('aria-modal', 'true'); rq.setAttribute('aria-labelledby', 'rqTitle');
    document.body.appendChild(rq);
  }
  let i = 0, done = 0, half = false;
  const close = () => {
    rq.hidden = true; document.documentElement.style.overflow = $('#sheet').hidden ? '' : 'hidden';
    if (done) toast(`${done} note${done > 1 ? 's' : ''} enregistrée${done > 1 ? 's' : ''}`);
    if (['journal', 'stats'].includes(S.view) && $('#sheet').hidden) renderView({ view: S.view });
    if (!$('#sheet').hidden) { const f = $('#sheetBody')._snap; if (f) renderMine(f.id); }
  };
  const step = () => {
    while (i < ids.length && !S.data.films[ids[i]]) i++;
    if (i >= ids.length) { close(); return; }
    const f = S.data.films[ids[i]];
    rq.innerHTML = `<div class="rq-card">
      <div class="rq-top"><span class="eyebrow" id="rqTitle">${esc(title)}</span><span class="rq-count num">${i + 1} / ${ids.length}</span>
        <button class="rq-x" type="button" data-rq="close" aria-label="Fermer">×</button></div>
      <div class="rq-bar"><span style="width:${(i / ids.length) * 100}%"></span></div>
      ${intro && i === 0 ? `<p class="rq-intro">${esc(intro)}</p>` : ''}
      <div class="rq-film">${f.poster ? `<img src="${img(f.poster, 'w342')}" alt="">` : `<div class="ph">${esc(f.title)}</div>`}
        <div><h2>${esc(f.title)}</h2><p class="num">${esc(f.year || '')}${f.runtime ? ' · ' + fmtRuntime(f.runtime) : ''}</p>
        ${f.rating ? `<p class="rq-old">Ancienne note : <b class="num">${ratingTxt(f.rating)}/5</b></p>` : ''}
        ${f.note ? `<p class="rq-old">Note actuelle : <b class="num">${ratingTxt(f.note)}/10</b></p>` : ''}</div></div>
      <div class="note-row"><div class="note-pick big" role="radiogroup" aria-label="Note sur 10">${noteButtons(f.note, half)}</div>${halfBtn(half)}</div>
      <div class="rq-foot"><button class="btn sm ghost" type="button" data-rq="skip">Passer</button><button class="btn sm" type="button" data-rq="close">Plus tard</button></div>
    </div>`;
    rq.querySelector('.nb')?.focus({ preventScroll: true });
  };
  rq.onclick = (e) => {
    if (e.target.closest('[data-half]')) { half = !half; const f = S.data.films[ids[i]]; rq.querySelector('.note-pick').innerHTML = noteButtons(f?.note, half); e.target.closest('[data-half]').setAttribute('aria-pressed', half); return; }
    const nb = e.target.closest('[data-note]');
    if (nb) {
      const f = S.data.films[ids[i]];
      if (f) { f.note = +nb.dataset.note; f.updatedAt = Date.now(); save(); done++; }
      i++; half = false; step(); return;
    }
    const a = e.target.closest('[data-rq]')?.dataset.rq;
    if (a === 'skip') { i++; half = false; step(); }
    else if (a === 'close' || e.target === rq) close();
  };
  rq.onkeydown = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    else if (e.key === ',' || e.key === '.') rq.querySelector('[data-half]')?.click();
    else if (/^[0-9]$/.test(e.key)) { const n = e.key === '0' ? 10 : +e.key; rq.querySelector(`[data-note="${half && n < 10 ? n + 0.5 : n}"]`)?.click(); }
  };
  rq.hidden = false; document.documentElement.style.overflow = 'hidden';
  step();
}

/* ================= Journal ================= */
function viewJournal(v) {
  const all = seenFilms();
  const P = S.prefs;
  P.jf = P.jf || { genre: '', year: '', min: '', fav: false, text: '' };
  if (P.jf.min && P.jf.min !== 'none' && ![10, 9, 8, 7, 5].includes(+P.jf.min)) P.jf.min = '';
  if (!['grid', 'diary', 'sagas'].includes(P.journalMode)) P.journalMode = 'grid';
  const toRenote = renoteIds().length;
  const genres = [...new Set(all.flatMap((f) => f.genres || []))].sort((a, b) => a.localeCompare(b, 'fr'));
  const years = [...new Set(all.flatMap((f) => (f.viewings || []).map((x) => (x.date || '').slice(0, 4))).filter(Boolean))].sort().reverse();
  const backupDays = S.data.meta.lastBackup ? Math.floor((Date.now() - S.data.meta.lastBackup) / 864e5) : null;
  const needBackup = !Sync.token && all.length >= 3 && (backupDays == null || backupDays >= 21);
  v.innerHTML = `<div class="view-head">
      <div><span class="eyebrow">Ma collection</span><h1 class="h1" style="margin-top:6px">Mon journal</h1></div>
      <div class="seg" role="group" aria-label="Affichage">
        <button type="button" data-mode="grid" aria-pressed="${P.journalMode === 'grid'}">Affiches</button>
        <button type="button" data-mode="diary" aria-pressed="${P.journalMode === 'diary'}">Carnet</button>
        <button type="button" data-mode="sagas" aria-pressed="${P.journalMode === 'sagas'}">Sagas</button>
      </div></div>
    ${toRenote ? `<div class="banner"><span><b class="num">${toRenote}</b> film${toRenote > 1 ? 's' : ''} encore noté${toRenote > 1 ? 's' : ''} sur 5. ${toRenote > 1 ? 'Renote-les sur 10, un par un.' : 'Renote-le sur 10.'}</span><button class="btn sm primary" data-renote>Renoter</button></div>` : ''}
    ${needBackup ? `<div class="banner"><span>${backupDays == null ? 'Tu n’as encore jamais sauvegardé ton journal.' : `Dernière sauvegarde il y a ${backupDays} jours.`} Une copie dans Fichiers te protège si le téléphone est perdu.</span><button class="btn sm primary" data-export>Sauvegarder</button></div>` : ''}
    ${all.length ? `<div class="toolbar">
      <input class="input grow" id="jText" type="search" placeholder="Filtrer mon journal" value="${esc(P.jf.text)}" aria-label="Filtrer mon journal">
      <select class="select" id="jSort" aria-label="Trier" ${P.journalMode !== 'grid' ? 'hidden' : ''}>
        ${[['recent', 'Vus récemment'], ['rating', 'Mieux notés'], ['views', 'Plus revus'], ['title', 'Titre A → Z'], ['year', 'Année de sortie'], ['added', 'Ajoutés récemment']].map(([k, l]) => `<option value="${k}" ${P.journalSort === k ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      <select class="select" id="jGenre" aria-label="Genre"><option value="">Tous les genres</option>${genres.map((g) => `<option ${P.jf.genre === g ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select>
      <select class="select" id="jYear" aria-label="Année de visionnage"><option value="">Toutes les années</option>${years.map((y) => `<option ${P.jf.year === y ? 'selected' : ''}>${y}</option>`).join('')}</select>
      <select class="select" id="jMin" aria-label="Note minimale"><option value="">Toutes les notes</option>${[10, 9, 8, 7, 5].map((n) => `<option value="${n}" ${String(P.jf.min) === String(n) ? 'selected' : ''}>${n === 10 ? '10 sur 10' : n + ' et plus'}</option>`).join('')}<option value="none" ${P.jf.min === 'none' ? 'selected' : ''}>Pas encore notés</option></select>
      <button type="button" class="chip" id="jFav" aria-pressed="${!!P.jf.fav}">${ICON.heart.replace('<svg', '<svg style="width:15px;height:15px"')}Coups de cœur</button>
    </div><div class="count-line num" id="jCount"></div><div id="jList"></div>`
    : `<div class="empty">${ICON.ticket}<h2 class="h2">Ton journal est vide</h2>
        <p>Cherche un film en haut, ouvre sa fiche et touche « J'ai vu ce film ». Il apparaîtra ici avec ta note, ton avis et tes séances.</p>
        <a class="btn primary" href="#decouvrir">Trouver un film</a></div>`}`;
  $$('[data-mode]', v).forEach((b) => (b.onclick = () => { P.journalMode = b.dataset.mode; savePrefs(); viewJournal(v); }));
  const rb = $('[data-renote]', v); if (rb) rb.onclick = () => openRateQueue(renoteIds());
  if (!all.length) return;
  const draw = () => {
    let list = all.filter((f) => {
      if (P.jf.genre && !(f.genres || []).includes(P.jf.genre)) return false;
      if (P.jf.year && !(f.viewings || []).some((x) => (x.date || '').startsWith(P.jf.year))) return false;
      if (P.jf.min === 'none' && noteOf(f)) return false;
      if (P.jf.min && P.jf.min !== 'none' && (noteOf(f) || 0) < +P.jf.min) return false;
      if (P.jf.fav && !f.fav) return false;
      if (P.jf.text) {
        const hay = [f.title, f.originalTitle, f.review, ...(f.directors || []).map((d) => d.name), ...(f.cast || []).map((c) => c.name)].join(' ').toLowerCase();
        if (!hay.includes(P.jf.text.toLowerCase())) return false;
      }
      return true;
    });
    const out = $('#jList', v);
    const totalViews = list.reduce((s, f) => s + views(f), 0);
    // Temps total : durée du film × nombre de fois où il a été vu (revus compris).
    const totalMin = list.reduce((s, f) => s + (f.runtime || 0) * views(f), 0);
    const noTime = list.filter((f) => !f.runtime).length;
    $('#jCount', v).innerHTML = `${list.length} film${list.length > 1 ? 's' : ''} · ${totalViews} visionnage${totalViews > 1 ? 's' : ''} · <b class="total-time">${fmtTotal(totalMin)}</b> de cinéma${totalMin >= 1440 ? ` <span class="muted">(${nf.format(Math.round(totalMin / 144) / 10)} jours)</span>` : ''}${noTime ? ` <span class="muted">· durée inconnue pour ${noTime}</span>` : ''}`;
    if (P.journalMode === 'sagas') { drawSagas(out, list); return; }
    if (!list.length) { out.innerHTML = `<div class="empty"><p>Aucun film ne correspond à ces filtres.</p><button class="btn sm" id="jReset">Tout afficher</button></div>`; $('#jReset', v).onclick = () => { P.jf = { genre: '', year: '', min: '', fav: false, text: '' }; savePrefs(); viewJournal(v); }; return; }
    if (P.journalMode === 'diary') { out.innerHTML = diaryHTML(list, P.jf.year); return; }
    const sorters = {
      recent: (a, b) => lastView(b).localeCompare(lastView(a)) || (b.seenAt || 0) - (a.seenAt || 0),
      rating: (a, b) => (noteOf(b) || 0) - (noteOf(a) || 0) || lastView(b).localeCompare(lastView(a)),
      views: (a, b) => views(b) - views(a) || (noteOf(b) || 0) - (noteOf(a) || 0),
      title: (a, b) => a.title.localeCompare(b.title, 'fr'),
      year: (a, b) => (b.releaseDate || '').localeCompare(a.releaseDate || ''),
      added: (a, b) => (b.seenAt || b.addedAt || 0) - (a.seenAt || a.addedAt || 0),
    };
    out.innerHTML = `<div class="grid">${list.sort(sorters[P.journalSort] || sorters.recent).map((f) => cardHTML(f, { journal: true })).join('')}</div>`;
  };
  const upd = () => { savePrefs(); draw(); };
  $('#jText', v).addEventListener('input', debounce((e) => { P.jf.text = e.target.value.trim(); upd(); }, 200));
  $('#jSort', v).onchange = (e) => { P.journalSort = e.target.value; upd(); };
  $('#jGenre', v).onchange = (e) => { P.jf.genre = e.target.value; upd(); };
  $('#jYear', v).onchange = (e) => { P.jf.year = e.target.value; upd(); };
  $('#jMin', v).onchange = (e) => { P.jf.min = e.target.value; upd(); };
  $('#jFav', v).onclick = (e) => { P.jf.fav = !P.jf.fav; e.currentTarget.setAttribute('aria-pressed', P.jf.fav); upd(); };
  draw();
}
// Vue « Sagas » du journal : les films vus regroupés par saga, avec les films qui manquent.
let backfilling = null;
const needsMeta = (x) => !('collection' in x) || !('votes' in x);
function backfillCollections() {
  // Les films ajoutés avant ces versions ne connaissent ni leur saga ni leur popularité (nombre de votes TMDB) :
  // on le demande à TMDB, 6 par 6, une seule fois.
  if (backfilling) return backfilling;
  if (!S.key) return Promise.resolve(0);
  backfilling = (async () => {
    let changed = 0;
    const todo = films().filter(needsMeta);
    for (let k = 0; k < todo.length; k += 6) {
      const res = await Promise.all(todo.slice(k, k + 6).map((f) => tmdb(`/movie/${f.id}`, {}, { ttl: 864e5 }).then((d) => [f.id, d]).catch((e) => [f.id, null, e])));
      if (res.some((r) => r[2] && (r[2].code === 'offline' || r[2].code === 'badkey'))) break;
      for (const [id, d] of res) {
        const m = S.data.films[id]; if (!m || !d) continue;
        m.collection = d.belongs_to_collection ? { id: d.belongs_to_collection.id, name: d.belongs_to_collection.name } : null;
        m.votes = d.vote_count || 0; m.voteAvg = d.vote_average || 0;
        if (!m.runtime && d.runtime) m.runtime = d.runtime;
        if (!m.genres?.length && d.genres) m.genres = d.genres.map((g) => g.name);
        if (!m.lang && d.original_language) m.lang = d.original_language;
        changed++;
      }
      const p = $('#sagaProgress'); if (p) p.textContent = `Analyse de ton journal… ${changed}/${todo.length}`;
    }
    if (changed) { save({ local: true }); if (S.view === 'journal' && S.prefs.journalMode === 'sagas' && $('#sheet').hidden) renderView({ view: 'journal' }); }
    return changed;
  })().finally(() => { backfilling = null; });
  return backfilling;
}
function drawSagas(out, list) {
  const missing = films().filter(needsMeta).length;
  if (missing && S.key) backfillCollections();
  const groups = new Map();
  for (const f of list) if (f.collection) {
    if (!groups.has(f.collection.id)) groups.set(f.collection.id, { ...f.collection, films: [] });
    groups.get(f.collection.id).films.push(f);
  }
  const gs = [...groups.values()].sort((a, b) => b.films.length - a.films.length || a.name.localeCompare(b.name, 'fr'));
  const progress = missing && S.key ? `<p class="credit" id="sagaProgress">Recherche des sagas dans ton journal…</p>` : '';
  if (!gs.length) { out.innerHTML = progress || `<div class="empty"><p>Aucun film de ton journal ne fait partie d’une saga pour l’instant.</p></div>`; return; }
  out.innerHTML = progress + gs.map((g) => {
    const min = g.films.reduce((s, f) => s + (f.runtime || 0) * views(f), 0);
    return `<section class="saga-group" data-sg="${g.id}">
      <div class="section-head"><h3 class="h2">${esc(g.name)}</h3><span class="credit num" data-sgcount style="margin:0">${g.films.length} vu${g.films.length > 1 ? 's' : ''}${min ? ' · ' + fmtTotal(min) : ''}</span></div>
      <div data-sgbtns></div>
      <div class="rail" data-sgrail>${g.films.sort((a, b) => (a.releaseDate || '').localeCompare(b.releaseDate || '')).map((f) => cardHTML(f, { journal: true })).join('')}</div>
    </section>`;
  }).join('');
  // Complète chaque saga avec les films pas encore vus (en grisé) et les boutons.
  if (!S.key) return;
  (async () => {
    for (const g of gs) {
      try {
        const saga = await getSaga(g.id);
        const sec = $(`[data-sg="${g.id}"]`, out); if (!sec) return;
        const min = g.films.reduce((s, f) => s + (f.runtime || 0) * views(f), 0);
        $('[data-sgcount]', sec).textContent = sagaCountTxt(saga) + (min ? ' · ' + fmtTotal(min) : '');
        $('[data-sgbtns]', sec).innerHTML = sagaButtonsHTML(saga);
        $('[data-sgrail]', sec).innerHTML = sagaRailHTML(saga);
      } catch (e) { if (e.code === 'offline') return; }
    }
  })();
}
function diaryHTML(list, yearFilter) {
  // Une ligne par séance datée, groupée par mois.
  const rows = [];
  for (const f of list) for (const vw of f.viewings || []) if (vw.date && (!yearFilter || vw.date.startsWith(yearFilter))) rows.push({ f, vw });
  const undated = list.filter((f) => !(f.viewings || []).length);
  rows.sort((a, b) => b.vw.date.localeCompare(a.vw.date));
  const groups = new Map();
  for (const r of rows) { const k = r.vw.date.slice(0, 7); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const seenBefore = new Map();
  // Numéro de visionnage (1er, 2e…) pour signaler les « revus ».
  for (const f of list) [...(f.viewings || [])].sort((a, b) => a.date.localeCompare(b.date)).forEach((vw, i) => seenBefore.set(vw.id, i + (f.extraViews || 0)));
  let html = '<div class="diary">';
  for (const [k, rs] of groups) {
    html += `<section class="month"><h3>${fmtDate(k + '-01', { month: 'long', year: 'numeric' })}<span class="num">${rs.length} séance${rs.length > 1 ? 's' : ''}</span></h3>`;
    for (const { f, vw } of rs) {
      const d = +vw.date.slice(8, 10);
      const wd = fmtDate(vw.date, { weekday: 'short' }).replace('.', '');
      const rew = seenBefore.get(vw.id) > 0;
      html += `<a class="entry" href="#film-${f.id}"><div class="day num">${d}<small>${esc(wd)}</small></div>
        ${f.poster ? `<img src="${img(f.poster, 'w92')}" alt="" loading="lazy">` : '<div class="mini"></div>'}
        <div class="t"><b>${esc(f.title)}</b><span class="num">${esc(f.year)}${vw.where ? ' · ' + esc(vw.where) : ''}</span></div>
        <div class="r">${rew ? `<span title="Revu">${ICON.replay.replace('<svg', '<svg style="width:15px;height:15px"')}</span>` : ''}${f.fav ? `<span class="h">${ICON.heart.replace('<svg', '<svg style="width:15px;height:15px;fill:currentColor"')}</span>` : ''}${noteHTML(noteOf(f))}</div></a>`;
    }
    html += '</section>';
  }
  if (undated.length && !yearFilter) html += `<section class="month"><h3>Sans date<span class="num">${undated.length} film${undated.length > 1 ? 's' : ''}</span></h3>${undated.map((f) => `<a class="entry" href="#film-${f.id}"><div class="day">–</div>${f.poster ? `<img src="${img(f.poster, 'w92')}" alt="" loading="lazy">` : '<div class="mini"></div>'}<div class="t"><b>${esc(f.title)}</b><span>${esc(f.year)}</span></div><div class="r">${noteHTML(noteOf(f))}</div></a>`).join('')}</section>`;
  return html + '</div>';
}

/* ================= À voir ================= */
function viewWatchlist(v) {
  const list = wlFilms();
  const P = S.prefs;
  const total = list.reduce((s, f) => s + (f.runtime || 0), 0);
  v.innerHTML = `<div class="view-head"><div><span class="eyebrow">Ma liste</span><h1 class="h1" style="margin-top:6px">À voir</h1>
    ${list.length ? `<p class="sub num">${list.length} film${list.length > 1 ? 's' : ''}${total ? ` · ${fmtRuntime(total)} de cinéma devant toi` : ''}</p>` : ''}</div>
    ${list.length ? `<div class="toolbar" style="margin:0">
      <select class="select" id="wSort" aria-label="Trier">${[['added', 'Ajoutés récemment'], ['short', 'Les plus courts d’abord'], ['year', 'Les plus récents'], ['title', 'Titre A → Z']].map(([k, l]) => `<option value="${k}" ${P.wlSort === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select class="select" id="wTime" aria-label="Temps disponible"><option value="">J'ai le temps</option>${[90, 105, 120, 150].map((n) => `<option value="${n}" ${String(P.wlTime) === String(n) ? 'selected' : ''}>Moins de ${fmtRuntime(n)}</option>`).join('')}</select>
    </div>` : ''}</div>
    <div id="wList"></div>`;
  if (!list.length) {
    $('#wList', v).innerHTML = `<div class="empty">${ICON.bookmark}<h2 class="h2">Rien à voir pour l’instant</h2><p>Sur la fiche d’un film, touche « À voir » pour le garder ici. Quand tu l’auras vu, il passera tout seul dans ton journal.</p><a class="btn primary" href="#decouvrir">Explorer le catalogue</a></div>`;
    return;
  }
  const draw = () => {
    const s = { added: (a, b) => (b.watchlistAt || 0) - (a.watchlistAt || 0), short: (a, b) => (a.runtime || 999) - (b.runtime || 999), year: (a, b) => (b.releaseDate || '').localeCompare(a.releaseDate || ''), title: (a, b) => a.title.localeCompare(b.title, 'fr') };
    const l = list.filter((f) => !P.wlTime || (f.runtime && f.runtime <= +P.wlTime)).sort(s[P.wlSort] || s.added);
    $('#wList', v).innerHTML = l.length ? `<div class="grid">${l.map((f) => cardHTML(f).replace(/<div class="card-meta num">([^<]*)<\/div>/, `<div class="card-meta num">$1${f.runtime ? ' · ' + fmtRuntime(f.runtime) : ''}</div>`)).join('')}</div>` : `<div class="empty"><p>Aucun film de ta liste ne tient dans ce temps.</p></div>`;
  };
  $('#wSort', v).onchange = (e) => { P.wlSort = e.target.value; savePrefs(); draw(); };
  $('#wTime', v).onchange = (e) => { P.wlTime = e.target.value; savePrefs(); draw(); };
  draw();
}

/* ================= Statistiques ================= */
function viewStats(v) {
  const all = seenFilms();
  const years = [...new Set(all.flatMap((f) => (f.viewings || []).map((x) => (x.date || '').slice(0, 4))).filter(Boolean))].sort().reverse();
  const P = S.prefs;
  if (P.statYear && !years.includes(P.statYear)) P.statYear = '';
  const Y = P.statYear || '';
  v.innerHTML = `<div class="view-head"><div><span class="eyebrow">En chiffres</span><h1 class="h1" style="margin-top:6px">Mes stats</h1></div>
    ${years.length ? `<div class="chips" role="group" aria-label="Période"><button class="chip" data-y="" aria-pressed="${!Y}">Depuis toujours</button>${years.map((y) => `<button class="chip" data-y="${y}" aria-pressed="${Y === y}">${y}</button>`).join('')}</div>` : ''}</div><div id="sBody"></div>`;
  $$('[data-y]', v).forEach((b) => (b.onclick = () => { P.statYear = b.dataset.y; savePrefs(); viewStats(v); }));
  const body = $('#sBody', v);
  if (!all.length) { body.innerHTML = `<div class="empty">${ICON.reel}<h2 class="h2">Pas encore de chiffres</h2><p>Dès que tu ajoutes des films à ton journal, tu verras ici tes heures de cinéma, tes notes, tes genres et tes réalisateurs préférés.</p></div>`; return; }
  // Périmètre : en mode année, seuls les visionnages datés de l'année comptent.
  const scope = Y ? all.map((f) => ({ f, n: (f.viewings || []).filter((x) => x.date?.startsWith(Y)).length })).filter((x) => x.n) : all.map((f) => ({ f, n: views(f) }));
  const filmsN = scope.length;
  const viewsN = scope.reduce((s, x) => s + x.n, 0);
  const minutes = scope.reduce((s, x) => s + (x.f.runtime || 0) * x.n, 0);
  const rated = scope.filter((x) => noteOf(x.f));
  const avg = rated.length ? rated.reduce((s, x) => s + noteOf(x.f), 0) / rated.length : null;
  const count = (arr) => { const m = new Map(); arr.forEach((k) => k && m.set(k, (m.get(k) || 0) + 1)); return [...m].sort((a, b) => b[1] - a[1]); };
  const hbars = (rows, max = 8) => { rows = rows.slice(0, max); const top = rows[0]?.[1] || 1; return rows.length ? `<div class="hbars">${rows.map(([k, n]) => `<div class="hbar"><span title="${esc(k)}">${esc(k)}</span><div class="track"><div class="fill" style="width:${(n / top) * 100}%"></div></div><span class="n">${n}</span></div>`).join('')}</div>` : '<p class="credit">Pas assez de données.</p>'; };
  const cols = (rows) => { const top = Math.max(1, ...rows.map((r) => r[1])); return `<div class="cols">${rows.map(([l, n]) => `<div class="col"><span class="v">${n || ''}</span><div class="bar-wrap"><div class="bar ${n ? '' : 'zero'}" style="height:${(n / top) * 100}%"></div></div><span class="l">${esc(l)}</span></div>`).join('')}</div>`; };
  // Rythme : par mois (année choisie) ou par année (depuis toujours).
  const dated = all.flatMap((f) => (f.viewings || []).map((x) => x.date)).filter(Boolean);
  let rhythm;
  if (Y) {
    const mo = Array(12).fill(0); dated.filter((d) => d.startsWith(Y)).forEach((d) => mo[+d.slice(5, 7) - 1]++);
    rhythm = cols(mo.map((n, i) => [new Intl.DateTimeFormat('fr-FR', { month: 'narrow' }).format(new Date(2000, i, 1)), n]));
  } else {
    const ys = [...years].reverse(); const c = new Map(ys.map((y) => [y, 0])); dated.forEach((d) => c.set(d.slice(0, 4), (c.get(d.slice(0, 4)) || 0) + 1));
    rhythm = ys.length ? cols([...c].slice(-12)) : '<p class="credit">Ajoute des dates à tes séances pour voir ton rythme.</p>';
  }
  const dist = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((r) => [String(r), rated.filter((x) => Math.floor(noteOf(x.f)) === r).length]);
  const decades = count(scope.map((x) => (x.f.year ? x.f.year.slice(0, 3) + '0s' : ''))).sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => [k.replace('0s', '0'), n]);
  const hours = Math.floor(minutes / 60);
  const bestRated = rated.sort((a, b) => noteOf(b.f) - noteOf(a.f) || views(b.f) - views(a.f)).slice(0, 10).map((x) => x.f);
  const mostSeen = [...scope].sort((a, b) => b.n - a.n).filter((x) => x.n > 1).slice(0, 10).map((x) => x.f);
  body.innerHTML = `
    <div class="kpis">
      <div class="kpi"><b>${nf.format(filmsN)}</b><span>film${filmsN > 1 ? 's' : ''} vu${filmsN > 1 ? 's' : ''}</span></div>
      <div class="kpi"><b>${nf.format(hours)}<small style="font-size:.5em"> h</small></b><span>devant l’écran${minutes ? ` · ${nf.format(Math.round(minutes / 60 / 24 * 10) / 10)} jours` : ''}</span></div>
      <div class="kpi"><b>${nf.format(viewsN)}</b><span>visionnage${viewsN > 1 ? 's' : ''}${viewsN > filmsN ? ` · ${viewsN - filmsN} revus` : ''}</span></div>
      <div class="kpi"><b>${avg ? ratingTxt(Math.round(avg * 10) / 10) : '–'}</b><span>note moyenne sur 10${rated.length ? ` · ${rated.length} notés` : ''}</span></div>
    </div>
    <div class="panels">
      <div class="panel wide"><h3>${Y ? `Séances en ${Y}, mois par mois` : 'Séances par année'}</h3>${rhythm}</div>
      <div class="panel"><h3>Mes notes</h3>${rated.length ? cols(dist) : '<p class="credit">Note tes films pour voir la répartition.</p>'}</div>
      <div class="panel"><h3>Décennies</h3>${decades.length ? cols(decades) : ''}</div>
      <div class="panel"><h3>Genres</h3>${hbars(count(scope.flatMap((x) => x.f.genres || [])))}</div>
      <div class="panel"><h3>Réalisateurs</h3>${hbars(count(scope.flatMap((x) => (x.f.directors || []).map((d) => d.name))).filter((r) => r[1] > 0))}</div>
      <div class="panel"><h3>Acteurs et actrices</h3>${hbars(count(scope.flatMap((x) => (x.f.cast || []).slice(0, 5).map((c) => c.name))))}</div>
      <div class="panel"><h3>Pays de production</h3>${hbars(count(scope.flatMap((x) => (x.f.countries || []).map(countryName))))}</div>
      ${bestRated.length ? `<div class="panel wide"><h3>Mes mieux notés</h3><div class="rail">${bestRated.map((f) => cardHTML(f)).join('')}</div></div>` : ''}
      ${mostSeen.length ? `<div class="panel wide"><h3>Mes plus revus</h3><div class="rail">${mostSeen.map((f) => cardHTML(f)).join('')}</div></div>` : ''}
    </div>`;
}

/* ================= Personne ================= */
async function viewPerson(v, id) {
  v.innerHTML = `<div class="person-head"><div class="ph skel"></div><div><div class="skel" style="height:40px;width:50%"></div></div></div>${skeletonCards(12)}`;
  try {
    const p = await tmdb(`/person/${id}`, { append_to_response: 'movie_credits' });
    let bio = p.biography;
    if (!bio) { try { bio = (await tmdb(`/person/${id}`, { language: 'en-US' })).biography; } catch {} }
    const seen = new Map();
    const add = (m, role) => { if (!seen.has(m.id)) seen.set(m.id, { ...m, _role: role }); };
    (p.movie_credits?.crew || []).filter((c) => c.job === 'Director').forEach((m) => add(m, 'Réalisation'));
    (p.movie_credits?.cast || []).forEach((m) => add(m, m.character));
    (p.movie_credits?.crew || []).forEach((m) => add(m, JOBS[m.job] || m.job));
    const list = [...seen.values()].filter((m) => m.poster_path || m.vote_count > 20).sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
    const mineN = list.filter((m) => S.data.films[m.id]?.seen).length;
    v.innerHTML = `<a href="javascript:history.back()" style="text-decoration:none;color:var(--muted);font-weight:600;font-size:13px">← Retour</a>
      <div class="person-head" style="margin-top:12px"><div class="ph">${p.profile_path ? `<img src="${img(p.profile_path, 'w185')}" alt="">` : ''}</div>
      <div><span class="eyebrow">${esc(p.known_for_department === 'Directing' ? 'Réalisation' : p.known_for_department === 'Acting' ? 'Interprétation' : p.known_for_department || '')}</span>
      <h1 class="h1" style="margin-top:6px">${esc(p.name)}</h1>
      <p class="num" style="-webkit-line-clamp:unset;margin-top:6px">${p.birthday ? 'Né·e le ' + fmtDate(p.birthday) : ''}${p.place_of_birth ? ' · ' + esc(p.place_of_birth) : ''}${list.length ? ` · ${list.length} films · ${mineN} vu${mineN > 1 ? 's' : ''} par toi` : ''}</p>
      ${bio ? `<p>${esc(bio)}</p>` : ''}</div></div>
      <div class="grid">${list.map((m) => cardHTML(m)).join('')}</div>`;
  } catch (e) { v.innerHTML = errorHTML(e); }
}

/* ================= Réglages & sauvegarde ================= */
function viewSettings(v) {
  const n = seenFilms().length, w = wlFilms().length;
  const lb = S.data.meta.lastBackup;
  v.innerHTML = `<div class="view-head"><div><span class="eyebrow">Réglages</span><h1 class="h1" style="margin-top:6px">Mon appli</h1></div></div>
  <div class="settings">
    ${syncPanelHTML()}
    <section class="panel"><h3>Copie de secours</h3>
      <p>Ton journal compte ${n} film${n > 1 ? 's' : ''} vu${n > 1 ? 's' : ''} et ${w} à voir. ${Sync.token ? 'La synchronisation le protège déjà ; un fichier en plus ne fait pas de mal.' : 'Sans synchronisation, il n’existe que sur cet appareil : exporte une copie de temps en temps (sur iPhone, « Enregistrer dans Fichiers » puis iCloud Drive).'}</p>
      <div class="row"><button class="btn primary" data-export>Exporter une sauvegarde</button><button class="btn" id="importBtn">Importer une sauvegarde</button></div>
      <p class="credit" style="margin-top:10px">${lb ? 'Dernière sauvegarde : ' + fmtDate(new Date(lb).toISOString().slice(0, 10)) : 'Aucune sauvegarde pour l’instant.'}</p>
    </section>
    <section class="panel"><h3>Clé TMDB</h3>
      <p>Elle permet d’afficher le catalogue. ${Sync.token ? 'Elle est rangée avec ton journal synchronisé : tes autres appareils la récupèrent tout seuls.' : 'Elle reste sur cet appareil.'}</p>
      <form class="row" data-keyform>
        <input class="input" style="flex:1 1 260px" id="setKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Clé d'API TMDB" value="${esc(S.key)}" aria-label="Clé TMDB">
        <button class="btn" type="button" id="showKey">Afficher</button>
        <button class="btn primary" type="submit">Vérifier et enregistrer</button>
        <p class="key-status ${S.key ? 'ok' : ''}" style="flex-basis:100%;margin:0">${S.key ? 'Une clé est enregistrée.' : 'Aucune clé pour l’instant.'}</p>
      </form>
    </section>
    <section class="panel"><h3>Pays pour « Où le regarder » et « En salle »</h3>
      <div class="seg" role="group" aria-label="Pays">${[['FR', 'France'], ['US', 'États-Unis']].map(([k, l]) => `<button type="button" data-region="${k}" aria-pressed="${S.prefs.region === k}">${l}</button>`).join('')}</div>
    </section>
    <section class="panel"><h3>Effacer mes données</h3>
      <p>Supprime le journal et la liste à voir de cet appareil. Exporte une sauvegarde avant si tu veux les garder.</p>
      <button class="btn danger" id="wipe">Tout effacer</button>
    </section>
    <section class="panel about">
      <img src="https://www.themoviedb.org/assets/2/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg" alt="TMDB">
      <p>Ce produit utilise l’API TMDB mais n’est ni approuvé ni certifié par TMDB. Fiches, affiches et casting : The Movie Database. Offres de streaming : JustWatch. Bandes-annonces : YouTube.</p>
    </section>
  </div>`;
  $('#showKey', v).onclick = (e) => { const i = $('#setKey', v); i.type = i.type === 'password' ? 'text' : 'password'; e.currentTarget.textContent = i.type === 'password' ? 'Afficher' : 'Masquer'; };
  $$('[data-region]', v).forEach((b) => (b.onclick = () => { S.prefs.region = b.dataset.region; savePrefs(); S.cache.clear(); viewSettings(v); toast('Pays enregistré'); }));
  $('#importBtn', v).onclick = () => $('#importFile').click();
  const wipe = $('#wipe', v);
  wipe.onclick = () => {
    if (!wipe.classList.contains('armed')) { wipe.classList.add('armed'); wipe.textContent = 'Confirmer : tout effacer'; setTimeout(() => { if (wipe.isConnected) { wipe.classList.remove('armed'); wipe.textContent = 'Tout effacer'; } }, 3500); return; }
    const backup = JSON.parse(JSON.stringify(S.data));
    Object.keys(S.data.films).forEach(forget); save(); viewSettings(v);
    toast('Données effacées', '', { label: 'Annuler', fn: () => { Object.values(backup.films).forEach(restore); save(); viewSettings(v); } });
  };
}
document.addEventListener('click', async (e) => {
  if (!e.target.closest('[data-export]')) return;
  const json = JSON.stringify({ app: 'Pellicule', exportedAt: new Date().toISOString(), ...S.data }, null, 1);
  const name = `pellicule-sauvegarde-${todayISO()}.json`;
  const file = new File([json], name, { type: 'application/json' });
  let done = false;
  try {
    if (navigator.canShare?.({ files: [file] }) && /iPhone|iPad|Android/i.test(navigator.userAgent)) { await navigator.share({ files: [file], title: name }); done = true; }
  } catch (err) { if (err?.name === 'AbortError') return; }
  if (!done) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  S.data.meta.lastBackup = Date.now(); save();
  toast('Sauvegarde exportée');
  if (S.view === 'reglages' || S.view === 'journal') renderView({ view: S.view });
});
$('#importFile').addEventListener('change', async (e) => {
  const file = e.target.files?.[0]; e.target.value = '';
  if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    if (!d || typeof d.films !== 'object') throw new Error();
    let added = 0, updated = 0;
    for (const [id, f] of Object.entries(d.films)) {
      if (!f || !f.id || !f.title) continue;
      const cur = S.data.films[id];
      if (!cur) { restore(f); added++; }
      else if ((f.updatedAt || 0) > (cur.updatedAt || 0)) { S.data.films[id] = f; updated++; }
    }
    save();
    toast(`Import terminé : ${added} ajouté${added > 1 ? 's' : ''}, ${updated} mis à jour`);
    renderView({ view: S.view });
  } catch { toast('Ce fichier n’est pas une sauvegarde Pellicule valide.', 'err'); }
});

/* ================= Synchronisation (fichier secret sur GitHub) ================= */
const GH_KEY = 'pellicule.gh', GIST_KEY = 'pellicule.gist', SYNCED_KEY = 'pellicule.synced';
const GIST_FILE = 'pellicule.json';
const lsGet = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const lsSet = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} };
const Sync = { token: lsGet(GH_KEY), gist: lsGet(GIST_KEY), last: +lsGet(SYNCED_KEY) || 0, state: 'idle', error: '', timer: null, running: null, again: false };

async function gh(path, opts = {}) {
  let r;
  try {
    r = await fetch('https://api.github.com' + path, {
      ...opts,
      cache: 'no-store',
      headers: { Authorization: 'Bearer ' + Sync.token, Accept: 'application/vnd.github+json', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    });
  } catch { throw new ApiError('offline', 'Pas de connexion : la synchro reprendra toute seule.'); }
  if (r.status === 401) throw new ApiError('badtoken', 'GitHub refuse la clé de synchronisation. Recolle-la dans Réglages.');
  if (r.status === 404) throw new ApiError('notfound', 'Introuvable sur GitHub.');
  if (r.status === 403 || r.status === 429) throw new ApiError('rate', 'GitHub demande de patienter un peu.');
  if (!r.ok) throw new ApiError('http', `GitHub a répondu ${r.status}.`);
  return r.status === 204 ? null : r.json();
}
const payload = () => JSON.stringify({ app: 'Pellicule', version: 1, savedAt: new Date().toISOString(), films: S.data.films, deleted: S.data.deleted, meta: S.data.meta, settings: { tmdbKey: S.key || '', region: S.prefs.region } });
async function findOrCreateGist() {
  const list = await gh('/gists?per_page=100');
  const hit = (list || []).find((g) => g.files && g.files[GIST_FILE]);
  if (hit) return hit.id;
  const g = await gh('/gists', { method: 'POST', body: JSON.stringify({ description: 'Pellicule : mon journal de films (synchronisation automatique, ne pas modifier à la main)', public: false, files: { [GIST_FILE]: { content: payload() } } }) });
  return g.id;
}
function mergeRemote(remote) {
  const loc = S.data;
  const ids = new Set([...Object.keys(loc.films), ...Object.keys(remote.films || {}), ...Object.keys(loc.deleted), ...Object.keys(remote.deleted || {})]);
  const films = {}, deleted = {};
  const stamp = (f) => (f ? f.updatedAt || f.addedAt || 0 : -1);
  for (const id of ids) {
    const a = loc.films[id], b = remote.films?.[id];
    const best = stamp(b) > stamp(a) ? b : a;
    const gone = Math.max(loc.deleted[id] || 0, remote.deleted?.[id] || 0);
    if (best && stamp(best) >= gone) films[id] = best;
    else if (gone) deleted[id] = gone;
  }
  loc.films = films; loc.deleted = deleted;
  if ((remote.meta?.lastBackup || 0) > (loc.meta.lastBackup || 0)) loc.meta.lastBackup = remote.meta.lastBackup;
  const rk = remote.settings?.tmdbKey;
  if (rk && !S.key) { S.key = rk; lsSet(KEY_KEY, rk); S.cache.clear(); return true; }
  return false;
}
const fingerprint = (d, key) => JSON.stringify([Object.keys(d.films || {}).sort().map((k) => [k, d.films[k].updatedAt || d.films[k].addedAt || 0]), Object.keys(d.deleted || {}).sort().map((k) => [k, d.deleted[k]]), key || '']);

function setSyncState(state, error = '') {
  Sync.state = state; Sync.error = error;
  const link = $('.settings-link');
  if (link) link.dataset.sync = state === 'err' ? 'err' : '';
  const el = $('#syncStatus');
  if (el) { el.className = 'key-status ' + (state === 'err' ? 'err' : state === 'idle' ? 'ok' : ''); el.textContent = syncStatusText(); }
}
function syncStatusText() {
  if (!Sync.token) return '';
  if (Sync.state === 'busy') return 'Synchronisation en cours…';
  if (Sync.state === 'err') return Sync.error;
  if (!Sync.last) return 'Pas encore synchronisé.';
  const s = Math.round((Date.now() - Sync.last) / 1000);
  const ago = s < 60 ? 'à l’instant' : s < 3600 ? `il y a ${Math.round(s / 60)} min` : s < 86400 ? `il y a ${Math.round(s / 3600)} h` : 'le ' + fmtDate(new Date(Sync.last).toISOString().slice(0, 10));
  return `Synchronisé ${ago}.`;
}
function scheduleSync(delay = 1500) {
  if (!Sync.token) return;
  clearTimeout(Sync.timer);
  Sync.timer = setTimeout(() => { Sync.timer = null; syncNow({ quiet: true }); }, delay);
}
function syncNow({ quiet = false } = {}) {
  if (!Sync.token) return Promise.resolve();
  if (Sync.running) { Sync.again = true; return Sync.running; }
  Sync.running = (async () => {
    setSyncState('busy');
    let pulled = false;
    try {
      if (!Sync.gist) { Sync.gist = await findOrCreateGist(); lsSet(GIST_KEY, Sync.gist); }
      let g;
      try { g = await gh('/gists/' + Sync.gist); }
      catch (e) { if (e.code !== 'notfound') throw e; Sync.gist = await findOrCreateGist(); lsSet(GIST_KEY, Sync.gist); g = await gh('/gists/' + Sync.gist); }
      const file = g.files?.[GIST_FILE];
      let remote = null;
      if (file) {
        const txt = file.truncated ? await (await fetch(file.raw_url, { cache: 'no-store' })).text() : file.content;
        try { remote = JSON.parse(txt); } catch { remote = null; }
      }
      const before = fingerprint(S.data, S.key);
      if (remote) pulled = mergeRemote(remote) || fingerprint(S.data, S.key) !== before;
      save({ local: true });
      if (!remote || fingerprint(remote, remote.settings?.tmdbKey) !== fingerprint(S.data, S.key)) {
        await gh('/gists/' + Sync.gist, { method: 'PATCH', body: JSON.stringify({ files: { [GIST_FILE]: { content: payload() } } }) });
      }
      Sync.last = Date.now(); lsSet(SYNCED_KEY, String(Sync.last));
      setSyncState('idle');
      if (pulled && $('#sheet').hidden && !document.activeElement?.matches('input, textarea, select')) { lastViewKey = null; route(); }
      return { pulled };
    } catch (e) {
      setSyncState('err', e.message || 'La synchronisation a échoué.');
      if (!quiet) toast(e.message || 'La synchronisation a échoué.', 'err');
      throw e;
    } finally {
      Sync.running = null;
      if (Sync.again) { Sync.again = false; setTimeout(() => syncNow({ quiet: true }).catch(() => {}), 300); }
    }
  })();
  return Sync.running;
}

function syncPanelHTML() {
  if (!Sync.token) {
    return `<section class="panel" id="syncPanel"><h3>Synchronisation</h3>
      <p>Active-la pour que ton journal s’enregistre tout seul, à chaque modification, dans un fichier secret de ton compte GitHub (gratuit). Tu le retrouves sur l’iPhone, l’ordinateur ou un nouveau téléphone. Ta clé TMDB voyage avec lui.</p>
      <ol class="steps">
        <li>Connecte-toi sur <a href="https://github.com/login" target="_blank" rel="noopener">github.com</a> (ou crée un compte gratuit).</li>
        <li>Ouvre <a href="https://github.com/settings/tokens/new?scopes=gist&amp;description=Pellicule" target="_blank" rel="noopener">cette page de création de clé</a>. Laisse « gist » coché, choisis l’expiration « No expiration », puis clique sur « Generate token » en bas.</li>
        <li>Copie la clé (elle commence par <code>ghp_</code>) et colle-la ici. Fais pareil sur chaque appareil, une seule fois.</li>
      </ol>
      <form class="row" data-syncform>
        <input class="input" style="flex:1 1 260px" id="ghToken" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Clé GitHub (ghp_…)" aria-label="Clé GitHub">
        <button class="btn primary" type="submit">Activer la synchronisation</button>
        <p class="key-status" id="syncStatus" style="flex-basis:100%;margin:0"></p>
      </form></section>`;
  }
  return `<section class="panel" id="syncPanel"><h3>Synchronisation</h3>
    <p>Activée sur cet appareil. Chaque modification est envoyée toute seule sur ton compte GitHub, et l’appli récupère celles de tes autres appareils à chaque ouverture.</p>
    <div class="row">
      <button class="btn primary" type="button" id="syncNowBtn">Synchroniser maintenant</button>
      <button class="btn danger" type="button" id="syncOff">Désactiver sur cet appareil</button>
    </div>
    <p class="key-status ${Sync.state === 'err' ? 'err' : 'ok'}" id="syncStatus" style="margin:10px 0 0">${esc(syncStatusText())}</p>
    ${Sync.gist ? `<p class="credit">Le fichier : <a href="https://gist.github.com/${esc(Sync.gist)}" target="_blank" rel="noopener">voir sur GitHub</a>. Ne le modifie pas à la main.</p>` : ''}
  </section>`;
}
document.addEventListener('submit', async (ev) => {
  const f = ev.target.closest('[data-syncform]');
  if (!f) return;
  ev.preventDefault();
  const st = $('#syncStatus'), btn = f.querySelector('button[type=submit]');
  const tok = f.querySelector('input').value.trim();
  if (!tok) { st.className = 'key-status err'; st.textContent = 'Colle d’abord ta clé GitHub.'; return; }
  btn.disabled = true; st.className = 'key-status'; st.textContent = 'Connexion à GitHub…';
  Sync.token = tok; Sync.gist = '';
  try {
    await gh('/gists?per_page=1');
    lsSet(GH_KEY, tok);
    const before = seenFilms().length + wlFilms().length;
    await syncNow();
    const after = seenFilms().length + wlFilms().length;
    toast(after > before ? `Synchronisation activée : ${after - before} film${after - before > 1 ? 's' : ''} récupéré${after - before > 1 ? 's' : ''}` : 'Synchronisation activée');
    lastViewKey = null; route();
  } catch (e) {
    Sync.token = ''; Sync.gist = ''; lsSet(GH_KEY, ''); lsSet(GIST_KEY, '');
    st.className = 'key-status err';
    st.textContent = e.code === 'badtoken' ? 'GitHub refuse cette clé. Vérifie qu’elle est complète et que « gist » était coché.' : e.message;
    btn.disabled = false;
  }
});
document.addEventListener('click', (e) => {
  if (e.target.closest('#syncNowBtn')) { syncNow().then(() => toast('Synchronisé')).catch(() => {}); return; }
  const off = e.target.closest('#syncOff');
  if (!off) return;
  if (!off.classList.contains('armed')) { off.classList.add('armed'); off.textContent = 'Confirmer la désactivation'; setTimeout(() => { if (off.isConnected) { off.classList.remove('armed'); off.textContent = 'Désactiver sur cet appareil'; } }, 3500); return; }
  Sync.token = ''; Sync.gist = ''; lsSet(GH_KEY, ''); lsSet(GIST_KEY, ''); setSyncState('idle');
  toast('Synchronisation désactivée ici. Ton journal reste sur cet appareil et sur GitHub.');
  lastViewKey = null; route();
});
// Récupère les changements à l'ouverture, au retour dans l'appli et au retour du réseau.
let lastWake = 0;
document.addEventListener('visibilitychange', () => {
  if (!Sync.token) return;
  if (document.visibilityState === 'hidden' && Sync.timer) { clearTimeout(Sync.timer); Sync.timer = null; syncNow({ quiet: true }).catch(() => {}); }
  if (document.visibilityState === 'visible' && Date.now() - lastWake > 15000) { lastWake = Date.now(); syncNow({ quiet: true }).catch(() => {}); }
});
window.addEventListener('online', () => syncNow({ quiet: true }).catch(() => {}));
setInterval(() => { const el = $('#syncStatus'); if (el && Sync.token && Sync.state === 'idle') el.textContent = syncStatusText(); }, 30000);

/* ================= Démarrage ================= */
window.addEventListener('hashchange', route);
window.route = route;
route();
// À l'ouverture : les films encore notés sur 5 s'affichent un par un pour être renotés sur 10
// (après la synchro, pour ne pas redemander une note déjà donnée sur un autre appareil).
const askRenote = () => {
  const ids = renoteIds();
  if (!ids.length || !$('#sheet').hidden || ($('#rq') && !$('#rq').hidden)) return;
  openRateQueue(ids, { title: 'Nouveau : les notes passent sur 10', intro: `${ids.length} film${ids.length > 1 ? 's' : ''} à renoter. Ton ancienne note sur 5 est rappelée pour t’aider. « Plus tard » pour reprendre depuis ton journal.` });
};
if (Sync.token) { lastWake = Date.now(); syncNow({ quiet: true }).catch(() => {}).finally(() => setTimeout(askRenote, 400)); }
else setTimeout(askRenote, 400);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
