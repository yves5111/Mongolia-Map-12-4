(() => {
  'use strict';
  const byId = (id) => document.getElementById(id);
  const map = byId('map');
  const tiles = byId('tiles');
  const boundaryCanvas = byId('boundary-canvas');
  const soumHeatCanvas = byId('soum-heat-canvas');
  const bagHeatCanvas = byId('bag-heat-canvas');
  const orderHeatCanvas = byId('order-heat-canvas');
  const bagPoints = byId('bag-points');
  const pickupPoints = byId('pickup-points');
  const search = byId('map-search');
  const results = byId('search-results');
  const popup = byId('popup');
  const popupContent = byId('popup-content');
  const attribution = byId('attribution');
  const bags = window.BAG_KHOROO_RANGES || [];
  const soums = window.POPULATION_POINTS || [];
  const pickups = window.PICKUP_ORDER_POINTS || [];
  const aimag = window.OFFICIAL_AIMAG || { features: [] };
  const soum = window.OFFICIAL_SOUM || { features: [] };
  const ns = 'http://www.w3.org/2000/svg';
  const tileSize = 256;
  const maxBagLog = Math.max.apply(null, bags.map((row) => Math.log(row.total + 1)));
  const maxSoumLog = Math.max.apply(null, soums.map((row) => Math.log(row.total + 1)));
  const maxOrderLog = Math.max.apply(null, pickups.map((row) => Math.log(row.orders + 1)));
  const state = { lon: 103.85, lat: 46.75, zoom: 4, base: 'official', drag: null, raf: 0, selected: null };
  const tileCache = new Map();
  const controls = {
    bagHeat: byId('toggle-bag-heat'), bagRanges: byId('toggle-bag-ranges'), soumHeat: byId('toggle-soum-heat'),
    orderHeat: byId('toggle-order-heat'), exactPickups: byId('toggle-exact-pickups'), addressPickups: byId('toggle-address-pickups'),
    aimag: byId('toggle-aimag'), soum: byId('toggle-soum')
  };
  const urls = {
    osm: (z, x, y) => 'https://tile.openstreetmap.org/' + z + '/' + x + '/' + y + '.png',
    official: (z, x, y) => 'https://address.gazar.gov.mn/geoserver/gwc/service/wmts?layer=address%3Asm_address_map&style=&tilematrixset=3857&Service=WMTS&Request=GetTile&Version=1.0.0&Format=image%2Fpng&TileMatrix=3857%3A' + z + '&TileCol=' + x + '&TileRow=' + y
  };
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }
  function format(value) { return Number(value || 0).toLocaleString('en-US'); }
  function size() { return tileSize * Math.pow(2, state.zoom); }
  function world(lon, lat) {
    const scale = size();
    const phi = Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI / 180;
    return { x: (lon + 180) / 360 * scale, y: (1 - Math.asinh(Math.tan(phi)) / Math.PI) / 2 * scale };
  }
  function lonLat(point) {
    const scale = size();
    const n = Math.PI - 2 * Math.PI * point.y / scale;
    return { lon: point.x / scale * 360 - 180, lat: 180 / Math.PI * Math.atan(Math.sinh(n)) };
  }
  function view() {
    const rect = map.getBoundingClientRect();
    const centre = world(state.lon, state.lat);
    return { w: rect.width, h: rect.height, left: centre.x - rect.width / 2, top: centre.y - rect.height / 2 };
  }
  function local(lon, lat, current) {
    const point = world(lon, lat);
    return { x: point.x - current.left, y: point.y - current.top };
  }
  function schedule() {
    if (!state.raf) state.raf = requestAnimationFrame(() => { state.raf = 0; render(); });
  }
  function clearTiles() { tileCache.forEach((image) => image.remove()); tileCache.clear(); }
  function renderTiles(current) {
    if (state.base === 'none') {
      clearTiles(); attribution.textContent = '无在线底图'; return;
    }
    const count = Math.pow(2, state.zoom);
    const startX = Math.floor(current.left / tileSize);
    const endX = Math.floor((current.left + current.w) / tileSize);
    const startY = Math.max(0, Math.floor(current.top / tileSize));
    const endY = Math.min(count - 1, Math.floor((current.top + current.h) / tileSize));
    const required = new Set();
    for (let y = startY; y <= endY; y += 1) for (let rawX = startX; rawX <= endX; rawX += 1) {
      const x = ((rawX % count) + count) % count;
      const key = state.base + '|' + state.zoom + '|' + x + '|' + y;
      required.add(key);
      let image = tileCache.get(key);
      if (!image) {
        image = document.createElement('img');
        image.alt = ''; image.draggable = false; image.src = urls[state.base](state.zoom, x, y);
        tileCache.set(key, image); tiles.append(image);
      }
      image.style.left = rawX * tileSize - current.left + 'px';
      image.style.top = y * tileSize - current.top + 'px';
    }
    tileCache.forEach((image, key) => { if (!required.has(key)) { image.remove(); tileCache.delete(key); } });
    attribution.textContent = state.base === 'official' ? '底图：蒙古国官方地址系统' : '© OpenStreetMap contributors';
  }
  function context(canvas, current) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(current.w * dpr));
    const height = Math.max(1, Math.round(current.h * dpr));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, current.w, current.h);
    return ctx;
  }
  function geometryRings(geometry) {
    if (!geometry) return [];
    if (geometry.type === 'Polygon') return geometry.coordinates;
    if (geometry.type === 'MultiPolygon') return geometry.coordinates.flat();
    return [];
  }
  function drawFeature(ctx, feature, current) {
    geometryRings(feature.geometry).forEach((ring) => {
      ring.forEach((coordinate, index) => {
        const point = local(coordinate[0], coordinate[1], current);
        if (index === 0) ctx.moveTo(point.x, point.y); else ctx.lineTo(point.x, point.y);
      });
    });
  }
  function renderBoundaries(current) {
    const ctx = context(boundaryCanvas, current);
    if (controls.aimag.checked) {
      ctx.beginPath(); aimag.features.forEach((feature) => drawFeature(ctx, feature, current));
      ctx.strokeStyle = 'rgba(24,68,83,.78)'; ctx.lineWidth = 1.4; ctx.stroke();
    }
    if (controls.soum.checked && state.zoom >= 4) {
      ctx.beginPath(); soum.features.forEach((feature) => drawFeature(ctx, feature, current));
      ctx.strokeStyle = 'rgba(62,93,116,.35)'; ctx.lineWidth = .7; ctx.stroke();
    }
  }
  function drawBlob(ctx, x, y, radius, intensity, colors) {
    if (intensity <= 0) return;
    const alpha = Math.min(.9, Math.max(.08, intensity));
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, 'rgba(' + colors[0] + ',' + (.72 * alpha) + ')');
    gradient.addColorStop(.28, 'rgba(' + colors[1] + ',' + (.52 * alpha) + ')');
    gradient.addColorStop(.63, 'rgba(' + colors[2] + ',' + (.24 * alpha) + ')');
    gradient.addColorStop(1, 'rgba(' + colors[2] + ',0)');
    ctx.fillStyle = gradient; ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
  }
  function renderHeat(canvas, rows, enabled, getValue, maximum, colors, current) {
    const ctx = context(canvas, current);
    if (!enabled || !rows.length || !maximum) return;
    const lowZoom = state.zoom < 7;
    const grid = state.zoom < 5 ? 44 : state.zoom < 7 ? 28 : 1;
    const buckets = new Map();
    rows.forEach((row) => {
      const value = getValue(row);
      if (value <= 0) return;
      const point = local(row.lon, row.lat, current);
      if (point.x < -130 || point.y < -130 || point.x > current.w + 130 || point.y > current.h + 130) return;
      const key = lowZoom ? Math.floor(point.x / grid) + ':' + Math.floor(point.y / grid) : row.id;
      const prior = buckets.get(key) || { x: 0, y: 0, sum: 0, count: 0 };
      prior.x += point.x * value; prior.y += point.y * value; prior.sum += value; prior.count += 1;
      buckets.set(key, prior);
    });
    const maxBucket = Math.max(1, ...Array.from(buckets.values()).map((bucket) => bucket.sum));
    buckets.forEach((bucket) => {
      const intensity = lowZoom ? Math.sqrt(bucket.sum / maxBucket) : Math.min(1, bucket.sum / maximum);
      const radius = lowZoom ? 25 + intensity * 48 : 11 + intensity * 26;
      drawBlob(ctx, bucket.x / bucket.sum, bucket.y / bucket.sum, radius, intensity, colors);
    });
  }
  function renderPopulation(current) {
    renderHeat(bagHeatCanvas, bags, controls.bagHeat.checked, (row) => Math.log(row.total + 1), maxBagLog, ['220,38,38', '249,115,22', '253,224,71'], current);
    renderHeat(soumHeatCanvas, soums, controls.soumHeat.checked, (row) => Math.log(row.total + 1), maxSoumLog, ['126,34,206', '168,85,247', '221,214,254'], current);
  }
  function renderOrders(current) {
    renderHeat(orderHeatCanvas, pickups, controls.orderHeat.checked, (row) => row.orderWeight, maxOrderLog, ['126,34,206', '192,38,211', '244,114,182'], current);
  }
  function clean(group) { while (group.firstChild) group.firstChild.remove(); }
  function addInteractive(node, row, kind, current) {
    node.setAttribute('tabindex', '0');
    node.setAttribute('role', 'button');
    node.setAttribute('aria-label', kind === 'pickup' ? '自提点 ' + row.name : 'Bag/Khoroo ' + row.bag);
    node.addEventListener('pointerdown', (event) => event.stopPropagation());
    node.addEventListener('click', (event) => {
      event.stopPropagation(); const point = local(row.lon, row.lat, current);
      if (kind === 'pickup') showPickup(row, point.x, point.y); else showBag(row, point.x, point.y);
    });
    node.addEventListener('focus', () => {
      const point = local(row.lon, row.lat, view());
      if (kind === 'pickup') showPickup(row, point.x, point.y); else showBag(row, point.x, point.y);
    });
  }
  function renderBagPoints(current) {
    clean(bagPoints);
    if (!controls.bagRanges.checked || state.zoom < 7) return;
    const fragment = document.createDocumentFragment();
    bags.forEach((row) => {
      const point = local(row.lon, row.lat, current);
      if (point.x < -100 || point.y < -100 || point.x > current.w + 100 || point.y > current.h + 100) return;
      const edge = local(row.lon + row.rangeRadius, row.lat, current);
      const radius = Math.max(11, Math.min(62, Math.abs(edge.x - point.x)));
      const range = document.createElementNS(ns, 'circle');
      range.setAttribute('class', 'bag-range'); range.setAttribute('cx', point.x); range.setAttribute('cy', point.y); range.setAttribute('r', radius);
      const dot = document.createElementNS(ns, 'circle');
      dot.setAttribute('class', 'bag-point'); dot.setAttribute('cx', point.x); dot.setAttribute('cy', point.y); dot.setAttribute('r', Math.max(3.5, Math.min(7, 3 + Math.log(row.total + 1) / 3)));
      addInteractive(dot, row, 'bag', current); fragment.append(range, dot);
    });
    bagPoints.append(fragment);
  }
  function renderPickupPoints(current) {
    clean(pickupPoints);
    if (state.zoom < 5) return;
    const fragment = document.createDocumentFragment();
    pickups.forEach((row) => {
      const exact = row.markerKind === 'exactCoordinate';
      if ((exact && !controls.exactPickups.checked) || (!exact && !controls.addressPickups.checked)) return;
      const point = local(row.lon, row.lat, current);
      if (point.x < -30 || point.y < -30 || point.x > current.w + 30 || point.y > current.h + 30) return;
      const radius = Math.max(4.5, Math.min(9, 4.5 + Math.log(row.orders + 1) / 2.5));
      let marker;
      if (exact) {
        marker = document.createElementNS(ns, 'path');
        marker.setAttribute('d', 'M ' + point.x + ' ' + (point.y - radius) + ' L ' + (point.x + radius) + ' ' + point.y + ' L ' + point.x + ' ' + (point.y + radius) + ' L ' + (point.x - radius) + ' ' + point.y + ' Z');
        marker.setAttribute('class', 'pickup-exact');
      } else {
        marker = document.createElementNS(ns, 'rect');
        marker.setAttribute('x', point.x - radius); marker.setAttribute('y', point.y - radius);
        marker.setAttribute('width', radius * 2); marker.setAttribute('height', radius * 2);
        marker.setAttribute('rx', 1.5); marker.setAttribute('class', 'pickup-address');
      }
      addInteractive(marker, row, 'pickup', current); fragment.append(marker);
    });
    pickupPoints.append(fragment);
  }
  function placePopup(x, y) {
    popup.style.left = Math.max(10, Math.min(map.clientWidth - popup.offsetWidth - 10, x + 14)) + 'px';
    popup.style.top = Math.max(10, Math.min(map.clientHeight - popup.offsetHeight - 10, y + 14)) + 'px';
  }
  function showPopup(html, x, y) {
    popupContent.innerHTML = html; popup.classList.add('visible'); placePopup(x, y);
  }
  function showBag(row, x, y) {
    state.selected = row;
    showPopup('<h3>' + escapeHtml(row.bag) + '</h3><p>Bag/Khoroo 近似人口范围</p><dl><dt>Aimag</dt><dd>' + escapeHtml(row.aimag) + '</dd><dt>Soum/District</dt><dd>' + escapeHtml(row.soum) + '</dd><dt>总人口</dt><dd>' + format(row.total) + '</dd><dt>城市人口</dt><dd>' + format(row.urban) + '</dd><dt>乡村人口</dt><dd>' + format(row.rural) + '</dd><dt>位置说明</dt><dd>所属 Soum/District 内的近似范围</dd></dl>', x, y);
  }
  function showPickup(row, x, y) {
    const inferred = row.markerKind === 'addressInferred';
    const ref = inferred ? '（' + escapeHtml(row.referenceLevel || '地区') + '参考点 ' + format(row.referenceCount || 0) + ' 个）' : '';
    showPopup('<h3>' + escapeHtml(row.name || row.id) + '</h3><p>自提点 · ' + escapeHtml(row.company) + '</p><dl><dt>编号</dt><dd>' + escapeHtml(row.id) + '</dd><dt>订单量</dt><dd>' + format(row.orders) + ' 单</dd><dt>定位类型</dt><dd>' + (inferred ? '模糊定位' : '精准定位') + '</dd><dt>位置方式</dt><dd>' + escapeHtml(row.coordinateLabel || (inferred ? '按同地区已有坐标推定' : '表格提供的精确经纬度')) + ref + '</dd><dt>所在地区</dt><dd>' + escapeHtml(row.region || '未提供') + '</dd><dt>详细地址</dt><dd>' + escapeHtml(row.address || '未提供') + '</dd><dt>营业时间</dt><dd>' + escapeHtml(row.businessHours || '未提供') + '</dd></dl>', x, y);
  }
  function focus(row, kind) {
    state.lon = row.lon; state.lat = row.lat; state.zoom = kind === 'pickup' ? 13 : 10; state.selected = row; schedule();
    requestAnimationFrame(() => { const point = local(row.lon, row.lat, view()); if (kind === 'pickup') showPickup(row, point.x, point.y); else showBag(row, point.x, point.y); });
  }
  function searchAll() {
    const query = search.value.trim().toLocaleLowerCase();
    if (!query) { results.innerHTML = '<p class="empty">输入关键词，或放大地图查看范围与自提点。</p>'; return; }
    const pickupMatches = pickups.filter((row) => [row.id, row.name, row.company, row.address].join(' ').toLocaleLowerCase().includes(query)).slice(0, 50);
    const bagMatches = bags.filter((row) => [row.bag, row.soum, row.aimag].join(' ').toLocaleLowerCase().includes(query)).slice(0, 40);
    const output = [];
    if (pickupMatches.length) {
      output.push('<p class="section-title">自提点（' + pickupMatches.length + '）</p>');
      pickupMatches.forEach((row, index) => output.push('<button class="result-row" data-kind="pickup" data-index="' + index + '"><strong><i class="type-badge type-pickup">自提点</i>' + escapeHtml(row.name || row.id) + '</strong><span>' + escapeHtml(row.company) + ' · ' + format(row.orders) + ' 单 · ' + (row.markerKind === 'exactCoordinate' ? '精确经纬度' : '地址推定') + '</span></button>'));
    }
    if (bagMatches.length) {
      output.push('<p class="section-title">Bag/Khoroo（' + bagMatches.length + '）</p>');
      bagMatches.forEach((row, index) => output.push('<button class="result-row" data-kind="bag" data-index="' + index + '"><strong><i class="type-badge type-bag">人口</i>' + escapeHtml(row.bag) + '</strong><span>' + escapeHtml(row.aimag) + ' / ' + escapeHtml(row.soum) + ' · ' + format(row.total) + ' 人</span></button>'));
    }
    results.innerHTML = output.length ? output.join('') : '<p class="empty">没有匹配的自提点或 Bag/Khoroo 人口记录。</p>';
    results.querySelectorAll('.result-row').forEach((button) => button.addEventListener('click', () => {
      const index = Number(button.dataset.index); const kind = button.dataset.kind; focus(kind === 'pickup' ? pickupMatches[index] : bagMatches[index], kind);
    }));
  }
  function render() {
    const current = view();
    renderTiles(current); renderBoundaries(current); renderPopulation(current); renderOrders(current); renderBagPoints(current); renderPickupPoints(current);
  }
  function zoomAt(delta, clientX, clientY) {
    const rect = map.getBoundingClientRect(); const before = view();
    const anchor = { x: before.left + clientX - rect.left, y: before.top + clientY - rect.top };
    const oldSize = size(); state.zoom = Math.max(3, Math.min(17, state.zoom + delta));
    const newSize = size(); const scaled = { x: anchor.x / oldSize * newSize, y: anchor.y / oldSize * newSize };
    const next = lonLat({ x: scaled.x - (clientX - rect.left) + rect.width / 2, y: scaled.y - (clientY - rect.top) + rect.height / 2 });
    state.lon = next.lon; state.lat = next.lat; schedule();
  }
  map.addEventListener('wheel', (event) => { event.preventDefault(); zoomAt(event.deltaY < 0 ? 1 : -1, event.clientX, event.clientY); }, { passive: false });
  map.addEventListener('pointerdown', (event) => {
    if (event.target.classList.contains('bag-point') || event.target.classList.contains('pickup-exact') || event.target.classList.contains('pickup-address')) return;
    state.drag = { x: event.clientX, y: event.clientY, centre: world(state.lon, state.lat) };
    map.setPointerCapture(event.pointerId); map.classList.add('dragging'); popup.classList.remove('visible');
  });
  map.addEventListener('pointermove', (event) => {
    if (!state.drag) return;
    const next = lonLat({ x: state.drag.centre.x - (event.clientX - state.drag.x), y: state.drag.centre.y - (event.clientY - state.drag.y) });
    state.lon = next.lon; state.lat = Math.max(-82, Math.min(82, next.lat)); schedule();
  });
  function stopDrag(event) {
    if (state.drag && map.hasPointerCapture(event.pointerId)) map.releasePointerCapture(event.pointerId);
    state.drag = null; map.classList.remove('dragging');
  }
  map.addEventListener('pointerup', stopDrag); map.addEventListener('pointercancel', stopDrag);
  map.addEventListener('lostpointercapture', () => { state.drag = null; map.classList.remove('dragging'); });
  map.addEventListener('click', () => popup.classList.remove('visible'));
  byId('zoom-in').addEventListener('click', () => { const rect = map.getBoundingClientRect(); zoomAt(1, rect.left + rect.width / 2, rect.top + rect.height / 2); });
  byId('zoom-out').addEventListener('click', () => { const rect = map.getBoundingClientRect(); zoomAt(-1, rect.left + rect.width / 2, rect.top + rect.height / 2); });
  byId('reset').addEventListener('click', () => { state.lon = 103.85; state.lat = 46.75; state.zoom = 4; state.selected = null; popup.classList.remove('visible'); schedule(); });
  byId('close-popup').addEventListener('click', () => popup.classList.remove('visible'));
  document.querySelectorAll('input[name="base"]').forEach((input) => input.addEventListener('change', () => { state.base = document.querySelector('input[name="base"]:checked').value; clearTiles(); schedule(); }));
  Object.values(controls).forEach((control) => control.addEventListener('change', schedule));
  search.addEventListener('input', searchAll);
  new ResizeObserver(schedule).observe(map);
  render();
})();
