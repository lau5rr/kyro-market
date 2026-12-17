-- Stock is released exactly once when an order is cancelled, or consumed
-- exactly once when it is completed. The status UPDATE is the idempotency gate.
CREATE TRIGGER IF NOT EXISTS order_cancel_release_stock
AFTER UPDATE OF status ON orders
WHEN OLD.status <> 'cancelled' AND NEW.status = 'cancelled'
BEGIN
  UPDATE product_variants
    SET reserved=MAX(0,reserved-COALESCE((SELECT SUM(quantity) FROM order_items WHERE order_id=NEW.id AND store_id=NEW.store_id AND variant_id=product_variants.id),0))
    WHERE store_id=NEW.store_id AND id IN (SELECT variant_id FROM order_items WHERE order_id=NEW.id AND store_id=NEW.store_id);
  INSERT INTO stock_movements(id,store_id,variant_id,order_id,delta,reason)
    SELECT lower(hex(randomblob(16))),NEW.store_id,variant_id,NEW.id,quantity,'order_cancelled_release'
    FROM order_items WHERE order_id=NEW.id AND store_id=NEW.store_id;
  INSERT INTO order_events(id,store_id,order_id,old_status,new_status)
    VALUES(lower(hex(randomblob(16))),NEW.store_id,NEW.id,OLD.status,NEW.status);
END;

CREATE TRIGGER IF NOT EXISTS order_complete_consume_stock
AFTER UPDATE OF status ON orders
WHEN OLD.status <> 'completed' AND NEW.status = 'completed'
BEGIN
  UPDATE product_variants
    SET stock=stock-COALESCE((SELECT SUM(quantity) FROM order_items WHERE order_id=NEW.id AND store_id=NEW.store_id AND variant_id=product_variants.id),0),
        reserved=MAX(0,reserved-COALESCE((SELECT SUM(quantity) FROM order_items WHERE order_id=NEW.id AND store_id=NEW.store_id AND variant_id=product_variants.id),0))
    WHERE store_id=NEW.store_id AND id IN (SELECT variant_id FROM order_items WHERE order_id=NEW.id AND store_id=NEW.store_id);
  INSERT INTO stock_movements(id,store_id,variant_id,order_id,delta,reason)
    SELECT lower(hex(randomblob(16))),NEW.store_id,variant_id,NEW.id,-quantity,'order_completed'
    FROM order_items WHERE order_id=NEW.id AND store_id=NEW.store_id;
  INSERT INTO order_events(id,store_id,order_id,old_status,new_status)
    VALUES(lower(hex(randomblob(16))),NEW.store_id,NEW.id,OLD.status,NEW.status);
END;

CREATE TRIGGER IF NOT EXISTS order_status_event
AFTER UPDATE OF status ON orders
WHEN OLD.status <> NEW.status AND NEW.status NOT IN ('cancelled','completed')
BEGIN
  INSERT INTO order_events(id,store_id,order_id,old_status,new_status)
  VALUES(lower(hex(randomblob(16))),NEW.store_id,NEW.id,OLD.status,NEW.status);
END;
