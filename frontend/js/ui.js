// Piezas de interfaz compartidas: escape, formatos, cartel de nota, avisos y confirmaciones.

export const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const dateFmt = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const numFmt = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });
const intFmt = new Intl.NumberFormat("es-ES");

// MongoDB guarda las fechas en UTC y la API las devuelve sin zona horaria:
// se interpretan como UTC para que el día no cambie según la hora local.
const asUtc = (iso) => {
  const s = String(iso ?? "");
  return /T/.test(s) && !/(Z|[+-]\d\d:?\d\d)$/.test(s) ? `${s}Z` : s;
};
export const fmtDate = (iso) => {
  const d = new Date(asUtc(iso));
  return Number.isNaN(d.getTime()) ? String(iso ?? "") : dateFmt.format(d);
};
export const fmtNum = (n) => (n === null || n === undefined ? "–" : numFmt.format(n));
export const fmtInt = (n) => (n === null || n === undefined ? "–" : intFmt.format(n));
export const isoDay = (iso) => String(iso ?? "").slice(0, 10);

// Las notas de Nueva York: A, B, C. Z = pendiente, P = reapertura tras cierre.
const GRADE_INFO = {
  A: { letter: "A", text: "Nota A", hint: "0 a 13 puntos" },
  B: { letter: "B", text: "Nota B", hint: "14 a 27 puntos" },
  C: { letter: "C", text: "Nota C", hint: "28 puntos o más" },
  Z: { letter: "Z", text: "Nota pendiente", hint: "Recurrida o pendiente de revisión" },
  P: { letter: "P", text: "Reapertura", hint: "Nota pendiente tras un cierre" },
  "Not Yet Graded": { letter: "–", text: "Sin nota", hint: "Aún no calificado" },
};
export const gradeInfo = (grade) => GRADE_INFO[grade] ?? { letter: "–", text: "Sin inspecciones", hint: "" };
export const gradeClass = (grade) => (["A", "B", "C"].includes(grade) ? `g-${grade}` : "g-Z");
export const GRADE_COLORS = { A: "#1d4f91", B: "#2e8540", C: "#d8701a" };
export const gradeColor = (grade) => GRADE_COLORS[grade] ?? "#7a869a";

/** Cartel pequeño con la letra de la nota. */
export function gradeBadge(grade, small = false) {
  const info = gradeInfo(grade);
  return `<span class="g ${gradeClass(grade)}${small ? " g-small" : ""}" title="${esc(info.text)}" aria-label="${esc(info.text)}">${esc(info.letter)}</span>`;
}

/** Cartel grande, como el de la puerta de los restaurantes. */
export function placard(grade) {
  const info = gradeInfo(grade);
  const word = info.letter === "–";
  return `<div class="placard ${gradeClass(grade)}" role="img" aria-label="${esc(info.text)}">
    <span class="placard-letter${word ? " is-word" : ""}">${word ? "Sin<br>nota" : esc(info.letter)}</span>
    <span class="placard-caption">Nota sanitaria</span>
  </div>`;
}

export function debounce(fn, ms = 300) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

let toastTimer;
export function toast(message, { error = false } = {}) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.toggle("is-error", error);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), error ? 6000 : 3500);
}

/**
 * Pide confirmación en un diálogo. Si se pasa typeToConfirm, hay que escribir
 * ese texto exacto para poder confirmar (para borrados masivos).
 */
export function confirmDialog({ title, text, ok = "Confirmar", typeToConfirm = null }) {
  const dialog = document.getElementById("confirm-dialog");
  const form = document.getElementById("confirm-form");
  const okBtn = document.getElementById("confirm-ok");
  const typeWrap = document.getElementById("confirm-type-wrap");
  const typeInput = document.getElementById("confirm-type");
  document.getElementById("confirm-title").textContent = title;
  document.getElementById("confirm-text").textContent = text;
  okBtn.textContent = ok;
  typeWrap.hidden = !typeToConfirm;
  typeInput.value = "";
  if (typeToConfirm) {
    document.getElementById("confirm-type-label").textContent = `Escribe ${typeToConfirm} para confirmar`;
    okBtn.disabled = true;
    typeInput.oninput = () => (okBtn.disabled = typeInput.value.trim() !== String(typeToConfirm));
  } else {
    okBtn.disabled = false;
  }
  return new Promise((resolve) => {
    const finish = (value) => {
      form.onsubmit = null;
      document.getElementById("confirm-cancel").onclick = null;
      dialog.onclose = null;
      if (dialog.open) dialog.close();
      resolve(value);
    };
    form.onsubmit = (e) => { e.preventDefault(); finish(true); };
    document.getElementById("confirm-cancel").onclick = () => finish(false);
    dialog.onclose = () => finish(false);
    dialog.showModal();
    (typeToConfirm ? typeInput : document.getElementById("confirm-cancel")).focus();
  });
}

/** Resumen legible de los filtros activos (para el panel de administración). */
export function describeFilters(f) {
  const parts = [];
  if (f.name) parts.push(`nombre contiene "${f.name}"`);
  if (f.q) parts.push(`palabras clave "${f.q}"`);
  if (f.borough?.length) parts.push(`distrito: ${f.borough.join(", ")}`);
  if (f.cuisine?.length) parts.push(`cocina: ${f.cuisine.join(", ")}`);
  if (f.street) parts.push(`calle contiene "${f.street}"`);
  if (f.zipcode) parts.push(`código postal ${f.zipcode}`);
  if (f.last_grade?.length) parts.push(`nota actual: ${f.last_grade.join(", ")}`);
  if (f.min_avg_score) parts.push(`media ≥ ${f.min_avg_score}`);
  if (f.max_avg_score) parts.push(`media ≤ ${f.max_avg_score}`);
  if (f.min_inspections) parts.push(`al menos ${f.min_inspections} inspecciones`);
  if (f.grade) parts.push(`alguna inspección con nota ${f.grade}`);
  if (f.inspected_from) parts.push(`inspección desde ${f.inspected_from}`);
  if (f.inspected_to) parts.push(`inspección hasta ${f.inspected_to}`);
  if (f.min_score) parts.push(`inspección con ≥ ${f.min_score} puntos`);
  if (f.max_score) parts.push(`inspección con ≤ ${f.max_score} puntos`);
  return parts;
}
