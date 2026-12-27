CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, email TEXT);
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id),
  total REAL, status TEXT CHECK(status IN ('paid','pending','refunded')), created_at TEXT);
CREATE TABLE payments (id INTEGER PRIMARY KEY, order_id INTEGER REFERENCES orders(id),
  amount REAL, method TEXT CHECK(method IN ('card','transfer')));
INSERT INTO customers VALUES (1,'Ada','ada@example.org'), (2,'Lin','lin@example.org');
INSERT INTO orders VALUES (101,1,42.50,'paid','2026-11-15'), (102,2,19,'pending','2026-11-16'),
  (103,1,24,'refunded','2026-11-17');
INSERT INTO payments VALUES (1,101,42.50,'card'), (2,103,24,'transfer');
