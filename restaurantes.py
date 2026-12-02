from fastapi import FastAPI
from database import restaurants, neighborhoods
from models import Restaurant

app = FastAPI(title="Restaurants API")


@app.get("/")
def root():
    return {"message": "API is running"}


@app.get("/restaurants")
def get_restaurants():
    return list(
        restaurants.find({}, {"_id": 0}).limit(100)
    )

@app.post("/restaurants")
def post_restaurants(restaurant: Restaurant):
    resultado =restaurants.insert_one(restaurant.model_dump() | { "grades": []})
    restaurant_id = resultado.inserted_id
    new_restaurant = restaurants.find_one({
        "_id": restaurant_id
    })
    return new_restaurant | {"_id": str(new_restaurant["_id"])} 

@app.delete("/restaurants/{id}")
def delete_restaurant(id):
    restaurants.delete_one({"_id": id})


@app.get("/neighborhoods")
def get_neighborhoods():
    return list(
        neighborhoods.find({}, {"_id": 0})
    )