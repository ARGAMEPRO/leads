/* Лиды без сайта: загрузка базы по городам, карточки с контактами */
(function () {
  'use strict';

  var PAGE = 45;
  var DATA = 'data/';
  var state = { items: [], shown: PAGE, cat: 'all', city: '', manifest: [] };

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
    var list = state.items.filter(function (x) {
      if (state.cat === 'all') return true;
      return (x.categories || []).indexOf(state.cat) !== -1;
    });
    var sort = el('sort').value;
    list.sort(function (a, b) {
      if (sort === 'name') return a.name.localeCompare(b.name, 'ru');
      if (sort === 'category') {
        return ((a.categories || [])[0] || '').localeCompare((b.categories || [])[0] || '', 'ru') ||
          a.name.localeCompare(b.name, 'ru');
      }
      if (sort === 'rating') return (b.rating || 0) - (a.rating || 0) || (b.reviews || 0) - (a.reviews || 0);
      return (b.reviews || 0) - (a.reviews || 0) || (b.rating || 0) - (a.rating || 0);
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

    var contacts = (x.contacts || []).map(function (c) {
      return '<a class="contact contact-' + esc(c.type) + '" href="' + esc(c.url) + '" target="_blank" rel="noopener" title="' + esc(c.title || c.label) + '">' + esc(c.label) + '</a>';
    }).join('');

    return '<article class="lead">' +
      '<div class="lead-top"><h3>' + esc(x.name) + '</h3><span class="tag">нет сайта</span></div>' +
      '<div class="lead-meta"><span class="cat">' + esc((x.categories || [])[0] || '') + '</span>' + rating + '</div>' +
      '<div class="rows">' + rows.join('') + '</div>' +
      (contacts ? '<div class="contacts">' + contacts + '</div>' : '') +
      '<div class="lead-links"><a href="' + esc(x.yandex) + '" target="_blank" rel="noopener">Яндекс Карты</a>' +
      '<a href="https://yandex.ru/maps/?text=' + encodeURIComponent(x.name + ' ' + (x.address || '')) + '" target="_blank" rel="noopener">Маршрут</a></div>' +
      '</article>';
  }

  /* ---------- рендер ---------- */
  function render() {
    var list = visible();
    var box = el('results');

    el('stats').hidden = false;
    el('s-total').textContent = state.items.length;
    el('s-phone').textContent = state.items.filter(function (x) { return x.phones && x.phones.length; }).length;
    el('s-social').textContent = state.items.filter(function (x) { return x.contacts && x.contacts.length; }).length;
    el('s-cats').textContent = new Set(state.items.map(function (x) { return (x.categories || [])[0]; })).size;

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
    var chips = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, 12);
    var html = '<button class="chip on" data-cat="all">все <i>' + state.items.length + '</i></button>';
    chips.forEach(function (c) {
      html += '<button class="chip" data-cat="' + esc(c) + '">' + esc(c) + ' <i>' + counts[c] + '</i></button>';
    });
    html += '<button class="chip chip-csv" id="csv">Скачать CSV</button>';
    el('filters').innerHTML = html;
    state.cat = 'all';
  }

  function downloadCsv() {
    var rows = [['Название', 'Категория', 'Адрес', 'Телефон', 'Часы', 'Рейтинг', 'Отзывов', 'Соцсети', 'Яндекс Карты']];
    visible().forEach(function (x) {
      rows.push([
        x.name,
        (x.categories || []).join(' / '),
        x.address,
        (x.phones || []).join(', '),
        x.hours,
        x.rating,
        x.reviews,
        (x.contacts || []).map(function (c) { return c.label + ': ' + c.url; }).join(' | '),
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
      state.items = (data.items || []).filter(function (x) {
        return !(x.sites && x.sites.length) && !x.site;
      });
      state.shown = PAGE;
      el('city').value = data.city;
      setStatus('');
      if (!state.items.length) {
        showError('В базе нет организаций без сайта по этому городу.');
        return;
      }
      renderFilters();
      render();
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

  el('sort').addEventListener('change', function () {
    state.shown = PAGE;
    render();
  });

  el('filters').addEventListener('click', function (ev) {
    var chip = ev.target.closest('.chip');
    if (!chip) return;
    if (chip.id === 'csv') { downloadCsv(); return; }
    state.cat = chip.dataset.cat;
    state.shown = PAGE;
    [].forEach.call(el('filters').querySelectorAll('.chip'), function (c) {
      c.classList.toggle('on', c === chip);
    });
    render();
  });

  el('more').addEventListener('click', function () {
    state.shown += PAGE;
    render();
  });
})();
