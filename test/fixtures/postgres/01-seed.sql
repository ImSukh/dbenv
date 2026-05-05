-- Seed schema + data for the local dbenv test database.
-- Loaded by the postgres image's entrypoint on first container start.
-- To re-seed: `docker compose down -v && docker compose up -d`.

CREATE TABLE users (
    id         SERIAL PRIMARY KEY,
    email      TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE products (
    id          SERIAL PRIMARY KEY,
    name        TEXT NOT NULL,
    price_cents INTEGER NOT NULL CHECK (price_cents >= 0)
);

CREATE TABLE orders (
    id          SERIAL PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id),
    status      TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'shipped', 'cancelled')),
    total_cents INTEGER NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE order_items (
    id         SERIAL PRIMARY KEY,
    order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    quantity   INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0)
);

CREATE INDEX idx_orders_user_id        ON orders(user_id);
CREATE INDEX idx_order_items_order_id  ON order_items(order_id);
CREATE INDEX idx_order_items_product   ON order_items(product_id);

INSERT INTO users (email, name) VALUES
    ('alice@example.com', 'Alice Anderson'),
    ('bob@example.com',   'Bob Brown'),
    ('carol@example.com', 'Carol Chen'),
    ('dave@example.com',  'Dave Davis'),
    ('eve@example.com',   'Eve Edwards');

INSERT INTO products (name, price_cents) VALUES
    ('Widget',       999),
    ('Gadget',      1499),
    ('Gizmo',       2499),
    ('Doohickey',    499),
    ('Thingamajig', 3999),
    ('Whatsit',      799),
    ('Doodad',      1299),
    ('Contraption', 5999);

INSERT INTO orders (user_id, status, total_cents) VALUES
    (1, 'shipped',   2497),
    (1, 'pending',   1499),
    (2, 'shipped',   3998),
    (2, 'shipped',    999),
    (3, 'cancelled', 5999),
    (3, 'shipped',    499),
    (3, 'pending',   8497),
    (4, 'shipped',   2299),
    (5, 'shipped',   1499),
    (5, 'pending',   3499);

INSERT INTO order_items (order_id, product_id, quantity) VALUES
    (1, 1, 1), (1, 4, 3),
    (2, 2, 1),
    (3, 5, 1),
    (4, 1, 1),
    (5, 8, 1),
    (6, 4, 1),
    (7, 5, 2), (7, 4, 1),
    (8, 2, 1), (8, 6, 1),
    (9, 2, 1),
    (10, 3, 1), (10, 6, 1), (10, 4, 1);
