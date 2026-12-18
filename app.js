/* ==========================================================================
   大拱 공인중개사 사무소 — 공개 웹사이트 스크립트
   · listings.json 을 읽어 매물 목록·검색·필터·정렬·상세 모달(#listing=id)을 처리
   · 외부 라이브러리 없음 (순수 바닐라 JS)
   ========================================================================== */
(function () {
  'use strict';

  var DATA_URL = 'listings.json';
  var PYEONG_PER_SQM = 3.305785;
  var PAGE_SIZE = 12;                // 목록 첫 표시 12건 · '더 보기' 1회당 +12건
  var VIEWS = ['listings', 'match', 'sell', 'office'];

  /* 사이트 설정 — 필요할 때 여기만 고치세요.
     · formEndpoint: 외부 문의 접수 엔드포인트(예: Formspree·Getform URL)를 넣으면
       문의 내용을 JSON(POST)으로 보냅니다.
     · 비워 두면 입력 내용을 자동으로 전송하지 않고, 이메일·문자·복사·전화 버튼만 보여 줍니다. */
  var SITE_CONFIG = {
    formEndpoint: '',
    officeEmail: 'sesese1101@hanmail.net',
    officePhone: '055-586-3636',
    officePhoneTel: '0555863636',
    officeMobile: '010-8702-8340',
    officeMobileTel: '01087028340'
  };

  var OFFICE_PHONE_TEL = SITE_CONFIG.officePhoneTel;
  var OFFICE_MOBILE_TEL = SITE_CONFIG.officeMobileTel;

  var PAGE_TITLE = document.title;
  var metaDescEl = document.getElementById('metaDescription');
  var PAGE_DESC = metaDescEl ? (metaDescEl.getAttribute('content') || '') : '';

  var data = null;
  var listings = [];          // 공개 중인 매물 (공개중 상태만)
  var listingById = {};
  var state = { query: '', category: '', deal: '', region: '', areaBand: '', quick: '', sort: 'newest', visible: PAGE_SIZE, renderKey: '' };
  var recentMonth = '';       // 매물 데이터에서 가장 최근 등록 월(YYYY-MM) — '최근 등록' 테마 기준
  var currentId = null;
  var currentView = 'listings';
  var lastFocusEl = null;
  var toastTimer = null;
  var renderTimer = null;
  var controlsBound = false;
  var matchState = { submitted: false, summaryText: '', payload: null, lastCriteria: null };
  var sellState = { submitted: false, summaryText: '', payload: null };
  var matchTimer = null;
  var matchVisible = PAGE_SIZE;
  var matchKey = '';
  var stickyCheck = null;

  var CAT_CLASS = {
    '공장·공장부지': 'factory',
    '전·답·임야': 'land',
    '전원주택': 'house',
    '상가·건물': 'shop',
    '주택·아파트': 'home',
    '부동산 개발': 'dev'
  };

  // 빠른 테마 칩 — 한 번에 골라 보는 프리셋 (매물 수는 목록에서 실시간 계산)
  // 분야·거래유형 드롭다운과 겹치는 값(공장·공장부지, 전·답·임야, 매매, 임대)은 넣지 않고
  // 규모·스펙·등록 시점처럼 목록에서 바로 걸러 보기 좋은 기준만 둔다.
  var THEME_DEFS = [
    { key: 'all', label: '전체', test: function () { return true; } },
    { key: 'small', label: '소형 (100평 이하)', test: function (l) { return l._pyeong > 0 && l._pyeong <= 100; } },
    { key: 'large', label: '중·대형 (100평↑)', test: function (l) { return l._pyeong > 100; } },
    { key: 'power', label: '전기·호이스트', test: function (l) { return isPowerTheme(l); } },
    { key: 'access', label: '차량·도로 접함', test: function (l) { return isAccessTheme(l); } },
    { key: 'recent', label: '최근 등록', test: function (l) { return isRecentTheme(l); } }
  ];

  function isPowerTheme(l) { return num(l.power_kw) > 0 || l.hoist === '있음'; }
  function isAccessTheme(l) { return !!(l.trailer || l.road); }
  function isRecentTheme(l) { return !!recentMonth && String(l.created_at || '').slice(0, 7) === recentMonth; }

  function $(id) { return document.getElementById(id); }

  /* ------------------------------------------------------------ formatting */

  function num(v) {
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }

  function esc(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function comma(n) {
    return Math.round(num(n)).toLocaleString('ko-KR');
  }

  // 만원 단위 숫자 → "9억원", "2억 3,725만원", "8,000만원"
  function formatManwon(v) {
    var n = Math.round(num(v));
    if (n <= 0) return '0원';
    var eok = Math.floor(n / 10000);
    var man = n % 10000;
    if (eok > 0 && man === 0) return eok.toLocaleString('ko-KR') + '억원';
    if (eok > 0) return eok.toLocaleString('ko-KR') + '억 ' + man.toLocaleString('ko-KR') + '만원';
    return n.toLocaleString('ko-KR') + '만원';
  }

  function formatSqm(v) {
    var n = Math.round(num(v) * 100) / 100;
    return n.toLocaleString('ko-KR', { maximumFractionDigits: 2 }) + '㎡';
  }

  function toPyeong(sqm) {
    return Math.round(num(sqm) / PYEONG_PER_SQM);
  }

  function formatPyeong(sqm) {
    var p = toPyeong(sqm);
    return p > 0 ? p.toLocaleString('ko-KR') + '평' : '';
  }

  function formatAreaFull(sqm) {
    var p = toPyeong(sqm);
    return p > 0 ? formatSqm(sqm) + ' (약 ' + p.toLocaleString('ko-KR') + '평)' : formatSqm(sqm);
  }

  function formatKw(v) {
    var n = Math.round(num(v) * 10) / 10;
    return n.toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + 'kW';
  }

  function formatMeter(v) {
    var n = Math.round(num(v) * 10) / 10;
    return n.toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + 'm';
  }

  // 매물 id(cw_90409308) → 고객이 읽기 쉬운 매물번호(D-90409308)
  function listingCode(id) {
    var raw = String(id === null || id === undefined ? '' : id).trim();
    var m = raw.match(/^cw_(\d+)$/i);
    if (m) return 'D-' + m[1];
    var compact = raw.replace(/^cw_/i, '').replace(/[^0-9a-z]/gi, '').toUpperCase();
    return 'D-' + (compact || raw.toUpperCase());
  }

  // 매매 + 평(평수)이 모두 있을 때만 평당가(만원) 계산
  function perPyeongValue(l) {
    if (l.deal_type !== '매매') return 0;
    var price = num(l.price);
    var pyeong = toPyeong(l._area);
    if (!(price > 0) || !(pyeong > 0)) return 0;
    return Math.round(price / pyeong);
  }

  function formatPerPyeong(l) {
    var v = perPyeongValue(l);
    return v > 0 ? '평당 ' + formatManwon(v) : '';
  }

  function trailerLabel(v) {
    if (v === '트레일러 진입 가능') return '트레일러 진입';
    if (v === '화물차까지 가능') return '화물차 가능';
    return String(v || '');
  }

  function roadLabel(v) {
    if (v === '4m 도로 접함') return '도로 4m';
    return String(v || '');
  }

  function mapSearchQuery(l) {
    if (l.region === '기타' && l.location) return '경상남도 ' + l.location;
    return ['경상남도', '함안군', l.region || '', l.location || ''].filter(Boolean).join(' ').trim();
  }

  // 지번·리·도로명 같은 상세 위치가 입력된 매물만 정확한 위치 지도로 안내한다.
  // '읍·면·동' 또는 '시·구·군 + 읍·면·동' 이름만 있으면 주변 지도로 표기한다.
  function hasDetailedLocation(l) {
    var loc = String((l && l.location) || '').trim();
    if (!loc) return false;
    if (/\d/.test(loc)) return true;
    var parts = loc.split(/\s+/).filter(Boolean);
    if (parts.some(function (p) { return /(?:리|로|길)$/.test(p); })) return true;
    return !(parts.length <= 2 && /(?:읍|면|동)$/.test(parts[parts.length - 1]));
  }

  function mapAreaLabel(l) {
    if (l.region && l.region !== '기타') return l.region;
    return l.location || l.area_label || l.region || '';
  }

  function catClass(c) { return CAT_CLASS[c] || 'etc'; }
  function dealClass(d) { return d === '임대' ? 'lease' : 'sale'; }

  /* ---------------------------------------------------------------- prepare */

  function prepareListing(raw) {
    var l = {};
    for (var k in raw) { if (Object.prototype.hasOwnProperty.call(raw, k)) l[k] = raw[k]; }

    var parts = String(l.title || '').split(' · ').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!l.headline) l.headline = parts.length >= 3 ? parts.slice(2).join(' · ') : (parts[0] || l.title || '');
    if (!l.type_label) l.type_label = parts[0] || '';
    if (!l.area_label) l.area_label = (parts.length >= 3 ? parts[1] : '') || l.location || l.region || '';

    l._code = listingCode(l.id);
    l._hay = [
      l.id, l._code, l._code.replace('-', ''), l.title, l.headline, l.type_label, l.area_label, l.category, l.deal_type,
      l.region, l.location, l.land_category, l.zoning, l.memo, l.road, l.trailer, l.hoist, l.floor
    ].join(' ').toLowerCase();
    l._area = Math.max(num(l.land_area_sqm), num(l.building_area_sqm));
    l._pyeong = toPyeong(l._area);
    l._priceKey = l.deal_type === '매매' ? num(l.price) : num(l.deposit);
    return l;
  }

  /* ----------------------------------------------------------------- render */

  function cardPriceHtml(l) {
    if (l.deal_type === '임대') {
      return '<span class="card-price lease"><span class="price-main">보증금 ' + esc(formatManwon(l.deposit)) +
        '</span><span class="price-sub">월 ' + esc(formatManwon(l.rent)) + '</span></span>';
    }
    var perPyeong = formatPerPyeong(l);
    return '<span class="card-price sale"><span class="price-main">' + esc(formatManwon(l.price)) + '</span>' +
      (perPyeong ? '<span class="price-pp">' + esc(perPyeong) + '</span>' : '') + '</span>';
  }

  function cardSpecsHtml(l) {
    var items = [];
    // 핵심 스펙 배지: 전력·층고·호이스트·진입도로/차량·지목/용도지역을 앞쪽에 배치
    if (num(l.power_kw) > 0) items.push({ key: true, text: '전력 ' + formatKw(l.power_kw) });
    if (num(l.ceiling_height_m) > 0) items.push({ key: true, text: '층고 ' + formatMeter(l.ceiling_height_m) });
    if (l.hoist === '있음') items.push({ key: true, text: '호이스트 있음' });
    if (l.trailer) items.push({ key: true, text: trailerLabel(l.trailer) });
    if (l.road) items.push({ key: true, text: roadLabel(l.road) });
    if (l.land_category) items.push({ key: true, text: '지목 ' + l.land_category });
    if (l.zoning) items.push({ key: true, text: l.zoning });
    if (num(l.land_area_sqm) > 0) items.push({ key: false, text: '대지 ' + formatPyeong(l.land_area_sqm) });
    if (num(l.building_area_sqm) > 0) items.push({ key: false, text: '건물 ' + formatPyeong(l.building_area_sqm) });
    if (l.floor) items.push({ key: false, text: '층 ' + l.floor });
    var shown = items.slice(0, 5);
    var html = shown.map(function (it) {
      return '<span class="spec-chip' + (it.key ? ' spec-key' : '') + '">' + esc(it.text) + '</span>';
    }).join('');
    if (items.length > shown.length) html += '<span class="spec-chip spec-more">+' + (items.length - shown.length) + '</span>';
    return html;
  }

  function cardHtml(l) {
    var badges = '<span class="badge badge-cat cat-' + catClass(l.category) + '">' + esc(l.category) + '</span>' +
      '<span class="badge badge-deal deal-' + dealClass(l.deal_type) + '">' + esc(l.deal_type) + '</span>';
    if (l.status === '예약중') badges += '<span class="badge badge-status">예약중</span>';

    var sub = (l.headline === l.type_label ? l.category : l.type_label) + ' · ' + l.area_label;
    var label = l.headline + ' (' + l.category + ' ' + l.deal_type + ', ' + l.area_label + ') 상세 보기';
    var code = l._code || listingCode(l.id);

    return '<a class="listing-card" href="#listing=' + encodeURIComponent(l.id) + '" data-id="' + esc(l.id) +
      '" aria-label="' + esc(label) + '">' +
      '<span class="card-badges">' + badges + '</span>' +
      '<span class="card-title">' + esc(l.headline) + '</span>' +
      '<span class="card-sub">' + esc(sub) + '</span>' +
      cardPriceHtml(l) +
      '<span class="card-specs">' + cardSpecsHtml(l) + '</span>' +
      '<span class="card-foot"><span class="card-meta"><span class="card-code">매물번호 ' + esc(code) + '</span>' +
      '<span class="card-date">' + esc(l.created_at) + ' 등록</span></span>' +
      '<span class="card-more">상세 보기 <span aria-hidden="true">→</span></span></span>' +
      '</a>';
  }

  /* ---------------------------------------------------------------- filters */

  function comparator(sort) {
    return function (a, b) {
      var r = 0;
      if (sort === 'price_desc') r = b._priceKey - a._priceKey;
      else if (sort === 'price_asc') r = a._priceKey - b._priceKey;
      else if (sort === 'area_desc') r = b._area - a._area;
      else if (sort === 'area_asc') r = a._area - b._area;
      if (r === 0) r = String(b.created_at || '').localeCompare(String(a.created_at || ''));
      if (r === 0) r = num(b.updated_at) - num(a.updated_at);
      if (r === 0) r = String(a.id).localeCompare(String(b.id));
      return r;
    };
  }

  function isFiltered() {
    return !!(String(state.query || '').trim() || state.category || state.deal || state.region || state.areaBand || state.quick);
  }

  function filteredListings() {
    var q = String(state.query || '').trim().toLowerCase();
    var tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    var out = listings.filter(function (l) {
      if (state.category && l.category !== state.category) return false;
      if (state.deal && l.deal_type !== state.deal) return false;
      if (state.region && l.region !== state.region) return false;
      if (state.areaBand === 'small' && !(l._pyeong > 0 && l._pyeong <= 100)) return false;
      if (state.areaBand === 'large' && !(l._pyeong > 100)) return false;
      if (state.quick === 'power' && !isPowerTheme(l)) return false;
      if (state.quick === 'access' && !isAccessTheme(l)) return false;
      if (state.quick === 'recent' && !isRecentTheme(l)) return false;
      for (var i = 0; i < tokens.length; i++) {
        if (l._hay.indexOf(tokens[i]) === -1) return false;
      }
      return true;
    });
    out.sort(comparator(state.sort));
    return out;
  }

  function setVal(id, value) {
    var el = $(id);
    if (!el) return;
    if (el.value !== value) el.value = value;
  }

  function updateChipRow(containerId, field) {
    var row = $(containerId);
    if (!row) return;
    var chips = row.querySelectorAll('.chip');
    for (var i = 0; i < chips.length; i++) {
      var v = chips[i].getAttribute('data-value') || '';
      chips[i].setAttribute('aria-pressed', String(v === (state[field] || '')));
    }
  }

  function syncControls() {
    setVal('searchInputDesktop', state.query);
    setVal('searchInputMobile', state.query);
    setVal('catSelect', state.category);
    setVal('dealSelect', state.deal);
    setVal('regionSelect', state.region);
    setVal('sortSelect', state.sort);
    setVal('sortSelectMobile', state.sort);
    updateChipRow('chipCategory', 'category');
    updateChipRow('chipDeal', 'deal');
    updateChipRow('chipRegion', 'region');
    updateThemeChips();

    var showReset = isFiltered() || state.sort !== 'newest';
    var rd = $('resetDesktop'); if (rd) rd.hidden = !showReset;
    var rm = $('resetMobile'); if (rm) rm.hidden = !showReset;
  }

  function render() {
    var list = filteredListings();
    var grid = $('listingGrid');
    var empty = $('emptyState');
    var countEl = $('resultCount');
    var mobCountEl = $('resultCountMobile');
    var total = listings.length;
    var filtered = isFiltered();

    // 검색어·필터·정렬이 바뀌면 12건부터 다시 표시
    var key = [state.query, state.category, state.deal, state.region, state.areaBand, state.quick, state.sort].join('\u0001');
    if (key !== state.renderKey) {
      state.renderKey = key;
      state.visible = PAGE_SIZE;
    }
    if (!(state.visible >= PAGE_SIZE)) state.visible = PAGE_SIZE;

    var shown = Math.min(state.visible, list.length);
    var slice = list.slice(0, shown);
    var remaining = list.length - shown;

    if (grid) {
      grid.innerHTML = slice.map(cardHtml).join('');
      grid.setAttribute('aria-busy', 'false');
      grid.hidden = list.length === 0;
    }
    if (empty) empty.hidden = list.length !== 0;

    var pager = $('pager');
    var moreBtn = $('loadMoreBtn');
    var pagerHint = $('pagerHint');
    if (pager) pager.hidden = remaining <= 0;
    if (moreBtn) moreBtn.textContent = '더 보기 (남은 ' + comma(remaining) + '건)';
    if (pagerHint) pagerHint.textContent = comma(shown) + ' / ' + comma(list.length) + '건 표시 중';

    var countText, mobText;
    if (filtered) {
      countText = '조건에 맞는 매물 ' + comma(list.length) + '건' +
        (remaining > 0 ? ' 중 ' + comma(shown) + '건 표시 중' : '') +
        ' (전체 ' + comma(total) + '건)';
      mobText = '검색 결과 ' + comma(list.length) + '건' +
        (remaining > 0 ? ' 중 ' + comma(shown) + '건 표시' : '') +
        ' / 전체 ' + comma(total) + '건';
    } else {
      countText = remaining > 0
        ? '전체 ' + comma(total) + '건 중 ' + comma(shown) + '건 표시 중'
        : '전체 매물 ' + comma(total) + '건';
      mobText = remaining > 0
        ? '전체 ' + comma(total) + '건 중 ' + comma(shown) + '건 표시'
        : '전체 ' + comma(total) + '건';
    }
    if (countEl) countEl.textContent = countText;
    if (mobCountEl) mobCountEl.textContent = mobText;

    syncControls();
  }

  function onLoadMore() {
    var list = filteredListings();
    if (state.visible >= list.length) return;
    state.visible += PAGE_SIZE;
    render();
  }

  function scheduleRender() {
    if (renderTimer) clearTimeout(renderTimer);
    renderTimer = setTimeout(function () { renderTimer = null; render(); }, 90);
  }

  function resetFilters() {
    state = { query: '', category: '', deal: '', region: '', areaBand: '', quick: '', sort: 'newest', visible: PAGE_SIZE, renderKey: '' };
    render();
  }

  /* ---------------------------------------------------------------- summary */

  function fillSelect(select, options, allLabel, current) {
    if (!select) return;
    var html = '<option value="">' + esc(allLabel) + '</option>';
    options.forEach(function (o) {
      html += '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>';
    });
    select.innerHTML = html;
    select.value = current || '';
    if (select.value !== (current || '')) select.value = '';
  }

  function buildChipRow(containerId, field, options, allLabel) {
    var el = $(containerId);
    if (!el) return;
    var html = '<button type="button" class="chip" data-value="" aria-pressed="true">' + esc(allLabel) + '</button>';
    options.forEach(function (o) {
      html += '<button type="button" class="chip" data-value="' + esc(o.value) + '" aria-pressed="false">' +
        esc(o.label) + ' <span class="chip-count">' + comma(o.count) + '</span></button>';
    });
    el.innerHTML = html;
    // 한 번에 상태를 맞춘다.
    void field;
    updateChipRow(containerId, field);
  }

  function activeThemeKey() {
    if (String(state.query || '').trim() || state.region) return '';
    var active = [state.category, state.deal, state.areaBand, state.quick].filter(Boolean).length;
    if (active === 0) return 'all';
    if (active > 1) return '';
    if (state.quick) return state.quick;
    if (state.areaBand === 'small') return 'small';
    if (state.areaBand === 'large') return 'large';
    return '';
  }

  function updateThemeChips() {
    var row = $('themeChips');
    if (!row) return;
    var active = activeThemeKey();
    var chips = row.querySelectorAll('.theme-chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].setAttribute('aria-pressed', String(chips[i].getAttribute('data-theme') === active));
    }
  }

  function buildThemeChips() {
    var row = $('themeChips');
    if (!row) return;
    var html = THEME_DEFS.map(function (t) {
      var count = t.key === 'all' ? listings.length : listings.filter(t.test).length;
      return '<button type="button" class="chip theme-chip" data-theme="' + t.key + '" aria-pressed="false">' +
        esc(t.label) + ' <span class="chip-count">' + comma(count) + '</span></button>';
    }).join('');
    row.innerHTML = html;
    updateThemeChips();
  }

  function applyTheme(key) {
    var preset = { query: '', category: '', deal: '', region: '', areaBand: '', quick: '' };
    if (key === 'small') preset.areaBand = 'small';
    else if (key === 'large') preset.areaBand = 'large';
    else if (key === 'power') preset.quick = 'power';
    else if (key === 'access') preset.quick = 'access';
    else if (key === 'recent') preset.quick = 'recent';
    state.query = preset.query;
    state.category = preset.category;
    state.deal = preset.deal;
    state.region = preset.region;
    state.areaBand = preset.areaBand;
    state.quick = preset.quick;
    render();
  }

  function updateSummary() {
    var active = listings.length;
    var byDeal = {}, byCat = {}, byRegion = {};
    listings.forEach(function (l) {
      byDeal[l.deal_type] = (byDeal[l.deal_type] || 0) + 1;
      byCat[l.category] = (byCat[l.category] || 0) + 1;
      byRegion[l.region] = (byRegion[l.region] || 0) + 1;
    });

    var activeEl = $('activeCount');
    if (activeEl) activeEl.textContent = comma(active);

    var dealTypes = (data.deal_types && data.deal_types.length) ? data.deal_types : ['매매', '임대'];
    var splitEl = $('heroSplit');
    if (splitEl) splitEl.textContent = dealTypes.map(function (d) { return d + ' ' + comma(byDeal[d] || 0) + '건'; }).join(' · ');

    var asOf = $('dataAsOf');
    if (asOf) {
      var gen = data.meta && data.meta.generated_at ? String(data.meta.generated_at).slice(0, 10) : '';
      asOf.textContent = gen ? ('데이터 기준 ' + gen.replace(/-/g, '.')) : '사무소 등록 매물 기준';
    }

    // 전문 분야 카드의 매물 수
    var countEls = document.querySelectorAll('[data-cat-count]');
    for (var i = 0; i < countEls.length; i++) {
      var cat = countEls[i].getAttribute('data-cat-count');
      var n = byCat[cat] || 0;
      countEls[i].textContent = n > 0 ? comma(n) + '건' : '상담 문의';
    }

    var categories = data.categories || [];
    var regions = data.regions || [];
    var deals = data.deal_types || ['매매', '임대'];

    fillSelect($('catSelect'), categories.map(function (c) {
      return { value: c, label: c + ' (' + comma(byCat[c] || 0) + ')' };
    }), '전체 분야', state.category);

    fillSelect($('dealSelect'), deals.map(function (d) {
      return { value: d, label: d + ' (' + comma(byDeal[d] || 0) + ')' };
    }), '전체', state.deal);

    fillSelect($('regionSelect'), regions.map(function (r) {
      return { value: r, label: r + ' (' + comma(byRegion[r] || 0) + ')' };
    }), '전체 지역', state.region);

    buildChipRow('chipCategory', 'category', categories.map(function (c) {
      return { value: c, label: c, count: byCat[c] || 0 };
    }), '전체');

    buildChipRow('chipDeal', 'deal', deals.map(function (d) {
      return { value: d, label: d, count: byDeal[d] || 0 };
    }), '전체');

    buildChipRow('chipRegion', 'region', regions.map(function (r) {
      return { value: r, label: r, count: byRegion[r] || 0 };
    }), '전체');

    buildThemeChips();

    // 모바일 결과 수
    var mobCountEl = $('resultCountMobile');
    if (mobCountEl) mobCountEl.textContent = '전체 ' + comma(active) + '건';
  }

  /* ------------------------------------------------------------------ modal */

  function updateDocumentMeta(l) {
    document.title = l.headline + ' · ' + l.category + ' ' + l.deal_type + ' | 大拱 공인중개사 사무소';
    if (metaDescEl) {
      var priceText = l.deal_type === '임대'
        ? ('보증금 ' + formatManwon(l.deposit) + ' / 월 ' + formatManwon(l.rent))
        : formatManwon(l.price);
      metaDescEl.setAttribute('content',
        l.headline + ' — ' + l.category + ' ' + l.deal_type + ', ' + l.area_label + '. ' + priceText +
        '. 대공 공인중개사 사무소 055-586-3636.');
    }
  }

  function restoreDocumentMeta() {
    document.title = PAGE_TITLE;
    if (metaDescEl && PAGE_DESC) metaDescEl.setAttribute('content', PAGE_DESC);
  }

  function modalSpecRow(label, value) {
    return '<div class="spec-row"><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>';
  }

  function memoItems(memo) {
    var out = [];
    String(memo || '').split('\n').forEach(function (line) {
      line.replace(/^·\s*/, '').split(' · ').forEach(function (part) {
        var t = part.trim();
        if (t) out.push(t);
      });
    });
    return out;
  }

  function modalHtml(l) {
    var badges = '<span class="badge badge-cat cat-' + catClass(l.category) + '">' + esc(l.category) + '</span>' +
      '<span class="badge badge-deal deal-' + dealClass(l.deal_type) + '">' + esc(l.deal_type) + '</span>';
    if (l.status === '예약중') badges += '<span class="badge badge-status">예약중</span>';

    var specs = '';
    if (num(l.land_area_sqm) > 0) specs += modalSpecRow('대지면적', formatAreaFull(l.land_area_sqm));
    if (num(l.building_area_sqm) > 0) specs += modalSpecRow('건물면적', formatAreaFull(l.building_area_sqm));
    if (num(l.power_kw) > 0) specs += modalSpecRow('전력용량', formatKw(l.power_kw));
    if (num(l.ceiling_height_m) > 0) specs += modalSpecRow('층고', formatMeter(l.ceiling_height_m));
    if (l.hoist) specs += modalSpecRow('호이스트(크레인)', l.hoist);
    if (l.trailer) specs += modalSpecRow('차량 진입', l.trailer);
    if (l.road) specs += modalSpecRow('도로 조건', l.road);
    if (l.zoning) specs += modalSpecRow('용도지역', l.zoning);
    if (l.land_category) specs += modalSpecRow('지목', l.land_category);
    if (l.floor) specs += modalSpecRow('층', l.floor);
    if (l.region) {
      var regionText = l.region === '기타' && l.location ? (l.location + ' (기타)') : l.region;
      specs += modalSpecRow('지역', regionText);
    }
    if (l.created_at) specs += modalSpecRow('등록일', l.created_at);
    specs += modalSpecRow('매물번호', l._code + ' (' + l.id + ')');

    var priceHtml;
    if (l.deal_type === '임대') {
      priceHtml = '<div class="modal-price lease">' +
        '<div class="mp-item"><span class="mp-label">보증금</span><strong>' + esc(formatManwon(l.deposit)) + '</strong></div>' +
        '<div class="mp-item"><span class="mp-label">월세</span><strong>' + esc(formatManwon(l.rent)) + '</strong></div>' +
        '</div>';
    } else {
      var perPyeong = formatPerPyeong(l);
      priceHtml = '<div class="modal-price sale">' +
        '<div class="mp-item"><span class="mp-label">매매가</span><strong>' + esc(formatManwon(l.price)) + '</strong></div>' +
        (perPyeong ? '<div class="mp-item"><span class="mp-label">평당가</span><strong>' + esc(perPyeong) + '</strong></div>' : '') +
        '</div>';
    }

    var items = memoItems(l.memo);
    var memoHtml = items.length
      ? '<section class="modal-section"><h3>매물 설명</h3><ul class="modal-memo">' +
        items.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></section>'
      : '';

    var smsBody = '[대공 공인중개사 사무소] 매물 ' + l._code + ' (' + l.id + ') 문의드립니다. ' + l.headline;
    var smsHref = 'sms:' + OFFICE_MOBILE_TEL + '?body=' + encodeURIComponent(smsBody);
    var mapHref = 'https://map.naver.com/p/search/' + encodeURIComponent(mapSearchQuery(l));
    var mapLabel = hasDetailedLocation(l)
      ? '위치 지도 보기 ↗'
      : (mapAreaLabel(l) ? mapAreaLabel(l) + ' 주변 지도 ↗' : '주변 지도 보기 ↗');
    var lookupHtml = '<section class="modal-section modal-lookups" aria-labelledby="modalLookupTitle">' +
      '<h3 id="modalLookupTitle">위치·공부 확인 · 공유</h3>' +
      '<div class="lookup-actions">' +
        '<a class="btn-lookup btn-lookup-map" href="' + esc(mapHref) + '" target="_blank" rel="noopener noreferrer">' + esc(mapLabel) + '</a>' +
        '<button type="button" class="btn-lookup btn-lookup-copy" id="modalCopyBtn">매물 링크 복사</button>' +
      '</div>' +
      '<p class="lookup-note">정확한 지번·공부(토지이음·건축물대장)는 전화·문자 문의 시 바로 안내해 드립니다.</p>' +
      '</section>';
    var source = l.source_url
      ? '<a class="modal-source" href="' + esc(l.source_url) + '" target="_blank" rel="noopener noreferrer">창원교차로 원문 보기 ↗</a>'
      : '';

    return '<div class="modal-head">' +
        '<div class="modal-badges">' + badges + '</div>' +
        '<h2 class="modal-title" id="modalTitle">' + esc(l.headline) + '</h2>' +
        '<p class="modal-sub">' + esc(l.type_label) + ' · ' + esc(l.area_label) + '</p>' +
      '</div>' +
      priceHtml +
      (l.status === '예약중' ? '<p class="modal-notice">계약 진행(예약) 중인 매물입니다. 자세한 내용은 사무소로 문의해 주세요.</p>' : '') +
      '<section class="modal-section"><h3>매물 정보</h3><dl class="spec-grid">' + specs + '</dl></section>' +
      memoHtml +
      lookupHtml +
      '<section class="modal-section"><h3>문의하기</h3>' +
        '<div class="modal-actions">' +
          '<a class="btn-modal btn-call" href="tel:' + OFFICE_PHONE_TEL + '"><span>사무실 전화</span><strong>055-586-3636</strong></a>' +
          '<a class="btn-modal btn-mobile" href="tel:' + OFFICE_MOBILE_TEL + '"><span>휴대전화</span><strong>010-8702-8340</strong></a>' +
          '<a class="btn-modal btn-sms" href="' + smsHref + '"><span>문자로 문의</span><strong>010-8702-8340</strong></a>' +
        '</div>' +
        source +
      '</section>' +
      '<p class="modal-note">매물 정보는 사무소 관리 자료를 기준으로 하며, 거래 상태·가격·면적 등은 사정에 따라 달라질 수 있습니다. 계약 전 등기부등본·토지이용계획확인원·건축물대장 등 공부(公簿)를 반드시 확인하시기 바랍니다.</p>';
  }

  function parseHash() {
    var h = window.location.hash || '';
    var m = h.match(/^#listing=(.+)$/);
    if (!m) return null;
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
  }

  /* ----------------------------------------------------- views / tab routing */

  function parseViewHash() {
    var h = window.location.hash || '';
    if (!h || h === '#') return 'listings';
    if (/^#listing=/.test(h)) return null; // 상세 모달 해시 — 현재 화면 유지
    var raw = h.slice(1);
    if (raw === 'top') return 'listings';
    if (raw === 'specialties' || raw === 'about') return 'office';
    if (VIEWS.indexOf(raw) !== -1) return raw;
    return null;
  }

  function scrollToTop() {
    try { window.scrollTo(0, 0); } catch (e) { /* noop */ }
    try {
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
    } catch (e) { /* noop */ }
  }

  function activateView(name, opts) {
    if (VIEWS.indexOf(name) === -1) name = 'listings';
    currentView = name;

    var views = document.querySelectorAll('[data-view]');
    for (var i = 0; i < views.length; i++) {
      views[i].hidden = views[i].getAttribute('data-view') !== name;
    }

    var links = document.querySelectorAll('[data-view-link]');
    for (var j = 0; j < links.length; j++) {
      var on = links[j].getAttribute('data-view-link') === name;
      if (on) {
        links[j].classList.add('is-active');
        links[j].setAttribute('aria-current', 'page');
      } else {
        links[j].classList.remove('is-active');
        links[j].removeAttribute('aria-current');
      }
    }

    if (name !== 'listings') {
      var bar = $('filterBar');
      if (bar) bar.classList.remove('is-stuck');
    }

    if (opts && opts.scroll === false) return;
    scrollToTop();
    if (name === 'listings' && typeof stickyCheck === 'function') {
      setTimeout(stickyCheck, 0);
    }
  }

  function navigateToView(name) {
    if (VIEWS.indexOf(name) === -1) name = 'listings';
    var target = '#' + name;
    var cur = window.location.hash || '';
    activateView(name, { scroll: true });
    if (cur === target) return;
    if (name === 'listings' && (cur === '' || cur === '#top' || cur === '#listings')) return;
    try { window.location.hash = target; } catch (e) { /* noop */ }
  }

  function onViewLinkClick(e) {
    if (e.defaultPrevented) return;
    if (typeof e.button === 'number' && e.button !== 0) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (href.charAt(0) !== '#') return;
    var raw = href.slice(1);
    var mapped = raw;
    if (raw === 'top' || raw === 'listings') mapped = 'listings';
    else if (raw === 'specialties' || raw === 'about' || raw === 'office') mapped = 'office';
    if (VIEWS.indexOf(mapped) === -1) return;
    e.preventDefault();
    navigateToView(mapped);
  }

  function restoreHashForView() {
    return currentView === 'listings' ? '' : '#' + currentView;
  }

  function clearListingHash() {
    var restore = restoreHashForView();
    try {
      window.history.replaceState(null, '', window.location.pathname + window.location.search + restore);
    } catch (e) {
      window.location.hash = restore;
    }
  }

  function openListing(id) {
    var l = listingById[id];
    var backdrop = $('modalBackdrop');
    if (!backdrop) return;
    if (!l) {
      showToast('해당 매물을 찾을 수 없거나 거래가 종료된 매물입니다.');
      if (parseHash()) clearListingHash();
      return;
    }
    var wasOpen = !backdrop.hidden;
    if (!wasOpen) {
      lastFocusEl = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    }
    currentId = id;
    var body = $('modalBody');
    if (body) body.innerHTML = modalHtml(l);
    backdrop.hidden = false;
    document.body.classList.add('modal-open');
    var dialog = $('modalDialog');
    if (dialog) dialog.scrollTop = 0;
    if (body) body.scrollTop = 0;
    updateDocumentMeta(l);

    var copyBtn = $('modalCopyBtn');
    if (copyBtn) copyBtn.addEventListener('click', copyCurrentLink);
    var closeBtn = $('modalClose');
    if (closeBtn && closeBtn.focus) { try { closeBtn.focus(); } catch (e) { /* noop */ } }
  }

  function closeModal(clearHash) {
    var backdrop = $('modalBackdrop');
    if (!backdrop || backdrop.hidden) return;
    backdrop.hidden = true;
    document.body.classList.remove('modal-open');
    currentId = null;
    restoreDocumentMeta();
    if (clearHash && parseHash()) clearListingHash();
    if (lastFocusEl && lastFocusEl.focus && lastFocusEl.isConnected !== false) {
      try { lastFocusEl.focus(); } catch (e) { /* noop */ }
    }
    lastFocusEl = null;
  }

  function routeFromHash(opts) {
    var id = parseHash();
    if (id) {
      if (!data) {
        // 자료를 불러오기 전 — 상세 모달 뒤에는 매물 찾기 화면을 보여 둔다.
        activateView('listings', { scroll: false });
        return;
      }
      openListing(id);
      return;
    }
    var backdrop = $('modalBackdrop');
    if (backdrop && !backdrop.hidden) closeModal(false);
    var v = parseViewHash();
    if (v) activateView(v, { scroll: !(opts && opts.scroll === false) });
  }

  function trapFocus(e) {
    var dialog = $('modalDialog');
    if (!dialog) return;
    var nodes = dialog.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])');
    if (!nodes.length) return;
    var first = nodes[0];
    var last = nodes[nodes.length - 1];
    var active = document.activeElement;
    if (e.shiftKey) {
      if (active === first || !dialog.contains(active)) { e.preventDefault(); last.focus(); }
    } else if (active === last || !dialog.contains(active)) {
      e.preventDefault(); first.focus();
    }
  }

  function showToast(msg) {
    var el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('on');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('on'); toastTimer = null; }, 3200);
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand && document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) {
      return false;
    }
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function listingShareUrl(id) {
    return window.location.origin + window.location.pathname + window.location.search + '#listing=' + encodeURIComponent(id);
  }

  function copyCurrentLink() {
    var href = currentId ? listingShareUrl(currentId) : window.location.href;
    copyText(href).then(function (ok) { showToast(ok ? '매물 링크가 복사되었습니다.' : '주소창의 링크를 복사해 주세요.'); });
  }

  /* ------------------------------------------------ 맞춤 매물 찾기 · 매물 접수 */

  function fieldValue(id) {
    var el = $(id);
    return el ? String(el.value || '').trim() : '';
  }

  function numberValue(id) {
    var raw = fieldValue(id).replace(/,/g, '');
    var n = parseFloat(raw);
    return isFinite(n) && n > 0 ? n : 0;
  }

  function radioValue(name) {
    var els = document.querySelectorAll('input[name="' + name + '"]');
    for (var i = 0; i < els.length; i++) { if (els[i].checked) return els[i].value; }
    return '';
  }

  function areaValue(l) {
    return Math.max(num(l.land_area_sqm), num(l.building_area_sqm));
  }

  function priceKeyValue(l) {
    return l.deal_type === '매매' ? num(l.price) : num(l.deposit);
  }

  function contactLooksValid(v) {
    v = String(v || '').trim();
    if (!v) return false;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return true;
    var digits = v.replace(/\D/g, '');
    return digits.length >= 8 && digits.length <= 15;
  }

  function setFormMsg(id, text, kind) {
    var el = $(id);
    if (!el) return;
    el.textContent = text || '';
    el.classList.remove('is-error', 'is-ok', 'is-neutral');
    if (text && kind) el.classList.add('is-' + kind);
  }

  function readMatchCriteria() {
    var budgetRaw = numberValue('mBudget');
    var unit = parseFloat(fieldValue('mBudgetUnit')) || 1;
    return {
      category: fieldValue('mCategory'),
      deal: radioValue('mDeal') || '무관',
      region: fieldValue('mRegion'),
      minAreaPyeong: numberValue('mMinArea'),
      powerKw: numberValue('mPower'),
      maxBudget: budgetRaw > 0 ? Math.round(budgetRaw * unit) : 0,
      name: fieldValue('mName'),
      contact: fieldValue('mContact'),
      memo: fieldValue('mMemo')
    };
  }

  function hasAnyMatchCriteria(c) {
    return !!(c.category || c.region || c.minAreaPyeong > 0 || c.powerKw > 0 || c.maxBudget > 0 || (c.deal && c.deal !== '무관'));
  }

  function matchesCriteria(c, l, relax) {
    relax = relax || {};
    if (c.category && l.category !== c.category) return false;
    if (c.deal && c.deal !== '무관' && l.deal_type !== c.deal) return false;
    if (c.region && !relax.regionAll && l.region !== c.region) return false;
    if (c.minAreaPyeong > 0) {
      var af = relax.areaFactor == null ? 1 : relax.areaFactor;
      if (areaValue(l) < c.minAreaPyeong * PYEONG_PER_SQM * af) return false;
    }
    if (c.powerKw > 0 && !relax.dropPower) {
      var pf = relax.powerFactor == null ? 1 : relax.powerFactor;
      if (num(l.power_kw) < c.powerKw * pf) return false;
    }
    if (c.maxBudget > 0) {
      var bf = relax.budgetFactor == null ? 1 : relax.budgetFactor;
      if (priceKeyValue(l) > c.maxBudget * bf) return false;
    }
    return true;
  }

  function relaxNotes(c, tier) {
    var notes = [];
    if (c.region && tier.regionAll) notes.push('지역: 함안·인근 전체');
    if (c.minAreaPyeong > 0 && tier.areaFactor < 1) notes.push('면적 기준 −' + Math.round((1 - tier.areaFactor) * 100) + '%');
    if (c.maxBudget > 0 && tier.budgetFactor > 1) notes.push('예산 +' + Math.round((tier.budgetFactor - 1) * 100) + '%');
    if (c.powerKw > 0) {
      if (tier.dropPower) notes.push('필요 전력 조건 제외');
      else if (tier.powerFactor < 1) notes.push('필요 전력 −' + Math.round((1 - tier.powerFactor) * 100) + '%');
    }
    return notes;
  }

  function findAlternatives(c) {
    var tiers = [
      { areaFactor: 0.75, budgetFactor: 1.2, powerFactor: 1, regionAll: false, dropPower: false },
      { areaFactor: 0.75, budgetFactor: 1.2, powerFactor: 1, regionAll: true, dropPower: false },
      { areaFactor: 0.75, budgetFactor: 1.2, powerFactor: 0.7, regionAll: true, dropPower: false },
      { areaFactor: 0.6, budgetFactor: 1.4, powerFactor: 1, regionAll: true, dropPower: true }
    ];
    for (var i = 0; i < tiers.length; i++) {
      var t = tiers[i];
      var found = listings.filter(function (l) { return matchesCriteria(c, l, t); }).sort(comparator('newest'));
      if (found.length) {
        return { items: found.slice(0, 6), total: found.length, notes: relaxNotes(c, t) };
      }
    }
    // 마지막 대안: 같은 분야·거래유형의 다른 매물
    if (c.category || (c.deal && c.deal !== '무관')) {
      var same = listings.filter(function (l) {
        return (!c.category || l.category === c.category) && (c.deal === '무관' || l.deal_type === c.deal);
      }).sort(comparator('newest'));
      if (same.length) {
        return { items: same.slice(0, 6), total: same.length, notes: ['같은 분야·거래유형의 다른 매물'] };
      }
    }
    return { items: [], total: 0, notes: [] };
  }

  function matchSummaryText(c, resultLine) {
    var budgetText = '무관';
    if (c.maxBudget > 0) {
      budgetText = formatManwon(c.maxBudget) + ' 이하' + (c.deal === '매매' ? '' : ' (임대는 보증금 기준)');
    }
    return [
      '[대공 공인중개사 사무소 · 맞춤 매물 문의]',
      '· 성함: ' + c.name,
      '· 연락처: ' + c.contact,
      '· 희망 매물: ' + (c.category || '전체') + ' / ' + c.deal + ' / ' + (c.region || '전체 지역'),
      '· 최소 면적: ' + (c.minAreaPyeong > 0 ? c.minAreaPyeong.toLocaleString('ko-KR') + '평 이상' : '무관'),
      '· 필요 전력: ' + (c.powerKw > 0 ? c.powerKw.toLocaleString('ko-KR') + 'kW 이상' : '무관'),
      '· 최대 예산: ' + budgetText,
      '· 추가 메모: ' + (c.memo || '(없음)'),
      '· 검색 결과: ' + resultLine
    ].join('\n');
  }

  function autoHintText() {
    return SITE_CONFIG.formEndpoint
      ? '아래 버튼으로도 같은 내용을 직접 보내실 수 있습니다.'
      : '이 사이트는 입력 내용을 자동으로 전송하지 않습니다. 아래 버튼 중 편한 방법으로 문의 내용을 보내 주시면, 사무소에서 확인 후 바로 연락드립니다.';
  }

  function actionButtonsHtml(o) {
    var mailto = 'mailto:' + SITE_CONFIG.officeEmail +
      '?subject=' + encodeURIComponent(o.subject) + '&body=' + encodeURIComponent(o.body);
    var sms = 'sms:' + SITE_CONFIG.officeMobileTel + '?body=' + encodeURIComponent(o.body);
    return '<div class="inquiry-actions">' +
      '<a class="contact-btn contact-email" href="' + esc(mailto) + '">' + esc(o.emailLabel) + '</a>' +
      '<a class="contact-btn contact-sms" href="' + esc(sms) + '">' + esc(o.smsLabel) + '</a>' +
      '<button type="button" class="contact-btn contact-copy" data-copy-kind="' + esc(o.copyKind) + '">' + esc(o.copyLabel) + '</button>' +
      '<a class="contact-btn contact-call" href="tel:' + esc(SITE_CONFIG.officePhoneTel) + '">' + esc(o.callLabel) + '</a>' +
      '</div>' +
      '<p class="inquiry-status" id="' + esc(o.statusId) + '" role="status" aria-live="polite"></p>';
  }

  function postInquiry(kind, payload, statusId) {
    var statusEl = $(statusId);
    if (!SITE_CONFIG.formEndpoint) return;
    if (statusEl) { statusEl.classList.remove('is-error'); statusEl.textContent = '문의를 보내는 중…'; }
    fetch(SITE_CONFIG.formEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      if (statusEl) {
        statusEl.classList.remove('is-error');
        statusEl.textContent = kind === 'sell'
          ? '접수 내용이 사무소로 전송되었습니다. 확인 후 연락드리겠습니다.'
          : '문의가 사무소로 전송되었습니다. 확인 후 연락드리겠습니다.';
      }
    }).catch(function () {
      if (statusEl) {
        statusEl.classList.add('is-error');
        statusEl.textContent = '온라인 접수에 실패했습니다. 아래 이메일·문자·전화 버튼으로 보내 주세요.';
      }
    });
  }

  function renderMatchResults(c, opts) {
    opts = opts || {};
    var wrap = $('matchResult');
    if (!wrap) return;
    matchState.lastCriteria = c;
    var strict = listings.filter(function (l) { return matchesCriteria(c, l, null); }).sort(comparator('newest'));
    var alt = strict.length ? null : findAlternatives(c);
    var contactComplete = !!(c.name && c.contact);
    var contactValid = contactComplete && contactLooksValid(c.contact);

    // 조건이 바뀔 때만 12건부터 다시 표시 (성함·연락처 입력 중에는 유지)
    var strictKey = [c.category, c.deal, c.region, c.minAreaPyeong, c.powerKw, c.maxBudget].join('\u0001');
    if (strictKey !== matchKey) { matchKey = strictKey; matchVisible = PAGE_SIZE; }
    if (!(matchVisible >= PAGE_SIZE)) matchVisible = PAGE_SIZE;
    var strictShown = Math.min(matchVisible, strict.length);
    var strictRemaining = strict.length - strictShown;

    var html = '';
    var resultLine;
    var foundCount = strict.length;
    var altCount = alt ? alt.total : 0;

    if (strict.length) {
      resultLine = '조건 일치 ' + strict.length + '건';
      html += '<div class="result-block" id="matchStrong">' +
        '<h3 class="match-title">조건에 맞는 매물 <strong>' + strict.length + '</strong>건</h3>' +
        '<p class="match-sub">입력하신 조건과 모두 맞는 공개 매물입니다. 카드를 누르면 상세 정보를 볼 수 있습니다.</p>' +
        '<div class="listing-grid match-grid" id="matchStrongGrid">' + strict.slice(0, strictShown).map(cardHtml).join('') + '</div>' +
        (strictRemaining > 0
          ? '<div class="pager pager-inline" id="matchPager">' +
            '<button type="button" class="btn-more" id="matchMoreBtn" data-match-more="1">더 보기 (남은 ' + comma(strictRemaining) + '건)</button>' +
            '<p class="pager-hint">' + comma(strictShown) + ' / ' + comma(strict.length) + '건 표시 중</p>' +
            '</div>'
          : '') +
        '</div>';
    } else {
      resultLine = '조건 일치 0건 · 대안 ' + altCount + '건';
      var altHtml;
      if (alt.items.length) {
        var notesHtml = alt.notes.map(function (n) { return '<span class="alt-chip">' + esc(n) + '</span>'; }).join('');
        altHtml = '<div class="result-block" id="matchAlternatives">' +
          '<h4 class="alt-title">비슷한 조건의 대안 매물 <strong>' + altCount + '</strong>건</h4>' +
          (notesHtml ? '<p class="alt-notes">완화한 기준: ' + notesHtml + '</p>' : '') +
          '<div class="listing-grid match-grid" id="matchAltGrid">' + alt.items.map(cardHtml).join('') + '</div>' +
          (altCount > alt.items.length ? '<p class="alt-more">최신 등록순으로 ' + alt.items.length + '건만 보여드립니다. 나머지는 위 매물 목록에서 찾아보세요.</p>' : '') +
          '</div>';
      } else {
        altHtml = '<p class="alt-empty" id="matchAltEmpty">아쉽게도 비슷한 조건의 대안 매물도 없습니다. 조건을 조금 바꿔 다시 찾아보시거나, 아래 방법으로 문의해 주세요.</p>';
      }
      html += '<div class="no-match-box" id="matchNoResult">' +
        '<h3 class="no-match-title">조건에 딱 맞는 매물을 찾지 못했습니다</h3>' +
        '<p class="no-match-text">현재 공개 매물 중 조건에 딱 맞는 물건은 없습니다. 아래 <strong>비슷한 조건의 대안 매물</strong>을 보시거나, 조건을 남겨주시면 <strong>비공개·신규 매물을 찾아 바로 연락</strong>드리겠습니다.</p>' +
        '</div>' + altHtml;
    }

    if (contactComplete && !contactValid) {
      html += '<div class="inquiry-box inquiry-pending" id="matchInquiry">' +
        '<h3 class="inquiry-title">문의 내용 정리</h3>' +
        '<p class="inquiry-pending-text">연락처 형식을 확인해 주세요. 전화번호(예: 010-1234-5678) 또는 이메일 주소를 적어 주시면 문의 내용을 정리해 드립니다.</p>' +
        '</div>';
    } else if (contactValid) {
      var summaryText = matchSummaryText(c, resultLine);
      var subject = '[맞춤 매물 문의] ' + (c.category || '전체 분야') + ' · ' + c.deal + ' · ' + (c.region || '전체 지역') + ' — ' + c.name;
      html += '<div class="inquiry-box" id="matchInquiry">' +
        '<h3 class="inquiry-title">문의 내용 정리</h3>' +
        '<p class="inquiry-hint">' + esc(autoHintText()) + '</p>' +
        '<div class="inquiry-summary" id="matchSummary">' + esc(summaryText) + '</div>' +
        actionButtonsHtml({
          subject: subject, body: summaryText,
          emailLabel: '📧 이메일로 문의 보내기', smsLabel: '💬 문자로 바로 보내기',
          copyLabel: '📋 문의 내용 복사', copyKind: 'match',
          callLabel: '📞 전화 상담 (' + SITE_CONFIG.officePhone + ')', statusId: 'matchSubmitStatus'
        }) +
        '</div>';
      matchState.summaryText = summaryText;
      matchState.payload = {
        type: 'match', name: c.name, contact: c.contact, category: c.category || '', deal: c.deal,
        region: c.region || '', minAreaPyeong: c.minAreaPyeong || 0, powerKw: c.powerKw || 0,
        maxBudget: c.maxBudget || 0, memo: c.memo || '', matchedCount: foundCount,
        alternativeCount: altCount, summary: summaryText, createdAt: new Date().toISOString()
      };
    } else {
      html += '<div class="inquiry-box inquiry-pending" id="matchInquiry">' +
        '<h3 class="inquiry-title">문의 내용 정리</h3>' +
        '<p class="inquiry-pending-text">성함과 연락처를 입력하시면 문의 내용을 정리해 이메일·문자로 바로 보낼 수 있도록 정리해 드립니다.</p>' +
        '</div>';
      matchState.summaryText = '';
      matchState.payload = null;
    }

    wrap.innerHTML = html;
    wrap.hidden = false;

    if (contactComplete && !contactValid) {
      setFormMsg('matchMsg', '연락처 형식을 확인해 주세요. 전화번호(예: 010-1234-5678) 또는 이메일 주소를 적어 주세요.', 'error');
    } else if (!contactComplete) {
      setFormMsg('matchMsg', (foundCount ? '조건에 맞는 매물 ' + foundCount + '건을 찾았습니다. ' : (altCount ? '비슷한 대안 ' + altCount + '건을 찾았습니다. ' : '')) + '성함과 연락처를 입력하시면 문의 내용을 정리해 드립니다.', 'neutral');
    } else if (foundCount) {
      setFormMsg('matchMsg', '조건에 맞는 매물 ' + foundCount + '건을 찾았습니다. 문의 내용을 정리했으니 아래 버튼으로 보내 주세요.', 'ok');
    } else if (altCount) {
      setFormMsg('matchMsg', '비슷한 조건의 대안 ' + altCount + '건을 찾았습니다. 문의 내용을 정리했으니 아래 버튼으로 보내 주세요.', 'ok');
    } else {
      setFormMsg('matchMsg', '조건에 맞는 매물과 대안을 찾지 못했습니다. 조건을 바꿔 다시 찾아보시거나 아래 문의 버튼을 이용해 주세요.', 'neutral');
    }

    if (opts.post && contactValid && SITE_CONFIG.formEndpoint && matchState.payload) {
      postInquiry('match', matchState.payload, 'matchSubmitStatus');
    }
  }

  function readSellData() {
    var priceRaw = numberValue('sPrice');
    var unit = parseFloat(fieldValue('sPriceUnit')) || 1;
    return {
      category: fieldValue('sCategory'),
      deal: radioValue('sDeal') || '매매',
      region: fieldValue('sRegion'),
      address: fieldValue('sAddress'),
      areaPyeong: numberValue('sArea'),
      price: priceRaw > 0 ? Math.round(priceRaw * unit) : 0,
      name: fieldValue('sName'),
      contact: fieldValue('sContact'),
      memo: fieldValue('sMemo')
    };
  }

  function sellSummaryText(d) {
    var loc = d.region + (d.address ? ' · ' + d.address : '');
    return [
      '[대공 공인중개사 사무소 · 매물 접수]',
      '· 매물 종류: ' + d.category,
      '· 거래유형: ' + d.deal,
      '· 위치: ' + loc,
      '· 대략 면적: ' + (d.areaPyeong > 0 ? d.areaPyeong.toLocaleString('ko-KR') + '평' : '(미입력)'),
      '· 희망가: ' + (d.price > 0 ? formatManwon(d.price) : '(미입력)'),
      '· 성함: ' + d.name,
      '· 연락처: ' + d.contact,
      '· 참고 메모: ' + (d.memo || '(없음)')
    ].join('\n');
  }

  function renderSellResult(d, opts) {
    opts = opts || {};
    var wrap = $('sellResult');
    if (!wrap) return;
    var summaryText = sellSummaryText(d);
    var subject = '[매물 접수] ' + d.category + ' ' + d.deal + ' · ' + d.region + ' — ' + d.name;
    wrap.innerHTML = '<div class="inquiry-box" id="sellInquiry">' +
      '<h3 class="inquiry-title">접수 내용 정리</h3>' +
      '<p class="inquiry-hint">' + esc(autoHintText()) + '</p>' +
      '<div class="inquiry-summary" id="sellSummary">' + esc(summaryText) + '</div>' +
      actionButtonsHtml({
        subject: subject, body: summaryText,
        emailLabel: '📧 이메일로 접수', smsLabel: '💬 문자로 접수',
        copyLabel: '📋 내용 복사', copyKind: 'sell',
        callLabel: '📞 전화 접수 (' + SITE_CONFIG.officePhone + ')', statusId: 'sellSubmitStatus'
      }) +
      '</div>';
    wrap.hidden = false;
    sellState.summaryText = summaryText;
    sellState.payload = {
      type: 'sell', category: d.category, deal: d.deal, region: d.region, address: d.address || '',
      areaPyeong: d.areaPyeong || 0, price: d.price || 0, name: d.name, contact: d.contact,
      memo: d.memo || '', summary: summaryText, createdAt: new Date().toISOString()
    };
    setFormMsg('sellMsg', '접수 내용을 정리했습니다. 아래 버튼 중 편한 방법으로 보내 주시면 사무소에서 확인 후 연락드립니다.', 'ok');
    if (opts.post && SITE_CONFIG.formEndpoint) postInquiry('sell', sellState.payload, 'sellSubmitStatus');
  }

  function onMatchSubmit(e) {
    e.preventDefault();
    var c = readMatchCriteria();
    if (!hasAnyMatchCriteria(c)) {
      matchState.submitted = false;
      var wrap = $('matchResult');
      if (wrap) { wrap.hidden = true; wrap.innerHTML = ''; }
      setFormMsg('matchMsg', '매물 종류·거래유형·지역·면적·전력·예산 중 하나 이상 입력해 주세요.', 'error');
      var first = $('mCategory');
      if (first && first.focus) first.focus();
      return;
    }
    matchState.submitted = true;
    matchVisible = PAGE_SIZE;
    matchKey = '';
    renderMatchResults(c, { post: true });
  }

  function onMatchFormChange() {
    if (!matchState.submitted) return;
    if (matchTimer) clearTimeout(matchTimer);
    matchTimer = setTimeout(function () {
      matchTimer = null;
      if (!matchState.submitted) return;
      renderMatchResults(readMatchCriteria(), { post: false });
    }, 130);
  }

  function clearSellResult() {
    var wrap = $('sellResult');
    if (wrap) { wrap.hidden = true; wrap.innerHTML = ''; }
    sellState.summaryText = '';
    sellState.payload = null;
  }

  function onSellSubmit(e) {
    e.preventDefault();
    var d = readSellData();
    var missing = [];
    if (!d.category) missing.push(['sCategory', '매물 종류']);
    if (!d.region) missing.push(['sRegion', '지역']);
    if (!d.name) missing.push(['sName', '성함']);
    if (!d.contact) missing.push(['sContact', '연락처']);
    if (missing.length) {
      sellState.submitted = false;
      clearSellResult();
      setFormMsg('sellMsg', '필수 항목을 입력해 주세요: ' + missing.map(function (m) { return m[1]; }).join(', '), 'error');
      var el = $(missing[0][0]);
      if (el && el.focus) el.focus();
      return;
    }
    if (!contactLooksValid(d.contact)) {
      sellState.submitted = false;
      clearSellResult();
      setFormMsg('sellMsg', '연락처 형식을 확인해 주세요. 전화번호(예: 010-1234-5678) 또는 이메일 주소를 적어 주세요.', 'error');
      var cel = $('sContact');
      if (cel && cel.focus) cel.focus();
      return;
    }
    sellState.submitted = true;
    renderSellResult(d, { post: true });
  }

  function resetMatchUI() {
    matchState.submitted = false;
    matchState.summaryText = '';
    matchState.payload = null;
    matchState.lastCriteria = null;
    matchVisible = PAGE_SIZE;
    matchKey = '';
    if (matchTimer) { clearTimeout(matchTimer); matchTimer = null; }
    var wrap = $('matchResult');
    if (wrap) { wrap.hidden = true; wrap.innerHTML = ''; }
    setFormMsg('matchMsg', '', '');
  }

  function resetSellUI() {
    sellState.submitted = false;
    sellState.summaryText = '';
    sellState.payload = null;
    var wrap = $('sellResult');
    if (wrap) { wrap.hidden = true; wrap.innerHTML = ''; }
    setFormMsg('sellMsg', '', '');
  }

  function syncUnitPlaceholder(inputId, unitId) {
    var input = $(inputId), unit = $(unitId);
    if (!input || !unit) return;
    input.setAttribute('placeholder', unit.value === '10000' ? '예: 5' : '예: 5000');
  }

  function onDocumentClick(e) {
    var more = e.target && e.target.closest ? e.target.closest('[data-match-more]') : null;
    if (more) {
      matchVisible += PAGE_SIZE;
      if (matchState.lastCriteria) renderMatchResults(matchState.lastCriteria, { post: false });
      return;
    }
    var btn = e.target && e.target.closest ? e.target.closest('[data-copy-kind]') : null;
    if (!btn) return;
    var kind = btn.getAttribute('data-copy-kind');
    var text = kind === 'sell' ? sellState.summaryText : matchState.summaryText;
    if (!text) return;
    copyText(text).then(function (ok) {
      if (ok) showToast(kind === 'sell' ? '매물 접수 내용이 복사되었습니다.' : '문의 내용이 복사되었습니다.');
      else showToast('복사에 실패했습니다. 내용을 길게 눌러 직접 복사해 주세요.');
    });
  }

  /* ----------------------------------------------------------------- events */

  function onSearchInput(e) {
    state.query = e.target.value || '';
    var other = e.target.id === 'searchInputDesktop' ? 'searchInputMobile' : 'searchInputDesktop';
    setVal(other, state.query);
    scheduleRender();
  }

  function onSelectChange(e) {
    var id = e.target.id;
    if (id === 'catSelect') state.category = e.target.value || '';
    else if (id === 'dealSelect') state.deal = e.target.value || '';
    else if (id === 'regionSelect') state.region = e.target.value || '';
    else state.sort = e.target.value || 'newest';
    render();
  }

  function onChipClick(e) {
    var btn = e.target.closest ? e.target.closest('.chip') : null;
    if (!btn) return;
    var row = btn.parentNode;
    var field = row && row.id === 'chipCategory' ? 'category' : (row && row.id === 'chipDeal' ? 'deal' : 'region');
    state[field] = btn.getAttribute('data-value') || '';
    render();
  }

  function onSpecialtyClick(e) {
    var btn = e.target.closest ? e.target.closest('[data-specialty]') : null;
    if (!btn) return;
    state.query = '';
    state.deal = '';
    state.region = '';
    state.areaBand = '';
    state.quick = '';
    state.category = btn.getAttribute('data-specialty') || '';
    state.sort = 'newest';
    state.visible = PAGE_SIZE;
    state.renderKey = '';
    render();
    navigateToView('listings');
  }

  function bindControls() {
    if (controlsBound) return;
    controlsBound = true;

    ['searchInputDesktop', 'searchInputMobile'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('input', onSearchInput);
      if (el) el.addEventListener('search', onSearchInput);
    });

    ['catSelect', 'dealSelect', 'regionSelect', 'sortSelect', 'sortSelectMobile'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('change', onSelectChange);
    });

    ['chipCategory', 'chipDeal', 'chipRegion'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('click', onChipClick);
    });

    var themeRow = $('themeChips');
    if (themeRow) {
      themeRow.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('.theme-chip') : null;
        if (!btn) return;
        applyTheme(btn.getAttribute('data-theme') || 'all');
      });
    }

    ['resetDesktop', 'resetMobile', 'emptyResetBtn'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('click', resetFilters);
    });

    var moreBtn = $('loadMoreBtn');
    if (moreBtn) moreBtn.addEventListener('click', onLoadMore);

    var spec = $('specialties');
    if (spec) spec.addEventListener('click', onSpecialtyClick);

    var retry = $('retryBtn');
    if (retry) retry.addEventListener('click', loadData);

    var mf = $('matchForm');
    if (mf) {
      mf.addEventListener('submit', onMatchSubmit);
      mf.addEventListener('input', onMatchFormChange);
      mf.addEventListener('change', onMatchFormChange);
      mf.addEventListener('reset', function () { setTimeout(resetMatchUI, 0); });
    }
    var sf = $('sellForm');
    if (sf) {
      sf.addEventListener('submit', onSellSubmit);
      sf.addEventListener('reset', function () { setTimeout(resetSellUI, 0); });
    }
    var mbu = $('mBudgetUnit');
    if (mbu) mbu.addEventListener('change', function () { syncUnitPlaceholder('mBudget', 'mBudgetUnit'); });
    var spu = $('sPriceUnit');
    if (spu) spu.addEventListener('change', function () { syncUnitPlaceholder('sPrice', 'sPriceUnit'); });
  }

  function bindStaticEvents() {
    var modalClose = $('modalClose');
    if (modalClose) modalClose.addEventListener('click', function () { closeModal(true); });

    var backdrop = $('modalBackdrop');
    if (backdrop) backdrop.addEventListener('mousedown', function (e) { if (e.target === backdrop) closeModal(true); });
    if (backdrop) backdrop.addEventListener('click', function (e) { if (e.target === backdrop) closeModal(true); });

    document.addEventListener('keydown', function (e) {
      var bd = $('modalBackdrop');
      if (!bd || bd.hidden) return;
      if (e.key === 'Escape' || e.key === 'Esc') {
        e.preventDefault();
        closeModal(true);
      } else if (e.key === 'Tab') {
        trapFocus(e);
      }
    });

    window.addEventListener('hashchange', routeFromHash);
    document.addEventListener('click', onViewLinkClick);
    document.addEventListener('click', onDocumentClick);

    // 데스크톱에서 필터 바가 상단에 붙었을 때 그림자
    var bar = $('filterBar');
    if (bar) {
      stickyCheck = function () {
        if (currentView === 'listings' && window.innerWidth >= 1024 && bar.getBoundingClientRect().top <= 0) bar.classList.add('is-stuck');
        else bar.classList.remove('is-stuck');
      };
      window.addEventListener('scroll', stickyCheck, { passive: true });
      window.addEventListener('resize', stickyCheck);
      stickyCheck();
    }
  }

  /* ------------------------------------------------------------------- load */

  function handleLoadError(err) {
    data = null;
    listings = [];
    listingById = {};
    var grid = $('listingGrid');
    if (grid) { grid.innerHTML = ''; grid.hidden = true; grid.setAttribute('aria-busy', 'false'); }
    var empty = $('emptyState'); if (empty) empty.hidden = true;
    var errEl = $('loadError'); if (errEl) errEl.hidden = false;
    var countEl = $('resultCount'); if (countEl) countEl.textContent = '매물을 불러오지 못했습니다';
    var mob = $('resultCountMobile'); if (mob) mob.textContent = '불러오기 실패';
    var asOf = $('dataAsOf'); if (asOf) asOf.textContent = '매물 정보를 불러오지 못했습니다';
    if (window.console && console.error) console.error('listings load failed', err);
  }

  function setup(json) {
    data = json || {};
    // 공개 상태가 '공개중'인 매물만 보여 준다. (비공개·보류·예약중·거래완료·계약완료 등은 제외)
    // listings.json 에서 이미 걸러지지만, 데이터에 다른 상태가 들어와도 방문자에게 노출되지 않도록 여기서도 막는다.
    listings = (data.listings || [])
      .filter(function (l) { return l && l.id && (!l.status || l.status === '공개중'); })
      .map(prepareListing);
    listingById = {};
    listings.forEach(function (l) { listingById[l.id] = l; });

    recentMonth = '';
    listings.forEach(function (l) {
      var m = String(l.created_at || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(m) && m > recentMonth) recentMonth = m;
    });

    var errEl = $('loadError'); if (errEl) errEl.hidden = true;

    updateSummary();
    render();
    routeFromHash({ scroll: false });
  }

  function loadData() {
    var errEl = $('loadError'); if (errEl) errEl.hidden = true;
    return fetch(DATA_URL, { cache: 'no-cache' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (json) { setup(json); })
      .catch(function (err) { handleLoadError(err); });
  }

  function init() {
    bindStaticEvents();
    bindControls();
    routeFromHash({ scroll: false });
    loadData();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
