import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pymongo.errors import OperationFailure, PyMongoError, ServerSelectionTimeoutError

import auth
import indexes
import search
import stats
import writes
from database import neighborhoods, restaurants
from filters import COMPUTED_FIELDS
from models import Grade, Restaurant, RestaurantUpdate
from auth import require_admin
from utils import flatten_update, to_json, to_object_id

log = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Al arrancar se asegura de que existen los índices (si ya existen no hace nada)
    try:
        for row in indexes.sync_indexes():
            if row["status"] == "error":
                log.warning("Index %s.%s: %s", row["collection"], row["name"], row["error"])
            else:
                log.info("Index %s.%s: %s", row["collection"], row["name"], row["status"])
    except PyMongoError as exc:
        log.warning("Could not check indexes at startup: %s", exc)
    yield


app = FastAPI(
    title="Restaurants API",
    description="API REST sobre sample_restaurants (MongoDB Atlas): CRUD, búsqueda con filtros "
    "combinados, escrituras masivas, estadísticas con agregación e índices. "
    "Las operaciones marcadas con candado requieren iniciar sesión como administrador "
    "(POST /auth/login) y pulsar Authorize con el token. La web está en /web.",
    lifespan=lifespan,
)
app.add_middleware(GZipMiddleware, minimum_size=1000)  # el mapa descarga ~25.000 puntos

# Los routers se registran antes que las rutas /restaurants/{id} para que
# /restaurants/search, /restaurants/near y /restaurants/bulk no se confundan con un id.
app.include_router(auth.router)
app.include_router(search.router)
app.include_router(writes.router)
app.include_router(stats.router)
app.include_router(indexes.router)


@app.exception_handler(OperationFailure)
def mongo_operation_error(request: Request, exc: OperationFailure):
    message = exc.details.get("errmsg", str(exc)) if exc.details else str(exc)
    if exc.code == 27 or ("index" in message.lower() and "required" in message.lower()):
        message += " — run POST /indexes/sync to create the missing indexes"
    return JSONResponse(status_code=400, content={"detail": message, "mongo_code": exc.code})


@app.exception_handler(ServerSelectionTimeoutError)
def mongo_unreachable(request: Request, exc: ServerSelectionTimeoutError):
    return JSONResponse(status_code=503, content={"detail": "Cannot reach MongoDB. Check MONGO_URI and your network/IP access list."})


@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse("/web/")


@app.get("/status", tags=["CRUD"])
def status():
    return {"message": "API is running", "docs": "/docs", "web": "/web/"}


@app.get("/restaurants", tags=["CRUD"])
def get_restaurants():
    return list(
        restaurants.find({}, {"_id": 0}).limit(100)
    )


@app.post("/restaurants", status_code=201, tags=["CRUD"], dependencies=[Depends(require_admin)])
def post_restaurants(restaurant: Restaurant):
    resultado = restaurants.insert_one(restaurant.model_dump(exclude_none=True) | {"grades": []})
    new_restaurant = restaurants.find_one({"_id": resultado.inserted_id})
    return to_json(new_restaurant)


@app.get("/restaurants/{id}", tags=["CRUD"])
def get_restaurant(id: str):
    """Un restaurante con sus campos calculados (media, nº de inspecciones, última inspección)."""
    pipeline = [{"$match": {"_id": to_object_id(id)}}, COMPUTED_FIELDS]
    found = list(restaurants.aggregate(pipeline))
    if not found:
        raise HTTPException(status_code=404, detail="Restaurant not found")
    return to_json(found[0])


@app.delete("/restaurants/{id}", status_code=204, tags=["CRUD"], dependencies=[Depends(require_admin)])
def delete_restaurant(id: str):
    resultado = restaurants.delete_one({"_id": to_object_id(id)})
    if resultado.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Restaurant not found")
    return Response(status_code=204)


@app.patch("/restaurants/{id}", tags=["CRUD"], dependencies=[Depends(require_admin)])
def update_restaurant(id: str, restaurant: RestaurantUpdate):
    # flatten_update convierte address en address.campo: sólo cambia lo que se envía
    cambios = flatten_update(restaurant.model_dump(exclude_unset=True))
    if not cambios:
        raise HTTPException(status_code=400, detail="Nothing to update")
    _id = to_object_id(id)
    resultado = restaurants.update_one({"_id": _id}, {"$set": cambios})
    if resultado.matched_count == 0:
        raise HTTPException(status_code=404, detail="Restaurant not found")
    return to_json(restaurants.find_one({"_id": _id}))


@app.get("/neighborhoods", tags=["CRUD"])
def get_neighborhoods():
    return list(
        neighborhoods.find({}, {"_id": 0})
    )


@app.get("/restaurants/{id}/grades", tags=["CRUD"])
def get_grades(id: str):
    resultado = restaurants.find_one({"_id": to_object_id(id)}, {"grades": 1})
    if resultado is None:
        raise HTTPException(status_code=404, detail="Restaurant not found")
    return resultado.get("grades", [])


@app.post("/restaurants/{id}/grades", status_code=201, tags=["CRUD"], dependencies=[Depends(require_admin)])
def post_grades(id: str, grade: Grade):
    _id = to_object_id(id)
    resultado = restaurants.update_one({"_id": _id}, {"$push": {"grades": grade.model_dump()}})
    if resultado.matched_count == 0:
        raise HTTPException(status_code=404, detail="Restaurant not found")
    return grade.model_dump()


class FrontendFiles(StaticFiles):
    """Archivos de la web sin caché, para ver siempre la última versión al cambiarlos."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-cache"
        return response


# La web (carpeta frontend/) se sirve en /web desde la propia API
app.mount("/web", FrontendFiles(directory=Path(__file__).with_name("frontend"), html=True), name="web")
