// Ficha de un restaurante: nota actual, reparto de notas, historial de inspecciones,
// restaurantes cercanos y, para el administrador, editar, borrar e inspecciones.
import { api, errorMessage, session } from "./api.js";
import * as explore from "./explore.js";
import * as mapView from "./map.js";
import { confirmDialog, esc, fmtDate, fmtInt, fmtNum, gradeBadge, gradeClass, gradeInfo, isoDay, placard, toast } from "./ui.js";

const listPane = document.getElementById("pane-list");
const detailPane = document.getElementById("pane-detail");
let current = null;

export function closeDetail() {
  current = null;
  detailPane.hidden = true;
  detailPane.innerHTML = "";
  listPane.hidden = false;
  mapView.clearFocus();
}

function distribution(grades) {
  const counts = { A: 0, B: 0, C: 0, Otras: 0 };
  for (const g of grades) {
    if (["A", "B", "C"].includes(g.grade)) counts[g.grade] += 1;
    else counts.Otras += 1;
  }
  const max = Math.max(1, ...Object.values(counts));
  return Object.entries(counts)
    .map(([k, n]) => `<span>${k === "Otras" ? "Otras" : `Nota ${k}`}</span>
      <span class="bar"><span class="${gradeClass(k)}" style="width:${(n / max) * 100}%"></span></span>
      <span class="num">${fmtInt(n)}</span>`)
    .join("");
}

function inspectionRow(g, admin) {
  const score = typeof g.score === "number" ? g.score : null;
  const pos = score === null ? null : Math.min(100, (score / 40) * 100);
  return `<li class="inspection">
    ${gradeBadge(g.grade, true)}
    <div>
      <span class="inspection-date">${esc(fmtDate(g.date))}</span>
      <div class="inspection-score">${score === null ? "Sin puntuación" : `${fmtInt(score)} puntos`}, ${esc(gradeInfo(g.grade).text)}</div>
      ${pos === null ? "" : `<div class="scale" aria-hidden="true"><i style="left:${pos}%"></i></div>`}
    </div>
    ${admin ? `<button type="button" class="btn btn-ghost btn-small" data-delete-grade="${esc(isoDay(g.date))}">Borrar</button>` : ""}
  </li>`;
}

function adminBox(r) {
  const a = r.address ?? {};
  return `<section class="admin-box" aria-labelledby="admin-box-title">
    <h2 id="admin-box-title">Administración</h2>
    <form class="form-grid" id="edit-form">
      <label class="field">Nombre<input name="name" value="${esc(r.name)}" required></label>
      <label class="field">Cocina<input name="cuisine" value="${esc(r.cuisine)}" list="cuisines" required></label>
      <label class="field">Distrito<input name="borough" value="${esc(r.borough)}" required></label>
      <label class="field">Número<input name="building" value="${esc(a.building)}"></label>
      <label class="field">Calle<input name="street" value="${esc(a.street)}"></label>
      <label class="field">Código postal<input name="zipcode" value="${esc(a.zipcode)}"></label>
      <div class="admin-actions"><button class="btn btn-primary" type="submit">Guardar cambios</button></div>
    </form>
    <form class="form-grid" id="grade-form">
      <label class="field">Fecha de inspección<input type="date" name="date" required value="${new Date().toISOString().slice(0, 10)}"></label>
      <label class="field">Nota
        <select name="grade" required>
          <option>A</option><option>B</option><option>C</option>
          <option value="Z">Z (pendiente)</option><option value="P">P (reapertura)</option>
          <option value="Not Yet Graded">Sin nota</option>
        </select>
      </label>
      <label class="field">Puntos<input type="number" name="score" min="0" required value="10"></label>
      <div class="admin-actions"><button class="btn" type="submit">Añadir inspección</button></div>
    </form>
    <div class="admin-actions">
      <button type="button" class="btn btn-danger" id="delete-restaurant">Borrar restaurante</button>
    </div>
  </section>`;
}

async function loadNearby(r) {
  const el = document.getElementById("nearby");
  const coord = r.address?.coord;
  if (!el || !coord || coord.length !== 2) return;
  try {
    const items = await api("/restaurants/near", { params: { lng: coord[0], lat: coord[1], max_distance: 400, limit: 7 } });
    const others = items.filter((x) => x._id !== r._id).slice(0, 6);
    el.innerHTML = others.length
      ? others.map((x) => `<li><button type="button" class="result" data-id="${esc(x._id)}">
          ${gradeBadge(x.latest_inspection?.grade, true)}
          <span><span class="result-name">${esc(x.name)}</span><br><span class="result-meta">${esc(x.cuisine)}</span></span>
          <span class="result-score"><strong>${fmtInt(Math.round(x.distance_m))} m</strong></span>
        </button></li>`).join("")
      : `<li class="muted">No hay otros restaurantes a menos de 400 m.</li>`;
  } catch {
    el.innerHTML = `<li class="muted">No se han podido cargar los restaurantes cercanos.</li>`;
  }
}

function render(r) {
  const admin = session.isAdmin;
  const grades = [...(r.grades ?? [])].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const latest = r.latest_inspection;
  const a = r.address ?? {};
  const address = [a.building, a.street].filter(Boolean).join(" ");
  detailPane.innerHTML = `<article class="detail">
    <button type="button" class="btn btn-ghost detail-back" id="detail-back">← Volver a la lista</button>
    <header class="detail-head">
      <h1>${esc(r.name || "Sin nombre")}</h1>
      <p class="meta">${esc(r.cuisine)} en ${esc(r.borough)}</p>
      <address>${esc(address)}${a.zipcode ? `, Nueva York ${esc(a.zipcode)}` : ""}</address>
    </header>

    <section class="grade-summary" aria-label="Nota sanitaria">
      ${placard(latest?.grade)}
      <div class="grade-facts">
        ${latest
          ? `<span class="big">${esc(gradeInfo(latest.grade).text)}</span>
             <span>Última inspección: ${esc(fmtDate(latest.date))}${typeof latest.score === "number" ? `, ${fmtInt(latest.score)} puntos` : ""}</span>`
          : `<span class="big">Sin inspecciones</span>`}
        <span class="muted">${r.inspections ? `Media de ${fmtNum(r.avg_score)} puntos en ${r.inspections === 1 ? "1 inspección" : `${fmtInt(r.inspections)} inspecciones`}. ` : ""}Menos puntos es mejor.</span>
      </div>
    </section>

    ${grades.length ? `<section aria-labelledby="dist-title">
      <h2 class="section-title" id="dist-title">Notas recibidas</h2>
      <div class="distribution">${distribution(grades)}</div>
    </section>` : ""}

    ${admin ? adminBox(r) : ""}

    <section aria-labelledby="insp-title">
      <h2 class="section-title" id="insp-title">Historial de inspecciones</h2>
      ${grades.length
        ? `<ol class="inspections">${grades.map((g) => inspectionRow(g, admin)).join("")}</ol>`
        : `<p class="muted">Este restaurante todavía no tiene inspecciones registradas.</p>`}
    </section>

    <section aria-labelledby="near-title">
      <h2 class="section-title" id="near-title">Cerca de aquí</h2>
      <ol class="nearby" id="nearby"><li class="muted">Buscando restaurantes cercanos…</li></ol>
    </section>
  </article>`;
  bind(r);
  loadNearby(r);
}

function bind(r) {
  detailPane.querySelector("#detail-back").onclick = () => (location.hash = "#/");
  detailPane.querySelector("#nearby").onclick = (e) => {
    const item = e.target.closest(".result[data-id]");
    if (item) location.hash = `#/r/${item.dataset.id}`;
  };
  if (!session.isAdmin) return;

  detailPane.querySelector("#edit-form").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const body = {
      name: f.get("name").trim(), cuisine: f.get("cuisine").trim(), borough: f.get("borough").trim(),
      address: { building: f.get("building").trim(), street: f.get("street").trim(), zipcode: f.get("zipcode").trim() },
    };
    try {
      await api(`/restaurants/${r._id}`, { method: "PATCH", body });
      toast("Cambios guardados");
      explore.invalidate();
      explore.refresh();
      openDetail(r._id, { keepView: true });
    } catch (err) {
      toast(errorMessage(err), { error: true });
    }
  };

  detailPane.querySelector("#grade-form").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api(`/restaurants/${r._id}/grades`, {
        method: "POST",
        body: { date: f.get("date"), grade: f.get("grade"), score: Number(f.get("score")) },
      });
      toast("Inspección añadida");
      explore.invalidate();
      openDetail(r._id, { keepView: true });
    } catch (err) {
      toast(errorMessage(err), { error: true });
    }
  };

  detailPane.querySelectorAll("[data-delete-grade]").forEach((btn) => {
    btn.onclick = async () => {
      const day = btn.dataset.deleteGrade;
      const ok = await confirmDialog({
        title: "Borrar inspección",
        text: `Se borrarán las inspecciones del ${fmtDate(day)} de ${r.name}. No se puede deshacer.`,
        ok: "Borrar inspección",
      });
      if (!ok) return;
      try {
        const res = await api(`/restaurants/${r._id}/grades`, { method: "DELETE", params: { date: day } });
        toast(res.removed === 1 ? "Inspección borrada" : `${res.removed} inspecciones borradas`);
        explore.invalidate();
        openDetail(r._id, { keepView: true });
      } catch (err) {
        toast(errorMessage(err), { error: true });
      }
    };
  });

  detailPane.querySelector("#delete-restaurant").onclick = async () => {
    const ok = await confirmDialog({
      title: "Borrar restaurante",
      text: `Se borrará ${r.name} junto con todas sus inspecciones. No se puede deshacer.`,
      ok: "Borrar restaurante",
    });
    if (!ok) return;
    try {
      await api(`/restaurants/${r._id}`, { method: "DELETE" });
      toast(`${r.name} borrado`);
      explore.invalidate();
      explore.refresh();
      location.hash = "#/";
    } catch (err) {
      toast(errorMessage(err), { error: true });
    }
  };
}

export async function openDetail(id, { keepView = false } = {}) {
  listPane.hidden = true;
  detailPane.hidden = false;
  if (!keepView) {
    detailPane.innerHTML = `<div class="detail"><p class="muted">Cargando…</p></div>`;
    document.getElementById("panel").scrollTop = 0;
  }
  try {
    const r = await api(`/restaurants/${encodeURIComponent(id)}`);
    current = r;
    render(r);
    explore.markActive(id);
    const coord = r.address?.coord;
    if (coord?.length === 2 && !keepView) mapView.focusRestaurant(coord[0], coord[1], r.latest_inspection?.grade, r.name);
  } catch (err) {
    detailPane.innerHTML = `<div class="detail">
      <button type="button" class="btn btn-ghost detail-back" onclick="location.hash='#/'">← Volver a la lista</button>
      <div class="empty"><strong>No se puede mostrar este restaurante</strong>${esc(errorMessage(err))}</div></div>`;
  }
}

export const currentRestaurant = () => current;
