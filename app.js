/* ============================================================
   Туристическая карта Волгодонска
   Иллюстрированная карта на данных OpenStreetMap (ODbL) + Leaflet
   ============================================================ */
(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const isMobile = () => window.matchMedia("(max-width: 980px)").matches;
  const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const FAVORITES_KEY = "volgodonsk-map:favorites:v1";
  const MAPDATA = window.VOLGODONSK_MAP;

  if (!MAPDATA) {
    document.body.innerHTML = '<div class="noscript">Не удалось загрузить геометрию карты. Проверьте файл assets/map/city-map.js.</div>';
    return;
  }

  const SCALE = MAPDATA.meta.scale;
  const ORIGIN = MAPDATA.meta.origin; // [lat, lon]

  const byId = new Map(PLACES.map((place) => [place.id, place]));
  const routeById = new Map(ROUTES.map((route) => [route.id, route]));
  const CATS = CATEGORIES;

  /* ---------- состояние ---------- */
  const state = {
    filter: "all",
    query: "",
    favOnly: false,
    activeId: null,
    activeRouteId: null,
    favorites: readFavorites(),
    panelOpen: !isMobile(),
    sheetSeen: false,
    lightboxOpen: false,
    activeModal: null,
    lastFocused: null,
    exportBusy: false
  };

  /* ---------- проекция данных ---------- */
  function decodePath(flat) {
    const points = [];
    if (!flat || flat.length < 2) return points;
    let x = flat[0];
    let y = flat[1];
    points.push([ORIGIN[0] + y / SCALE, ORIGIN[1] + x / SCALE]);
    for (let i = 2; i < flat.length; i += 2) {
      x += flat[i];
      y += flat[i + 1];
      points.push([ORIGIN[0] + y / SCALE, ORIGIN[1] + x / SCALE]);
    }
    return points;
  }

  const GEOM = {
    water: MAPDATA.water.map(decodePath),
    green: MAPDATA.green.map(decodePath),
    landuse: Object.fromEntries(Object.entries(MAPDATA.landuse).map(([key, list]) => [key, list.map(decodePath)])),
    rivers: MAPDATA.rivers.map((river) => ({ width: river.w, name: river.n, points: decodePath(river.c) })),
    roads: Object.fromEntries(Object.entries(MAPDATA.roads).map(([key, list]) => [key, list.map((road) => ({
      points: decodePath(road.c),
      name: road.n,
      bridge: road.b === 1,
      tunnel: road.t === 1
    }))])),
    rail: MAPDATA.rail.map(decodePath),
    buildings: MAPDATA.buildings.map((building) => ({ points: decodePath(building.c), kind: building.k })),
    labels: MAPDATA.labels
  };

  const PALETTE = {
    landuse: {
      residential: "#faeee2",
      industrial: "#f2e9e4",
      commercial: "#fbeede",
      retail: "#fae8d7",
      railway: "#f1e7e2",
      other: "#f7f0e6"
    },
    green: "#cfe2ba",
    greenLine: "#bcd6a8",
    water: "#c9e5ee",
    waterLine: "#b3d9e4",
    river: "#bcdde7",
    building: ["#f6bdc8", "#f0aebc", "#ecd0c4", "#f7c6cf"],
    buildingLine: "#e8aab8",
    roadCasing: "#fffdf8",
    roads: {
      motorway: "#e77d9c", trunk: "#e77d9c", primary: "#e986a3", secondary: "#ef9fb5",
      tertiary: "#f5b6c6", residential: "#f8cbd6", unclassified: "#f8d0d9",
      living_street: "#fadbe0", pedestrian: "#fadbe0"
    },
    rail: "#c39f99"
  };

  const ROAD_WEIGHT = {
    motorway: 9, trunk: 9, primary: 8, secondary: 6.5, tertiary: 4.5,
    residential: 3, unclassified: 2.6, living_street: 2.2, pedestrian: 2.2
  };

  const HERO_ORDER = [
    "sobor", "peaceful-atom", "victory-park", "dk-kurchatov", "komsomolets",
    "vesenniy", "kamin", "dk-oktyabr", "stela", "randevu", "embankment"
  ];
  const HERO_OFFSETS = {
    "victory-park": [-38, -22],
    "dk-oktyabr": [-34, 56],
    "stela": [18, 48],
    "kamin": [58, -4],
    "dk-kurchatov": [-44, -36],
    "peaceful-atom": [26, 46],
    "randevu": [16, -28],
    "vesenniy": [-36, 32],
    "embankment": [46, 38]
  };

  /* ---------- DOM ---------- */
  const dom = {
    intro: $("#intro"),
    introSkip: $("#introSkip"),
    introStatus: $("#introStatus"),
    app: $("#app"),
    filters: $("#filters"),
    filtersMore: $("#filtersMore"),
    favFilter: $("#favFilter"),
    favCount: $("#favCount"),
    search: $("#searchInput"),
    searchClear: $("#searchClear"),
    searchResults: $("#searchResults"),
    panel: $("#panel"),
    panelTitle: $("#panelTitle"),
    panelCount: $("#panelCount"),
    panelClose: $("#panelClose"),
    listToggle: $("#listToggle"),
    placeList: $("#placeList"),
    detail: $("#detail"),
    mapWrap: $(".map-wrap"),
    routeBanner: $("#routeBanner"),
    routeGrid: $("#routeGrid"),
    routesModal: $("#routesModal"),
    aboutModal: $("#aboutModal"),
    lightbox: $("#lightbox"),
    lightboxImage: $("#lightboxImage"),
    lightboxCaption: $("#lightboxCaption"),
    toast: $("#toast"),
    legendText: $("#legendText"),
    mapHint: $("#mapHint")
  };

  let map = null;
  let markerLayer = null;
  let leaderLayer = null;
  let routeLayer = null;
  let userMarker = null;
  let searchTimer = null;
  let toastTimer = null;
  let mapReady = false;
  let lastMarkerZoom = null;

  /* ============================================================
     Утилиты
     ============================================================ */

  function readFavorites() {
    try {
      const raw = localStorage.getItem(FAVORITES_KEY);
      if (!raw) return new Set();
      const list = JSON.parse(raw);
      return new Set(Array.isArray(list) ? list.filter((id) => byId.has(id)) : []);
    } catch (error) {
      return new Set();
    }
  }

  function saveFavorites() {
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(Array.from(state.favorites)));
    } catch (error) { /* приватный режим */ }
  }

  function normalize(value) {
    return String(value)
      .toLocaleLowerCase("ru-RU")
      .replace(/ё/g, "е")
      .replace(/[–—]/g, "-")
      .replace(/\s+/g, " ")
      .trim();
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(url) {
    if (!url) return "";
    try { return encodeURI(url); } catch (error) { return url; }
  }

  function icon(id, extra = "") {
    return `<svg class="icon ${extra}" aria-hidden="true"><use href="#${id}"></use></svg>`;
  }

  function pluralize(count, forms) {
    const mod10 = count % 10;
    const mod100 = count % 100;
    if (mod10 === 1 && mod100 !== 11) return forms[0];
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
    return forms[2];
  }

  function showToast(message) {
    dom.toast.textContent = message;
    dom.toast.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.remove("is-visible"), 3000);
  }

  function catMeta(place) {
    return CATS[place.category] || CATS.all;
  }

  function matchesFilter(place) {
    if (state.filter !== "all" && place.category !== state.filter) return false;
    if (state.favOnly && !state.favorites.has(place.id)) return false;
    return true;
  }

  function matchesQuery(place, query) {
    if (!query) return true;
    const haystack = normalize([
      place.name, place.short, place.address, place.description.join(" "),
      place.tags.join(" "), catMeta(place).label
    ].join(" "));
    return haystack.includes(query);
  }

  function getVisiblePlaces() {
    const route = state.activeRouteId ? routeById.get(state.activeRouteId) : null;
    let list = route ? route.stops.map((id) => byId.get(id)).filter(Boolean) : PLACES.slice();
    list = list.filter((place) => matchesFilter(place));
    const query = normalize(state.query);
    if (query) list = list.filter((place) => matchesQuery(place, query));
    return list;
  }

  function getFilterTitle() {
    if (state.activeRouteId) return routeById.get(state.activeRouteId)?.name || "Маршрут";
    if (state.favOnly) return "Избранное";
    if (state.filter !== "all") return CATS[state.filter]?.label || "Места";
    if (state.query.trim()) return "Поиск";
    return "Все места";
  }

  /* ============================================================
     Карта: слои
     ============================================================ */

  function createPanes() {
    const panes = [
      ["p-landuse", 200], ["p-green", 205], ["p-water", 210], ["p-rivers", 215],
      ["p-buildings", 220], ["p-roadcasing", 230], ["p-roads", 235], ["p-rail", 240],
      ["p-labels", 260], ["p-leaders", 290], ["p-route", 300], ["p-pins", 320]
    ];
    panes.forEach(([name, z]) => {
      const pane = map.createPane(name);
      pane.style.zIndex = String(z);
    });
  }

  function addPolygonLayer(pointsList, options) {
    const group = L.layerGroup();
    const renderer = options.renderer;
    pointsList.forEach((points) => {
      if (!points.length) return;
      group.addLayer(L.polygon(points, {
        renderer,
        interactive: false,
        ...options.style
      }));
    });
    group.addTo(map);
    return group;
  }

  function addRoads() {
    const casingRenderer = L.canvas({ pane: "p-roadcasing", padding: 0.4 });
    const roadRenderer = L.canvas({ pane: "p-roads", padding: 0.4 });
    const order = ["pedestrian", "living_street", "unclassified", "residential", "tertiary", "secondary", "primary", "trunk", "motorway"];

    order.forEach((cls) => {
      const list = GEOM.roads[cls];
      if (!list || !list.length) return;
      const weight = ROAD_WEIGHT[cls] || 2.4;

      if (weight >= 4.5) {
        list.forEach((road) => {
          L.polyline(road.points, {
            renderer: casingRenderer,
            interactive: false,
            color: PALETTE.roadCasing,
            weight: weight + 4,
            opacity: 0.96,
            lineCap: "round",
            lineJoin: "round"
          }).addTo(map);
        });
      }

      list.forEach((road) => {
        L.polyline(road.points, {
          renderer: roadRenderer,
          interactive: false,
          color: PALETTE.roads[cls] || PALETTE.roads.residential,
          weight,
          opacity: road.tunnel ? 0.55 : 0.96,
          dashArray: road.tunnel ? "4 6" : null,
          lineCap: "round",
          lineJoin: "round"
        }).addTo(map);
      });
    });
  }

  function buildBaseMap() {
    const landuseRenderer = L.canvas({ pane: "p-landuse", padding: 0.5 });
    const greenRenderer = L.canvas({ pane: "p-green", padding: 0.5 });
    const waterRenderer = L.canvas({ pane: "p-water", padding: 0.5 });
    const riverRenderer = L.canvas({ pane: "p-rivers", padding: 0.5 });
    const buildingRenderer = L.canvas({ pane: "p-buildings", padding: 0.5 });
    const railRenderer = L.canvas({ pane: "p-rail", padding: 0.5 });

    // землепользование
    Object.entries(GEOM.landuse).forEach(([bucket, list]) => {
      addPolygonLayer(list, {
        renderer: landuseRenderer,
        style: { color: "none", fillColor: PALETTE.landuse[bucket] || PALETTE.landuse.other, fillOpacity: 1, stroke: false }
      });
    });

    // зелень
    addPolygonLayer(GEOM.green, {
      renderer: greenRenderer,
      style: { color: PALETTE.greenLine, weight: 1, fillColor: PALETTE.green, fillOpacity: 1 }
    });

    // вода
    addPolygonLayer(GEOM.water, {
      renderer: waterRenderer,
      style: { color: PALETTE.waterLine, weight: 1.1, fillColor: PALETTE.water, fillOpacity: 1 }
    });

    // реки и каналы
    GEOM.rivers.forEach((river) => {
      const weight = river.width >= 3 ? 13 : river.width === 2 ? 8 : 3;
      L.polyline(river.points, {
        renderer: riverRenderer, interactive: false,
        color: PALETTE.waterLine, weight: weight + 2, opacity: 0.9, lineCap: "round", lineJoin: "round"
      }).addTo(map);
      L.polyline(river.points, {
        renderer: riverRenderer, interactive: false,
        color: PALETTE.river, weight, opacity: 1, lineCap: "round", lineJoin: "round"
      }).addTo(map);
    });

    // здания — все кварталы в одном canvas-слое
    GEOM.buildings.forEach((building) => {
      L.polygon(building.points, {
        renderer: buildingRenderer,
        interactive: false,
        stroke: true,
        color: PALETTE.buildingLine,
        weight: 0.6,
        opacity: 0.55,
        fillColor: PALETTE.building[building.kind] || PALETTE.building[0],
        fillOpacity: 1
      }).addTo(map);
    });

    // железная дорога
    GEOM.rail.forEach((points) => {
      L.polyline(points, {
        renderer: railRenderer, interactive: false,
        color: PALETTE.rail, weight: 2, opacity: 0.85, dashArray: "6 7", lineCap: "round"
      }).addTo(map);
    });

    buildTrees();
    addRoads();
    buildLabels();
  }

  function bboxOf(points) {
    let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
    for (const [lat, lon] of points) {
      if (lat < minY) minY = lat;
      if (lat > maxY) maxY = lat;
      if (lon < minX) minX = lon;
      if (lon > maxX) maxX = lon;
    }
    return { minY, maxY, minX, maxX };
  }

  /* ---------- деревья в парках ---------- */
  function buildTrees() {
    if (!GEOM.green.length) return;
    const treeRenderer = L.canvas({ pane: "p-green", padding: 0.5 });
    const colors = ["#a9c98f", "#b4d29b", "#9dc489"];
    let count = 0;

    GEOM.green.forEach((ring, ringIndex) => {
      const box = bboxOf(ring);
      const width = box.maxX - box.minX;
      const height = box.maxY - box.minY;
      if (width * height < 0.00004) return; // совсем маленькие газоны пропускаем
      const step = 0.00042;
      const startX = Math.ceil(box.minX / step) * step;
      const startY = Math.ceil(box.minY / step) * step;
      for (let lon = startX; lon < box.maxX; lon += step) {
        for (let lat = startY; lat < box.maxY; lat += step) {
          const jitter = Math.sin((lon * 9137 + lat * 3571 + ringIndex) * 12.9898) * 0.00011;
          const x = lon + jitter;
          const y = lat + Math.cos((lon * 7211 + lat * 4373) * 7.233) * 0.00011;
          if (!pointInPolygon([y, x], ring)) continue;
          if (count > 2600) return;
          L.circleMarker([y, x], {
            renderer: treeRenderer,
            interactive: false,
            radius: 2.1 + ((ringIndex + count) % 3) * 0.5,
            stroke: false,
            fillColor: colors[(ringIndex + count) % colors.length],
            fillOpacity: 0.9
          }).addTo(map);
          count += 1;
        }
      }
    });
  }

  function pointInPolygon(point, polygon) {
    const [lat, lon] = point;
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const yi = polygon[i][0], xi = polygon[i][1];
      const yj = polygon[j][0], xj = polygon[j][1];
      const intersect = ((yi > lat) !== (yj > lat)) && (lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  /* ---------- подписи на карте ---------- */
  const EXTRA_LABELS = [
    { t: "water", n: "Цимлянское водохранилище", x: 47.5612, y: 42.1665 },
    { t: "water", n: "Дон", x: 47.4952, y: 42.1108 },
    { t: "water", n: "Сухо-Солёновская балка", x: 47.5338, y: 42.1675 },
    { t: "green", n: "Дендропарк", x: 47.5128, y: 42.1322 },
    { t: "district", n: "Старый город", x: 47.5112, y: 42.1435 },
    { t: "district", n: "Новый город", x: 47.5175, y: 42.2045 }
  ];

  function buildLabels() {
    const labels = [];
    EXTRA_LABELS.forEach((label) => labels.push({ type: label.t, name: label.n, lat: label.x, lon: label.y }));

    labels.forEach((label) => {
      if (!label.name) return;
      const el = L.divIcon({
        className: "map-label-wrap",
        html: `<span class="map-label map-label--${label.type}">${escapeHtml(label.name)}</span>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0]
      });
      L.marker([label.lat, label.lon], { icon: el, interactive: false, keyboard: false }).addTo(map);
    });

    // подписи улиц появляются при приближении
    const streetLabels = GEOM.labels.filter((label) => label.t === "street");
    const syncStreets = () => {
      const show = map.getZoom() >= 14;
      streetLabels.forEach((label) => {
        if (!label._marker) {
          const lat = ORIGIN[0] + label.y / SCALE;
          const lon = ORIGIN[1] + label.x / SCALE;
          let angle = label.a || 0;
          if (angle > 90) angle -= 180;
          if (angle < -90) angle += 180;
          const el = L.divIcon({
            className: "map-label-wrap map-label-wrap--street",
            html: `<span class="map-label map-label--street" style="--rot:${angle}deg">${escapeHtml(label.n)}</span>`,
            iconSize: [0, 0], iconAnchor: [0, 0]
          });
          label._marker = L.marker([lat, lon], { icon: el, interactive: false, keyboard: false });
        }
        if (show && !map.hasLayer(label._marker)) label._marker.addTo(map);
        if (!show && map.hasLayer(label._marker)) map.removeLayer(label._marker);
      });
    };
    map.on("zoomend", syncStreets);
    syncStreets();
  }

  /* ============================================================
     Маркеры
     ============================================================ */

  function pinIcon(place, extraClass = "") {
    const meta = catMeta(place);
    return L.divIcon({
      className: "map-pin-wrap",
      html: `<div class="map-pin ${extraClass}" data-id="${place.id}" style="--cat:${meta.color}">
        <div class="map-pin__bubble">${icon(place.icon)}</div>
        <span class="map-pin__tail"></span>
      </div>`,
      iconSize: [46, 56],
      iconAnchor: [23, 54],
      tooltipAnchor: [0, -46]
    });
  }

  function heroIcon(place, extraClass = "") {
    const art = place.heroArt || `hero-${place.id}`;
    const compact = window.innerWidth <= 640;
    const width = compact ? 80 : 90;
    const height = compact ? 86 : 96;
    return L.divIcon({
      className: "hero-pin-wrap",
      html: `<div class="hero-pin ${extraClass}" data-id="${place.id}">
        <div class="hero-pin__art"><svg viewBox="0 0 120 120" aria-hidden="true"><use href="#${art}"></use></svg></div>
        <span class="hero-pin__label">${escapeHtml(place.mapLabel || place.name)}</span>
        <span class="hero-pin__tail"></span>
      </div>`,
      iconSize: [width, height],
      iconAnchor: [width / 2, height - 2],
      tooltipAnchor: [0, -(height - 8)]
    });
  }

  function dotIcon(place, extraClass = "") {
    return L.divIcon({
      className: "map-dot-wrap",
      html: `<div class="map-dot ${extraClass}" data-id="${place.id}" style="--cat:${catMeta(place).color}"></div>`,
      iconSize: [18, 18],
      iconAnchor: [9, 9],
      tooltipAnchor: [0, -12]
    });
  }

  function miniIcon(place, extraClass = "") {
    return L.divIcon({
      className: "map-mini-wrap",
      html: `<div class="map-mini ${extraClass}" data-id="${place.id}" style="--cat:${catMeta(place).color}">
        ${icon(place.icon)}
      </div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
      tooltipAnchor: [0, -14]
    });
  }

  function routePinIcon(place, order, extraClass = "") {
    return L.divIcon({
      className: "map-pin-wrap",
      html: `<div class="map-pin map-pin--route ${extraClass}" data-id="${place.id}" style="--cat:${catMeta(place).color}">
        <div class="map-pin__bubble"><span class="map-pin__num">${order}</span></div>
        <span class="map-pin__tail"></span>
      </div>`,
      iconSize: [36, 44],
      iconAnchor: [18, 42],
      tooltipAnchor: [0, -36]
    });
  }

  function markerModeFor(place, heroSet) {
    const zoom = map.getZoom();
    const filtering = state.filter !== "all" || state.favOnly || Boolean(state.query.trim());
    if (state.activeRouteId) return "pin";
    if (place.hero && heroSet.has(place.id)) return "hero";
    if (filtering) return matchesFilter(place) ? "pin" : "mini";
    if (zoom < 13.9) return "mini";
    return "pin";
  }

  function computeHeroSet() {
    const zoom = map.getZoom();
    if (zoom >= 14.4 || state.activeRouteId) return new Set();
    const filtering = state.filter !== "all" || state.favOnly || Boolean(state.query.trim());
    const candidates = getVisiblePlaces()
      .filter((place) => place.hero && (!filtering || matchesFilter(place)))
      .sort((a, b) => HERO_ORDER.indexOf(a.id) - HERO_ORDER.indexOf(b.id));

    const accepted = [];
    const result = new Set();
    const heroGap = window.innerWidth <= 640 ? 96 : 72;
    candidates.forEach((place) => {
      const point = map.latLngToLayerPoint([place.lat, place.lon]);
      const offset = HERO_OFFSETS[place.id] || [0, 0];
      const x = point.x + offset[0];
      const y = point.y + offset[1];
      const clash = accepted.some((item) => Math.hypot(item.x - x, item.y - y) < heroGap);
      if (clash) return;
      accepted.push({ x, y });
      result.add(place.id);
    });
    return result;
  }

  function renderMarkers() {
    if (!map || !markerLayer) return;
    markerLayer.clearLayers();
    if (leaderLayer) leaderLayer.clearLayers();

    const route = state.activeRouteId ? routeById.get(state.activeRouteId) : null;
    const query = state.query.trim();
    const filterMode = (state.filter !== "all" || state.favOnly) && !query && !route;
    const heroSet = computeHeroSet();
    const visible = getVisiblePlaces();
    const list = filterMode ? PLACES.slice() : visible;

    list.forEach((place) => {
      let mode = markerModeFor(place, heroSet);
      const isMuted = filterMode && !matchesFilter(place);
      if (isMuted) mode = map.getZoom() < 13.9 ? "mini" : "pin";
      if (mode === "mini" && window.innerWidth <= 640) mode = "dot";
      const classNames = [
        state.activeId === place.id ? "is-active" : "",
        isMuted ? "is-muted" : ""
      ].filter(Boolean).join(" ");

      let latlng = [place.lat, place.lon];
      let markerIcon;
      if (mode === "hero") {
        markerIcon = heroIcon(place, classNames);
        const offset = HERO_OFFSETS[place.id];
        if (offset) {
          const target = offsetLatLng(place.lat, place.lon, offset[0], offset[1]);
          latlng = target;
          drawLeader([place.lat, place.lon], target);
        }
      } else if (mode === "mini") {
        markerIcon = miniIcon(place, classNames);
      } else if (mode === "dot") {
        markerIcon = dotIcon(place, classNames);
      } else {
        markerIcon = pinIcon(place, classNames);
        if (route) {
          const order = route.stops.indexOf(place.id) + 1;
          if (order > 0) markerIcon = routePinIcon(place, order, classNames);
        }
      }

      const marker = L.marker(latlng, {
        icon: markerIcon,
        riseOnHover: true,
        keyboard: true,
        title: place.name,
        zIndexOffset: state.activeId === place.id ? 1000 : (mode === "hero" ? 200 : 0)
      });

      marker.bindTooltip(escapeHtml(place.name), {
        direction: "top",
        offset: mode === "hero" ? [0, -88] : mode === "mini" ? [0, -14] : mode === "dot" ? [0, -10] : [0, -44],
        className: "place-tooltip",
        opacity: 1
      });

      marker.on("click", (event) => {
        if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
        if (isMuted) clearFilters();
        openPlace(place.id, { source: "map" });
      });

      markerLayer.addLayer(marker);
    });

    lastMarkerZoom = map.getZoom();
  }

  function clearFilters() {
    state.filter = "all";
    state.favOnly = false;
    state.query = "";
    dom.search.value = "";
    dom.searchClear.hidden = true;
    renderFilters();
    renderList();
  }

  function offsetLatLng(lat, lon, dx, dy) {
    const point = map.latLngToLayerPoint([lat, lon]);
    return map.layerPointToLatLng([point.x + dx, point.y + dy]);
  }

  function drawLeader(from, to) {
    if (!leaderLayer) return;
    L.polyline([from, to], {
      pane: "p-leaders",
      interactive: false,
      color: "#d29a8b",
      weight: 1.3,
      opacity: 0.75,
      dashArray: "2 4",
      lineCap: "round"
    }).addTo(leaderLayer);
    L.circleMarker(from, {
      pane: "p-leaders",
      interactive: false,
      radius: 3.4,
      color: "#fffaf3",
      weight: 1.4,
      fillColor: "#d98a9e",
      fillOpacity: 1
    }).addTo(leaderLayer);
  }

  /* ---------- маршрут ---------- */
  function renderRouteLine() {
    if (!map) return;
    if (routeLayer) {
      map.removeLayer(routeLayer);
      routeLayer = null;
    }
    const route = state.activeRouteId ? routeById.get(state.activeRouteId) : null;
    if (!route) return;

    const points = route.stops.map((id) => byId.get(id)).filter(Boolean).map((place) => [place.lat, place.lon]);
    const group = L.layerGroup();
    L.polyline(points, {
      pane: "p-route", interactive: false,
      color: "#fffaf3", weight: 9, opacity: 0.8, lineCap: "round", lineJoin: "round"
    }).addTo(group);
    L.polyline(points, {
      pane: "p-route", interactive: false,
      color: route.color, weight: 3.6, opacity: 0.95, dashArray: "1 9", lineCap: "round", lineJoin: "round"
    }).addTo(group);
    group.addTo(map);
    routeLayer = group;
  }

  /* ============================================================
     Инициализация карты
     ============================================================ */

  function initMap() {
    if (typeof L === "undefined") {
      showToast("Не удалось загрузить движок карты");
      return;
    }

    map = L.map("map", {
      zoomControl: false,
      attributionControl: false,
      minZoom: 11.5,
      maxZoom: 17.5,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 110,
      maxBounds: [[47.44, 42.02], [47.62, 42.33]],
      maxBoundsViscosity: 0.5,
      zoomAnimation: true,
      fadeAnimation: true
    }).setView([47.5205, 42.173], 13);

    createPanes();
    markerLayer = L.layerGroup().addTo(map);
    leaderLayer = L.layerGroup().addTo(map);

    buildBaseMap();

    L.control.attribution({ position: "bottomright", prefix: false })
      .addAttribution('© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>')
      .addTo(map);

    L.control.scale({ position: "bottomright", imperial: false, maxWidth: 90 }).addTo(map);

    map.on("zoomend", () => {
      renderMarkers();
    });

    map.on("click", () => {
      if (state.activeId) closeDetail();
      hideSearchResults();
    });

    map.whenReady(() => {
      mapReady = true;
      fitAll(false);
      renderMarkers();
      maybeFinishIntro();
    });

    window.__volgodonskMap = map;
  }

  function fitAll(animate = true) {
    if (!map) return;
    const bounds = L.latLngBounds(PLACES.map((place) => [place.lat, place.lon]));
    const compact = window.innerWidth <= 640;
    map.fitBounds(bounds, {
      paddingTopLeft: compact ? [10, 16] : [46, 54],
      paddingBottomRight: compact ? [10, 72] : [46, 54],
      maxZoom: compact ? 13.1 : 13.35,
      animate: animate && !reducedMotion(),
      duration: 0.7
    });
  }

  function flyToPlace(place, zoom = null) {
    if (!map) return;
    const targetZoom = zoom || Math.max(map.getZoom(), 15);
    if (isMobile()) {
      map.flyTo([place.lat, place.lon], targetZoom, { duration: reducedMotion() ? 0 : 0.8 });
      return;
    }
    const detailWidth = dom.detail.classList.contains("is-open")
      ? Math.min(dom.detail.offsetWidth || 412, map.getSize().x - 24) + 24
      : 0;
    const point = map.project(L.latLng(place.lat, place.lon), targetZoom);
    point.x += detailWidth / 2;
    const target = map.unproject(point, targetZoom);
    map.flyTo(target, targetZoom, { duration: reducedMotion() ? 0 : 0.8 });
  }

  function fitRoute(animate = true) {
    const route = state.activeRouteId ? routeById.get(state.activeRouteId) : null;
    if (!map || !route) return;
    const bounds = L.latLngBounds(route.stops.map((id) => byId.get(id)).filter(Boolean).map((place) => [place.lat, place.lon]));
    map.flyToBounds(bounds, {
      paddingTopLeft: [60, 70],
      paddingBottomRight: [60, 70],
      maxZoom: 15,
      animate: animate && !reducedMotion(),
      duration: 0.8
    });
  }

  /* ============================================================
     Чипы фильтров, список, поиск
     ============================================================ */

  function renderFilters() {
    const counts = {};
    PLACES.forEach((place) => { counts[place.category] = (counts[place.category] || 0) + 1; });
    const activeFilter = state.filter;
    const filtering = activeFilter !== "all" || state.favOnly;

    const chips = [];
    chips.push(`
      <button class="chip chip--all${activeFilter === "all" && !state.favOnly ? " is-active" : ""}${filtering && activeFilter !== "all" ? " is-muted" : ""}"
        type="button" data-filter="all" style="--chip-color:#d98a9e" aria-pressed="${activeFilter === "all" && !state.favOnly}">
        ${icon("i-compass")}<span>Все места</span><span class="chip__count">${PLACES.length}</span>
      </button>
    `);

    Object.entries(CATS).forEach(([key, meta]) => {
      if (key === "all") return;
      const count = counts[key] || 0;
      if (!count) return;
      const active = activeFilter === key;
      const muted = filtering && !active;
      chips.push(`
        <button class="chip${active ? " is-active" : ""}${muted ? " is-muted" : ""}" type="button"
          data-filter="${key}" style="--chip-color:${meta.color}" aria-pressed="${active}" title="${escapeHtml(meta.label)}">
          ${icon(meta.icon)}<span>${escapeHtml(meta.chip || meta.label)}</span><span class="chip__count">${count}</span>
        </button>
      `);
    });

    dom.filters.innerHTML = chips.join("");
    const favCount = PLACES.filter((place) => state.favorites.has(place.id)).length;
    dom.favCount.textContent = String(favCount);
    dom.favFilter.classList.toggle("is-active", state.favOnly);
    dom.favFilter.setAttribute("aria-pressed", String(state.favOnly));
    requestAnimationFrame(() => {
      syncFilterScroll();
      if (state.filter !== "all" || state.favOnly) {
        const active = dom.filters.querySelector(".chip.is-active");
        if (active) active.scrollIntoView({ inline: "center", block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
      }
    });
  }

  function syncFilterScroll() {
    if (!dom.filters || !dom.filtersMore) return;
    const max = dom.filters.scrollWidth - dom.filters.clientWidth;
    dom.filtersMore.hidden = max < 8 || dom.filters.scrollLeft >= max - 8;
  }

  function renderList() {
    const places = getVisiblePlaces();
    const total = PLACES.length;
    dom.panelTitle.textContent = getFilterTitle();
    dom.panelCount.textContent = String(places.length);
    dom.legendText.textContent = `${places.length} ${pluralize(places.length, ["место", "места", "мест"])} на карте`;

    if (!places.length) {
      dom.placeList.innerHTML = `
        <div class="empty-state">
          <span class="empty-state__icon">${icon("i-compass")}</span>
          <h3>Ничего не найдено</h3>
          <p>Попробуйте другой запрос или сбросьте фильтры.</p>
          <button class="btn btn--primary" type="button" data-reset>Сбросить фильтры</button>
        </div>`;
      return;
    }

    dom.placeList.innerHTML = places.map((place) => {
      const meta = catMeta(place);
      const active = state.activeId === place.id;
      const fav = state.favorites.has(place.id);
      return `
        <article class="place-card${active ? " is-active" : ""}" data-id="${place.id}" tabindex="0" role="button" aria-label="Открыть: ${escapeHtml(place.name)}">
          <div class="place-card__pic"><img src="${escapeHtml(place.thumb || place.image)}" alt="" loading="lazy" decoding="async"></div>
          <div class="place-card__body">
            <span class="place-card__cat" style="--cat-color:${meta.color}">${escapeHtml(meta.label)}</span>
            <h3 class="place-card__name">${escapeHtml(place.name)}</h3>
            <p class="place-card__short">${escapeHtml(place.short)}</p>
          </div>
          <button class="place-card__fav${fav ? " is-fav" : ""}" type="button" data-fav="${place.id}"
            aria-label="${fav ? "Убрать из избранного" : "В избранное"}" aria-pressed="${fav}" title="${fav ? "Убрать из избранного" : "В избранное"}">
            ${icon("i-heart")}
          </button>
        </article>`;
    }).join("");
  }

  function rankPlaces(query) {
    const q = normalize(query);
    if (!q) return [];
    return PLACES
      .map((place) => {
        const name = normalize(place.name);
        const short = normalize(place.short);
        const address = normalize(place.address);
        const tags = normalize(place.tags.join(" "));
        const cat = normalize(catMeta(place).label);
        let score = 0;
        if (name === q) score += 100;
        if (name.startsWith(q)) score += 55;
        if (name.includes(q)) score += 35;
        if (tags.includes(q)) score += 18;
        if (address.includes(q)) score += 12;
        if (short.includes(q)) score += 8;
        if (cat.includes(q)) score += 10;
        return { place, score };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((item) => item.place);
  }

  function renderSearchResults() {
    const query = state.query.trim();
    if (query.length < 2) {
      hideSearchResults();
      return;
    }
    const hits = rankPlaces(query);
    if (!hits.length) {
      dom.searchResults.innerHTML = `<div class="search-empty">Ничего не нашлось. Попробуйте «парк», «музей» или «Ленина».</div>`;
    } else {
      dom.searchResults.innerHTML = hits.map((place) => {
        const meta = catMeta(place);
        return `
          <button class="search-hit" type="button" data-hit="${place.id}">
            <span class="search-hit__icon">${icon(place.icon)}</span>
            <span class="search-hit__text">
              <strong>${escapeHtml(place.name)}</strong>
              <small>${escapeHtml(place.address)}</small>
            </span>
            <span class="search-hit__cat">${escapeHtml(meta.chip || meta.label)}</span>
          </button>`;
      }).join("");
    }
    dom.searchResults.hidden = false;
  }

  function hideSearchResults() {
    dom.searchResults.hidden = true;
  }

  /* ============================================================
     Карточка места
     ============================================================ */

  function renderDetail(place) {
    const meta = catMeta(place);
    const fav = state.favorites.has(place.id);
    const route = state.activeRouteId ? routeById.get(state.activeRouteId) : null;
    const visible = getVisiblePlaces();
    const index = visible.findIndex((item) => item.id === place.id);
    const prev = index > 0 ? visible[index - 1] : null;
    const next = index >= 0 && index < visible.length - 1 ? visible[index + 1] : null;
    const yandexRoute = `https://yandex.ru/maps/?rtext=~${place.lat},${place.lon}&rtt=auto`;
    const creditUrl = place.source ? safeUrl(place.source) : "";
    const isPhoto = place.imageKind === "Фото";
    const credit = creditUrl
      ? `<a href="${escapeHtml(creditUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(place.credit)}</a> · ${escapeHtml(place.license)}${isPhoto ? " · Wikimedia Commons" : ""}${place.imageNote ? ` · ${escapeHtml(place.imageNote)}` : ""}`
      : "Иллюстрация создана для проекта и не является документальным фото.";

    dom.detail.classList.toggle("detail--art", !isPhoto);
    dom.detail.innerHTML = `
      <div class="detail__scroll">
        <div class="detail__hero${isPhoto ? "" : " detail__hero--art"}">
          <img src="${escapeHtml(place.image)}" alt="${escapeHtml(place.imageAlt)}" style="object-position:${escapeHtml(place.imagePosition || "center")}">
          <span class="detail__kind">${icon(isPhoto ? "i-photo" : "i-star")} ${isPhoto ? "Фото" : "Иллюстрация"}</span>
          <button class="detail__zoom" type="button" data-photo aria-label="Открыть изображение">
            ${icon("i-expand")}
          </button>
          <button class="detail__close" type="button" data-close-detail aria-label="Закрыть карточку">
            ${icon("i-close")}
          </button>
        </div>
        <div class="detail__body">
          <div class="detail__cat" style="--cat-color:${meta.color}">
            ${escapeHtml(meta.label)}${route && route.stops.includes(place.id) ? ` · остановка ${route.stops.indexOf(place.id) + 1}` : ""}
          </div>
          <h2>${escapeHtml(place.name)}</h2>
          <p class="detail__address">${icon("i-pin")}<span>${escapeHtml(place.address)}</span></p>

          <div class="detail__facts">
            ${place.facts.map((fact) => `
              <div class="detail__fact">
                <div class="detail__fact-value">${escapeHtml(fact.value)}</div>
                <div class="detail__fact-label">${escapeHtml(fact.label)}</div>
              </div>`).join("")}
          </div>

          <div class="detail__text">
            ${place.description.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join("")}
          </div>

          ${place.tip ? `<div class="detail__tip"><strong>Совет</strong>${escapeHtml(place.tip)}</div>` : ""}

          <div class="detail__actions">
            <a class="btn btn--primary" href="${escapeHtml(yandexRoute)}" target="_blank" rel="noopener noreferrer">
              ${icon("i-route")} Маршрут
            </a>
            <button class="detail__icon-btn" type="button" data-map-focus aria-label="Показать на карте" title="Показать на карте">
              ${icon("i-pin")}
            </button>
            <button class="detail__icon-btn" type="button" data-share aria-label="Поделиться" title="Поделиться">
              ${icon("i-share")}
            </button>
            <button class="detail__icon-btn${fav ? " is-fav" : ""}" type="button" data-fav-detail
              aria-label="${fav ? "Убрать из избранного" : "В избранное"}" aria-pressed="${fav}" title="${fav ? "Убрать из избранного" : "В избранное"}">
              ${icon("i-heart")}
            </button>
          </div>

          <p class="detail__source">
            ${creditUrl ? "Изображение: " : ""}${credit}
          </p>

          <nav class="detail__nav" aria-label="Другие места">
            ${prev ? `<button class="detail__nav-btn" type="button" data-prev aria-label="Предыдущее: ${escapeHtml(prev.name)}">${icon("i-arrow-left")}<span>${escapeHtml(prev.name)}</span></button>` : "<span></span>"}
            ${next ? `<button class="detail__nav-btn" type="button" data-next aria-label="Следующее: ${escapeHtml(next.name)}"><span>${escapeHtml(next.name)}</span>${icon("i-arrow-right")}</button>` : "<span></span>"}
          </nav>
        </div>
      </div>
    `;
  }

  function openPlace(id, options = {}) {
    const place = byId.get(id);
    if (!place) return;

    state.activeId = id;
    state.lastFocused = document.activeElement;
    renderDetail(place);
    dom.detail.setAttribute("aria-hidden", "false");
    renderList();
    renderMarkers();

    if (isMobile() && state.panelOpen) setPanel(false);
    if (isMobile()) closeSearchKeyboard();

    requestAnimationFrame(() => {
      dom.detail.classList.add("is-open");
      flyToPlace(place);
    });

    if (options.source === "map") {
      setTimeout(() => {
        const card = dom.placeList.querySelector(`[data-id="${id}"]`);
        if (card) card.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
      }, 120);
    }

    setHash(`place=${id}`);
    hideSearchResults();
  }

  function closeDetail(options = {}) {
    const { restoreFocus = true } = options;
    if (!state.activeId) return;
    const lastId = state.activeId;
    state.activeId = null;
    dom.detail.classList.remove("is-open");
    dom.detail.setAttribute("aria-hidden", "true");
    renderList();
    renderMarkers();
    setHash(state.activeRouteId ? `route=${state.activeRouteId}` : "");

    setTimeout(() => {
      if (!state.activeId) dom.detail.innerHTML = "";
    }, 460);

    if (restoreFocus) {
      const card = lastId ? dom.placeList.querySelector(`[data-id="${lastId}"]`) : null;
      if (card) card.focus({ preventScroll: true });
    }
  }

  function closeSearchKeyboard() {
    if (document.activeElement === dom.search) dom.search.blur();
  }

  function goRelative(direction) {
    if (!state.activeId) return;
    const places = getVisiblePlaces();
    if (places.length < 2) return;
    let index = places.findIndex((place) => place.id === state.activeId);
    if (index === -1) index = 0;
    const nextIndex = (index + direction + places.length) % places.length;
    openPlace(places[nextIndex].id, { source: "nav" });
  }

  function toggleFavorite(id) {
    if (!byId.has(id)) return;
    if (state.favorites.has(id)) {
      state.favorites.delete(id);
      showToast("Убрано из избранного");
    } else {
      state.favorites.add(id);
      showToast("Сохранено в избранном");
    }
    saveFavorites();
    renderFilters();
    renderList();
    renderMarkers();

    const button = dom.detail.querySelector("[data-fav-detail]");
    if (button && state.activeId === id) {
      const fav = state.favorites.has(id);
      button.classList.toggle("is-fav", fav);
      button.setAttribute("aria-pressed", String(fav));
      button.setAttribute("aria-label", fav ? "Убрать из избранного" : "В избранное");
      button.setAttribute("title", fav ? "Убрать из избранного" : "В избранное");
    }
  }

  function sharePlace(place) {
    const base = window.location.href.split("#")[0];
    const url = `${base}#place=${place.id}`;
    if (navigator.share) {
      navigator.share({ title: `${place.name} — Волгодонск`, text: place.short, url }).catch((error) => {
        if (error && error.name !== "AbortError") copyLink(url);
      });
      return;
    }
    copyLink(url);
  }

  function copyLink(url) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(url).then(
        () => showToast("Ссылка скопирована"),
        () => fallbackCopy(url)
      );
    } else {
      fallbackCopy(url);
    }
  }

  function fallbackCopy(url) {
    const area = document.createElement("textarea");
    area.value = url;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand("copy");
      showToast("Ссылка скопирована");
    } catch (error) {
      showToast("Не удалось скопировать ссылку");
    }
    document.body.removeChild(area);
  }

  function openLightbox(place) {
    if (!place) return;
    state.lightboxOpen = true;
    dom.lightboxImage.src = place.image;
    dom.lightboxImage.alt = place.imageAlt;
    dom.lightboxCaption.textContent = `${place.name} · ${place.imageKind}${place.credit ? ` · ${place.credit}` : ""}`;
    dom.lightbox.hidden = false;
    setTimeout(() => $("#lightboxClose").focus({ preventScroll: true }), 30);
  }

  function closeLightbox() {
    state.lightboxOpen = false;
    dom.lightbox.hidden = true;
    dom.lightboxImage.src = "";
    if (state.activeId) {
      const close = dom.detail.querySelector("[data-close-detail]");
      if (close) close.focus({ preventScroll: true });
    }
  }

  /* ============================================================
     Панель / маршруты / модальные окна
     ============================================================ */

  function setPanel(open) {
    state.panelOpen = open;
    dom.panel.classList.toggle("is-open", open && isMobile());
    dom.panel.classList.toggle("is-hidden", !open && !isMobile());
    dom.listToggle.setAttribute("aria-expanded", String(open));
  }

  function renderRouteGrid() {
    dom.routeGrid.innerHTML = ROUTES.map((route, index) => `
      <article class="route-card" style="--route-color:${route.color}">
        <div class="route-card__top">
          <span class="route-card__num">${String(index + 1).padStart(2, "0")} · ${icon(route.icon)}</span>
          <span class="route-card__note">${escapeHtml(route.note)}</span>
        </div>
        <h3>${escapeHtml(route.name)}</h3>
        <p>${escapeHtml(route.subtitle)}</p>
        <div class="route-card__stops">
          ${route.stops.map((id) => `<span class="route-card__stop">${escapeHtml(byId.get(id)?.name || "")}</span>`).join("")}
        </div>
        <button class="route-card__btn" type="button" data-route="${route.id}">
          Показать на карте ${icon("i-arrow")}
        </button>
      </article>
    `).join("");
  }

  function activateRoute(id) {
    const route = routeById.get(id);
    if (!route) return;
    state.activeRouteId = id;
    state.filter = "all";
    state.favOnly = false;
    state.query = "";
    dom.search.value = "";
    dom.searchClear.hidden = true;
    closeDetail({ restoreFocus: false });
    closeModal("routesModal", { restoreFocus: false });
    renderFilters();
    renderList();
    renderRouteLine();
    renderMarkers();
    renderRouteBanner();
    setTimeout(() => fitRoute(true), 80);
    setHash(`route=${id}`);
    showToast(`Маршрут «${route.name}» на карте`);
    if (isMobile()) setPanel(false);
  }

  function renderRouteBanner() {
    const route = state.activeRouteId ? routeById.get(state.activeRouteId) : null;
    if (!route) {
      dom.routeBanner.hidden = true;
      dom.routeBanner.innerHTML = "";
      return;
    }
    dom.routeBanner.hidden = false;
    dom.routeBanner.innerHTML = `
      <div class="route-banner__top">
        <div>
          <p class="eyebrow">Маршрут</p>
          <h3>${escapeHtml(route.name)}</h3>
        </div>
        <button class="route-banner__reset" type="button" data-clear-route>${icon("i-close")} Сбросить</button>
      </div>
      <p>${escapeHtml(route.note)} · ${route.stops.length} ${pluralize(route.stops.length, ["остановка", "остановки", "остановок"])}</p>
    `;
  }

  function clearRoute() {
    if (!state.activeRouteId) return;
    state.activeRouteId = null;
    renderRouteBanner();
    renderRouteLine();
    renderMarkers();
    renderList();
    fitAll(true);
    setHash("");
    showToast("Маршрут сброшен");
  }

  function resetAll() {
    state.filter = "all";
    state.query = "";
    state.favOnly = false;
    state.activeRouteId = null;
    dom.search.value = "";
    dom.searchClear.hidden = true;
    hideSearchResults();
    renderFilters();
    renderRouteBanner();
    renderRouteLine();
    renderList();
    renderMarkers();
    closeDetail({ restoreFocus: false });
    fitAll(true);
    setHash("");
  }

  function openModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    closeDetail({ restoreFocus: false });
    state.lastFocused = document.activeElement;
    state.activeModal = id;
    modal.hidden = false;
    setTimeout(() => {
      const close = modal.querySelector("[data-close-modal]");
      if (close) close.focus({ preventScroll: true });
    }, 40);
  }

  function closeModal(id, options = {}) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.hidden = true;
    if (state.activeModal === id) state.activeModal = null;
    if (options.restoreFocus !== false) {
      const trigger = state.lastFocused;
      if (trigger instanceof HTMLElement && document.contains(trigger)) trigger.focus({ preventScroll: true });
    }
  }

  function trapFocus(event, container) {
    if (event.key !== "Tab") return;
    const focusable = $$('a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])', container)
      .filter((element) => element.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /* ============================================================
     Заставка
     ============================================================ */

  let introHidden = false;
  let introStartedAt = Date.now();
  let introStatusTimer = null;

  function maybeFinishIntro() {
    if (introHidden || !mapReady) return;
    const minimum = reducedMotion() ? 700 : 2800;
    const wait = Math.max(0, minimum - (Date.now() - introStartedAt));
    setTimeout(hideIntro, wait);
  }

  function hideIntro() {
    if (introHidden) return;
    introHidden = true;
    clearInterval(introStatusTimer);
    dom.intro.classList.add("is-leaving");
    setTimeout(() => {
      dom.intro.style.display = "none";
      if (map) {
        map.invalidateSize();
        if (!state.activeId && !state.activeRouteId) setTimeout(() => fitAll(false), 60);
      }
    }, reducedMotion() ? 30 : 950);
  }

  function startIntroSequence() {
    const statuses = ["Рисуем город…", "Сажаем деревья…", "Расставляем метки…", "Почти готово…"];
    let index = 0;
    introStatusTimer = setInterval(() => {
      index += 1;
      if (index >= statuses.length) { clearInterval(introStatusTimer); return; }
      dom.introStatus.textContent = statuses[index];
    }, 800);

    maybeFinishIntro();
    setTimeout(hideIntro, 7000);
  }

  /* ============================================================
     Экспорт карты в PNG
     ============================================================ */

  function symbolUrl(id, size, color = "#7b4f41") {
    const symbol = document.getElementById(id);
    if (!symbol) return null;
    const viewBox = symbol.getAttribute("viewBox") || "0 0 24 24";
    const inner = symbol.innerHTML;
    const isHero = id.startsWith("hero-");
    const body = isHero
      ? inner
      : `<g fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" color="${color}">${inner}</g>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${size}" height="${size}">${body}</svg>`;
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  function loadImage(url) {
    return new Promise((resolve) => {
      if (!url) { resolve(null); return; }
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  function projectForExport(latlng, zoom, topLeft, scale) {
    const point = map.project(L.latLng(latlng), zoom);
    return { x: (point.x - topLeft.x) * scale, y: (point.y - topLeft.y) * scale };
  }

  function drawPath(ctx, points, project, { fill, stroke, width = 1, close = false }) {
    if (!points.length) return;
    ctx.beginPath();
    points.forEach((point, index) => {
      const p = project(point);
      if (index === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    if (close) ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke && width) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
  }

  async function exportMap() {
    if (state.exportBusy) return;
    if (!map || !mapReady) { showToast("Карта ещё готовится"); return; }
    state.exportBusy = true;
    showToast("Готовим картинку…");

    try {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;

      const size = map.getSize();
      const zoom = map.getZoom();
      const bounds = map.getBounds();
      const scale = Math.min(2, 2200 / Math.max(size.x, size.y));
      const W = Math.round(size.x * scale);
      const H = Math.round(size.y * scale);
      const header = Math.round(150 * Math.max(1, scale * 0.82));
      const footer = Math.round(64 * Math.max(1, scale * 0.82));
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H + header + footer;
      const ctx = canvas.getContext("2d");

      const topLeft = map.project(bounds.getNorthWest(), zoom);
      const project = (latlng) => projectForExport(latlng, zoom, topLeft, scale);

      // фон
      ctx.fillStyle = "#fdf6ef";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.save();
      ctx.translate(0, header);

      // землепользование
      Object.entries(GEOM.landuse).forEach(([bucket, list]) => {
        ctx.fillStyle = PALETTE.landuse[bucket] || PALETTE.landuse.other;
        list.forEach((ring) => drawPath(ctx, ring, project, { fill: ctx.fillStyle, close: true }));
      });

      // парки
      GEOM.green.forEach((ring) => drawPath(ctx, ring, project, { fill: PALETTE.green, stroke: PALETTE.greenLine, width: scale, close: true }));

      // вода
      GEOM.water.forEach((ring) => drawPath(ctx, ring, project, { fill: PALETTE.water, stroke: PALETTE.waterLine, width: scale, close: true }));
      GEOM.rivers.forEach((river) => {
        const w = (river.width >= 3 ? 13 : river.width === 2 ? 8 : 3) * scale;
        drawPath(ctx, river.points, project, { stroke: PALETTE.waterLine, width: w + 2 * scale });
        drawPath(ctx, river.points, project, { stroke: PALETTE.river, width: w });
      });

      // здания
      ctx.lineWidth = 0.7 * scale;
      GEOM.buildings.forEach((building) => {
        drawPath(ctx, building.points, project, {
          fill: PALETTE.building[building.kind] || PALETTE.building[0],
          stroke: PALETTE.buildingLine,
          width: 0.5 * scale,
          close: true
        });
      });

      // дороги
      const order = ["pedestrian", "living_street", "unclassified", "residential", "tertiary", "secondary", "primary", "trunk", "motorway"];
      order.forEach((cls) => {
        const list = GEOM.roads[cls];
        if (!list) return;
        const weight = ROAD_WEIGHT[cls] || 2.4;
        if (weight >= 4.5) {
          list.forEach((road) => drawPath(ctx, road.points, project, { stroke: PALETTE.roadCasing, width: (weight + 4) * scale }));
        }
        list.forEach((road) => drawPath(ctx, road.points, project, { stroke: PALETTE.roads[cls] || PALETTE.roads.residential, width: weight * scale }));
      });

      // железная дорога
      ctx.setLineDash([6 * scale, 7 * scale]);
      GEOM.rail.forEach((points) => drawPath(ctx, points, project, { stroke: PALETTE.rail, width: 2 * scale }));
      ctx.setLineDash([]);

      // метки
      const places = getVisiblePlaces();
      const images = new Map();
      await Promise.all(places.filter((place) => place.hero).map(async (place) => {
        images.set(place.id, await loadImage(symbolUrl(place.heroArt || `hero-${place.id}`, 120)));
      }));
      const iconImages = new Map();
      await Promise.all(Array.from(new Set(places.map((place) => place.icon))).map(async (iconId) => {
        iconImages.set(iconId, await loadImage(symbolUrl(iconId, 24)));
      }));

      const heroMode = zoom < 14.4 && !state.activeRouteId;
      places.forEach((place) => {
        const p = project([place.lat, place.lon]);
        const isHero = heroMode && place.hero;
        const r = (isHero ? 34 : 17) * scale;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        const gradient = ctx.createLinearGradient(p.x, p.y - r, p.x, p.y + r);
        gradient.addColorStop(0, "#ffe4d5");
        gradient.addColorStop(1, "#f6bda8");
        ctx.fillStyle = gradient;
        ctx.fill();
        ctx.lineWidth = 2.4 * scale;
        ctx.strokeStyle = "#fffaf3";
        ctx.stroke();

        const image = isHero ? images.get(place.id) : iconImages.get(place.icon);
        if (image) {
          const imgSize = isHero ? r * 1.72 : r * 1.05;
          ctx.save();
          ctx.beginPath();
          ctx.arc(p.x, p.y, r - 1.5 * scale, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(image, p.x - imgSize / 2, p.y - imgSize / 2, imgSize, imgSize);
          ctx.restore();
        }

        if (isHero) {
          const label = place.mapLabel || place.name;
          ctx.font = `700 ${11 * scale}px Nunito, sans-serif`;
          const width = Math.min(ctx.measureText(label).width + 14 * scale, 150 * scale);
          const labelY = p.y + r + 4 * scale;
          ctx.fillStyle = "rgba(255,252,247,0.96)";
          roundRect(ctx, p.x - width / 2, labelY, width, 18 * scale, 9 * scale);
          ctx.fill();
          ctx.fillStyle = "#754c40";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(label, p.x, labelY + 9.5 * scale);
        }
      });

      // рамка карты
      ctx.restore();
      ctx.strokeStyle = "rgba(205,154,134,0.4)";
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, header + 0.5, W - 1, H - 1);

      // шапка
      ctx.fillStyle = "#fdf3ea";
      ctx.fillRect(0, 0, W, header);
      const headScale = Math.max(1, scale * 0.82);
      let titleSize = 34 * headScale;
      const title = "Туристическая карта Волгодонска";
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      do {
        ctx.font = `700 ${titleSize}px Comfortaa, Nunito, sans-serif`;
        if (ctx.measureText(title).width <= W - 72 * headScale) break;
        titleSize -= 2 * headScale;
      } while (titleSize > 14 * headScale);
      ctx.fillStyle = "#b56076";
      ctx.fillText(title, 24 * headScale + 10, header * 0.46);
      ctx.fillStyle = "#a2806f";
      ctx.font = `700 ${11 * headScale}px Nunito, sans-serif`;
      const subtitle = `${places.length} ${pluralize(places.length, ["место", "места", "мест"])} · Ростовская область · ${new Date().toLocaleDateString("ru-RU")}`;
      ctx.fillText(subtitle, 24 * headScale + 10, header * 0.46 + 22 * headScale);

      // подвал
      ctx.fillStyle = "#fdf6ef";
      ctx.fillRect(0, header + H, W, footer);
      ctx.textAlign = "center";
      ctx.fillStyle = "#a2806f";
      ctx.font = `600 ${10.5 * Math.max(1, scale * 0.82)}px Nunito, sans-serif`;
      ctx.fillText("Данные: © OpenStreetMap contributors (ODbL) · Схема и иллюстрации: проект «Туристическая карта Волгодонска»", W / 2, header + H + footer / 2);

      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("canvas");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const date = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.download = `volgodonsk-map-${date}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast("Карта сохранена в PNG");
    } catch (error) {
      showToast("Не удалось сохранить картинку");
    } finally {
      state.exportBusy = false;
    }
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* ============================================================
     Геолокация
     ============================================================ */

  function distanceKm(lat1, lon1, lat2, lon2) {
    const rad = (value) => (value * Math.PI) / 180;
    const dLat = rad(lat2 - lat1);
    const dLon = rad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function locateUser() {
    if (!navigator.geolocation) {
      showToast("Геолокация не поддерживается браузером");
      return;
    }
    const button = $("#btnLocate");
    button.classList.add("is-loading");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        button.classList.remove("is-loading");
        const { latitude: lat, longitude: lon } = position.coords;
        if (distanceKm(47.517, 42.158, lat, lon) > 55) {
          showToast("Вы не в Волгодонске — карта осталась в городе");
          return;
        }
        if (userMarker) {
          userMarker.setLatLng([lat, lon]);
        } else {
          const userIcon = L.divIcon({ className: "", html: '<div class="user-pin"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
          userMarker = L.marker([lat, lon], { icon: userIcon, interactive: false, pane: "p-pins" }).addTo(map);
          userMarker.bindTooltip("Вы здесь", { direction: "top", offset: [0, -12], className: "place-tooltip", opacity: 1 });
        }
        map.flyTo([lat, lon], 15.5, { duration: reducedMotion() ? 0 : 0.9 });
        showToast("Ваше местоположение на карте");
      },
      (error) => {
        button.classList.remove("is-loading");
        showToast(error.code === 1 ? "Разрешите доступ к геолокации" : "Не удалось определить местоположение");
      },
      { enableHighAccuracy: true, timeout: 9000, maximumAge: 60000 }
    );
  }

  /* ============================================================
     Ссылки-состояния
     ============================================================ */

  function setHash(value) {
    try {
      const base = window.location.href.split("#")[0];
      history.replaceState(null, "", value ? `${base}#${value}` : base);
    } catch (error) { /* file:// */ }
  }

  function applyHash(initial = false) {
    const hash = decodeURIComponent((window.location.hash || "").replace(/^#/, ""));
    if (!hash) return false;
    if (hash.startsWith("place=")) {
      const id = hash.slice(6);
      if (byId.has(id)) {
        setTimeout(() => openPlace(id, { source: "hash" }), initial ? 700 : 0);
        return true;
      }
    }
    if (hash.startsWith("route=")) {
      const id = hash.slice(6);
      if (routeById.has(id)) {
        state.activeRouteId = id;
        renderRouteBanner();
        renderRouteLine();
        renderMarkers();
        renderList();
        setTimeout(() => fitRoute(false), initial ? 700 : 60);
        return true;
      }
    }
    return false;
  }

  /* ============================================================
     События
     ============================================================ */

  function bindUI() {
    // фильтры
    dom.filters.addEventListener("click", (event) => {
      const chip = event.target.closest("[data-filter]");
      if (!chip) return;
      const value = chip.dataset.filter;
      if (state.activeRouteId) {
        state.activeRouteId = null;
        renderRouteBanner();
        renderRouteLine();
      }
      state.filter = value === "all" ? "all" : (state.filter === value ? "all" : value);
      if (value === "all") state.favOnly = false;
      renderFilters();
      renderList();
      renderMarkers();
      setHash("");
    });

    dom.favFilter.addEventListener("click", () => {
      state.favOnly = !state.favOnly;
      state.activeRouteId = null;
      renderFilters();
      renderList();
      renderMarkers();
      renderRouteBanner();
      renderRouteLine();
    });

    dom.filtersMore.addEventListener("click", () => {
      dom.filters.scrollBy({ left: 280, behavior: reducedMotion() ? "auto" : "smooth" });
    });
    dom.filters.addEventListener("scroll", syncFilterScroll, { passive: true });

    // поиск
    dom.search.addEventListener("input", () => {
      dom.searchClear.hidden = !dom.search.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.query = dom.search.value;
        renderList();
        renderMarkers();
        renderSearchResults();
      }, 110);
    });

    dom.search.addEventListener("focus", () => {
      if (state.query.trim().length >= 2) renderSearchResults();
    });

    dom.search.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        const first = rankPlaces(dom.search.value)[0] || getVisiblePlaces()[0];
        if (first) {
          event.preventDefault();
          openPlace(first.id, { source: "search" });
        }
      }
      if (event.key === "Escape") {
        hideSearchResults();
        dom.search.blur();
      }
    });

    dom.searchClear.addEventListener("click", () => {
      dom.search.value = "";
      dom.searchClear.hidden = true;
      state.query = "";
      renderList();
      renderMarkers();
      hideSearchResults();
      dom.search.focus();
    });

    dom.searchResults.addEventListener("mousedown", (event) => {
      event.preventDefault();
      const hit = event.target.closest("[data-hit]");
      if (!hit) return;
      openPlace(hit.dataset.hit, { source: "search" });
    });

    document.addEventListener("click", (event) => {
      if (!event.target.closest(".searchbox")) hideSearchResults();
    });

    // список
    dom.placeList.addEventListener("click", (event) => {
      const fav = event.target.closest("[data-fav]");
      if (fav) {
        event.stopPropagation();
        toggleFavorite(fav.dataset.fav);
        return;
      }
      if (event.target.closest("[data-reset]")) {
        resetAll();
        return;
      }
      const card = event.target.closest("[data-id]");
      if (card) openPlace(card.dataset.id, { source: "list" });
    });

    dom.placeList.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      const card = event.target.closest("[data-id]");
      if (!card) return;
      event.preventDefault();
      openPlace(card.dataset.id, { source: "list" });
    });

    // карточка
    dom.detail.addEventListener("click", (event) => {
      if (event.target.closest("[data-close-detail]")) { closeDetail(); return; }
      if (event.target.closest("[data-photo]") || event.target.closest(".detail__hero img")) {
        if (state.activeId) openLightbox(byId.get(state.activeId));
        return;
      }
      if (event.target.closest("[data-fav-detail]") && state.activeId) { toggleFavorite(state.activeId); return; }
      if (event.target.closest("[data-share]") && state.activeId) { sharePlace(byId.get(state.activeId)); return; }
      if (event.target.closest("[data-prev]")) { goRelative(-1); return; }
      if (event.target.closest("[data-next]")) { goRelative(1); return; }
      if (event.target.closest("[data-map-focus]") && state.activeId) {
        const place = byId.get(state.activeId);
        if (isMobile()) { closeDetail(); setTimeout(() => flyToPlace(place, 16), 260); }
        else flyToPlace(place, 16);
      }
    });

    // панель
    dom.panelClose.addEventListener("click", () => setPanel(false));
    dom.listToggle.addEventListener("click", () => setPanel(!state.panelOpen));

    // кнопки карты
    $("#btnZoomIn").addEventListener("click", () => map && map.zoomIn(0.5));
    $("#btnZoomOut").addEventListener("click", () => map && map.zoomOut(0.5));
    $("#btnLocate").addEventListener("click", locateUser);
    $("#btnReset").addEventListener("click", resetAll);
    $("#brandHome").addEventListener("click", resetAll);
    $("#btnExport").addEventListener("click", exportMap);

    // маршруты и модальные окна
    $$("[data-open-routes]").forEach((button) => button.addEventListener("click", () => openModal("routesModal")));
    $$("[data-open-about]").forEach((button) => button.addEventListener("click", () => openModal("aboutModal")));
    $$("[data-close-modal]").forEach((button) => button.addEventListener("click", () => closeModal(button.dataset.closeModal)));
    [dom.routesModal, dom.aboutModal].forEach((modal) => {
      modal.addEventListener("click", (event) => { if (event.target === modal) closeModal(modal.id); });
    });

    dom.routeGrid.addEventListener("click", (event) => {
      const button = event.target.closest("[data-route]");
      if (button) activateRoute(button.dataset.route);
    });

    dom.routeBanner.addEventListener("click", (event) => {
      if (event.target.closest("[data-clear-route]")) clearRoute();
    });

    dom.lightbox.addEventListener("click", (event) => { if (event.target === dom.lightbox) closeLightbox(); });
    $("#lightboxClose").addEventListener("click", closeLightbox);

    dom.introSkip.addEventListener("click", hideIntro);

    window.addEventListener("hashchange", () => {
      const hash = decodeURIComponent((window.location.hash || "").replace(/^#/, ""));
      if (!hash) { if (state.activeId) closeDetail({ restoreFocus: false }); return; }
      applyHash(false);
    });

    window.addEventListener("resize", debounce(() => {
      if (!map) return;
      map.invalidateSize();
      if (!isMobile() && state.panelOpen !== true) setPanel(true);
      renderMarkers();
      syncFilterScroll();
    }, 200));

    document.addEventListener("keydown", handleGlobalKeydown);
  }

  function debounce(fn, delay) {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  }

  function handleGlobalKeydown(event) {
    if (event.key === "Tab") {
      if (state.lightboxOpen) { trapFocus(event, dom.lightbox); return; }
      if (state.activeModal) {
        const modal = document.getElementById(state.activeModal);
        if (modal) trapFocus(event, modal);
        return;
      }
    }

    if (event.key === "Escape") {
      if (state.lightboxOpen) { closeLightbox(); return; }
      if (state.activeModal) { closeModal(state.activeModal); return; }
      if (!dom.searchResults.hidden) { hideSearchResults(); return; }
      if (state.activeId) { closeDetail(); return; }
      if (state.query) {
        dom.search.value = "";
        state.query = "";
        dom.searchClear.hidden = true;
        renderList();
        renderMarkers();
        return;
      }
      if (isMobile() && state.panelOpen) setPanel(false);
      return;
    }

    if ((event.key === "/" || (event.key === "о" && event.ctrlKey)) && !isTypingTarget(event.target) && !state.activeModal && !state.lightboxOpen) {
      event.preventDefault();
      dom.search.focus();
      dom.search.select();
    }
  }

  function isTypingTarget(target) {
    if (!(target instanceof HTMLElement)) return false;
    return ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable;
  }

  /* ============================================================
     Старт
     ============================================================ */

  function init() {
    renderFilters();
    renderList();
    renderRouteGrid();
    setPanel(!isMobile());
    initMap();
    bindUI();
    applyHash(true);
    startIntroSequence();

    // подсказка «колесо — масштаб» гаснет
    setTimeout(() => dom.mapHint && dom.mapHint.classList.add("is-hidden"), 7000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

