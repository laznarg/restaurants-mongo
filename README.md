# Resumen
API REST y web para consultar las inspecciones sanitarias de los restaurantes de Nueva York. Usa la base de datos de ejemplo sample_restaurants de MongoDB Atlas: 25.127 restaurantes y 92.523 inspecciones.

# Qué incluye
API REST en Python con FastAPI y PyMongo:
- lectura y escritura de restaurantes e inspecciones;
- búsqueda con filtros combinables, orden y paginación;
- búsqueda geoespacial;
- estadísticas con el framework de agregación;
- gestión de índices con explain().

Web pública (Sanitaurante), con tres vistas:
- mapa de los restaurantes coloreados por su última nota;
- ficha de cada restaurante con su historial de inspecciones;
- rankings por distrito y por cocina.
Zona de administración: sólo el administrador puede iniciar sesión para crear, editar y borrar restaurantes, hacer cambios masivos y gestionar los índices.

# Pasos
1. dependencias:
   
   `uv sync`
3. .env con:

   `MONGO_URI=mongodb+srv://<usuario>:<contraseña>@<tu-cluster>.mongodb.net/`
   `MONGO_DB=sample_restaurants`
5. crear usuario administrador:

   `uv run python auth.py`
7. arrancar API
