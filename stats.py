"""Consultas complejas resueltas con el framework de agregación.

Todas aceptan los mismos filtros que /restaurants/search, que se aplican en un
primer $match (así MongoDB puede usar los índices antes de agrupar).
"""
import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query

from auth import require_admin
from database import neighborhoods, restaurants
from filters import AVG_SCORE, COMPUTED_FIELDS, RestaurantFilter, build_query, day_range, restaurant_filter

router = APIRouter(prefix="/stats", tags=["Estadísticas (agregación)"])

VALUE_FIELDS = {
    "borough": "borough",
    "cuisine": "cuisine",
    "zipcode": "address.zipcode",
    "grade": "grades.grade",
}


@router.get("/values/{field}")
def distinct_values(
    field: Literal["borough", "cuisine", "zipcode", "grade"],
    limit: int = Query(50, ge=1, le=500),
    f: RestaurantFilter = Depends(restaurant_filter),
):
    """Valores posibles de un campo con su frecuencia ($sortByCount).

    Útil para saber qué poner en los filtros. Ej: /stats/values/cuisine?borough=Queens
    """
    path = VALUE_FIELDS[field]
    pipeline: list[dict] = [{"$match": build_query(f)}]
    if field == "grade":
        pipeline.append({"$unwind": "$grades"})
    pipeline += [
        {"$sortByCount": f"${path}"},
        {"$limit": limit},
        {"$project": {"_id": 0, "value": "$_id", "count": 1}},
    ]
    return list(restaurants.aggregate(pipeline))


@router.get("/boroughs", dependencies=[Depends(require_admin)], tags=["Estadísticas (admin)"])
def stats_by_borough(f: RestaurantFilter = Depends(restaurant_filter)):
    """Resumen por distrito: nº de restaurantes, variedad de cocinas, puntuación
    media, nº de inspecciones y % de restaurantes cuya última nota es A."""
    pipeline = [
        {"$match": build_query(f)},
        COMPUTED_FIELDS,
        {
            "$group": {
                "_id": "$borough",
                "restaurants": {"$sum": 1},
                "cuisines": {"$addToSet": "$cuisine"},
                "avg_score": {"$avg": AVG_SCORE},
                "inspections": {"$sum": "$inspections"},
                "last_grade_a": {"$sum": {"$cond": [{"$eq": ["$latest_inspection.grade", "A"]}, 1, 0]}},
            }
        },
        {
            "$project": {
                "_id": 0,
                "borough": "$_id",
                "restaurants": 1,
                "distinct_cuisines": {"$size": "$cuisines"},
                "avg_score": {"$round": ["$avg_score", 2]},
                "inspections": 1,
                "pct_last_grade_a": {
                    "$round": [{"$multiply": [{"$divide": ["$last_grade_a", "$restaurants"]}, 100]}, 1]
                },
            }
        },
        {"$sort": {"restaurants": -1}},
    ]
    return list(restaurants.aggregate(pipeline))


@router.get("/cuisines")
def stats_by_cuisine(
    order_by: Literal["restaurants", "avg_score"] = Query(
        "restaurants", description="avg_score ordena de mejor (más baja) a peor"
    ),
    min_restaurants: int = Query(10, ge=1, description="Ignora cocinas con menos restaurantes"),
    limit: int = Query(15, ge=1, le=100),
    f: RestaurantFilter = Depends(restaurant_filter),
):
    """Ranking de tipos de cocina por número de restaurantes o por puntuación media."""
    sort = {"restaurants": -1} if order_by == "restaurants" else {"avg_score": 1}
    pipeline = [
        {"$match": build_query(f)},
        {
            "$group": {
                "_id": "$cuisine",
                "restaurants": {"$sum": 1},
                "avg_score": {"$avg": AVG_SCORE},
                "boroughs": {"$addToSet": "$borough"},
            }
        },
        {"$match": {"restaurants": {"$gte": min_restaurants}}},
        {
            "$project": {
                "_id": 0,
                "cuisine": "$_id",
                "restaurants": 1,
                "avg_score": {"$round": ["$avg_score", 2]},
                "boroughs": {"$sortArray": {"input": "$boroughs", "sortBy": 1}},
            }
        },
        {"$sort": sort | {"cuisine": 1}},
        {"$limit": limit},
    ]
    return list(restaurants.aggregate(pipeline))


@router.get("/top-by-borough")
def top_by_borough(
    n: int = Query(3, ge=1, le=20, description="Cuántos restaurantes por distrito"),
    f: RestaurantFilter = Depends(restaurant_filter),
):
    """Los n mejores restaurantes de cada distrito (menor puntuación media).

    Usa $setWindowFields con $rank particionado por distrito. Si no se indica
    min_inspections se exigen al menos 3 inspecciones para que la media sea fiable.
    """
    if f.min_inspections is None:
        f.min_inspections = 3
    pipeline = [
        {"$match": build_query(f)},
        COMPUTED_FIELDS,
        {"$match": {"avg_score": {"$ne": None}}},
        # Sólo los campos necesarios: así la ordenación cabe en memoria (límite de 32 MB en Atlas M0)
        {
            "$project": {
                "name": 1, "cuisine": 1, "borough": 1, "avg_score": 1, "inspections": 1,
                "last_grade": "$latest_inspection.grade",
            }
        },
        {
            "$setWindowFields": {
                "partitionBy": "$borough",
                "sortBy": {"avg_score": 1},
                "output": {"rank": {"$rank": {}}},
            }
        },
        {"$match": {"rank": {"$lte": n}}},
        {
            "$group": {
                "_id": "$borough",
                "top": {
                    "$push": {
                        "rank": "$rank",
                        "_id": {"$toString": "$_id"},
                        "name": "$name",
                        "cuisine": "$cuisine",
                        "avg_score": "$avg_score",
                        "inspections": "$inspections",
                        "last_grade": "$last_grade",
                    }
                },
            }
        },
        {"$project": {"_id": 0, "borough": "$_id", "top": {"$sortArray": {"input": "$top", "sortBy": {"rank": 1, "name": 1}}}}},
        {"$sort": {"borough": 1}},
    ]
    return list(restaurants.aggregate(pipeline))


@router.get("/grades/timeline", dependencies=[Depends(require_admin)], tags=["Estadísticas (admin)"])
def grades_timeline(
    period: Literal["year", "month"] = "year",
    f: RestaurantFilter = Depends(restaurant_filter),
):
    """Evolución de las inspecciones en el tiempo: nº de inspecciones,
    puntuación media y reparto de notas por año o por mes.

    $unwind del array grades → $group por periodo y nota → $group por periodo.
    """
    pipeline: list[dict] = [
        {"$match": build_query(f)},
        {"$unwind": "$grades"},
        # Por si alguna inspección se guardó como texto en vez de fecha
        {"$addFields": {"d": {"$convert": {"input": "$grades.date", "to": "date", "onError": None, "onNull": None}}}},
        {"$match": {"d": {"$ne": None}}},
    ]
    dates = day_range(f.inspected_from, f.inspected_to)
    if dates:
        # El filtro inicial selecciona restaurantes; aquí se recortan las inspecciones al rango
        pipeline.append({"$match": {"d": dates}})
    pipeline += [
        {
            "$group": {
                "_id": {
                    "period": {"$dateToString": {"format": "%Y" if period == "year" else "%Y-%m", "date": "$d"}},
                    "grade": {"$ifNull": ["$grades.grade", "(none)"]},
                },
                "n": {"$sum": 1},
                "score_sum": {"$sum": "$grades.score"},
                "scored": {"$sum": {"$cond": [{"$isNumber": "$grades.score"}, 1, 0]}},
            }
        },
        {
            "$group": {
                "_id": "$_id.period",
                "inspections": {"$sum": "$n"},
                "score_sum": {"$sum": "$score_sum"},
                "scored": {"$sum": "$scored"},
                "by_grade": {"$push": {"k": "$_id.grade", "v": "$n"}},
            }
        },
        {
            "$project": {
                "_id": 0,
                "period": "$_id",
                "inspections": 1,
                "avg_score": {
                    "$cond": [{"$gt": ["$scored", 0]}, {"$round": [{"$divide": ["$score_sum", "$scored"]}, 2]}, None]
                },
                "by_grade": {"$arrayToObject": {"$sortArray": {"input": "$by_grade", "sortBy": {"k": 1}}}},
            }
        },
        {"$sort": {"period": 1}},
    ]
    return list(restaurants.aggregate(pipeline))


@router.get("/neighborhoods/{neighborhood}")
def neighborhood_stats(
    neighborhood: str,
    top: int = Query(10, ge=1, le=50, description="Cuántos tipos de cocina mostrar"),
    f: RestaurantFilter = Depends(restaurant_filter),
):
    """Restaurantes dentro de un barrio (colección neighborhoods): resumen,
    cocinas más frecuentes y mejores restaurantes.

    Combina las dos colecciones: toma el polígono del barrio y busca los
    restaurantes cuyas coordenadas caen dentro ($geoWithin), y después usa
    $facet para calcular tres resultados en una sola pasada.
    """
    hood = neighborhoods.find_one({"name": {"$regex": f"^{re.escape(neighborhood)}$", "$options": "i"}})
    if hood is None:
        similar = [
            d["name"]
            for d in neighborhoods.find({"name": {"$regex": re.escape(neighborhood), "$options": "i"}}, {"name": 1}).limit(10)
        ]
        raise HTTPException(404, {"message": f"Neighborhood '{neighborhood}' not found", "similar": similar})

    query = build_query(f)
    query["address.coord"] = {"$geoWithin": {"$geometry": hood["geometry"]}}
    pipeline = [
        {"$match": query},
        COMPUTED_FIELDS,
        {
            "$facet": {
                "summary": [
                    {
                        "$group": {
                            "_id": None,
                            "restaurants": {"$sum": 1},
                            "avg_score": {"$avg": "$avg_score"},
                            "boroughs": {"$addToSet": "$borough"},
                        }
                    },
                    {"$project": {"_id": 0, "restaurants": 1, "avg_score": {"$round": ["$avg_score", 2]}, "boroughs": 1}},
                ],
                "cuisines": [
                    {"$sortByCount": "$cuisine"},
                    {"$limit": top},
                    {"$project": {"_id": 0, "cuisine": "$_id", "count": 1}},
                ],
                "best_rated": [
                    {"$match": {"inspections": {"$gte": 3}, "avg_score": {"$ne": None}}},
                    {"$sort": {"avg_score": 1, "name": 1}},
                    {"$limit": 5},
                    {"$project": {"_id": {"$toString": "$_id"}, "name": 1, "cuisine": 1, "avg_score": 1, "inspections": 1}},
                ],
            }
        },
    ]
    result = next(restaurants.aggregate(pipeline))
    summary = result["summary"][0] if result["summary"] else {"restaurants": 0, "avg_score": None, "boroughs": []}
    return {"neighborhood": hood["name"], **summary, "top_cuisines": result["cuisines"], "best_rated": result["best_rated"]}
