CREATE TRIGGER IF NOT EXISTS order_item_validate_price
BEFORE INSERT ON order_items
BEGIN
 SELECT CASE WHEN (SELECT price FROM products WHERE id=NEW.product_id AND store_id=NEW.store_id) IS NULL
   THEN RAISE(ABORT,'PRODUCT_UNAVAILABLE') END;
 SELECT CASE WHEN (SELECT price FROM products WHERE id=NEW.product_id AND store_id=NEW.store_id) <> NEW.unit_price
   THEN RAISE(ABORT,'PRICE_CHANGED') END;
END;
