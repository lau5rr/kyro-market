ALTER TABLE stock_movements ADD COLUMN reserved_delta INTEGER NOT NULL DEFAULT 0;
DROP TRIGGER IF EXISTS order_item_record_reservation;
CREATE TRIGGER order_item_record_reservation
AFTER INSERT ON order_items
BEGIN
 INSERT INTO stock_movements(id,store_id,variant_id,order_id,delta,reserved_delta,reason)
 VALUES(lower(hex(randomblob(16))),NEW.store_id,NEW.variant_id,NEW.order_id,0,NEW.quantity,'reserved_for_order');
END;
DROP TRIGGER IF EXISTS order_cancel_release_stock;
CREATE TRIGGER order_cancel_release_stock
AFTER UPDATE OF status ON orders
WHEN OLD.status <> 'cancelled' AND NEW.status = 'cancelled'
BEGIN
 UPDATE product_variants
 SET reserved=MAX(0,reserved-COALESCE((SELECT SUM(quantity) FROM order_items WHERE order_id=NEW.id AND store_id=NEW.store_id AND variant_id=product_variants.id),0))
 WHERE store_id=NEW.store_id AND id IN (SELECT variant_id FROM order_items WHERE order_id=NEW.id AND store_id=NEW.store_id);
 INSERT INTO stock_movements(id,store_id,variant_id,order_id,delta,reserved_delta,reason)
 SELECT lower(hex(randomblob(16))),NEW.store_id,variant_id,NEW.id,0,-quantity,'order_cancelled_release'
 FROM order_items WHERE order_id=NEW.id AND store_id=NEW.store_id;
 INSERT INTO order_events(id,store_id,order_id,old_status,new_status)
 VALUES(lower(hex(randomblob(16))),NEW.store_id,NEW.id,OLD.status,NEW.status);
END;
DROP TRIGGER IF EXISTS order_complete_consume_stock;
CREATE TRIGGER order_complete_consume_stock
AFTER UPDATE OF status ON orders
WHEN OLD.status <> 'completed' AND NEW.status = 'completed'
BEGIN
 UPDATE product_variants
 SET stock=stock-COALESCE((SELECT SUM(quantity) FROM order_items WHERE order_id=NEW.id AND store_id=NEW.store_id AND variant_id=product_variants.id),0),
 reserved=MAX(0,reserved-COALESCE((SELECT SUM(quantity) FROM order_items WHERE order_id=NEW.id AND store_id=NEW.store_id AND variant_id=product_variants.id),0))
 WHERE store_id=NEW.store_id AND id IN (SELECT variant_id FROM order_items WHERE order_id=NEW.id AND store_id=NEW.store_id);
 INSERT INTO stock_movements(id,store_id,variant_id,order_id,delta,reserved_delta,reason)
 SELECT lower(hex(randomblob(16))),NEW.store_id,variant_id,NEW.id,-quantity,-quantity,'order_completed'
 FROM order_items WHERE order_id=NEW.id AND store_id=NEW.store_id;
 INSERT INTO order_events(id,store_id,order_id,old_status,new_status)
 VALUES(lower(hex(randomblob(16))),NEW.store_id,NEW.id,OLD.status,NEW.status);
END;
