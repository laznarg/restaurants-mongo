// Panel de administración: resumen y evolución (agregaciones), acciones masivas,
// alta de restaurantes e índices. Todo lo que hay aquí exige el token de administrador.
import { api, errorMessage, session } from "./api.js";
import * as explore from "./explore.js";
import * as mapView from "./map.js";
import { filterParams, hasFilters, state } from "./state.js";
import { confirmDialog, describeFilters, esc, fmtInt, fmtNum, gradeClass, toast } from "./ui.js";

const view = document.getElementById("view-admin");
const TABS = [
  ["summary", "Resumen"],
  ["bulk", "Acciones masivas"],
  ["create", "Nuevo restaurante"],
  ["indexes", "Índices"],
];
let activeTab = "summary";
let picker = null;

const nRest = (n) => (n === 1 ? "1 restaurante" : `${fmtInt(n)} restaurantes`);
const errorBox = (err) => `<p class="empty"><strong>No se han podido cargar los datos</strong>${esc(errorMessage(err))}</p>`;

function shell() {
  view.innerHTML = `
    <header class="page-head">
      <h1>Administración</h1>
      <p class="muted">Sesión iniciada como ${esc(session.user)}.</p>
    </header>
    <div class="tabs" role="tablist">
      ${TABS.map(([id, label]) => `<button type="button" role="tab" id="tab-${id}" aria-selected="${id === activeTab}" data-tab="${id}">${label}</button>`).join("")}
    </div>
    <div id="admin-content" role="tabpanel"></div>`;
  view.querySelector(".tabs").onclick = (e) => {
    const btn = e.target.closest("[data-tab]");
    if (!btn) return;
    activeTab = btn.dataset.tab;
    view.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === activeTab)));
    renderTab();
  };
  renderTab();
}

function renderTab() {
  if (picker) { picker.remove(); picker = null; }
  const content = view.querySelector("#admin-content");
  ({ summary, bulk, create, indexes })[activeTab](content);
}

/* ---------- Resumen ---------- */
function summary(el) {
  const parts = describeFilters(state.filters);
  const scope = parts.length
    ? `Sólo los restaurantes de los filtros de Explorar (${esc(parts.join("; "))}). <a href="#/">Cambiar filtros</a>`
    : "Todos los restaurantes. Si filtras en Explorar, el resumen se limita a esos restaurantes.";
  el.innerHTML = `
    <p class="muted" style="margin-bottom:1rem">${scope}</p>
    <section class="block" aria-labelledby="sum-title">
      <div class="block-head"><div><h2 id="sum-title">Por distrito</h2>
        <p>Restaurantes, variedad de cocinas e inspecciones de cada distrito.</p></div></div>
      <div class="table-scroll" id="borough-table"><p class="muted">Calculando…</p></div>
    </section>
    <section class="block" aria-labelledby="time-title">
      <div class="block-head">
        <div><h2 id="time-title">Evolución de las inspecciones</h2>
          <p>Número de inspecciones y reparto de notas por periodo.</p></div>
        <form class="block-controls" id="time-form">
          <label class="field">Periodo<select name="period"><option value="year">Por año</option><option value="month">Por mes</option></select></label>
        </form>
      </div>
      <div id="timeline"><p class="muted">Calculando…</p></div>
      <div class="legend"><span class="g-A">A</span><span class="g-B">B</span><span class="g-C">C</span><span class="g-Z">Otras</span></div>
    </section>`;
  loadBoroughs();
  loadTimeline();
  el.querySelector("#time-form").onchange = loadTimeline;
}

async function loadBoroughs() {
  const out = view.querySelector("#borough-table");
  try {
    const rows = await api("/stats/boroughs", { params: filterParams() });
    out.innerHTML = `<table>
      <thead><tr><th>Distrito</th><th class="n">Restaurantes</th><th class="n">Cocinas</th><th class="n">Inspecciones</th><th class="n">Media</th><th class="n">Última nota A</th></tr></thead>
      <tbody>${rows.map((r) => `<tr>
        <td>${esc(r.borough === "Missing" ? "Sin distrito" : r.borough)}</td>
        <td class="n">${fmtInt(r.restaurants)}</td><td class="n">${fmtInt(r.distinct_cuisines)}</td>
        <td class="n">${fmtInt(r.inspections)}</td><td class="n">${fmtNum(r.avg_score)}</td>
        <td class="n">${fmtNum(r.pct_last_grade_a)} %</td></tr>`).join("")}</tbody></table>`;
  } catch (err) {
    out.innerHTML = errorBox(err);
  }
}

async function loadTimeline() {
  const out = view.querySelector("#timeline");
  const period = view.querySelector("#time-form").elements.period.value;
  out.innerHTML = `<p class="muted">Calculando…</p>`;
  try {
    const rows = await api("/stats/grades/timeline", { params: { ...filterParams(), period } });
    const max = Math.max(1, ...rows.map((r) => r.inspections));
    out.innerHTML = `<div class="timeline">${rows.map((r) => {
      const by = r.by_grade ?? {};
      const other = r.inspections - (by.A ?? 0) - (by.B ?? 0) - (by.C ?? 0);
      const seg = (k, n) => (n > 0 ? `<span class="${gradeClass(k)}" style="width:${(n / max) * 100}%" title="${k === "Z" ? "Otras" : k}: ${fmtInt(n)}"></span>` : "");
      return `<div class="timeline-row">
        <span class="num">${esc(r.period)}</span>
        <div class="stack" role="img" aria-label="${esc(r.period)}: ${fmtInt(by.A ?? 0)} A, ${fmtInt(by.B ?? 0)} B, ${fmtInt(by.C ?? 0)} C, ${fmtInt(other)} otras">
          ${seg("A", by.A ?? 0)}${seg("B", by.B ?? 0)}${seg("C", by.C ?? 0)}${seg("Z", other)}
        </div>
        <span class="num muted">${fmtInt(r.inspections)}, media ${fmtNum(r.avg_score)}</span>
      </div>`;
    }).join("")}</div>`;
  } catch (err) {
    out.innerHTML = errorBox(err);
  }
}

/* ---------- Acciones masivas ---------- */
function bulk(el) {
  const parts = describeFilters(state.filters);
  if (!hasFilters()) {
    el.innerHTML = `<section class="block"><div class="empty"><strong>Primero elige qué restaurantes</strong>
      Las acciones masivas se aplican a los restaurantes que cumplen los filtros de Explorar.
      Ve a <a href="#/">Explorar</a>, filtra y vuelve aquí.</div></section>`;
    return;
  }
  el.innerHTML = `
    <section class="block" aria-labelledby="bulk-title">
      <div class="block-head"><div><h2 id="bulk-title">Restaurantes seleccionados</h2>
        <p>Los que cumplen los filtros de Explorar: ${esc(parts.join("; "))}. <a href="#/">Cambiar filtros</a></p></div></div>
      <div class="preview" id="bulk-preview"><p class="muted">Contando…</p></div>
    </section>
    <section class="block" aria-labelledby="bulk-update-title">
      <div class="block-head"><div><h2 id="bulk-update-title">Cambiar datos</h2>
        <p>Rellena sólo los campos que quieras cambiar en todos ellos.</p></div></div>
      <form class="form-grid" id="bulk-update">
        <label class="field">Nueva cocina<input name="cuisine" list="cuisines"></label>
        <label class="field">Nuevo distrito<input name="borough"></label>
        <label class="field">Nuevo código postal<input name="zipcode" maxlength="5"></label>
        <div class="admin-actions"><button type="submit" class="btn btn-primary">Actualizar restaurantes</button></div>
      </form>
    </section>
    <section class="block" aria-labelledby="bulk-delete-title">
      <div class="block-head"><div><h2 id="bulk-delete-title">Borrar</h2>
        <p>Borra todos los restaurantes seleccionados junto con sus inspecciones. No se puede deshacer.</p></div></div>
      <button type="button" class="btn btn-danger" id="bulk-delete">Borrar restaurantes seleccionados</button>
    </section>`;

  let matched = 0;
  const preview = async () => {
    const out = el.querySelector("#bulk-preview");
    try {
      const res = await api("/restaurants/bulk", { method: "DELETE", params: { ...filterParams(), dry_run: true } });
      matched = res.matched;
      out.innerHTML = `<p class="preview-count">${nRest(res.matched)}</p>
        ${res.sample.length ? `<p class="muted">Por ejemplo: ${res.sample.map((s) => `${esc(s.name)} (${esc(s.cuisine)}, ${esc(s.borough)})`).join("; ")}.</p>` : ""}`;
    } catch (err) {
      out.innerHTML = errorBox(err);
    }
  };
  preview();

  el.querySelector("#bulk-update").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const body = {};
    if (f.get("cuisine").trim()) body.cuisine = f.get("cuisine").trim();
    if (f.get("borough").trim()) body.borough = f.get("borough").trim();
    if (f.get("zipcode").trim()) body.address = { zipcode: f.get("zipcode").trim() };
    if (!Object.keys(body).length) {
      toast("Escribe al menos un dato nuevo.", { error: true });
      return;
    }
    const ok = await confirmDialog({
      title: "Actualizar restaurantes",
      text: `Se cambiará${matched === 1 ? "" : "n"} ${nRest(matched)}.`,
      ok: `Actualizar ${fmtInt(matched)}`,
    });
    if (!ok) return;
    try {
      const res = await api("/restaurants/bulk", { method: "PATCH", params: { ...filterParams(), dry_run: false }, body });
      toast(res.modified === 1 ? "1 restaurante actualizado" : `${fmtInt(res.modified)} restaurantes actualizados`);
      explore.invalidate();
      e.target.reset();
      preview();
    } catch (err) {
      toast(errorMessage(err), { error: true });
    }
  };

  el.querySelector("#bulk-delete").onclick = async () => {
    if (!matched) {
      toast("No hay restaurantes seleccionados.", { error: true });
      return;
    }
    const ok = await confirmDialog({
      title: `Borrar ${nRest(matched)}`,
      text: "Se borrarán definitivamente junto con sus inspecciones. No se puede deshacer.",
      ok: "Borrar definitivamente",
      typeToConfirm: matched,
    });
    if (!ok) return;
    try {
      const res = await api("/restaurants/bulk", { method: "DELETE", params: { ...filterParams(), dry_run: false } });
      toast(res.deleted === 1 ? "1 restaurante borrado" : `${fmtInt(res.deleted)} restaurantes borrados`);
      explore.invalidate();
      explore.refresh();
      preview();
    } catch (err) {
      toast(errorMessage(err), { error: true });
    }
  };
}

/* ---------- Nuevo restaurante ---------- */
function create(el) {
  el.innerHTML = `
    <section class="block" aria-labelledby="new-title">
      <div class="block-head"><div><h2 id="new-title">Nuevo restaurante</h2>
        <p>Haz clic en el mapa para colocarlo; las coordenadas se rellenan solas.</p></div></div>
      <form id="create-form" class="form-grid">
        <label class="field">Nombre<input name="name" required></label>
        <label class="field">Tipo de cocina<input name="cuisine" list="cuisines" required></label>
        <label class="field">Distrito
          <select name="borough" required>
            <option>Manhattan</option><option>Brooklyn</option><option>Queens</option><option>Bronx</option><option>Staten Island</option>
          </select></label>
        <label class="field">Número<input name="building" required></label>
        <label class="field">Calle<input name="street" required></label>
        <label class="field">Código postal<input name="zipcode" required maxlength="5" inputmode="numeric"></label>
        <label class="field">Longitud<input name="lng" type="number" step="any" min="-180" max="180" required></label>
        <label class="field">Latitud<input name="lat" type="number" step="any" min="-90" max="90" required></label>
        <div class="admin-actions"><button class="btn btn-primary" type="submit">Crear restaurante</button></div>
      </form>
      <div class="picker-map" id="picker-map" style="margin-top:1rem"></div>
    </section>`;
  const form = el.querySelector("#create-form");
  picker = mapView.pickerMap(el.querySelector("#picker-map"), (lng, lat) => {
    form.elements.lng.value = lng;
    form.elements.lat.value = lat;
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const body = {
      name: f.get("name").trim(), cuisine: f.get("cuisine").trim(), borough: f.get("borough"),
      address: {
        building: f.get("building").trim(), street: f.get("street").trim(), zipcode: f.get("zipcode").trim(),
        coord: [Number(f.get("lng")), Number(f.get("lat"))],
      },
    };
    try {
      const created = await api("/restaurants", { method: "POST", body });
      toast(`${created.name} creado`);
      explore.invalidate();
      explore.refresh();
      location.hash = `#/r/${created._id}`;
    } catch (err) {
      toast(errorMessage(err), { error: true });
    }
  };
}

/* ---------- Índices ---------- */
function planBox(title, p) {
  if (!p) return "";
  return `<div><h3>${esc(title)}</h3><dl>
    <dt>Plan</dt><dd>${esc(p.plan)}</dd>
    <dt>Índice usado</dt><dd>${esc(p.indexes_used.join(", ") || "ninguno")}</dd>
    <dt>Restaurantes revisados</dt><dd>${fmtInt(p.documents_examined)}</dd>
    <dt>Entradas del índice revisadas</dt><dd>${fmtInt(p.index_keys_examined)}</dd>
    <dt>Resultados</dt><dd>${fmtInt(p.returned)}</dd>
    <dt>Tiempo</dt><dd>${fmtInt(p.time_ms)} ms</dd></dl></div>`;
}

function indexes(el) {
  const parts = describeFilters(state.filters);
  el.innerHTML = `
    <section class="block" aria-labelledby="explain-title">
      <div class="block-head"><div><h2 id="explain-title">Rendimiento de la búsqueda actual</h2>
        <p>${parts.length ? `Filtros de Explorar: ${esc(parts.join("; "))}.` : "Sin filtros en Explorar: prueba a filtrar por distrito y cocina para ver un índice en acción."}</p></div></div>
      <div class="plan" id="explain-out"><p class="muted">Analizando…</p></div>
    </section>
    <section class="block" aria-labelledby="idx-title">
      <div class="block-head"><div><h2 id="idx-title">Índices</h2>
        <p>Para qué sirve cada índice y cuántas veces se ha usado recientemente.</p></div>
        <button type="button" class="btn" id="sync-indexes">Crear índices que falten</button></div>
      <div class="table-scroll" id="idx-out"><p class="muted">Cargando…</p></div>
    </section>`;
  loadExplain();
  loadIndexes();
  el.querySelector("#sync-indexes").onclick = async () => {
    try {
      const report = await api("/indexes/sync", { method: "POST" });
      const created = report.filter((r) => r.status === "created").length;
      const errors = report.filter((r) => r.status === "error");
      toast(errors.length ? `${errors.length} índices con errores: ${errors[0].error}` : created ? `${created} índices creados` : "Todos los índices ya existían", { error: Boolean(errors.length) });
      loadIndexes();
    } catch (err) {
      toast(errorMessage(err), { error: true });
    }
  };
}

async function loadExplain() {
  const out = view.querySelector("#explain-out");
  try {
    const d = await api("/indexes/explain", { params: filterParams() });
    out.innerHTML = planBox("Con índices", d.with_indexes) + planBox("Sin índices", d.without_indexes);
  } catch (err) {
    out.innerHTML = errorBox(err);
  }
}

async function loadIndexes() {
  const out = view.querySelector("#idx-out");
  try {
    const d = await api("/indexes");
    out.innerHTML = Object.entries(d).map(([collection, list]) => `<h3 class="section-title" style="margin-top:0.5rem">${esc(collection)}</h3>
      <table><thead><tr><th>Índice</th><th>Campos</th><th>Para qué sirve</th><th class="n">Usos</th></tr></thead>
      <tbody>${list.map((i) => `<tr><td><code>${esc(i.name)}</code></td>
        <td><code>${esc(Object.entries(i.keys).map(([k, v]) => `${k}: ${v}`).join(", "))}</code></td>
        <td>${esc(i.purpose ?? "")}</td><td class="n">${i.times_used === null || i.times_used === undefined ? "–" : fmtInt(i.times_used)}</td></tr>`).join("")}</tbody></table>`).join("");
  } catch (err) {
    out.innerHTML = errorBox(err);
  }
}

export function showAdmin() {
  if (!session.isAdmin) {
    view.innerHTML = `<div class="empty"><strong>Inicia sesión como administrador</strong>Esta sección sólo está disponible para el administrador.</div>`;
    return;
  }
  shell();
}
