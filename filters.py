"""Filtro de restaurantes compartido por todos los endpoints.

Los mismos parámetros de consulta (?borough=...&cuisine=...&min_avg_score=...)
sirven para buscar, para las escrituras masivas, para las estadísticas y para
el explain de índices. Todos se traducen a un único filtro de MongoDB con
build_query(), de modo que cada endpoint entiende exactamente lo mismo.
"""
import re
from dataclasses import dataclass, fields
from datetime import date, datetime, time, timedelta

from fastapi import HTTPException, Query

from models import GradeLetter

# --- Expresiones de agregación reutilizables ---------------------------------
# En la inspección sanitaria de Nueva York una puntuación MÁS BAJA es MEJOR
# (son puntos por infracciones): A = 0-13, B = 14-27, C = 28 o más.
GRADES = {"$ifNull": ["$grades", []]}
AVG_SCORE = {"$avg": "$grades.score"}
NUM_INSPECTIONS = {"$size": GRADES}
LATEST_INSPECTION = {"$first": {"$sortArray": {"input": GRADES, "sortBy": {"date": -1}}}}
LAST_GRADE = {"$getField": {"field": "grade", "input": LATEST_INSPECTION}}

# Etapa que añade los campos calculados a cada restaurante
COMPUTED_FIELDS = {
    "$addFields": {
        "avg_score": {"$round": [AVG_SCORE, 2]},
        "inspections": NUM_INSPECTIONS,
        "latest_inspection": LATEST_INSPECTION,
    }
}


# --- Restaurantes fuera de Nueva York -----------------------------------------
# Límites aproximados de los cinco distritos (longitud y latitud). El dataset trae
# alrededor de un 0,9 % de restaurantes con coordenadas erróneas que caen fuera.
NYC_BOUNDS = {"min_lng": -74.30, "max_lng": -73.65, "min_lat": 40.47, "max_lat": 40.95}

# Coordenadas válidas: en rango y distintas de 0 (el mismo criterio que usa el mapa)
VALID_COORDS = {
    "address.coord.0": {"$gte": -180, "$lte": 180, "$ne": 0},
    "address.coord.1": {"$gte": -90, "$lte": 90, "$ne": 0},
}

OUTSIDE_NYC = {
    "$and": [
        VALID_COORDS,
        {
            "$or": [
                {"address.coord.0": {"$lt": NYC_BOUNDS["min_lng"]}},
                {"address.coord.0": {"$gt": NYC_BOUNDS["max_lng"]}},
                {"address.coord.1": {"$lt": NYC_BOUNDS["min_lat"]}},
                {"address.coord.1": {"$gt": NYC_BOUNDS["max_lat"]}},
            ]
        },
    ]
}

@dataclass
class RestaurantFilter:
    q: str | None = None
    name: str | None = None
    exact_name: bool = False
    borough: list[str] | None = None
    cuisine: list[str] | None = None
    zipcode: list[str] | None = None
    street: str | None = None
    grade: list[str] | None = None
    min_score: int | None = None
    max_score: int | None = None
    inspected_from: date | None = None
    inspected_to: date | None = None
    min_avg_score: float | None = None
    max_avg_score: float | None = None
    min_inspections: int | None = None
    last_grade: list[str] | None = None

    def is_empty(self) -> bool:
        """True si no se ha indicado ningún criterio (exact_name sólo modifica a name)."""
        return all(
            getattr(self, f.name) in (None, [])
            for f in fields(self)
            if f.name != "exact_name"
        )


def restaurant_filter(
    q: str | None = Query(None, description="Texto libre sobre nombre y tipo de cocina (usa el índice de texto). Ej: 'pizza brooklyn'"),
    name: str | None = Query(None, description="Parte del nombre, sin distinguir mayúsculas"),
    exact_name: bool = Query(False, description="Si es true, 'name' debe coincidir exactamente"),
    borough: list[str] | None = Query(None, description="Distrito. Se puede repetir: ?borough=Bronx&borough=Queens"),
    cuisine: list[str] | None = Query(None, description="Tipo de cocina. Se puede repetir"),
    zipcode: list[str] | None = Query(None, description="Código postal. Se puede repetir"),
    street: str | None = Query(None, description="Parte del nombre de la calle"),
    grade: list[GradeLetter] | None = Query(None, description="Tiene al menos una inspección con esta nota"),
    min_score: int | None = Query(None, ge=0, description="Esa misma inspección con puntuación >= min_score"),
    max_score: int | None = Query(None, ge=0, description="Esa misma inspección con puntuación <= max_score"),
    inspected_from: date | None = Query(None, description="Esa misma inspección desde esta fecha (AAAA-MM-DD)"),
    inspected_to: date | None = Query(None, description="Esa misma inspección hasta esta fecha (incluida)"),
    min_avg_score: float | None = Query(None, ge=0, description="Puntuación media mínima (más baja = mejor)"),
    max_avg_score: float | None = Query(None, ge=0, description="Puntuación media máxima"),
    min_inspections: int | None = Query(None, ge=0, description="Número mínimo de inspecciones"),
    last_grade: list[GradeLetter] | None = Query(None, description="Nota de la inspección más reciente"),
) -> RestaurantFilter:
    for low, high, label in (
        (min_score, max_score, "score"),
        (min_avg_score, max_avg_score, "avg_score"),
        (inspected_from, inspected_to, "inspection date"),
    ):
        if low is not None and high is not None and low > high:
            raise HTTPException(400, f"Invalid {label} range: minimum is greater than maximum")
    return RestaurantFilter(
        q=q, name=name, exact_name=exact_name, borough=borough, cuisine=cuisine,
        zipcode=zipcode, street=street, grade=grade, min_score=min_score,
        max_score=max_score, inspected_from=inspected_from, inspected_to=inspected_to,
        min_avg_score=min_avg_score, max_avg_score=max_avg_score,
        min_inspections=min_inspections, last_grade=last_grade,
    )


def _contains(text: str) -> dict:
    return {"$regex": re.escape(text), "$options": "i"}


def day_range(start: date | None, end: date | None) -> dict:
    """Rango de fechas [start 00:00, end+1 00:00) para comparar con campos Date."""
    cond = {}
    if start:
        cond["$gte"] = datetime.combine(start, time.min)
    if end:
        cond["$lt"] = datetime.combine(end + timedelta(days=1), time.min)
    return cond


def build_query(f: RestaurantFilter) -> dict:
    """Traduce el filtro a un documento de consulta de MongoDB.

    - Campos simples: igualdad / $in (aprovechan los índices B-tree).
    - Condiciones sobre inspecciones: $elemMatch, para que nota, puntuación
      y fecha se cumplan en la MISMA inspección (índice multikey grades).
    - Condiciones calculadas (media, nº de inspecciones, última nota): $expr.
    El resultado vale igual para find, count, update_many, delete_many y $match.
    """
    query: dict = {}
    if f.q:
        query["$text"] = {"$search": f.q}
    if f.name:
        query["name"] = f.name if f.exact_name else _contains(f.name)
    if f.borough:
        query["borough"] = {"$in": f.borough}
    if f.cuisine:
        query["cuisine"] = {"$in": f.cuisine}
    if f.zipcode:
        query["address.zipcode"] = {"$in": f.zipcode}
    if f.street:
        query["address.street"] = _contains(f.street)

    elem: dict = {}
    if f.grade:
        elem["grade"] = {"$in": f.grade}
    score = {}
    if f.min_score is not None:
        score["$gte"] = f.min_score
    if f.max_score is not None:
        score["$lte"] = f.max_score
    if score:
        elem["score"] = score
    dates = day_range(f.inspected_from, f.inspected_to)
    if dates:
        elem["date"] = dates
    if elem:
        query["grades"] = {"$elemMatch": elem}

    exprs = []
    if f.min_avg_score is not None or f.max_avg_score is not None:
        exprs.append({"$ne": [AVG_SCORE, None]})  # excluye restaurantes sin puntuaciones
        if f.min_avg_score is not None:
            exprs.append({"$gte": [AVG_SCORE, f.min_avg_score]})
        if f.max_avg_score is not None:
            exprs.append({"$lte": [AVG_SCORE, f.max_avg_score]})
    if f.min_inspections is not None:
        exprs.append({"$gte": [NUM_INSPECTIONS, f.min_inspections]})
    if f.last_grade:
        exprs.append({"$in": [LAST_GRADE, f.last_grade]})
    if exprs:
        query["$expr"] = exprs[0] if len(exprs) == 1 else {"$and": exprs}
    return query
