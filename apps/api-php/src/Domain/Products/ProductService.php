<?php
declare(strict_types=1);

namespace App\Domain\Products;

use App\Core\Inventory;
use App\Core\Money;
use App\Db\Database;
use App\Db\UniqueViolation;
use App\Domain\DomainError;
use App\Support\Iso;
use App\Support\Uuid;

final class ProductService
{
    private const REASONS = ['SALE', 'DAMAGE', 'ADJUSTMENT', 'RETURN_TO_SUPPLIER'];

    private readonly ProductRepository $repo;

    /** @param \Closure(): \DateTimeImmutable $now */
    public function __construct(private readonly Database $db, private readonly \Closure $now)
    {
        $this->repo = new ProductRepository($db);
    }

    /**
     * @param array<string, mixed> $input name, unit, costPrice, salePrice, barcode?, openingStock?, reorderLevel?, purchaseLimit?
     * @return array<string, mixed>
     */
    public function createProduct(string $branchId, array $input): array
    {
        $check = Inventory::validateProduct($input);
        if (!$check['valid']) {
            throw new DomainError('VALIDATION_FAILED', $check['errors']);
        }
        try {
            return $this->db->transaction(function () use ($branchId, $input, $check) {
                if (isset($input['barcode']) && $this->repo->findByBarcode($branchId, $input['barcode']) !== null) {
                    throw new DomainError('BARCODE_TAKEN');
                }
                $record = [
                    'id' => Uuid::v4(),
                    'branchId' => $branchId,
                    'name' => trim($input['name']),
                    'unit' => $input['unit'],
                    'costPrice' => (int) $input['costPrice'],
                    'salePrice' => (int) $input['salePrice'],
                    'createdAt' => Iso::fromDate(($this->now)()),
                ];
                foreach (['barcode', 'reorderLevel'] as $k) {
                    if (isset($input[$k])) {
                        $record[$k] = $input[$k];
                    }
                }
                if (isset($input['purchaseLimit'])) {
                    $record['purchaseLimit'] = ['quantity' => $input['purchaseLimit']['quantity'], 'period' => $input['purchaseLimit']['period']];
                }
                $this->repo->insertProduct($record);
                if (isset($input['openingStock']) && $input['openingStock'] > 0) {
                    $this->addMovement($record, $input['openingStock'], 'OPENING');
                }
                return $this->view($record, $check['warnings']);
            });
        } catch (UniqueViolation $e) {
            if ($e->constraint === 'products_branch_barcode_uq') {
                throw new DomainError('BARCODE_TAKEN'); // two people adding the same barcode at the same moment
            }
            throw $e;
        }
    }

    /** @return array<string, mixed> */
    public function getProduct(string $branchId, string $id): array
    {
        return $this->view($this->mustFind($branchId, $id));
    }

    /**
     * @param array{search?: string, status?: string} $filter
     * @return list<array<string, mixed>>
     */
    public function listProducts(string $branchId, array $filter): array
    {
        $onHand = $this->repo->onHandByProduct($branchId);
        $search = isset($filter['search']) ? mb_strtolower(trim($filter['search'])) : '';
        $views = [];
        foreach ($this->repo->listProducts($branchId) as $p) {
            if ($search !== '' && !str_contains(mb_strtolower($p['name']), $search) && ($p['barcode'] ?? null) !== trim($filter['search'])) {
                continue;
            }
            $v = $this->toView($p, Inventory::stockOnHand([$onHand[$p['id']] ?? 0]));
            if (isset($filter['status']) && $v['status'] !== $filter['status']) {
                continue;
            }
            $views[] = $v;
        }
        usort($views, static fn (array $a, array $b) => strcmp(mb_strtolower($a['name']), mb_strtolower($b['name'])));
        return $views;
    }

    /** @return array<string, mixed> */
    /**
     * Products by id (all of them when `$ids` is null), with stock; used by sync pull.
     * @param list<string>|null $ids @return list<array<string, mixed>>
     */
    public function viewsOf(string $branchId, ?array $ids = null): array
    {
        if ($ids !== null) {
            $views = [];
            foreach ($ids as $id) {
                $p = $this->repo->findProduct($branchId, $id);
                if ($p !== null) {
                    $views[] = $this->view($p);
                }
            }
            return $views;
        }
        $onHand = $this->repo->onHandByProduct($branchId);
        return array_map(fn (array $p) => $this->toView($p, Inventory::stockOnHand([$onHand[$p['id']] ?? 0])), $this->repo->listProducts($branchId));
    }

    public function receiveStock(string $branchId, string $id, mixed $quantity): array
    {
        return $this->db->transaction(function () use ($branchId, $id, $quantity) {
            $product = $this->mustFind($branchId, $id);
            $this->assertQuantity($product, $quantity);
            $this->addMovement($product, $quantity, 'PURCHASE');
            return $this->view($product);
        });
    }

    /** @return array<string, mixed> */
    public function removeStock(string $branchId, string $id, mixed $quantity, string $reason): array
    {
        if (!in_array($reason, self::REASONS, true)) {
            throw new DomainError('VALIDATION_FAILED', ['REASON_INVALID']);
        }
        return $this->db->transaction(function () use ($branchId, $id, $quantity, $reason) {
            // Locked so two concurrent stock-outs for the same item can't both pass this check.
            $product = $this->repo->findProductForUpdate($branchId, $id);
            if ($product === null) {
                throw new DomainError('NOT_FOUND');
            }
            $this->assertQuantity($product, $quantity);
            $onHand = Inventory::stockOnHand([$this->repo->onHand($branchId, $id)]);
            if ($quantity > $onHand) {
                throw new DomainError('INSUFFICIENT_STOCK');
            }
            $this->addMovement($product, -$quantity, $reason);
            return $this->view($product);
        });
    }

    /**
     * Set, change or (with null) remove the per-customer purchase limit of an item.
     * @param array{quantity: int|float, period: string}|null $limit
     * @return array<string, mixed>
     */
    public function setPurchaseLimit(string $branchId, string $id, ?array $limit): array
    {
        return $this->db->transaction(function () use ($branchId, $id, $limit) {
            $product = $this->mustFind($branchId, $id);
            if ($limit !== null) {
                $check = Inventory::validateProduct(['name' => $product['name'], 'unit' => $product['unit'], 'costPrice' => $product['costPrice'], 'salePrice' => $product['salePrice'], 'purchaseLimit' => $limit]);
                if (in_array('LIMIT_INVALID', $check['errors'], true)) {
                    throw new DomainError('VALIDATION_FAILED', ['LIMIT_INVALID']);
                }
                $product['purchaseLimit'] = ['quantity' => $limit['quantity'], 'period' => $limit['period']];
            } else {
                unset($product['purchaseLimit']);
            }
            $this->repo->updateProduct($product);
            return $this->view($product);
        });
    }

    public const MAX_IMAGE_BYTES = 300 * 1024;

    /** The first bytes say what a file really is; the stated type must agree, so a page or script cannot pass as a picture. */
    public static function isPicture(string $mime, string $data): bool
    {
        $n = strlen($data);
        if ($n < 12 || $n > self::MAX_IMAGE_BYTES) {
            return false;
        }
        return match ($mime) {
            'image/jpeg' => str_starts_with($data, "\xFF\xD8\xFF"),
            'image/png' => str_starts_with($data, "\x89PNG\r\n\x1A\n"),
            'image/webp' => str_starts_with($data, 'RIFF') && substr($data, 8, 4) === 'WEBP',
            default => false,
        };
    }

    /**
     * Keep a picture for an item. Only a real, small jpeg/png/webp is accepted (the phone shrinks photos before sending).
     * @return array<string, mixed>
     */
    public function setImage(string $branchId, string $id, mixed $mime, mixed $base64): array
    {
        $bytes = is_string($base64) && preg_match('/^[A-Za-z0-9+\/]*={0,2}$/D', $base64) === 1 ? base64_decode($base64, true) : false;
        if (!is_string($mime) || !is_string($bytes) || !self::isPicture($mime, $bytes)) {
            throw new DomainError('VALIDATION_FAILED', ['IMAGE_INVALID']);
        }
        return $this->db->transaction(function () use ($branchId, $id, $mime, $bytes) {
            $saved = $this->repo->saveImage($branchId, $id, $mime, $bytes);
            if ($saved === null) {
                throw new DomainError('NOT_FOUND');
            }
            return $this->view($saved);
        });
    }

    /** @return array{mime: string, data: string} */
    public function getImage(string $id): array
    {
        return $this->repo->findImage($id) ?? throw new DomainError('NOT_FOUND');
    }

    /**
     * Correct the name and/or barcode. An empty barcode takes it off. Prices have their own call (they are kept in a history).
     * @param array{name?: string, barcode?: string} $changes
     * @return array<string, mixed>
     */
    public function updateDetails(string $branchId, string $id, array $changes): array
    {
        $name = array_key_exists('name', $changes) ? trim((string) $changes['name']) : null;
        $barcode = array_key_exists('barcode', $changes) ? trim((string) $changes['barcode']) : null;
        $errors = [];
        if ($name === null && $barcode === null) {
            $errors[] = 'NO_CHANGE';
        }
        if ($name !== null && $name === '') {
            $errors[] = 'NAME_REQUIRED';
        }
        if ($barcode !== null && $barcode !== '' && !preg_match('/^[0-9]{6,14}$/D', $barcode)) {
            $errors[] = 'BARCODE_INVALID';
        }
        if ($errors !== []) {
            throw new DomainError('VALIDATION_FAILED', $errors);
        }
        try {
            return $this->db->transaction(function () use ($branchId, $id, $name, $barcode) {
                $product = $this->mustFind($branchId, $id);
                if ($barcode !== null && $barcode !== '') {
                    $other = $this->repo->findByBarcode($branchId, $barcode);
                    if ($other !== null && $other['id'] !== $id) {
                        throw new DomainError('BARCODE_TAKEN');
                    }
                }
                if ($name !== null) {
                    $product['name'] = $name;
                }
                if ($barcode !== null) {
                    if ($barcode === '') {
                        unset($product['barcode']);
                    } else {
                        $product['barcode'] = $barcode;
                    }
                }
                $this->repo->updateProduct($product);
                return $this->view($product);
            });
        } catch (UniqueViolation $e) {
            if ($e->constraint === 'products_branch_barcode_uq') {
                throw new DomainError('BARCODE_TAKEN');
            }
            throw $e;
        }
    }

    /**
     * Change the purchase and/or selling price at any time. Past bills keep the price they were made at.
     * @param array{costPrice?: int|float, salePrice?: int|float} $changes
     * @return array<string, mixed>
     */
    public function updatePrices(string $branchId, string $id, array $changes, string $changedBy): array
    {
        return $this->db->transaction(function () use ($branchId, $id, $changes, $changedBy) {
            $product = $this->mustFind($branchId, $id);
            $isPaisa = static fn (mixed $n): bool => Money::isWhole($n) && $n >= 0;

            $errors = [];
            if (array_key_exists('costPrice', $changes) && !$isPaisa($changes['costPrice'])) {
                $errors[] = 'COST_INVALID';
            }
            if (array_key_exists('salePrice', $changes) && !$isPaisa($changes['salePrice'])) {
                $errors[] = 'PRICE_INVALID';
            }
            if ($errors === []) {
                $costSame = !array_key_exists('costPrice', $changes) || (int) $changes['costPrice'] === $product['costPrice'];
                $saleSame = !array_key_exists('salePrice', $changes) || (int) $changes['salePrice'] === $product['salePrice'];
                if ($costSame && $saleSame) {
                    $errors[] = 'NO_CHANGE';
                }
            }
            if ($errors !== []) {
                throw new DomainError('VALIDATION_FAILED', $errors);
            }

            $updated = $product;
            $updated['costPrice'] = (int) ($changes['costPrice'] ?? $product['costPrice']);
            $updated['salePrice'] = (int) ($changes['salePrice'] ?? $product['salePrice']);
            $this->repo->updateProduct($updated);
            $this->repo->insertPriceChange([
                'id' => Uuid::v4(),
                'branchId' => $branchId,
                'productId' => $id,
                'oldCostPrice' => $product['costPrice'],
                'newCostPrice' => $updated['costPrice'],
                'oldSalePrice' => $product['salePrice'],
                'newSalePrice' => $updated['salePrice'],
                'changedBy' => $changedBy,
                'createdAt' => Iso::fromDate(($this->now)()),
            ]);
            return $this->view($updated, $updated['salePrice'] < $updated['costPrice'] ? ['SALE_BELOW_COST'] : []);
        });
    }

    /** @return list<array<string, mixed>> */
    public function priceHistory(string $branchId, string $id): array
    {
        $this->mustFind($branchId, $id);
        return $this->repo->listPriceChanges($branchId, $id);
    }

    /** @return list<array<string, mixed>> */
    public function stockHistory(string $branchId, string $id): array
    {
        $this->mustFind($branchId, $id);
        return $this->repo->listMovements($branchId, $id);
    }

    /** @return array<string, mixed> */
    private function mustFind(string $branchId, string $id): array
    {
        $p = $this->repo->findProduct($branchId, $id);
        if ($p === null) {
            throw new DomainError('NOT_FOUND');
        }
        return $p;
    }

    /** @param array<string, mixed> $product */
    private function assertQuantity(array $product, mixed $quantity): void
    {
        $ok = Money::isFiniteNumber($quantity) && $quantity > 0 && (Inventory::isLooseUnit($product['unit']) || Money::isWhole($quantity));
        if (!$ok) {
            throw new DomainError('QUANTITY_INVALID');
        }
    }

    /** @param array<string, mixed> $product */
    private function addMovement(array $product, int|float $quantity, string $kind): void
    {
        $this->repo->insertMovement([
            'id' => Uuid::v4(),
            'branchId' => $product['branchId'],
            'productId' => $product['id'],
            'quantity' => $quantity,
            'kind' => $kind,
            'createdAt' => Iso::fromDate(($this->now)()),
        ]);
    }

    /** @param array<string, mixed> $product @param list<string> $warnings @return array<string, mixed> */
    private function view(array $product, array $warnings = []): array
    {
        return $this->toView($product, Inventory::stockOnHand([$this->repo->onHand($product['branchId'], $product['id'])]), $warnings);
    }

    /** @param array<string, mixed> $product @param list<string> $warnings @return array<string, mixed> */
    private function toView(array $product, int|float $onHand, array $warnings = []): array
    {
        $profit = Inventory::unitProfit($product['costPrice'], $product['salePrice']);
        return $product + [
            'onHand' => $onHand,
            'status' => Inventory::stockStatus($onHand, $product['reorderLevel'] ?? null),
            'profitPerUnit' => $profit['profit'],
            'marginPercent' => $profit['marginPercent'],
            'warnings' => $warnings,
        ];
    }

    /**
     * Cost, profit and margin are for managers and owners; a cashier must not learn what the shop pays.
     * @param array<string, mixed> $view @return array<string, mixed>
     */
    public static function forRole(array $view, string $role): array
    {
        if (\App\Core\Permissions::can($role, 'reports.view')) {
            return $view;
        }
        unset($view['costPrice'], $view['profitPerUnit'], $view['marginPercent']);
        $view['warnings'] = [];
        return $view;
    }

    /**
     * What the customer app's catalog shows: no cost/profit/margin, no reorder level, and only the
     * OK/LOW/OUT status — never the exact count on the shelf.
     * @param array<string, mixed> $view @return array<string, mixed>
     */
    public static function forCustomer(array $view): array
    {
        $out = ['id' => $view['id'], 'branchId' => $view['branchId'], 'name' => $view['name'], 'unit' => $view['unit'], 'salePrice' => $view['salePrice'], 'status' => $view['status']];
        foreach (['barcode', 'purchaseLimit', 'imageVersion'] as $k) {
            if (array_key_exists($k, $view)) {
                $out[$k] = $view[$k];
            }
        }
        return $out;
    }
}
