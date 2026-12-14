"""Utilidades comunes: conversión de identificadores y serialización a JSON."""
from typing import Any

from bson import ObjectId
from fastapi import HTTPException


def to_object_id(id: str) -> ObjectId:
    """Convierte un id de la URL en ObjectId o responde 400 si no es válido."""
    if not ObjectId.is_valid(id):
        raise HTTPException(status_code=400, detail=f"'{id}' is not a valid ObjectId")
    return ObjectId(id)


def to_json(value: Any) -> Any:
    """Convierte recursivamente los ObjectId en str para poder devolverlos como JSON."""
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, dict):
        return {k: to_json(v) for k, v in value.items()}
    if isinstance(value, list):
        return [to_json(v) for v in value]
    return value


def flatten_update(data: dict) -> dict:
    """Convierte {"address": {"street": "X"}} en {"address.street": "X"}.

    Así un PATCH parcial de la dirección sólo modifica los campos enviados
    en lugar de sustituir el subdocumento entero.
    """
    flat = {}
    for key, value in data.items():
        if key == "address" and isinstance(value, dict):
            for sub_key, sub_value in value.items():
                flat[f"address.{sub_key}"] = sub_value
        else:
            flat[key] = value
    return flat
