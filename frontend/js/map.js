// Mapa con Leaflet: todos los restaurantes agrupados en clústeres y coloreados por su nota.
import { esc, gradeBadge, gradeColor, gradeInfo } from "./ui.js";

const L = window.L;
// Nueva York con un margen alrededor (parte de Nueva Jersey, Westchester y Long Island).
// El mapa no deja salir de esta zona ni alejarse más allá de MIN_ZOOM.
const NYC_VIEW = L.latLngBounds([40.47, -74.30], [40.95, -73.65]);
const MAX_BOUNDS = L.latLngBounds([40.30, -74.60], [41.10, -73.30]);
const MIN_ZOOM = 10;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let map;
let cluster;
let highlight;
let nearCircle;
let pickHandler = null;

// Teselas de OpenStreetMap (gratuitas, sin clave; requieren la atribución)
const tiles = () =>
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    minZoom: MIN_ZOOM,
    bounds: MAX_BOUNDS,
    className: "map-tiles",
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  });

export function initMap() {
  map = L.map("map", {
    preferCanvas: true,
    zoomControl: true,
    minZoom: MIN_ZOOM,
    maxBounds: MAX_BOUNDS,
    maxBoundsViscosity: 1,
  }).fitBounds(NYC_VIEW);
  tiles().addTo(map);

  cluster = L.markerClusterGroup({
    chunkedLoading: true,
    showCoverageOnHover: false,
    maxClusterRadius: 55,
    spiderfyOnMaxZoom: true,
    iconCreateFunction(c) {
      const n = c.getChildCount();
      const size = n < 50 ? 34 : n < 500 ? 42 : n < 5000 ? 52 : 62;
      return L.divIcon({ html: n.toLocaleString("es-ES"), className: "cluster", iconSize: [size, size] });
    },
  });
  map.addLayer(cluster);

  map.on("click", (e) => {
    if (pickHandler) pickHandler(e.latlng);
  });
  return map;
}

export const getMap = () => map;

function popupHtml([id, , , name, cuisine, grade]) {
  return `<div class="popup">
    ${gradeBadge(grade, true)}
    <div><strong>${esc(name)}</strong><span class="muted">${esc(cuisine)}</span></div>
    <a class="btn btn-primary" href="#/r/${esc(id)}">Ver ficha</a>
  </div>`;
}

/** Bounds sin los puntos con coordenadas erróneas (se descartan los extremos). */
function robustBounds(points) {
  if (points.length < 40) return L.latLngBounds(points.map((p) => [p[2], p[1]]));
  const lats = points.map((p) => p[2]).sort((a, b) => a - b);
  const lngs = points.map((p) => p[1]).sort((a, b) => a - b);
  const q = (arr, f) => arr[Math.floor(f * (arr.length - 1))];
  return L.latLngBounds([q(lats, 0.01), q(lngs, 0.01)], [q(lats, 0.99), q(lngs, 0.99)]);
}

/** Pinta los puntos [id, lng, lat, nombre, cocina, nota] y encuadra el mapa. */
export function setPoints(points, { fit = true } = {}) {
  cluster.clearLayers();
  const markers = points.map((p) => {
    const m = L.circleMarker([p[2], p[1]], {
      radius: 6, weight: 1.5, color: "#ffffff", fillColor: gradeColor(p[5]), fillOpacity: 1,
    });
    m.bindPopup(() => popupHtml(p), { closeButton: false });
    m.bindTooltip(esc(p[3]), { direction: "top", offset: [0, -6] });
    return m;
  });
  cluster.addLayers(markers);
  if (!fit || !points.length) return;
  const bounds = robustBounds(points);
  map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
}

/** Marca el restaurante abierto en la ficha y centra el mapa en él. */
export function focusRestaurant(lng, lat, grade, name) {
  if (highlight) highlight.remove();
  if (lng === undefined || lat === undefined) return;
  highlight = L.circleMarker([lat, lng], {
    radius: 12, weight: 4, color: gradeColor(grade), fillColor: "#ffffff", fillOpacity: 1,
  }).addTo(map);
  highlight.bindTooltip(`${esc(name)} (${esc(gradeInfo(grade).text)})`, { permanent: false, direction: "top" });
  if (reducedMotion) map.setView([lat, lng], 17);
  else map.flyTo([lat, lng], 17, { duration: 0.8 });
}

export function clearFocus() {
  if (highlight) highlight.remove();
  highlight = null;
}

/** Modo "buscar cerca de un punto": el siguiente clic en el mapa llama a handler. */
export function setPicking(handler) {
  pickHandler = handler;
  document.body.classList.toggle("is-picking", Boolean(handler));
}

export function showNearCircle(lng, lat, radius) {
  if (nearCircle) nearCircle.remove();
  nearCircle = L.circle([lat, lng], { radius, color: "#14213d", weight: 2, dashArray: "6 6", fillOpacity: 0.06 }).addTo(map);
  map.fitBounds(nearCircle.getBounds(), { padding: [30, 30] });
}

export function clearNearCircle() {
  if (nearCircle) nearCircle.remove();
  nearCircle = null;
}

/** Mapa pequeño para elegir coordenadas en el formulario de alta. */
export function pickerMap(el, onPick, start) {
  const m = L.map(el, { minZoom: MIN_ZOOM, maxBounds: MAX_BOUNDS, maxBoundsViscosity: 1 }).setView(start ? [start[1], start[0]] : [40.7128, -74.006], start ? 16 : 11);
  tiles().addTo(m);
  let marker = start ? L.marker([start[1], start[0]]).addTo(m) : null;
  m.on("click", (e) => {
    if (marker) marker.setLatLng(e.latlng);
    else marker = L.marker(e.latlng).addTo(m);
    onPick(Number(e.latlng.lng.toFixed(6)), Number(e.latlng.lat.toFixed(6)));
  });
  setTimeout(() => m.invalidateSize(), 50);
  return m;
}
