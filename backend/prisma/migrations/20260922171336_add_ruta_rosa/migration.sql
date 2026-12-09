-- Carpeta duplicada creada por error de una herramienta de shell (no se pudo
-- borrar el directorio en el mount de Windows). La migracion real de Ruta
-- Rosa (crea ruta_rosa_niveles y ruta_rosa_asignaciones) esta en
-- 20260922000000_add_ruta_rosa/migration.sql, que corre primero por orden
-- alfabetico/timestamp. Esta carpeta se deja como no-op para que
-- `prisma migrate deploy` no falle por faltarle un migration.sql.
SELECT 1;
