/* Живой каталог песен и очередь запросов — GitHub Pages (без фреймворков) */
(() => {
  'use strict';

  const SUPABASE_URL = 'https://nontnlbankobxgzqqcrm.supabase.co/';
  const PUBLISHABLE_KEY = 'sb_publishable_wQcUEG1BbIjmYq_R81EEDQ_9bPl2wa4';
  const SITE_BASE = 'https://dackfax.github.io/List/';
  const DEBOUNCE_MS = 150;
  const BATCH = 120;
  const HIGHLIGHT_MS = 9000;
  const QUEUE_ACTIVE_MS = 3000;
  const QUEUE_EMPTY_MS = 30000;
  const TOP_POLL_MS = 60000;
  const DEFAULT_NAME = 'Зритель';
  const DONATE_OPTIONS = [
    { icon: '🌞', num: 1, label: 'DonatePay', url: 'https://new.donatepay.ru/@dackfax' },
    { icon: '🤑', num: 2, label: 'DonationAlerts', url: 'https://www.donationalerts.com/r/dackfax' },
    { icon: '🖁', num: 3, label: 'СБП', extra: 'Т-банк', value: '+79529705023', tel: '+79529705023' },
    { icon: '🏦', num: 4, label: 'СбеР', value: '2202-2068-7360-0865' },
    { icon: '🏧', num: 5, label: 'Т-банк', value: '4377-7278-1970-1041' },
    { icon: '🎮', num: 6, label: 'GoodGame', url: 'https://goodgame.ru/DackFaX/support' },
    { icon: '🌍', num: 7, label: 'PayPal,ApplePay,Cards-EU,US,CIS,USD/EUR', url: 'https://app.lava.top/dackfax?tabId=donate' },
    { icon: '🪙', num: 8, label: 'Crypto USDT (TRON,TRC20)', value: 'TLwJNwrPLWYaCEZ3MxWFDw4Lm4UhuBtjwT' }
  ];
  const DONATE_NOTE = '🔻 СБЕР,СБП,Т-банк,lava,USDT: без оповещения на экране, пишите в чат, прочитаю.';

  const EN_RU = {
    q: 'й', w: 'ц', e: 'у', r: 'к', t: 'е', y: 'н', u: 'г', i: 'ш', o: 'щ', p: 'з',
    '[': 'х', ']': 'ъ', a: 'ф', s: 'ы', d: 'в', f: 'а', g: 'п', h: 'р', j: 'о', k: 'л',
    l: 'д', ';': 'ж', "'": 'э', z: 'я', x: 'ч', c: 'с', v: 'м', b: 'и', n: 'т', m: 'ь',
    ',': 'б', '.': 'ю'
  };
  const RU_EN = Object.fromEntries(Object.entries(EN_RU).map(([en, ru]) => [ru, en]));

  const $ = (id) => document.getElementById(id);
  const ui = {
    queueList: $('queue-list'), queueCounter: $('queue-counter'),
    pauseBanner: $('pause-banner'),
    viewerName: $('viewer-name'), saveName: $('save-name'), cooldownTimer: $('cooldown-timer'),
    searchInput: $('search-input'), searchClear: $('search-clear'),
    chipNew: $('chip-new'), chipTop: $('chip-top'),
    chipRandom: $('chip-random'), chipArtist: $('chip-artist'), chipReset: $('chip-reset'),
    viewToggle: $('view-toggle'),
    songList: $('song-list'), listEnd: $('list-end'), toTop: $('to-top'),
    toastWrap: $('toast-wrap'),
    lyricsModal: $('lyrics-modal'), lyricsTitle: $('lyrics-title'),
    lyricsArtist: $('lyrics-artist'), lyricsBody: $('lyrics-body'), lyricsClose: $('lyrics-close')
  };

  const DEFAULT_VIEWER_NAME = 'Имя';

  const state = {
    catalog: [],
    byId: new Map(),
    lyricsIndex: null,
    lyricsLoading: false,
    queue: [],
    recentSung: new Set(),
    settings: { is_accepting: true, max_queue_size: 15, max_per_user: 2, user_cooldown_sec: 180, ip_cooldown_sec: 45, repeat_cooldown_min: 90 },
    topSongs: new Map(),
    query: '',
    artist: '',
    onlyNew: false,
    topOnly: false,
    compact: localStorage.getItem('dackfax_compact') === '1',
    visibleLimit: BATCH,
    clientHash: getOrCreateHash(),
    viewerName: (() => {
      const v = (localStorage.getItem('dackfax_viewer_name') || '').trim();
      return (!v || v === DEFAULT_VIEWER_NAME) ? '' : v;
    })(),
    lastOwnOrderAt: 0,
    deepLinkId: parseHash(),
    highlightId: '',
    highlightTimer: null
  };

  function getOrCreateHash() {
    let h = localStorage.getItem('dackfax_client_hash');
    if (!h) {
      const bytes = new Uint8Array(16);
      if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(bytes);
      else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
      h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('dackfax_client_hash', h);
    }
    return h;
  }

  // Стабильный локальный хэш (используется только если прокси не передал x-forwarded-for)
  function localIpHash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function parseHash() {
    const m = /^#song=([a-f0-9]{10})$/i.exec(location.hash || '');
    return m ? m[1] : '';
  }

  function norm(s) {
    return String(s || '').toLowerCase().replace(/ё/g, 'е');
  }

  function swapLayout(s) {
    return Array.from(s, (ch) => {
      const low = ch.toLowerCase();
      if (EN_RU[low]) return EN_RU[low];
      if (RU_EN[low]) return RU_EN[low];
      return ch;
    }).join('');
  }

  function queryCandidates() {
    const raw = norm(state.query.trim());
    if (!raw) return [];
    const swapped = norm(swapLayout(state.query.trim()));
    return swapped && swapped !== raw ? [raw, swapped] : [raw];
  }

  function toast(text, kind = '') {
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.textContent = text;
    ui.toastWrap.appendChild(el);
    setTimeout(() => { el.remove(); }, 4200);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) { /* fallback ниже */ }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;left:-9999px;';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    ta.remove();
    return ok;
  }

  function headers(extra = {}) {
    return Object.assign({
      apikey: PUBLISHABLE_KEY,
      Authorization: 'Bearer ' + PUBLISHABLE_KEY
    }, extra);
  }

  async function sbGet(path, timeoutMs = 6000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(SUPABASE_URL + path, { headers: headers(), signal: ctrl.signal });
      const body = await res.text();
      if (!res.ok) {
        let msg = 'Ошибка Supabase (' + res.status + ')';
        try { const j = JSON.parse(body); msg = j.message || j.error || msg; } catch (_) {}
        throw new Error(msg);
      }
      return body ? JSON.parse(body) : [];
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchJsonLocal(path) {
    const res = await fetch(path, { cache: 'no-cache' });
    if (!res.ok) throw new Error('Не удалось загрузить ' + path);
    return res.json();
  }

  function shuffle(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function loadLyricsIndex() {
    if (state.lyricsIndex || state.lyricsLoading) return;
    state.lyricsLoading = true;
    return fetchJsonLocal('lyrics_index.json')
      .then((idx) => {
        state.lyricsIndex = idx;
        renderCatalog();
      })
      .catch(() => { /* индекс текстов недоступен — поиск по названию/исполнителю работает */ })
      .finally(() => { state.lyricsLoading = false; });
  }

  function highlightSong(id, scroll = true) {
    state.highlightId = id;
    clearTimeout(state.highlightTimer);
    state.highlightTimer = setTimeout(() => {
      state.highlightId = '';
      const el = ui.songList.querySelector('[data-song-id="' + id + '"]');
      if (el) el.classList.remove('deep-highlight');
    }, HIGHLIGHT_MS);
    const el = ui.songList.querySelector('[data-song-id="' + id + '"]');
    if (el) {
      if (scroll) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('deep-highlight');
    }
  }

  function openLyrics(song) {
    ui.lyricsTitle.textContent = song.t;
    ui.lyricsArtist.textContent = song.a;
    ui.lyricsBody.textContent = 'Загрузка текста…';
    ui.lyricsModal.hidden = false;
    document.body.style.overflow = 'hidden';
    ui.lyricsClose.focus();
    const show = () => {
      if (ui.lyricsModal.hidden) return;
      const text = state.lyricsIndex ? state.lyricsIndex[song.id] : '';
      ui.lyricsBody.textContent = text || 'Текст песни не найден';
      ui.lyricsBody.scrollTop = 0;
    };
    if (state.lyricsIndex) {
      show();
    } else {
      loadLyricsIndex().then(show);
    }
  }

  function closeLyrics() {
    ui.lyricsModal.hidden = true;
    document.body.style.overflow = '';
  }

  function matchesSong(song, candidates) {
    if (state.artist && song.a !== state.artist) return false;
    if (state.onlyNew && !song.is_new) return false;
    if (state.topOnly && !state.topSongs.has(song.id)) return false;
    if (!candidates.length) return true;

    const lyrics = state.lyricsIndex ? (state.lyricsIndex[song.id] || '') : '';
    const haystack = norm(song.t + ' ' + song.a + ' ' + (song.kw || '') + ' ' + lyrics);
    for (const cand of candidates) {
      const tokens = cand.split(/\s+/).filter(Boolean);
      if (tokens.length && tokens.every((tok) => haystack.includes(tok))) return true;
    }
    return false;
  }

  function filteredSongs() {
    const candidates = queryCandidates();
    return state.catalog.filter((s) => matchesSong(s, candidates));
  }

  function activeQueueMap() {
    const map = new Map();
    state.queue.forEach((row, i) => map.set(row.song_id, Object.assign({ order: i + 1 }, row)));
    return map;
  }

  function renderQueue() {
    const rows = state.queue.slice().sort((a, b) => {
      if (a.status === 'playing' && b.status !== 'playing') return -1;
      if (b.status === 'playing' && a.status !== 'playing') return 1;
      return (a.position || 0) - (b.position || 0) || a.id - b.id;
    });
    ui.queueCounter.textContent = rows.length + ' / ' + state.settings.max_queue_size;
    ui.pauseBanner.hidden = state.settings.is_accepting !== false;
    ui.queueList.textContent = '';
    let ownPosition = null;

    rows.forEach((row, idx) => {
      const li = document.createElement('li');
      li.className = 'queue-item' + (row.status === 'playing' ? ' playing' : '') + (row.client_hash === state.clientHash ? ' own' : '');
      const num = document.createElement('span');
      num.className = 'queue-num';
      if (row.status === 'playing') num.textContent = '▶';
      else {
        num.textContent = String(row.position || idx + 1);
        if (row.client_hash === state.clientHash) ownPosition = row.position || idx + 1;
      }
      const main = document.createElement('div');
      main.className = 'queue-main';
      const song = document.createElement('div');
      song.className = 'queue-song';
      song.textContent = (row.is_vip ? '? ' : '') + row.title;
      const artist = document.createElement('div');
      artist.className = 'queue-artist';
      artist.textContent = row.artist;
      main.append(song, artist);

      const meta = document.createElement('div');
      meta.className = 'queue-meta';
      if (row.status === 'playing') {
        const b = document.createElement('span');
        b.className = 'playing-badge';
        b.textContent = '▶ Сейчас играет';
        meta.appendChild(b);
      }
      if (row.client_hash === state.clientHash) {
        const b = document.createElement('span');
        b.className = 'own-badge';
        b.textContent = 'Ваш запрос';
        meta.appendChild(b);

        if (row.status === 'queued') {
          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'queue-cancel-btn';
          cancelBtn.textContent = 'Отменить';
          cancelBtn.addEventListener('click', () => cancelOwnRequest(row, cancelBtn));
          meta.appendChild(cancelBtn);
        }
      }
      if (row.note) {
        const note = document.createElement('span');
        note.textContent = '📝 ' + row.note;
        meta.appendChild(note);
      }
      li.append(num, main, meta);
      ui.queueList.appendChild(li);
    });
  }

  function updateCooldownDisplay() {
    const sec = state.settings.user_cooldown_sec || 0;
    const until = state.lastOwnOrderAt + sec * 1000;
    const left = Math.ceil((until - Date.now()) / 1000);
    if (state.lastOwnOrderAt && left > 0) {
      const mm = String(Math.floor(left / 60)).padStart(2, '0');
      const ss = String(left % 60).padStart(2, '0');
      ui.cooldownTimer.hidden = false;
      ui.cooldownTimer.textContent = 'Новый запрос доступен через ' + mm + ':' + ss;
    } else {
      ui.cooldownTimer.hidden = true;
    }
  }

  function renderCatalog() {
    const active = activeQueueMap();
    const list = filteredSongs();
    const show = list.slice(0, state.visibleLimit);
    ui.listEnd.hidden = show.length < list.length || list.length === 0;
    ui.songList.textContent = '';
    ui.songList.classList.toggle('compact', state.compact);

    for (const song of show) {
      const card = document.createElement('article');
      card.className = 'song-card';
      card.dataset.songId = song.id;

      const row = document.createElement('div');
      row.className = 'card-row';
      const title = document.createElement('span');
      title.className = 'song-title';
      title.textContent = song.t;
      if (song.is_new) {
        const nb = document.createElement('span');
        nb.className = 'new-badge';
        nb.textContent = '🆕';
        title.appendChild(nb);
      }
      const q = active.get(song.id);
      if (q) {
        const sb = document.createElement('span');
        sb.className = 'state-badge queued';
        sb.textContent = q.status === 'playing' ? '▶ Сейчас играет' : '⏳ Уже в очереди';
        title.appendChild(sb);
      } else if (state.recentSung.has(song.id)) {
        const sb = document.createElement('span');
        sb.className = 'state-badge sung';
        sb.textContent = '✅ Недавно пели';
        title.appendChild(sb);
      }
      const artist = document.createElement('button');
      artist.type = 'button';
      artist.className = 'song-artist';
      artist.textContent = song.a;
      artist.title = 'Показать все песни этого исполнителя';
      artist.addEventListener('click', () => {
        state.query = '';
        ui.searchInput.value = '';
        state.artist = song.a;
        state.visibleLimit = BATCH;
        updateFilterChips();
        renderCatalog();
      });
      row.append(title, artist);

      const actions = document.createElement('div');
      actions.className = 'card-actions';

      const orderBtn = document.createElement('button');
      orderBtn.type = 'button';
      orderBtn.className = 'action-btn primary';
      orderBtn.textContent = '🎸 В очередь';
      orderBtn.addEventListener('click', () => sendOrder(song, orderBtn));

      const srBtn = document.createElement('button');
      srBtn.type = 'button';
      srBtn.className = 'action-btn';
      srBtn.textContent = '📋 !sr В чат';
      srBtn.addEventListener('click', async () => {
        // Только отображаемые (цензурированные) имя и название; kw никогда не попадает в чат
        const ok = await copyText('!sr ' + song.a + ' - ' + song.t);
        if (ok) {
          srBtn.textContent = 'Скопировано ✓';
          srBtn.classList.add('copied');
          setTimeout(() => { srBtn.textContent = '📋 !sr В чат'; srBtn.classList.remove('copied'); }, 1600);
        } else {
          toast('Не удалось скопировать — проверьте доступ к буферу обмена', 'err');
        }
      });

      const linkBtn = document.createElement('button');
      linkBtn.type = 'button';
      linkBtn.className = 'action-btn';
      linkBtn.textContent = '📤 Ссылка';
      linkBtn.addEventListener('click', async () => {
        const ok = await copyText(SITE_BASE + '#song=' + song.id);
        toast(ok ? 'Ссылка на песню скопирована' : 'Не удалось скопировать ссылку', ok ? 'ok' : 'err');
      });

      const lyricsBtn = document.createElement('button');
      lyricsBtn.type = 'button';
      lyricsBtn.className = 'action-btn';
      lyricsBtn.textContent = 'Текст';
      lyricsBtn.addEventListener('click', () => openLyrics(song));

      actions.append(orderBtn, srBtn, linkBtn, lyricsBtn);
      card.append(row, actions);
      ui.songList.appendChild(card);
    }

    if (state.highlightId) {
      const marked = ui.songList.querySelector('[data-song-id="' + state.highlightId + '"]');
      if (marked) marked.classList.add('deep-highlight');
    }

    if (state.deepLinkId) {
      const id = state.deepLinkId;
      state.deepLinkId = '';
      // Сбросить фильтры, если целевая песня была скрыта
      if (list.length < state.catalog.length && !list.some((s) => s.id === id)) {
        resetFilters();
      }
      highlightSong(id);
    }
  }

  function updateFilterChips() {
    ui.chipNew.classList.toggle('active', state.onlyNew);
    ui.chipTop.classList.toggle('active', state.topOnly);
    ui.chipArtist.hidden = !state.artist;
    ui.chipArtist.textContent = state.artist ? 'Исполнитель: ' + state.artist + ' ✕' : '';
    const any = !!(state.query || state.artist || state.onlyNew || state.topOnly);
    ui.chipReset.hidden = !any;
    ui.searchClear.hidden = !state.query;
    ui.viewToggle.textContent = state.compact ? '🗂 Вид карточками' : '📋 Компактный вид';
  }

  function resetFilters() {
    state.query = '';
    state.artist = '';
    state.onlyNew = false;
    state.topOnly = false;
    state.visibleLimit = BATCH;
    ui.searchInput.value = '';
    updateFilterChips();
    renderCatalog();
  }

  async function sendOrder(song, btn) {
    if (state.settings.is_accepting === false) {
      toast('Приём запросов приостановлен', 'err');
      return;
    }
    btn.disabled = true;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    try {
      const res = await fetch(SUPABASE_URL + 'rest/v1/song_queue', {
        method: 'POST',
        headers: headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          song_id: song.id,
          artist: song.a,     // только отображаемое (цензурированное) имя
          title: song.t,      // скрытые алиасы NEVER отправляются
          viewer_name: (state.viewerName || '').trim() || DEFAULT_NAME,
          client_hash: state.clientHash,
          ip_hash: localIpHash(state.clientHash),
          status: 'queued',
          position: 0
        }),
        signal: ctrl.signal
      });
      const body = await res.text();
      if (!res.ok) {
        let msg = 'Приём заявок отклонён (' + res.status + ')';
        try { const j = JSON.parse(body); msg = j.message || j.error || msg; } catch (_) {}
        toast(msg, 'err');
      } else {
        const rows = body ? JSON.parse(body) : [];
        if (rows[0] && rows[0].status === 'blocked') {
          toast('Запрос принят', 'ok');
        } else {
          toast('🎸 Запрос принят: ' + song.a + ' — ' + song.t, 'ok');
          state.lastOwnOrderAt = Date.now();
          updateCooldownDisplay();
          await refreshQueue();
          await refreshOwnOrder();
          await refreshTopAndSung();
          scheduleQueuePoll();
        }
      }
    } catch (err) {
      const text = '!sr ' + song.a + ' - ' + song.t;
      const ok = await copyText(text);
      toast(ok
        ? 'Через сайт не получится. Скопировано «' + text + '», отправьте в чат.'
        : 'Через сайт не получится. Отправьте в чат: ' + text, 'err');
    } finally {
      clearTimeout(timer);
      btn.disabled = false;
    }
  }

  async function refreshSettings() {
    try {
      const rows = await sbGet('rest/v1/queue_settings?select=*&id=eq.1', 4000);
      if (rows[0]) state.settings = rows[0];
    } catch (_) {
      // тихо: сайт продолжит работать с последними настройками
    }
  }

  let lastQueueSig = '';

  async function refreshQueue() {
    try {
      const rows = await sbGet('rest/v1/song_queue?select=*&status=in.(queued,playing)&order=position.asc,id.asc', 4000);
      const sig = rows.map((r) => r.id + ':' + r.status + ':' + r.position).join(',');
      const changed = sig !== lastQueueSig;
      lastQueueSig = sig;
      state.queue = rows;
      renderQueue();
      if (changed) renderCatalog();
    } catch (_) {
      // тихо: оставляем последнее состояние очереди
    }
  }

  async function refreshTopAndSung() {
    try {
      const top = await sbGet('rest/v1/top_songs?select=song_id,requests&order=requests.desc&limit=20', 5000);
      state.topSongs = new Map(top.map((r) => [r.song_id, r.requests]));
    } catch (_) {}
    const mins = state.settings.repeat_cooldown_min || 0;
    if (mins > 0) {
      const since = new Date(Date.now() - mins * 60000).toISOString();
      try {
        const sung = await sbGet(
          'rest/v1/song_queue?select=song_id&status=eq.sung&or=(completed_at.gte.' + since + ',created_at.gte.' + since + ')',
          5000
        );
        state.recentSung = new Set(sung.map((r) => r.song_id));
      } catch (_) {}
    } else {
      state.recentSung = new Set();
    }
    renderCatalog();
  }

  async function refreshOwnOrder() {
    try {
      const rows = await sbGet(
        'rest/v1/song_queue?select=created_at&client_hash=eq.' + encodeURIComponent(state.clientHash) +
        '&status=not.in.(blocked,cancelled)&order=created_at.desc&limit=1', 4000
      );
      state.lastOwnOrderAt = rows[0] ? (Date.parse(rows[0].created_at) || 0) : 0;
    } catch (_) {}
    updateCooldownDisplay();
  }

  async function cancelOwnRequest(row, btn) {
    if (!row || row.status !== 'queued') return;
    const songLabel = (row.artist || '') + ' - ' + (row.title || '');
    if (!window.confirm('Убрать из очереди «' + songLabel + '» ?')) return;
    btn.disabled = true;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(SUPABASE_URL + '/rest/v1/rpc/cancel_own_request', {
        method: 'POST',
        headers: headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ p_id: row.id, p_client_hash: state.clientHash }),
        signal: ctrl.signal
      });
      const body = await res.text();
      if (!res.ok) {
        let msg = 'Не удалось отменить запрос (' + res.status + ')';
        try { const j = JSON.parse(body); msg = j.message || j.error || msg; } catch (_) {}
        toast(msg, 'err');
      } else {
        toast('Запрос отменён: ' + songLabel, 'ok');
        await refreshQueue();
        await refreshOwnOrder();
        await refreshTopAndSung();
        renderCatalog();
        scheduleQueuePoll();
      }
    } catch (_) {
      toast('Не удалось отменить запрос. Проверьте соединение.', 'err');
    } finally {
      clearTimeout(timer);
      btn.disabled = false;
    }
  }

  function loadMoreSongs() {
    if (state.visibleLimit >= filteredSongs().length) return;
    state.visibleLimit += BATCH;
    renderCatalog();
  }

  async function copyDonateValue(value) {
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        ok = true;
      }
    } catch (_) {}
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch (_) {}
    }
    toast(ok ? ('Скопировано: ' + value) : ('Не удалось скопировать: ' + value), ok ? 'ok' : 'err');
  }

  function donateRow(opt) {
    const row = document.createElement('div');
    row.className = 'donate-item';

    const text = document.createElement('div');
    text.className = 'donate-item-text';
    text.appendChild(document.createTextNode(opt.icon + ' ' + opt.num + ': '));
    if (opt.url) {
      const a = document.createElement('a');
      a.href = opt.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = opt.label;
      text.appendChild(a);
    } else {
      const label = document.createElement('span');
      label.textContent = opt.label + (opt.extra ? ' ' + opt.extra : '') + ': ';
      text.appendChild(label);
      const code = document.createElement('span');
      code.className = 'donate-code';
      code.textContent = opt.value;
      text.appendChild(code);
    }
    row.appendChild(text);

    if (opt.url) {
      const link = document.createElement('a');
      link.className = 'donate-link';
      link.href = opt.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = '↗ Открыть';
      row.appendChild(link);
    } else {
      const btn = document.createElement('button');
      btn.className = 'donate-copy';
      btn.type = 'button';
      btn.textContent = '📋 Скопировать';
      btn.addEventListener('click', () => copyDonateValue(opt.value));
      row.appendChild(btn);
      if (opt.tel) {
        const tel = document.createElement('a');
        tel.className = 'donate-link';
        tel.href = 'tel:' + opt.tel;
        tel.title = 'СБП по номеру телефона';
        tel.textContent = '📞';
        row.appendChild(tel);
      }
    }
    return row;
  }

  function renderDonateContent(container) {
    container.textContent = '';
    const list = document.createElement('div');
    list.className = 'donate-list';
    DONATE_OPTIONS.forEach((opt) => list.appendChild(donateRow(opt)));
    container.appendChild(list);
    const note = document.createElement('div');
    note.className = 'donate-note';
    note.textContent = DONATE_NOTE;
    container.appendChild(note);
  }

  function bindDonate() {
    const btn = $('donate-btn');
    const menu = $('donate-menu');
    const modal = $('donate-modal');
    const modalBody = $('donate-modal-body');
    const closeBtn = $('donate-close');
    if (!btn || !menu || !modal || !modalBody || !closeBtn) return;
    const wrap = btn.closest('.donate-wrap') || btn.parentElement;

    renderDonateContent(menu);
    renderDonateContent(modalBody);

    let hoverTimer = null;
    const canHover = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const openMenu = (delay = 0) => {
      clearTimeout(hoverTimer);
      const doOpen = () => {
        menu.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
      };
      if (delay) hoverTimer = setTimeout(doOpen, delay);
      else doOpen();
    };
    const closeMenu = (delay = 0) => {
      clearTimeout(hoverTimer);
      const doClose = () => {
        menu.hidden = true;
        btn.setAttribute('aria-expanded', 'false');
      };
      if (delay) hoverTimer = setTimeout(doClose, delay);
      else doClose();
    };
    const openModal = () => {
      closeMenu();
      modal.hidden = false;
      document.body.style.overflow = 'hidden';
      closeBtn.focus();
    };
    const closeModal = () => {
      modal.hidden = true;
      if (ui.lyricsModal.hidden) document.body.style.overflow = '';
    };

    wrap.addEventListener('mouseenter', () => { if (canHover()) openMenu(120); });
    wrap.addEventListener('mouseleave', () => { if (canHover()) closeMenu(220); });
    btn.addEventListener('click', openModal);
    modal.addEventListener('click', (e) => { if (e.target.dataset.donateClose) closeModal(); });
    closeBtn.addEventListener('click', closeModal);
    document.addEventListener('click', (e) => {
      if (!menu.hidden && !wrap.contains(e.target)) closeMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!modal.hidden) closeModal();
      else if (!menu.hidden) closeMenu();
    });
    window.addEventListener('scroll', () => closeMenu(), { passive: true });
  }

  function bindUI() {
    bindDonate();
    let debounceTimer = null;
    ui.searchInput.addEventListener('focus', loadLyricsIndex);
    ui.searchInput.addEventListener('input', () => {
      state.query = ui.searchInput.value;
      state.visibleLimit = BATCH;
      updateFilterChips();
      loadLyricsIndex();
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => renderCatalog(), DEBOUNCE_MS);
    });
    ui.searchClear.addEventListener('click', () => {
      state.query = '';
      ui.searchInput.value = '';
      state.visibleLimit = BATCH;
      updateFilterChips();
      renderCatalog();
      ui.searchInput.focus();
    });
    ui.chipNew.addEventListener('click', () => {
      state.onlyNew = !state.onlyNew;
      state.visibleLimit = BATCH;
      updateFilterChips();
      renderCatalog();
    });
    ui.chipTop.addEventListener('click', async () => {
      state.topOnly = !state.topOnly;
      state.visibleLimit = BATCH;
      updateFilterChips();
      if (state.topOnly && !state.topSongs.size) await refreshTopAndSung();
      renderCatalog();
    });
    ui.chipRandom.addEventListener('click', () => {
      const list = filteredSongs();
      if (!list.length) { toast('Нет песен по текущему фильтру', 'err'); return; }
      const pick = list[Math.floor(Math.random() * list.length)];
      const idx = state.catalog.findIndex((s) => s.id === pick.id);
      if (idx > 0) {
        state.catalog.splice(idx, 1);
        state.catalog.unshift(pick);
      }
      state.visibleLimit = Math.max(state.visibleLimit, BATCH);
      renderCatalog();
      highlightSong(pick.id, false);
    });
    ui.chipArtist.addEventListener('click', () => {
      state.artist = '';
      state.visibleLimit = BATCH;
      updateFilterChips();
      renderCatalog();
    });
    ui.chipReset.addEventListener('click', resetFilters);
    ui.viewToggle.addEventListener('click', () => {
      state.compact = !state.compact;
      localStorage.setItem('dackfax_compact', state.compact ? '1' : '0');
      updateFilterChips();
      renderCatalog();
    });
    const onNearBottom = () => {
      if (state.visibleLimit >= filteredSongs().length) return;
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 700) {
        loadMoreSongs();
        requestAnimationFrame(onNearBottom);
      }
    };
    window.addEventListener('scroll', onNearBottom, { passive: true });
    window.addEventListener('resize', onNearBottom, { passive: true });
    ui.viewerName.addEventListener('focus', () => {
      if (ui.viewerName.value.trim() === DEFAULT_VIEWER_NAME) ui.viewerName.value = '';
    });
    ui.viewerName.addEventListener('blur', () => {
      const v = ui.viewerName.value.trim();
      if (!v || v === DEFAULT_VIEWER_NAME) ui.viewerName.value = '';
    });
    ui.saveName.addEventListener('click', () => {
      const raw = ui.viewerName.value.trim();
      const name = (!raw || raw === DEFAULT_VIEWER_NAME) ? '' : raw;
      state.viewerName = name;
      if (name) localStorage.setItem('dackfax_viewer_name', name);
      else localStorage.removeItem('dackfax_viewer_name');
      ui.viewerName.value = name;
      toast(name ? ('Ник сохранён: ' + name) : 'Будет отправляться стандартное имя', 'ok');
    });
    ui.viewerName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') ui.saveName.click();
    });
    ui.lyricsClose.addEventListener('click', closeLyrics);
    ui.lyricsModal.addEventListener('click', (e) => {
      if (e.target.dataset.close) closeLyrics();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !ui.lyricsModal.hidden) closeLyrics();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        stopBackgroundPolls();
      } else {
        pollQueueTick().then(() => {
          scheduleQueuePoll();
          scheduleTopPoll();
          if (state.topSongs.size || state.queue.length) refreshTopAndSung();
        });
      }
    });
    ui.toTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    window.addEventListener('scroll', () => { ui.toTop.hidden = window.scrollY < 350; }, { passive: true });
    window.addEventListener('hashchange', () => {
      const id = parseHash();
      if (id) { state.deepLinkId = id; renderCatalog(); }
    });
  }

  let queueTimer = null;
  let topTimer = null;

  function stopBackgroundPolls() {
    clearTimeout(queueTimer); queueTimer = null;
    clearTimeout(topTimer); topTimer = null;
  }

  async function pollQueueTick() {
    if (document.visibilityState === 'hidden') return;
    if (!state.queue.length) {
      // Очереди нет: только лёгкая проверка, появился ли новый запрос
      try {
        const probe = await sbGet('rest/v1/song_queue?select=id&status=in.(queued,playing)&limit=1', 4000);
        if (probe.length) {
          await refreshSettings();
          await refreshQueue();
        }
      } catch (_) {
        // тихо: при следующем цикле попробуем снова
      }
      return;
    }
    await refreshSettings();
    await refreshQueue();
  }

  function scheduleQueuePoll() {
    clearTimeout(queueTimer);
    if (document.visibilityState === 'hidden') return;
    queueTimer = setTimeout(async () => {
      await pollQueueTick();
      scheduleQueuePoll();
    }, state.queue.length ? QUEUE_ACTIVE_MS : QUEUE_EMPTY_MS);
  }

  function scheduleTopPoll() {
    clearTimeout(topTimer);
    if (document.visibilityState === 'hidden') return;
    topTimer = setTimeout(async () => {
      if (document.visibilityState === 'hidden') return;
      if (state.topSongs.size || state.queue.length) await refreshTopAndSung();
      scheduleTopPoll();
    }, TOP_POLL_MS);
  }

  async function init() {
    ui.viewerName.value = state.viewerName || '';
    updateFilterChips();
    bindUI();
    try {
      state.catalog = shuffle(await fetchJsonLocal('catalog.json'));
      state.byId = new Map(state.catalog.map((s) => [s.id, s]));
    } catch (err) {
      toast('Ошибка загрузки catalog.json', 'err');
      return;
    }
    renderCatalog();
    await Promise.all([refreshSettings(), refreshQueue(), refreshOwnOrder(), refreshTopAndSung()]);
    renderQueue();
    renderCatalog();
    setInterval(updateCooldownDisplay, 1000);
    if (document.visibilityState !== 'hidden') {
      scheduleQueuePoll();
      scheduleTopPoll();
    }
  }

  init();
})();
