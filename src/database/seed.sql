-- Datos de ejemplo para el catálogo.
-- Cargar manualmente después de aplicar las migraciones:
--   docker exec -i pos-postgres psql -U pos -d pos_tpv < src/database/seed.sql
-- Es idempotente a medias: si ya existen los mismos códigos únicos, la carga falla.

DO $$
DECLARE
  v_cat_ropa uuid := gen_random_uuid();
  v_cat_camisetas uuid := gen_random_uuid();
  v_cat_calzado uuid := gen_random_uuid();
  v_brand_nike uuid := gen_random_uuid();
  v_brand_levis uuid := gen_random_uuid();
  v_prod_camiseta uuid := gen_random_uuid();
  v_prod_jeans uuid := gen_random_uuid();
  v_prod_tenis uuid := gen_random_uuid();
  v_prod_gorra uuid := gen_random_uuid();
  v_var_camiseta_m uuid := gen_random_uuid();
  v_var_camiseta_l uuid := gen_random_uuid();
  v_var_tenis_42 uuid := gen_random_uuid();
BEGIN
  INSERT INTO category (id, name, code, parent_id, active)
  VALUES
    (v_cat_ropa, 'Ropa', 'ROPA', NULL, true),
    (v_cat_camisetas, 'Camisetas', 'CAMISETAS', v_cat_ropa, true),
    (v_cat_calzado, 'Calzado', 'CALZADO', NULL, true);

  INSERT INTO brand (id, name, code, active)
  VALUES
    (v_brand_nike, 'Nike', 'NIKE', true),
    (v_brand_levis, 'Levi''s', 'LEVIS', true);

  INSERT INTO product (
    id, sku, name, description, category_id, brand_id, status,
    base_price, cost, tax_rate, unit, track_lots, track_serials
  )
  VALUES
    (
      v_prod_camiseta, 'CAM-001', 'Camiseta de algodón', 'Camiseta básica de algodón peinado',
      v_cat_camisetas, v_brand_nike, 'active', '12.50', '6.00', '21.00', 'UND', false, false
    ),
    (
      v_prod_jeans, 'JEA-001', 'Jeans recto', 'Jeans de corte recto con lavado oscuro',
      v_cat_ropa, v_brand_levis, 'active', '39.90', '18.50', '21.00', 'UND', false, true
    ),
    (
      v_prod_tenis, 'TEN-001', 'Tenis de running', 'Tenis ligeros para entrenamiento',
      v_cat_calzado, v_brand_nike, 'active', '59.00', '30.00', '21.00', 'PAR', false, true
    ),
    (
      v_prod_gorra, 'GOR-001', 'Gorra bordada', NULL,
      v_cat_ropa, NULL, 'draft', '9.90', '4.00', '21.00', 'UND', false, false
    );

  INSERT INTO product_variant (id, product_id, sku, name, attributes, price, cost, active)
  VALUES
    (
      v_var_camiseta_m, v_prod_camiseta, 'CAM-001-M', 'Camiseta talla M',
      '{"talla": "M", "color": "azul"}'::jsonb, '12.50', '6.00', true
    ),
    (
      v_var_camiseta_l, v_prod_camiseta, 'CAM-001-L', 'Camiseta talla L',
      '{"talla": "L", "color": "azul"}'::jsonb, '12.50', '6.00', true
    ),
    (
      v_var_tenis_42, v_prod_tenis, 'TEN-001-42', 'Tenis talla 42',
      '{"talla": "42", "color": "negro"}'::jsonb, '59.00', '30.00', true
    );

  INSERT INTO barcode (product_id, variant_id, code, is_primary)
  VALUES
    (v_prod_camiseta, NULL, '7500000000011', true),
    (v_prod_camiseta, v_var_camiseta_m, '7500000000028', false),
    (v_prod_camiseta, v_var_camiseta_l, '7500000000035', false),
    (v_prod_jeans, NULL, '7500000000042', true),
    (v_prod_tenis, v_var_tenis_42, '7500000000059', true),
    (v_prod_gorra, NULL, '7500000000066', true);
END $$;
