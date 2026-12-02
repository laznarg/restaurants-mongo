from pydantic import BaseModel, Field


class Address(BaseModel):
    building: str
    coord: list[float]
    street: str
    zipcode: str

class AddressUpdate(BaseModel):
    building: str | None = None
    coord: list[float] | None = None
    street: str | None = None
    zipcode: str | None = None



class Restaurant(BaseModel):
    name: str
    borough: str
    cuisine: str
    address : Address
    


class RestaurantUpdate(BaseModel):
    name: str | None = None
    borough: str | None = None
    cuisine: str | None = None
    address : AddressUpdate | None = None
