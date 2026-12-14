/* Лиды без сайта: загрузка базы по городам, карточки с контактами */
(function () {
  'use strict';

  var PAGE = 48;
  var DATA = 'data/';
  var state = { items: [], shown: PAGE, cat: 'all', city: '', manifest: [], filter: 'all', site: 'no', query: '', sortField: 'reviews', sortDir: 'desc' };
  var SENT_KEY = 'leads:sent';
  var PAGE = 48;

  // категории, которые не нужны в базе
  var EXCLUDE = ['ателье','пошив одежды','ремонт одежды','ветеринар','ветклиник','оптик','зоомагазин','магазин одежды','магазины одежды'];

  // соцсети, taplink и агрегаторы не считаются своим сайтом
  var NOT_SITE = ['vk.com','vk.ru','vk.link','instagram.com','taplink.cc','dikidi.net','dikidi.ru','linktr.ee','wa.me','t.me','ok.ru','youtube.com','youtu.be','google.com','2gis.ru','2gis.com'];

  function siteHost(url) {
    try { return String(url || '').replace(/^https?:\/\//,'').replace(/^www\./,'').split('/')[0].toLowerCase(); }
    catch (e) { return ''; }
  }
  function isRealSite(url) {
    var host = siteHost(url);
    if (!host) return false;
    return !NOT_SITE.some(function (d) { return host === d || host.endsWith('.' + d); });
  }
  function prepareItems(items) {
    var seen = {};
    var out = [];
    (items || []).forEach(function (x) {
      var cats = (x.categories || []).map(function (c) { return String(c || '').toLowerCase(); });
      if (cats.some(function (c) { return EXCLUDE.some(function (e) { return c.indexOf(e) !== -1; }); })) return;
      if (x.has_site && !isRealSite(x.site)) {
        if (x.site) {
          x.contacts = (x.contacts || []).concat([{ type: 'link', label: 'Ссылка', url: x.site, title: x.site }]);
        }
        x.has_site = false;
        x.site = '';
        x.social_only = true;
      }
      if (!x.has_site) x.site = '';
      var key = normalizeName(x.name) + '|' + normalizeName(x.address || '');
      var prev = seen[key];
      if (!prev || (x.reviews || 0) > (prev.reviews || 0)) seen[key] = x;
    });
    Object.keys(seen).forEach(function (k) { out.push(seen[k]); });
    return out;
  }

  function readSent() {
    try { return JSON.parse(localStorage.getItem(SENT_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function writeSent(map) {
    try { localStorage.setItem(SENT_KEY, JSON.stringify(map)); } catch (e) { /* ignore */ }
  }
  var sent = readSent();

  function isSent(x) { return !!sent[x.id]; }

  var el = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function setStatus(text) {
    var box = el('status');
    if (!text) { box.classList.remove('on'); return; }
    box.classList.add('on');
    el('status-text').textContent = text;
  }

  function showError(text) {
    var box = el('error');
    box.classList.add('on');
    box.textContent = text;
    setStatus('');
  }

  function clearError() { el('error').classList.remove('on'); }

  function fetchJson(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function normalizeName(s) { return String(s || '').trim().toLowerCase(); }

  function findCity(name) {
    var q = normalizeName(name);
    if (!q) return null;
    return state.manifest.find(function (c) {
      return normalizeName(c.name) === q || normalizeName(c.slug) === q;
    }) || state.manifest.find(function (c) {
      return normalizeName(c.name).indexOf(q) === 0;
    }) || null;
  }

  /* ---------- фильтрация и сортировка ---------- */
  function visible() {
    var q = state.query.toLowerCase();
    var list = state.items.filter(function (x) {
      if (state.cat !== 'all' && (x.categories || []).indexOf(state.cat) === -1) return false;
      if (state.site === 'no' && x.has_site) return false;
      if (state.site === 'yes' && !x.has_site) return false;
      if (q && (x.name + ' ' + (x.address || '')).toLowerCase().indexOf(q) === -1) return false;
      if (state.filter === 'unsent') return !isSent(x);
      if (state.filter === 'sent') return isSent(x);
      return true;
    });
    var field = state.sortField;
    var dir = state.sortDir === 'asc' ? 1 : -1;
    list.sort(function (a, b) {
      var r = 0;
      if (field === 'name') r = a.name.localeCompare(b.name, 'ru');
      else if (field === 'category') {
        r = ((a.categories || [])[0] || '').localeCompare((b.categories || [])[0] || '', 'ru') ||
          a.name.localeCompare(b.name, 'ru');
      }
      else if (field === 'rating') r = (a.rating || 0) - (b.rating || 0) || (a.reviews || 0) - (b.reviews || 0);
      else if (field === 'phone') r = Number(!!(a.phones && a.phones.length)) - Number(!!(b.phones && b.phones.length));
      else r = (a.reviews || 0) - (b.reviews || 0) || (a.rating || 0) - (b.rating || 0);
      if (!r && field !== 'name') r = a.name.localeCompare(b.name, 'ru');
      return r * dir;
    });
    return list;
  }

  function plural(n, forms) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    if (b === 1) return forms[0];
    return forms[2];
  }

  /* ---------- карточка ---------- */
  function card(x) {
    var rows = [];

    if (x.phones && x.phones.length) {
      var phones = x.phones.map(function (p) {
        return '<a href="tel:' + esc(String(p).replace(/[^\d+]/g, '')) + '">' + esc(p) + '</a>';
      }).join('<span class="sep">, </span>');
      rows.push('<div class="row"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round"><path d="M5 4h3l2 5-2.5 1.5a12 12 0 0 0 6 6L15 14l5 2v3a2 2 0 0 1-2.2 2A16 16 0 0 1 3 6.2 2 2 0 0 1 5 4Z"/></svg><span>' + phones + '</span></div>');
    }
    if (x.hours) {
      rows.push('<div class="row"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg><span>' + esc(x.hours) + '</span></div>');
    }
    if (x.address) {
      rows.push('<div class="row"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round"><path d="M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11Z"/><circle cx="12" cy="10" r="2.5"/></svg><span>' + esc(x.address) + '</span></div>');
    }

    var rating = '';
    if (x.rating) {
      rating = '<span class="rating"><b>' + String(x.rating).replace('.', ',') + '</b> · ' +
        (x.reviews || 0) + ' ' + plural(x.reviews || 0, ['отзыв', 'отзыва', 'отзывов']) + '</span>';
    }

    if (x.email) {
      rows.push('<div class="row"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="m4 7 8 6 8-6"/></svg><a href="mailto:' + esc(x.email) + '">' + esc(x.email) + '</a></div>');
    }

    var contacts = (x.contacts || []).map(function (c) {
      return '<a class="contact contact-' + esc(c.type) + '" href="' + esc(c.url) + '" target="_blank" rel="noopener" title="' + esc(c.title || c.label) + '">' + esc(c.label) + '</a>';
    }).join('');

    var done = isSent(x) ? ' on' : '';
    var site = x.has_site ? ' lead-site' : '';
    var tagText = x.has_site ? 'сайт есть' : (x.social_only ? 'только соцсеть' : 'нет сайта');
    if ((x.sources_count || 1) > 1) tagText = '✓ ' + x.sources_count + ' источника';
    var tagClass = x.has_site ? ' tag-site' : (x.social_only ? ' tag-social' : '');
    if ((x.sources_count || 1) > 1) tagClass = ' tag-verified';

    return '<article class="lead' + done + site + '" data-id="' + esc(x.id) + '">' +
      '<div class="lead-top"><h3>' + esc(x.name) + '</h3><span class="tag' + tagClass + '">' + tagText + '</span></div>' +
      '<div class="lead-meta"><span class="cat">' + esc((x.categories || [])[0] || '') + '</span>' + rating + '</div>' +
      '<div class="rows">' + rows.join('') + '</div>' +
      (contacts ? '<div class="contacts">' + contacts + '</div>' : '') +
      '<div class="lead-links">' + (x.site ? '<a href="' + esc(x.site) + '" target="_blank" rel="noopener">Сайт</a>' : '') +
      '<a href="' + esc(x.yandex) + '" target="_blank" rel="noopener">Яндекс Карты</a>' +
      '<a href="https://yandex.ru/maps/?text=' + encodeURIComponent(x.name + ' ' + (x.address || '')) + '" target="_blank" rel="noopener">Маршрут</a>' +
      '<button class="send' + done + '" data-send="' + esc(x.id) + '">' + (isSent(x) ? 'отправлено' : 'отметить отправленным') + '</button></div>' +
      '</article>';
  }

  /* ---------- рендер ---------- */
  function render() {
    var list = visible();
    var box = el('results');

    el('stats').hidden = false;
    el('s-total').textContent = list.length;
    var noSite = el('s-nosite') || el('s-social');
    if (noSite) noSite.textContent = list.filter(function (x) { return !x.has_site; }).length;
    el('s-phone').textContent = list.filter(function (x) { return x.phones && x.phones.length; }).length;
    var sentEl = el('s-sent') || el('s-cats');
    if (sentEl) sentEl.textContent = list.filter(isSent).length;
    var fc = el('f-count');
    if (fc) fc.textContent = String((state.site !== 'all' ? 1 : 0) + (state.filter !== 'all' ? 1 : 0) + (state.cat !== 'all' ? 1 : 0) + (state.query ? 1 : 0));
    var found = el('found');
    if (found) found.textContent = list.length + ' ' + plural(list.length, ['место','места','мест']);

    if (!list.length) {
      box.innerHTML = '<div class="empty">Ничего не нашлось. Смените категорию.</div>';
      el('more-wrap').hidden = true;
      return;
    }
    box.innerHTML = list.slice(0, state.shown).map(card).join('');
    el('more-wrap').hidden = list.length <= state.shown;
    el('more').textContent = 'Показать ещё (' + (list.length - state.shown) + ')';
  }

  function renderFilters() {
    var counts = {};
    state.items.forEach(function (x) {
      var c = (x.categories || [])[0];
      if (!c) return;
      counts[c] = (counts[c] || 0) + 1;
    });
    var chips = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, 16);
    var html = '<button class="chip' + (state.cat === 'all' ? ' on' : '') + '" data-cat="all">все <i>' + state.items.length + '</i></button>';
    chips.forEach(function (c) {
      html += '<button class="chip' + (state.cat === c ? ' on' : '') + '" data-cat="' + esc(c) + '">' + esc(c) + ' <i>' + counts[c] + '</i></button>';
    });
    html += '<button class="chip chip-csv" id="csv">Скачать CSV</button>';

    var sites = '<button class="chip' + (state.site === 'all' ? ' on' : '') + '" data-site="all">все <i>' + state.items.length + '</i></button>' +
      '<button class="chip' + (state.site === 'no' ? ' on' : '') + '" data-site="no">без сайта <i>' + state.items.filter(function (x) { return !x.has_site; }).length + '</i></button>' +
      '<button class="chip' + (state.site === 'yes' ? ' on' : '') + '" data-site="yes">с сайтом <i>' + state.items.filter(function (x) { return x.has_site; }).length + '</i></button>';
    var siteBox = el('site-filters');
    if (siteBox) siteBox.innerHTML = sites;

    var status = '<button class="chip' + (state.filter === 'all' ? ' on' : '') + '" data-filter="all">все</button>' +
      '<button class="chip' + (state.filter === 'unsent' ? ' on' : '') + '" data-filter="unsent">не отправлено <i>' + state.items.filter(function (x) { return !isSent(x); }).length + '</i></button>' +
      '<button class="chip' + (state.filter === 'sent' ? ' on' : '') + '" data-filter="sent">отправлено <i>' + state.items.filter(isSent).length + '</i></button>';

    el('filters').innerHTML = html;
    var sf = el('status-filters');
    if (sf) sf.innerHTML = status;
  }

  function downloadCsv() {
    var rows = [['Название', 'Категория', 'Адрес', 'Телефон', 'Почта', 'Часы', 'Рейтинг', 'Отзывов', 'Соцсети', 'Отправлено', 'Яндекс Карты']];
    visible().forEach(function (x) {
      rows.push([
        x.name,
        (x.categories || []).join(' / '),
        x.address,
        (x.phones || []).join(', '),
        x.email || '',
        x.hours,
        x.rating,
        x.reviews,
        (x.contacts || []).map(function (c) { return c.label + ': ' + c.url; }).join(' | '),
        isSent(x) ? 'да' : 'нет',
        x.yandex
      ]);
    });
    var csv = rows.map(function (r) {
      return r.map(function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }).join(';');
    }).join('\r\n');
    var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'leads-' + (state.city || 'city') + '.csv';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  /* ---------- загрузка города ---------- */
  function loadCity(name) {
    var city = findCity(name);
    if (!city) {
      var known = state.manifest.map(function (c) { return c.name; }).join(', ');
      showError('Города «' + name + '» пока нет в базе. Собраны: ' + (known || 'пока ни одного') +
        '. Чтобы добавить, запустите парсер: python3 parser.py --city-name "' + name + '" --city-slug slug.');
      return;
    }
    clearError();
    setStatus('Загружаю ' + city.name + '…');

    fetchJson(DATA + city.file).then(function (data) {
      state.city = data.city;
      state.items = prepareItems(data.items || []);
      state.shown = PAGE;
      el('city').value = data.city;
      setStatus('');
      if (!state.items.length) {
        showError('В базе нет организаций без сайта по этому городу.');
        return;
      }
      renderFilters();
      render();
      closeSide();
      window.history.replaceState(null, '', '?city=' + encodeURIComponent(city.slug));
    }).catch(function (err) {
      showError('Не получилось загрузить файл города: ' + err.message);
    });
  }

  /* ---------- старт ---------- */
  fetchJson(DATA + 'index.json').then(function (manifest) {
    state.manifest = manifest.cities || [];
    el('city-list').innerHTML = state.manifest.map(function (c) {
      return '<option value="' + esc(c.name) + '">' + c.count + ' мест</option>';
    }).join('');

    var params = new URLSearchParams(window.location.search);
    var fromUrl = params.get('city');
    var start = fromUrl && findCity(fromUrl) ? findCity(fromUrl).name
      : (state.manifest[0] ? state.manifest[0].name : '');
    if (!start) {
      setStatus('');
      showError('База пустая. Запустите парсер, чтобы собрать первый город.');
      return;
    }
    el('city').value = start;
    loadCity(start);
  }).catch(function () {
    setStatus('');
    showError('Не нашёл data/index.json. Запустите парсер: python3 parser.py --city-name "Курск" --city-slug kursk.');
  });

  el('search-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = (el('city').value || '').trim();
    if (!name) { showError('Введите город.'); return; }
    loadCity(name);
  });

  el('q').addEventListener('input', function () {
    state.query = el('q').value.trim();
    state.shown = PAGE;
    render();
  });

  var siteBox2 = el('site-filters');
  if (siteBox2) siteBox2.addEventListener('click', function (ev) {
    var chip = ev.target.closest('.chip');
    if (!chip) return;
    state.site = chip.dataset.site;
    state.shown = PAGE;
    [].forEach.call(siteBox2.querySelectorAll('.chip'), function (c) {
      c.classList.toggle('on', c === chip);
    });
    render();
  });

  var sortField = el('sort-field');
  if (sortField) sortField.addEventListener('change', function () {
    state.sortField = sortField.value;
    state.shown = PAGE;
    render();
  });

  var sortDir = el('sort-dir');
  function paintDir() {
    if (!sortDir) return;
    var asc = state.sortDir === 'asc';
    sortDir.textContent = asc ? '↑' : '↓';
    sortDir.setAttribute('aria-label', asc ? 'По возрастанию' : 'По убыванию');
    sortDir.title = asc ? 'По возрастанию' : 'По убыванию';
  }
  if (sortDir) sortDir.addEventListener('click', function () {
    state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
    paintDir();
    state.shown = PAGE;
    render();
  });
  paintDir();

  /* мобильные фильтры */
  var side = el('side');
  var scrim = el('scrim');
  var ft = el('filters-toggle');
  function closeSide() {
    if (!side) return;
    side.classList.remove('open');
    if (scrim) scrim.hidden = true;
    if (ft) ft.setAttribute('aria-expanded', 'false');
  }
  if (ft && side) ft.addEventListener('click', function () {
    var open = side.classList.toggle('open');
    if (scrim) scrim.hidden = !open;
    ft.setAttribute('aria-expanded', String(open));
  });
  if (scrim) scrim.addEventListener('click', closeSide);
  var sideClose = el('side-close');
  if (sideClose) sideClose.addEventListener('click', closeSide);
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSide(); });

  el('filters').addEventListener('click', function (ev) {
    var chip = ev.target.closest('.chip');
    if (!chip) return;
    if (chip.id === 'csv') { downloadCsv(); return; }
    state.cat = chip.dataset.cat;
    state.shown = PAGE;
    [].forEach.call(el('filters').querySelectorAll('.chip'), function (c) {
      if (c.dataset.cat) c.classList.toggle('on', c === chip);
    });
    render();
  });

  var statusBox = el('status-filters');
  if (statusBox) statusBox.addEventListener('click', function (ev) {
    var chip = ev.target.closest('.chip');
    if (!chip) return;
    state.filter = chip.dataset.filter;
    state.shown = PAGE;
    [].forEach.call(el('status-filters').querySelectorAll('.chip'), function (c) {
      c.classList.toggle('on', c === chip);
    });
    render();
  });

  el('results').addEventListener('click', function (ev) {
    var btn = ev.target.closest('[data-send]');
    if (!btn) return;
    var id = btn.dataset.send;
    if (sent[id]) { delete sent[id]; } else { sent[id] = Date.now(); }
    writeSent(sent);
    var card = btn.closest('.lead');
    var now = isSent({ id: id });
    card.classList.toggle('on', now);
    btn.classList.toggle('on', now);
    btn.textContent = now ? 'отправлено' : 'отметить отправленным';
    var sentEl = el('s-sent') || el('s-cats');
    if (sentEl) sentEl.textContent = state.items.filter(isSent).length;
    var sf = el('status-filters');
    var unsentChip = sf && sf.querySelector('[data-filter="unsent"] i');
    var sentChip = sf && sf.querySelector('[data-filter="sent"] i');
    if (unsentChip) unsentChip.textContent = state.items.filter(function (x) { return !isSent(x); }).length;
    if (sentChip) sentChip.textContent = state.items.filter(isSent).length;
  });

  el('more').addEventListener('click', function () {
    state.shown += PAGE;
    render();
  });
})();
