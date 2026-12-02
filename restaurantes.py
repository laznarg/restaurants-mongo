from fastapi import FastAPI
from database import restaurants, neighborhoods
from models import Restaurant, RestaurantUpdate
from bson import ObjectId

app = FastAPI(title="Restaurants API")


@app.get("/")
def root():
    return {"message": "API is running"}


@app.get("/restaurants")
def get_restaurants():
    return list(
        restaurants.find({}, {"_id": 0}).limit(100)
    )

@app.post("/restaurants", status_code=201)
def post_restaurants(restaurant: Restaurant):
    resultado =restaurants.insert_one(restaurant.model_dump() | { "grades": []})
    restaurant_id = resultado.inserted_id
    new_restaurant = restaurants.find_one({
        "_id": restaurant_id
    })
    return new_restaurant | {"_id": str(new_restaurant["_id"])} 

@app.delete("/restaurants/{id}", status_code=204) 
def delete_restaurant(id):
    restaurants.delete_one({"_id": id})
    return ""

@app.patch("/restaurants/{id}")
def update_restaurant(id, restaurant: RestaurantUpdate):
    restaurants.update_one({"_id": ObjectId(id)},{ "$set" : restaurant.model_dump(exclude_unset=True) }, False)
    new_restaurant = restaurants.find_one({
        "_id": ObjectId(id)
    })
    return new_restaurant | {"_id": str(new_restaurant["_id"])} 


@app.get("/neighborhoods")
def get_neighborhoods():
    return list(
        neighborhoods.find({}, {"_id": 0})
    )
    
@app.get("/restaurants/{id}/grades")
def get_grades(id):
    resultado = restaurants.find_one({
        "_id": ObjectId(id)
    })
    return resultado["grades"]