INSERT OR IGNORE INTO stores (id, slug, name, description, currency)
VALUES ('store_kyro_demo', 'kyro', 'KYRO STORE', 'Демонстрационный магазин KYRO MARKET', 'RUB');

INSERT OR IGNORE INTO categories (id, store_id, name, slug, sort_order) VALUES
('cat_clothing','store_kyro_demo','Одежда','odezhda',1),
('cat_accessories','store_kyro_demo','Аксессуары','aksessuary',2),
('cat_tech','store_kyro_demo','Техника','technika',3);

INSERT OR IGNORE INTO products (id,store_id,category_id,title,slug,description,price,compare_at_price,image_url) VALUES
('prd_001','store_kyro_demo','cat_clothing','Футболка Essential','futbolka-essential','Плотный хлопок, свободная посадка. Базовая вещь на каждый день.',2490,2990,'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?w=900'),
('prd_002','store_kyro_demo','cat_clothing','Худи Mono','hudi-mono','Минималистичное худи из мягкого футера.',5990,NULL,'https://images.unsplash.com/photo-1556821840-3a63f95609a7?w=900'),
('prd_003','store_kyro_demo','cat_accessories','Сумка Daily','sumka-daily','Компактная сумка для повседневных вещей.',3290,NULL,'https://images.unsplash.com/photo-1548036328-c9fa89d128fa?w=900'),
('prd_004','store_kyro_demo','cat_tech','Наушники Studio','naushniki-studio','Беспроводные наушники для работы и поездок.',8990,10990,'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=900');

INSERT OR IGNORE INTO product_variants (id,store_id,product_id,sku,title,attributes_json,stock,reserved) VALUES
('var_001','store_kyro_demo','prd_001','TEE-BLK-1','Чёрный / универсальный','{"color":"Чёрный","size":"Универсальный"}',25,0),
('var_002','store_kyro_demo','prd_002','HD-MONO-1','Серый / M','{"color":"Серый","size":"M"}',12,0),
('var_003','store_kyro_demo','prd_003','BAG-DAILY-1','Чёрный','{"color":"Чёрный"}',8,0),
('var_004','store_kyro_demo','prd_004','STUDIO-01','Стандартный','{}',15,0);
