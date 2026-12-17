-- Reserve stock atomically when an order item is inserted.
-- D1 batch() executes the checkout statements transactionally; RAISE(ABORT)
-- rolls the whole batch back if any variant no longer has enough stock.
CREATE TRIGGER IF NOT EXISTS order_item_reserve_stock
BEFORE INSERT ON order_items
BEGIN
  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM product_variants v
      WHERE v.id=NEW.variant_id AND v.store_id=NEW.store_id
        AND v.product_id=NEW.product_id
        AND v.stock-v.reserved >= NEW.quantity
    )
    THEN RAISE(ABORT, 'INSUFFICIENT_STOCK')
  END;
  UPDATE product_variants
    SET reserved=reserved+NEW.quantity
    WHERE id=NEW.variant_id AND store_id=NEW.store_id;
END;

CREATE TRIGGER IF NOT EXISTS order_item_record_reservation
AFTER INSERT ON order_items
BEGIN
  INSERT INTO stock_movements(id,store_id,variant_id,order_id,delta,reason)
  VALUES(lower(hex(randomblob(16))),NEW.store_id,NEW.variant_id,NEW.order_id,-NEW.quantity,'reserved_for_order');
END;

CREATE INDEX IF NOT EXISTS idx_favorites_customer ON favorites(store_id,customer_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outbox_status ON notification_outbox(status,created_at);
