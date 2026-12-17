DROP TRIGGER IF EXISTS order_item_validate_price;
CREATE TRIGGER order_item_validate_price
BEFORE INSERT ON order_items
BEGIN
 SELECT CASE WHEN (SELECT price FROM products WHERE id=NEW.product_id AND store_id=NEW.store_id AND is_active=1) IS NULL
   THEN RAISE(ABORT,'PRODUCT_UNAVAILABLE') END;
 SELECT CASE WHEN (SELECT price FROM products WHERE id=NEW.product_id AND store_id=NEW.store_id AND is_active=1) <> NEW.unit_price
   THEN RAISE(ABORT,'PRICE_CHANGED') END;
END;
