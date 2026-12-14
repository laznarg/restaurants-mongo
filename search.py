"""Búsqueda y filtrado avanzado de restaurantes."""
import math
import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query

from database import neighborhoods, restaurants
from filters import COMPUTED_FIELDS, LAST_GRADE, RestaurantFilter, build_query, restaurant_filter

router = APIRouter(tags=["Búsqueda y filtrado"])

SortField = Literal["name", "borough", "cuisine", "avg_score", "inspections", "relevance"]


@router.get("/restaurants/search")
def search_restaurants(
    f: RestaurantFilter = Depends(restaurant_filter),
    sort_by: SortField = Query("name", description="'relevance' sólo con búsqueda de texto (q)"),
    order: Literal["asc", "desc"] = "asc",
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
):
    """Búsqueda combinando cualquier número de filtros, con orden y paginación.

    Se resuelve con una única agregación: $match (usa índices) → campos
    calculados → $facet, que devuelve a la vez el total y la página pedida.
    """
    if sort_by == "relevance" and not f.q:
        raise HTTPException(400, "sort_by=relevance requires a text search (q)")

    query = build_query(f)
    direction = 1 if order == "asc" else -1
    pipeline: list[dict] = [{"$match": query}]
    if f.q:
        pipeline.append({"$addFields": {"relevance": {"$meta": "textScore"}}})
    pipeline.append(COMPUTED_FIELDS)

    sort: dict = {}
    if sort_by in ("name", "borough", "cuisine", "avg_score"):
        # Los restaurantes sin ese dato (sin nombre, sin puntuación…) van siempre al final
        field = f"${sort_by}"
        pipeline.append({"$addFields": {"_has_value": {"$and": [{"$ne": [field, None]}, {"$ne": [field, ""]}]}}})
        sort["_has_value"] = -1
    sort[sort_by] = direction
    sort["_id"] = 1  # orden estable entre páginas

    pipeline.append({
        "$facet": {
            "total": [{"$count": "n"}],
            "results": [
                {"$sort": sort},
                {"$skip": (page - 1) * page_size},
                {"$limit": page_size},
                {"$project": {"grades": 0, "_has_value": 0}},
                {"$addFields": {"_id": {"$toString": "$_id"}}},
            ],
        }
    })
    result = next(restaurants.aggregate(pipeline))
    total = result["total"][0]["n"] if result["total"] else 0
    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "pages": math.ceil(total / page_size),
        "mongo_query": query,
        "results": result["results"],
    }


@router.get("/restaurants/map")
def map_points(f: RestaurantFilter = Depends(restaurant_filter)):
    """Todos los restaurantes que cumplen los filtros, en formato compacto para el mapa.

    Cada punto es [id, longitud, latitud, nombre, cocina, última nota]. Sólo se
    incluyen los restaurantes con coordenadas válidas.
    """
    query = build_query(f)
    query["address.coord.0"] = {"$gte": -180, "$lte": 180, "$ne": 0}
    query["address.coord.1"] = {"$gte": -90, "$lte": 90, "$ne": 0}
    pipeline = [
        {"$match": query},
        {
            "$project": {
                "_id": 0,
                "i": {"$toString": "$_id"},
                "c": "$address.coord",
                "n": "$name",
                "k": "$cuisine",
                "g": LAST_GRADE,
            }
        },
    ]
    points = [[d["i"], d["c"][0], d["c"][1], d.get("n"), d.get("k"), d.get("g")] for d in restaurants.aggregate(pipeline)]
    return {"count": len(points), "points": points}


@router.get("/restaurants/near")
def restaurants_near(
    lng: float = Query(..., ge=-180, le=180, description="Longitud. Ej: -73.9857"),
    lat: float = Query(..., ge=-90, le=90, description="Latitud. Ej: 40.7484"),
    max_distance: int = Query(1000, ge=1, le=50000, description="Distancia máxima en metros"),
    limit: int = Query(20, ge=1, le=100),
    f: RestaurantFilter = Depends(restaurant_filter),
):
    """Restaurantes más cercanos a un punto, ordenados por distancia ($geoNear).

    Necesita el índice 2dsphere sobre address.coord. Admite el resto de filtros
    (salvo q, porque MongoDB no permite combinar $text con $geoNear).
    """
    if f.q:
        raise HTTPException(400, "Text search (q) cannot be combined with a geo search")
    pipeline = [
        {
            "$geoNear": {
                "near": {"type": "Point", "coordinates": [lng, lat]},
                "key": "address.coord",
                "distanceField": "distance_m",
                "maxDistance": max_distance,
                "spherical": True,
                "query": build_query(f),
            }
        },
        {"$limit": limit},
        COMPUTED_FIELDS,
        {"$project": {"grades": 0}},
        {"$addFields": {"_id": {"$toString": "$_id"}, "distance_m": {"$round": ["$distance_m", 1]}}},
    ]
    return list(restaurants.aggregate(pipeline))


@router.get("/neighborhoods/names")
def neighborhood_names(name: str | None = Query(None, description="Parte del nombre del barrio")):
    """Lista de nombres de barrio (sin la geometría), útil para /stats/neighborhoods/{neighborhood}."""
    query = {"name": {"$regex": re.escape(name), "$options": "i"}} if name else {}
    return [doc["name"] for doc in neighborhoods.find(query, {"_id": 0, "name": 1}).sort("name", 1)]
