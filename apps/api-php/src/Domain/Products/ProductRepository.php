<?php
declare(strict_types=1);

namespace App\Domain\Products;

use App\Db\Database;
use App\Domain\Sync\JournalRepository;
use App\Support\Iso;

final class ProductRepository
{
    private readonly JournalRepository $journal;

    public function __construct(private readonly Database $db)
    {
        $this->journal = new JournalRepository($db);
    }

    /** @param array<string, mixed> $p */
    public function insertProduct(array $p): void
    {
        $limit = $p['purchaseLimit'] ?? null;
        $this->db->run(
            'INSERT INTO products (id, branch_id, name, barcode, unit, cost_price, sale_price, reorder_level, purchase_limit_qty, purchase_limit_period, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            [$p['id'], $p['branchId'], $p['name'], $p['barcode'] ?? null, $p['unit'], $p['costPrice'], $p['salePrice'], $p['reorderLevel'] ?? null, $limit['quantity'] ?? null, $limit['period'] ?? null, Iso::toDb($p['createdAt'])],
        );
        $this->journal->record($p['branchId'], 'PRODUCT', $p['id']);
    }

    /** @param array<string, mixed> $p */
    public function updateProduct(array $p): void
    {
        $limit = $p['purchaseLimit'] ?? null;
        $this->db->run(
            'UPDATE products SET name=?, barcode=?, unit=?, cost_price=?, sale_price=?, reorder_level=?, purchase_limit_qty=?, purchase_limit_period=? WHERE id=? AND branch_id=?',
            [$p['name'], $p['barcode'] ?? null, $p['unit'], $p['costPrice'], $p['salePrice'], $p['reorderLevel'] ?? null, $limit['quantity'] ?? null, $limit['period'] ?? null, $p['id'], $p['branchId']],
        );
        $this->journal->record($p['branchId'], 'PRODUCT', $p['id']);
    }

    /**
     * Keep (or replace) the picture of an item and move its imageVersion on. Returns the item as it now is, or null when there is no such item.
     * @return array<string, mixed>|null
     */
    public function saveImage(string $branchId, string $productId, string $mime, string $bytes): ?array
    {
        $product = $this->findProduct($branchId, $productId);
        if ($product === null) {
            return null;
        }
        $this->db->run('UPDATE products SET image_version = COALESCE(image_version, 0) + 1 WHERE id = ? AND branch_id = ?', [$productId, $branchId]);
        $this->db->run(
            'INSERT INTO product_images (product_id, mime, data, updated_at) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE mime = VALUES(mime), data = VALUES(data), updated_at = VALUES(updated_at)',
            [$productId, $mime, $bytes, Iso::toDb(gmdate('Y-m-d\TH:i:s.v\Z'))],
        );
        $this->journal->record($branchId, 'PRODUCT', $productId);
        return $this->findProduct($branchId, $productId);
    }

    /** @return array{mime: string, data: string}|null */
    public function findImage(string $productId): ?array
    {
        $r = $this->db->one('SELECT mime, data FROM product_images WHERE product_id = ?', [$productId]);
        return $r === null ? null : ['mime' => $r['mime'], 'data' => $r['data']];
    }

    /** @return array<string, mixed>|null */
    public function findProduct(string $branchId, string $id): ?array
    {
        $r = $this->db->one('SELECT * FROM products WHERE branch_id = ? AND id = ?', [$branchId, $id]);
        return $r === null ? null : self::hydrate($r);
    }

    /**
     * Same as findProduct, but locks the row until the surrounding transaction ends, so two
     * concurrent stock-outs for the same item can't both pass an on-hand check (same idea as
     * CustomerRepository::findCustomerForUpdate).
     * @return array<string, mixed>|null
     */
    public function findProductForUpdate(string $branchId, string $id): ?array
    {
        $r = $this->db->one('SELECT * FROM products WHERE branch_id = ? AND id = ? FOR UPDATE', [$branchId, $id]);
        return $r === null ? null : self::hydrate($r);
    }

    /** @return array<string, mixed>|null */
    public function findByBarcode(string $branchId, string $barcode): ?array
    {
        $r = $this->db->one('SELECT * FROM products WHERE branch_id = ? AND barcode = ?', [$branchId, $barcode]);
        return $r === null ? null : self::hydrate($r);
    }

    /** @return list<array<string, mixed>> */
    public function listProducts(string $branchId): array
    {
        return array_map([self::class, 'hydrate'], $this->db->all('SELECT * FROM products WHERE branch_id = ? ORDER BY name', [$branchId]));
    }

    /** @param array<string, mixed> $m */
    public function insertMovement(array $m): void
    {
        $this->db->run(
            'INSERT INTO stock_movements (id, branch_id, product_id, quantity, kind, created_at) VALUES (?,?,?,?,?,?)',
            [$m['id'], $m['branchId'], $m['productId'], $m['quantity'], $m['kind'], Iso::toDb($m['createdAt'])],
        );
        $this->journal->record($m['branchId'], 'PRODUCT', $m['productId']);
    }

    /** @return list<array<string, mixed>> */
    public function listMovements(string $branchId, string $productId): array
    {
        return array_map([self::class, 'movement'], $this->db->all('SELECT * FROM stock_movements WHERE branch_id = ? AND product_id = ? ORDER BY seq', [$branchId, $productId]));
    }

    /** On-hand per product id for the whole shop, in one query. @return array<string, int|float> */
    public function onHandByProduct(string $branchId): array
    {
        $out = [];
        foreach ($this->db->all('SELECT product_id, SUM(quantity) AS q FROM stock_movements WHERE branch_id = ? GROUP BY product_id', [$branchId]) as $row) {
            $out[$row['product_id']] = (float) $row['q'];
        }
        return $out;
    }

    /** @return int|float */
    public function onHand(string $branchId, string $productId): int|float
    {
        return (float) ($this->db->value('SELECT COALESCE(SUM(quantity), 0) FROM stock_movements WHERE branch_id = ? AND product_id = ?', [$branchId, $productId]) ?? 0);
    }

    /** @param array<string, mixed> $c */
    public function insertPriceChange(array $c): void
    {
        $this->db->run(
            'INSERT INTO price_changes (id, branch_id, product_id, old_cost_price, new_cost_price, old_sale_price, new_sale_price, changed_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
            [$c['id'], $c['branchId'], $c['productId'], $c['oldCostPrice'], $c['newCostPrice'], $c['oldSalePrice'], $c['newSalePrice'], $c['changedBy'], Iso::toDb($c['createdAt'])],
        );
    }

    /** @return list<array<string, mixed>> */
    public function listPriceChanges(string $branchId, string $productId): array
    {
        return array_map(static fn (array $r) => [
            'id' => $r['id'],
            'branchId' => $r['branch_id'],
            'productId' => $r['product_id'],
            'oldCostPrice' => (int) $r['old_cost_price'],
            'newCostPrice' => (int) $r['new_cost_price'],
            'oldSalePrice' => (int) $r['old_sale_price'],
            'newSalePrice' => (int) $r['new_sale_price'],
            'changedBy' => $r['changed_by'],
            'createdAt' => Iso::fromDb($r['created_at']),
        ], $this->db->all('SELECT * FROM price_changes WHERE branch_id = ? AND product_id = ? ORDER BY seq', [$branchId, $productId]));
    }

    /** @param array<string, mixed> $r @return array<string, mixed> */
    private static function movement(array $r): array
    {
        return [
            'id' => $r['id'],
            'branchId' => $r['branch_id'],
            'productId' => $r['product_id'],
            'quantity' => (float) $r['quantity'],
            'kind' => $r['kind'],
            'createdAt' => Iso::fromDb($r['created_at']),
        ];
    }

    /** @param array<string, mixed> $r @return array<string, mixed> */
    private static function hydrate(array $r): array
    {
        $p = [
            'id' => $r['id'],
            'branchId' => $r['branch_id'],
            'name' => $r['name'],
            'unit' => $r['unit'],
            'costPrice' => (int) $r['cost_price'],
            'salePrice' => (int) $r['sale_price'],
            'createdAt' => Iso::fromDb($r['created_at']),
        ];
        if ($r['barcode'] !== null) {
            $p['barcode'] = $r['barcode'];
        }
        if ($r['reorder_level'] !== null) {
            $p['reorderLevel'] = (float) $r['reorder_level'];
        }
        if ($r['purchase_limit_qty'] !== null) {
            $p['purchaseLimit'] = ['quantity' => (float) $r['purchase_limit_qty'], 'period' => $r['purchase_limit_period']];
        }
        if (isset($r['image_version']) && $r['image_version'] !== null) {
            $p['imageVersion'] = (int) $r['image_version'];
        }
        return $p;
    }
}
