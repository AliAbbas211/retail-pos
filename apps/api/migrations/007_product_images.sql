-- Item pictures. The picture sits in its own table so that listing items stays light;
-- products.image_version tells the phones when it changed (it also travels with the item in sync).
ALTER TABLE products ADD COLUMN image_version integer;

CREATE TABLE product_images (
  product_id uuid PRIMARY KEY REFERENCES products (id) ON DELETE CASCADE,
  mime       text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  data       bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
