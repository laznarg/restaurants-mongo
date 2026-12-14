import os
from pymongo import MongoClient
from dotenv import load_dotenv

load_dotenv(override=True)

client = MongoClient(os.getenv("MONGO_URI"))

db = client[os.getenv("MONGO_DB")]

restaurants = db["restaurants"]
neighborhoods = db["neighborhoods"]