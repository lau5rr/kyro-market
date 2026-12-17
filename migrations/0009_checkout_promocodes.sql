ALTER TABLE orders ADD COLUMN promo_code_id TEXT REFERENCES promo_codes(id);
CREATE INDEX IF NOT EXISTS idx_orders_promo ON orders(store_id,promo_code_id);
CREATE TRIGGER IF NOT EXISTS order_validate_promo
BEFORE INSERT ON orders
WHEN NEW.promo_code_id IS NOT NULL
BEGIN
 SELECT CASE WHEN NOT EXISTS (
  SELECT 1 FROM promo_codes p WHERE p.id=NEW.promo_code_id AND p.store_id=NEW.store_id AND p.is_active=1
   AND (p.expires_at IS NULL OR p.expires_at>CURRENT_TIMESTAMP)
   AND (p.max_uses IS NULL OR p.used_count<p.max_uses)
   AND NEW.subtotal>=p.min_order_amount
 ) THEN RAISE(ABORT,'PROMO_UNAVAILABLE') END;
END;
CREATE TRIGGER IF NOT EXISTS order_consume_promo
AFTER INSERT ON orders
WHEN NEW.promo_code_id IS NOT NULL
BEGIN
 UPDATE promo_codes SET used_count=used_count+1 WHERE id=NEW.promo_code_id AND store_id=NEW.store_id;
END;
