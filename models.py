from pydantic import BaseModel, Field


class Address(BaseModel):
    building: str
    coord: list[float]
    street: str
    zipcode: str


class Restaurant(BaseModel):
    name: str
    borough: str
    cuisine: str
    address : Address
    
    
"""
    restaurant_id: str
    address: Address
    grades: list[dict] = Field(default_factory=list)
"""