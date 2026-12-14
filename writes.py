"""Escrituras avanzadas: actualización y borrado masivos y borrado de inspecciones."""
from datetime import date, datetime
from pathlib import Path

from bson import json_util

from fastapi import APIRouter, Depends, HTTPException, Query

from auth import require_admin
from database import restaurants
from filters import NYC_BOUNDS, OUTSIDE_NYC, RestaurantFilter, build_query, day_range, restaurant_filter
from models import GradeLetter, RestaurantUpdate
from utils import flatten_update, to_json, to_object_id

router = APIRouter(tags=["Escritura masiva (admin)"], dependencies=[Depends(require_admin)])

BACKUP_DIR = Path(__file__).with_name("backups")

DRY_RUN = Query(
    True,
    description="Por defecto sólo cuenta y muestra qué documentos se verían afectados. "
    "Pon dry_run=false para ejecutar la operación.",
)


def _require_filter(f: RestaurantFilter) -> dict:
    if f.is_empty():
        raise HTTPException(400, "At least one filter is required for a bulk operation")
    return build_query(f)


def _preview(query: dict) -> list[dict]:
    cursor = restaurants.find(query, {"name": 1, "borough": 1, "cuisine": 1}).limit(10)
    return to_json(list(cursor))


@router.patch("/restaurants/bulk")
def bulk_update(
    changes: RestaurantUpdate,
    f: RestaurantFilter = Depends(restaurant_filter),
    dry_run: bool = DRY_RUN,
):
    """Actualiza con update_many todos los restaurantes que cumplan los filtros.

    Ejemplo: PATCH /restaurants/bulk?cuisine=Café/Coffee/Tea&dry_run=false
    con body {"cuisine": "Coffee"}.
    """
    query = _require_filter(f)
    update = flatten_update(changes.model_dump(exclude_unset=True))
    if not update:
        raise HTTPException(400, "The body must contain at least one field to update")
    if dry_run:
        return {
            "dry_run": True,
            "matched": restaurants.count_documents(query),
            "would_set": update,
            "sample": _preview(query),
            "mongo_query": query,
        }
    result = restaurants.update_many(query, {"$set": update})
    return {
        "dry_run": False,
        "matched": result.matched_count,
        "modified": result.modified_count,
        "set": update,
        "mongo_query": query,
    }


@router.delete("/restaurants/bulk")
def bulk_delete(
    f: RestaurantFilter = Depends(restaurant_filter),
    dry_run: bool = DRY_RUN,
):
    """Borra con delete_many todos los restaurantes que cumplan los filtros.

    Ejemplo: DELETE /restaurants/bulk?name=La Cocina de Lola&exact_name=true&dry_run=false
    """
    query = _require_filter(f)
    if dry_run:
        return {
            "dry_run": True,
            "matched": restaurants.count_documents(query),
            "sample": _preview(query),
            "mongo_query": query,
        }
    result = restaurants.delete_many(query)
    return {"dry_run": False, "deleted": result.deleted_count, "mongo_query": query}


@router.delete("/restaurants/outside-nyc")
def delete_outside_nyc(dry_run: bool = DRY_RUN):
    """Borra los restaurantes cuyas coordenadas caen fuera de Nueva York.

    El dataset original trae alrededor de un 0,9 % de restaurantes con coordenadas
    erróneas (por ejemplo, en Inglaterra o en Brasil) aunque su dirección está en la
    ciudad. Antes de borrarlos guarda una copia en la carpeta backups/ en formato
    Extended JSON, que se puede volver a importar con Compass o mongoimport.
    """
    if dry_run:
        sample = restaurants.find(OUTSIDE_NYC, {"name": 1, "borough": 1, "address.coord": 1}).limit(10)
        return {
            "dry_run": True,
            "matched": restaurants.count_documents(OUTSIDE_NYC),
            "bounds": NYC_BOUNDS,
            "sample": to_json(list(sample)),
            "mongo_query": OUTSIDE_NYC,
        }
    docs = list(restaurants.find(OUTSIDE_NYC))
    if not docs:
        return {"dry_run": False, "deleted": 0, "backup_file": None, "mongo_query": OUTSIDE_NYC}
    BACKUP_DIR.mkdir(exist_ok=True)
    backup = BACKUP_DIR / f"restaurantes_fuera_de_nyc_{datetime.now():%Y%m%d_%H%M%S}.json"
    backup.write_text(
        json_util.dumps(docs, json_options=json_util.RELAXED_JSON_OPTIONS, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    # Se borran exactamente los documentos guardados en la copia
    result = restaurants.delete_many({"_id": {"$in": [d["_id"] for d in docs]}})
    return {
        "dry_run": False,
        "deleted": result.deleted_count,
        "backup_file": f"backups/{backup.name}",
        "mongo_query": OUTSIDE_NYC,
    }


@router.delete("/restaurants/{id}/grades")
def delete_grades(
    id: str,
    date: date = Query(..., description="Fecha de la inspección a borrar (AAAA-MM-DD)"),
    grade: GradeLetter | None = Query(None, description="Opcional: borrar sólo si tiene esta nota"),
):
    """Elimina del array grades las inspecciones de un día concreto ($pull)."""
    condition: dict = {
        "$or": [
            {"date": day_range(date, date)},
            {"date": {"$regex": f"^{date.isoformat()}"}},  # inspecciones antiguas guardadas como texto
        ]
    }
    if grade:
        condition["grade"] = grade
    _id = to_object_id(id)
    before = restaurants.find_one({"_id": _id}, {"grades": 1})
    if before is None:
        raise HTTPException(404, "Restaurant not found")
    restaurants.update_one({"_id": _id}, {"$pull": {"grades": condition}})
    after = restaurants.find_one({"_id": _id}, {"grades": 1})
    return {
        "removed": len(before.get("grades", [])) - len(after.get("grades", [])),
        "grades": after.get("grades", []),
    }
