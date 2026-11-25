-- Item pictures (same as apps/api/migrations/007_product_images.sql).
-- The picture sits in its own table so that listing items stays light;
-- products.image_version tells the phones when it changed (it also travels with the item in sync).
ALTER TABLE products ADD COLUMN image_version INT NULL;

CREATE TABLE product_images (
  product_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  mime       VARCHAR(20) NOT NULL,
  data       MEDIUMBLOB NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  CONSTRAINT product_images_mime_ck CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT product_images_product_fk FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
