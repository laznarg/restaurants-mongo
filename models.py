from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

# Notas que aparecen en el dataset sample_restaurants
GradeLetter = Literal["A", "B", "C", "P", "Z", "Not Yet Graded"]


def _check_coord(coord: list[float] | None) -> list[float] | None:
    """Las coordenadas van en formato [longitud, latitud], como espera el índice 2dsphere."""
    if coord is None:
        return coord
    if len(coord) != 2:
        raise ValueError("coord must be [longitude, latitude]")
    lng, lat = coord
    if not (-180 <= lng <= 180 and -90 <= lat <= 90):
        raise ValueError("longitude must be in [-180, 180] and latitude in [-90, 90]")
    return coord


class Address(BaseModel):
    building: str
    coord: list[float]
    street: str
    zipcode: str

    _coord = field_validator("coord")(_check_coord)


class AddressUpdate(BaseModel):
    building: str | None = None
    coord: list[float] | None = None
    street: str | None = None
    zipcode: str | None = None

    _coord = field_validator("coord")(_check_coord)


class Restaurant(BaseModel):
    name: str
    borough: str
    cuisine: str
    address: Address
    restaurant_id: str | None = None


class RestaurantUpdate(BaseModel):
    name: str | None = None
    borough: str | None = None
    cuisine: str | None = None
    address: AddressUpdate | None = None


class Grade(BaseModel):
    # Se guarda como fecha (Date de MongoDB), igual que en el dataset original,
    # para que las agregaciones por año/mes funcionen. Acepta "2024-05-01" o ISO completo.
    date: datetime
    grade: GradeLetter
    score: int = Field(ge=0)

    @field_validator("date", mode="before")
    @classmethod
    def _date_only(cls, value):
        if isinstance(value, str) and len(value) == 10:
            return value + "T00:00:00"
        return value
