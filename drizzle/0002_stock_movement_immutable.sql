-- Custom SQL migration file, put your code below! --
-- El kardex es inmutable: un error se corrige con un movimiento inverso, nunca
-- con UPDATE ni DELETE. El trigger de PostgreSQL lo garantiza a nivel de base.
CREATE OR REPLACE FUNCTION stock_movement_is_immutable() RETURNS trigger AS $$
BEGIN
	RAISE EXCEPTION 'Los movimientos de inventario son inmutables: no se pueden actualizar ni eliminar (corrija con un movimiento inverso)';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER stock_movement_immutable
BEFORE UPDATE OR DELETE ON stock_movement
FOR EACH ROW EXECUTE FUNCTION stock_movement_is_immutable();
