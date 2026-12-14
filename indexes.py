"""Definición, creación y análisis de los índices.

Se crean automáticamente al arrancar la API (create_index no hace nada si el
índice ya existe) y también se pueden crear a mano con:

    uv run python indexes.py
"""
from fastapi import APIRouter, Depends
from pymongo import ASCENDING, DESCENDING, GEOSPHERE, TEXT
from pymongo.errors import OperationFailure

from auth import require_admin
from database import db
from filters import RestaurantFilter, build_query, restaurant_filter
from utils import to_json

router = APIRouter(prefix="/indexes", tags=["Índices (admin)"], dependencies=[Depends(require_admin)])

# Cada índice responde a consultas concretas de la API.
# Orden de los campos en los compuestos: igualdad → ordenación → rango (regla ESR).
INDEX_SPECS: dict[str, list[dict]] = {
    "restaurants": [
        {
            "name": "borough_cuisine_name",
            "keys": [("borough", ASCENDING), ("cuisine", ASCENDING), ("name", ASCENDING)],
            "purpose": "Filtros por distrito, por distrito + cocina y orden alfabético dentro de ellos. "
            "Por ser compuesto también sirve para consultas sólo por distrito (prefijo).",
        },
        {
            "name": "cuisine",
            "keys": [("cuisine", ASCENDING)],
            "purpose": "Filtros y estadísticas por tipo de cocina sin indicar distrito.",
        },
        {
            "name": "name",
            "keys": [("name", ASCENDING)],
            "purpose": "Búsqueda por nombre exacto (exact_name=true) y orden alfabético sin otros filtros.",
        },
        {
            "name": "zipcode",
            "keys": [("address.zipcode", ASCENDING)],
            "purpose": "Filtro por código postal (campo de un subdocumento).",
        },
        {
            "name": "grades_grade_date",
            "keys": [("grades.grade", ASCENDING), ("grades.date", DESCENDING)],
            "purpose": "Índice multikey sobre el array de inspecciones: filtros $elemMatch por nota y fecha.",
        },
        {
            "name": "text_name_cuisine",
            "keys": [("name", TEXT), ("cuisine", TEXT)],
            "options": {"weights": {"name": 10, "cuisine": 3}, "default_language": "none"},
            "purpose": "Búsqueda de texto libre (q). El nombre pesa más que la cocina; sin stemming "
            "porque son nombres propios.",
        },
        {
            "name": "restaurant_id_unique",
            "keys": [("restaurant_id", ASCENDING)],
            "options": {"unique": True, "partialFilterExpression": {"restaurant_id": {"$type": "string"}}},
            "purpose": "Garantiza que restaurant_id no se repita. Es parcial: los restaurantes creados "
            "desde la API sin restaurant_id no cuentan como duplicados.",
        },
        {
            "name": "coord_2dsphere",
            "keys": [("address.coord", GEOSPHERE)],
            "purpose": "Búsquedas geoespaciales: /restaurants/near ($geoNear).",
        },
    ],
    "neighborhoods": [
        {
            "name": "name",
            "keys": [("name", ASCENDING)],
            "purpose": "Buscar un barrio por nombre en /stats/neighborhoods/{neighborhood}.",
        },
        {
            "name": "geometry_2dsphere",
            "keys": [("geometry", GEOSPHERE)],
            "purpose": "Consultas geoespaciales sobre los polígonos de los barrios.",
        },
    ],
}


def sync_indexes() -> list[dict]:
    """Crea los índices que falten y devuelve un informe por índice."""
    report = []
    for collection, specs in INDEX_SPECS.items():
        existing = db[collection].index_information()
        for spec in specs:
            entry = {"collection": collection, "name": spec["name"]}
            try:
                db[collection].create_index(spec["keys"], name=spec["name"], **spec.get("options", {}))
                entry["status"] = "exists" if spec["name"] in existing else "created"
            except OperationFailure as exc:
                entry["status"] = "error"
                entry["error"] = exc.details.get("errmsg", str(exc)) if exc.details else str(exc)
            report.append(entry)
    return report


@router.get("")
def list_indexes():
    """Índices de cada colección, para qué sirven y cuántas veces se han usado ($indexStats)."""
    result = {}
    for collection in INDEX_SPECS:
        purposes = {s["name"]: s["purpose"] for s in INDEX_SPECS[collection]}
        try:
            usage = {
                s["name"]: s["accesses"]["ops"]
                for s in db[collection].aggregate([{"$indexStats": {}}])
            }
        except OperationFailure:
            usage = {}
        result[collection] = [
            {
                "name": name,
                "keys": dict(info["key"]),
                "options": {k: v for k, v in info.items() if k in ("unique", "partialFilterExpression", "weights", "2dsphereIndexVersion")},
                "purpose": purposes.get(name, "Índice por defecto sobre _id" if name == "_id_" else None),
                "times_used": usage.get(name),
            }
            for name, info in db[collection].index_information().items()
        ]
    return to_json(result)


@router.post("/sync")
def create_indexes():
    """Crea los índices definidos que todavía no existan."""
    return sync_indexes()


def _plan_summary(explain: dict) -> dict:
    """Extrae lo importante de la salida de explain()."""
    winning = explain["queryPlanner"]["winningPlan"]
    plan = winning.get("queryPlan", winning)  # motor SBE (MongoDB 7+) anida el plan
    stages, indexes = [], []

    def walk(node: dict):
        stages.append(node.get("stage"))
        if node.get("indexName"):
            indexes.append(node["indexName"])
        if "inputStage" in node:
            walk(node["inputStage"])
        for child in node.get("inputStages", []):
            walk(child)

    walk(plan)
    stats = explain.get("executionStats", {})
    return {
        "plan": " ← ".join(s for s in stages if s),
        "indexes_used": list(dict.fromkeys(indexes)),
        "returned": stats.get("nReturned"),
        "index_keys_examined": stats.get("totalKeysExamined"),
        "documents_examined": stats.get("totalDocsExamined"),
        "time_ms": stats.get("executionTimeMillis"),
    }


@router.get("/explain")
def explain_query(f: RestaurantFilter = Depends(restaurant_filter)):
    """Muestra cómo resuelve MongoDB una búsqueda con los filtros indicados
    y lo compara con la misma consulta forzando un recorrido completo (COLLSCAN).

    Ej: /indexes/explain?borough=Brooklyn&cuisine=Italian
    """
    query = build_query(f)
    collection = db["restaurants"]
    result = {"mongo_query": query, "with_indexes": _plan_summary(collection.find(query).explain())}
    if not f.q:  # $text no admite forzar un COLLSCAN
        result["without_indexes"] = _plan_summary(collection.find(query).hint([("$natural", 1)]).explain())
    return to_json(result)


if __name__ == "__main__":
    for row in sync_indexes():
        print(f"{row['collection']:>14}.{row['name']:<24} {row['status']}  {row.get('error', '')}")
