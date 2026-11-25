<?php
declare(strict_types=1);

namespace App\Domain\Purchasing;

use App\Core\Inventory;
use App\Core\Money;
use App\Core\Purchase;
use App\Core\PurchaseReturn;
use App\Db\Database;
use App\Db\UniqueViolation;
use App\Domain\Customers\CustomerService;
use App\Domain\DomainError;
use App\Domain\Products\ProductRepository;
use App\Support\Iso;
use App\Support\Uuid;

/** Same behaviour as apps/api/src/purchasing/service.ts. */
final class PurchasingService
{
    /** @param \Closure(): \DateTimeImmutable $now */
    public function __construct(
        private readonly Database $db,
        private readonly \Closure $now,
        private readonly PurchasingRepository $repo,
        private readonly ProductRepository $products,
    ) {
    }

    /** @param \Closure(): \DateTimeImmutable $now */
    public static function create(Database $db, \Closure $now): self
    {
        return new self($db, $now, new PurchasingRepository($db), new ProductRepository($db));
    }

    // ------------------------------------------------------------ suppliers

    /**
     * @param array{name?: string, phone?: string, address?: string} $input
     * @return array<string, mixed>
     */
    public function createSupplier(string $branchId, array $input): array
    {
        $name = trim($input['name'] ?? '');
        $phone = isset($input['phone']) ? trim($input['phone']) : null;
        $address = isset($input['address']) ? trim($input['address']) : null;
        $errors = [];
        if ($name === '') {
            $errors[] = 'NAME_REQUIRED';
        } elseif (mb_strlen($name) > 120) {
            $errors[] = 'NAME_TOO_LONG';
        }
        if ($phone !== null && mb_strlen($phone) > 30) {
            $errors[] = 'PHONE_INVALID';
        }
        if ($address !== null && mb_strlen($address) > 300) {
            $errors[] = 'ADDRESS_INVALID';
        }
        if ($errors !== []) {
            throw new DomainError('VALIDATION_FAILED', $errors);
        }

        try {
            return $this->db->transaction(function () use ($branchId, $name, $phone, $address) {
                if ($this->repo->findSupplierByName($branchId, $name) !== null) {
                    throw new DomainError('NAME_TAKEN');
                }
                $record = ['id' => Uuid::v4(), 'branchId' => $branchId, 'name' => $name, 'createdAt' => Iso::fromDate(($this->now)())];
                if ($phone !== null && $phone !== '') {
                    $record['phone'] = $phone;
                }
                if ($address !== null && $address !== '') {
                    $record['address'] = $address;
                }
                $this->repo->insertSupplier($record);
                return $this->view($record);
            });
        } catch (UniqueViolation) {
            throw new DomainError('NAME_TAKEN');
        }
    }

    /** @return array<string, mixed> */
    public function getSupplier(string $branchId, string $id): array
    {
        return $this->view($this->mustFindSupplier($branchId, $id));
    }

    /** @param array{search?: string} $filter @return list<array<string, mixed>> */
    public function listSuppliers(string $branchId, array $filter): array
    {
        $search = isset($filter['search']) ? mb_strtolower(trim($filter['search'])) : '';
        $views = [];
        foreach ($this->repo->listSuppliers($branchId) as $s) {
            if ($search === '' || str_contains(mb_strtolower($s['name']), $search) || str_contains($s['phone'] ?? '', $search)) {
                $views[] = $this->view($s);
            }
        }
        usort($views, static fn (array $a, array $b) => strcmp(mb_strtolower($a['name']), mb_strtolower($b['name'])));
        return $views;
    }

    /** Statement, oldest first, each row with the running balance (what we owe) after it. @return list<array<string, mixed>> */
    public function ledger(string $branchId, string $id): array
    {
        $this->mustFindSupplier($branchId, $id);
        $running = 0;
        return array_map(static function (array $e) use (&$running) {
            $running += $e['amount'];
            return $e + ['balance' => $running];
        }, $this->repo->listSupplierLedger($branchId, $id));
    }

    /**
     * We pay the supplier some or all of what we owe.
     * @param array{amount?: mixed, method?: mixed, note?: mixed} $input
     * @return array<string, mixed>
     */
    public function paySupplier(string $branchId, string $id, array $input): array
    {
        $amount = $input['amount'] ?? null;
        $method = $input['method'] ?? null;
        $note = $input['note'] ?? null;
        if (!Money::isWhole($amount) || $amount <= 0 || !in_array($method, CustomerService::PAYMENT_METHODS, true) || ($note !== null && (!is_string($note) || mb_strlen($note) > 500))) {
            throw new DomainError('PAYMENT_INVALID');
        }
        $amount = (int) $amount;
        return $this->db->transaction(function () use ($branchId, $id, $amount, $method, $note) {
            // Lock the supplier so two payments (or a payment and a purchase) at once cannot both use the same balance.
            $supplier = $this->repo->findSupplierForUpdate($branchId, $id);
            if ($supplier === null) {
                throw new DomainError('NOT_FOUND');
            }
            if ($amount > $this->repo->payable($branchId, $id)) {
                throw new DomainError('PAYMENT_EXCEEDS_BALANCE');
            }
            $entry = ['id' => Uuid::v4(), 'branchId' => $branchId, 'supplierId' => $id, 'type' => 'PAYMENT', 'amount' => -$amount, 'method' => $method, 'createdAt' => Iso::fromDate(($this->now)())];
            if ($note !== null && $note !== '') {
                $entry['note'] = $note;
            }
            $this->repo->insertSupplierLedger($entry);
            return $this->view($supplier);
        });
    }

    // ------------------------------------------------------------ purchases

    /**
     * Buys stock from a supplier. Stock, new cost price, supplier statement and the purchase record are written in ONE
     * transaction. The supplier is locked, so purchases and payments of one supplier take turns.
     *
     * @param array{id: string, branchId: string, role: string} $staff
     * @param array<string, mixed> $input
     * @return array{purchase: array<string, mixed>, created: bool}
     */
    public function createPurchase(array $staff, array $input): array
    {
        $branchId = $staff['branchId'];
        $clientId = $input['clientId'] ?? '';
        if ($clientId === '') {
            throw new DomainError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']);
        }
        $replay = $this->repo->findPurchaseByClientId($branchId, $clientId);
        if ($replay !== null) {
            return ['purchase' => $replay, 'created' => false];
        }

        $this->validateShape($input);

        try {
            return $this->db->transaction(fn () => $this->write($staff, $input));
        } catch (UniqueViolation $e) {
            if ($e->constraint === 'purchases_branch_client_uq') {
                $winner = $this->repo->findPurchaseByClientId($branchId, $clientId);
                if ($winner !== null) {
                    return ['purchase' => $winner, 'created' => false];
                }
            }
            throw $e;
        }
    }

    /** @return array<string, mixed> */
    public function getPurchase(string $branchId, string $id): array
    {
        return $this->repo->findPurchase($branchId, $id) ?? throw new DomainError('NOT_FOUND');
    }

    /** @param array{supplierId?: string} $filter @return list<array<string, mixed>> */
    public function listPurchases(string $branchId, array $filter): array
    {
        return $this->repo->listPurchases($branchId, $filter['supplierId'] ?? null);
    }

    /** @param array<string, mixed> $input */
    private function validateShape(array $input): void
    {
        $errors = [];
        $add = static function (string $code) use (&$errors): void {
            if (!in_array($code, $errors, true)) {
                $errors[] = $code;
            }
        };
        $isPaisa = static fn (mixed $n): bool => Money::isWhole($n) && $n >= 0;

        $items = $input['items'] ?? [];
        $items = is_array($items) ? $items : [];
        if ($items === []) {
            $add('EMPTY_PURCHASE');
        }
        $seen = [];
        $linesOk = $items !== [];
        foreach ($items as $item) {
            $q = $item['quantity'] ?? null;
            if (!Money::isFiniteNumber($q) || $q <= 0) {
                $add('QUANTITY_INVALID');
                $linesOk = false;
            }
            if (!$isPaisa($item['unitCost'] ?? null)) {
                $add('COST_INVALID');
                $linesOk = false;
            }
            if (array_key_exists('newSalePrice', $item) && !$isPaisa($item['newSalePrice'])) {
                $add('PRICE_INVALID');
            }
            $pid = $item['productId'] ?? '';
            if (isset($seen[$pid])) {
                $add('PRODUCT_REPEATED');
            }
            $seen[$pid] = true;
        }
        $discountOk = !array_key_exists('discount', $input) || $isPaisa($input['discount']);
        $paidOk = !array_key_exists('paid', $input) || $isPaisa($input['paid']);
        if (!$discountOk) {
            $add('DISCOUNT_INVALID');
        }
        if (!$paidOk) {
            $add('PAID_INVALID');
        }
        if (array_key_exists('paymentMethod', $input) && !in_array($input['paymentMethod'], CustomerService::PAYMENT_METHODS, true)) {
            $add('PAYMENT_METHOD_INVALID');
        }
        if (array_key_exists('note', $input) && (!is_string($input['note']) || mb_strlen($input['note']) > 500)) {
            $add('NOTE_INVALID');
        }
        if (array_key_exists('supplierInvoiceNo', $input) && (!is_string($input['supplierInvoiceNo']) || mb_strlen($input['supplierInvoiceNo']) > 100)) {
            $add('INVOICE_NO_INVALID');
        }
        if ($linesOk && $discountOk && $paidOk) {
            $subtotal = 0;
            foreach ($items as $i) {
                $subtotal += Money::jsRound($i['unitCost'] * $i['quantity']);
            }
            $discount = (int) ($input['discount'] ?? 0);
            if ($discount > $subtotal) {
                $add('DISCOUNT_TOO_BIG');
            } elseif ((int) ($input['paid'] ?? 0) > $subtotal - $discount) {
                $add('PAID_TOO_BIG');
            }
        }
        if ($errors !== []) {
            throw new DomainError('VALIDATION_FAILED', $errors);
        }
    }

    /**
     * @param array{id: string, branchId: string, role: string} $staff
     * @param array<string, mixed> $input
     * @return array{purchase: array<string, mixed>, created: bool}
     */
    private function write(array $staff, array $input): array
    {
        $branchId = $staff['branchId'];
        $supplier = $this->repo->findSupplierForUpdate($branchId, $input['supplierId']);
        if ($supplier === null) {
            throw new DomainError('SUPPLIER_NOT_FOUND');
        }

        $products = [];
        foreach ($input['items'] as $item) {
            $product = $this->products->findProduct($branchId, $item['productId']);
            if ($product === null) {
                throw new DomainError('PRODUCT_NOT_FOUND');
            }
            if (!Inventory::isLooseUnit($product['unit']) && !Money::isWhole($item['quantity'])) {
                throw new DomainError('VALIDATION_FAILED', ['QUANTITY_INVALID']);
            }
            $products[] = $product;
        }

        $calc = Purchase::calculate(
            array_map(static fn (array $i) => ['quantity' => $i['quantity'], 'unitCost' => $i['unitCost']], $input['items']),
            $input['discount'] ?? 0,
            $input['paid'] ?? 0,
        );
        $createdAt = Iso::fromDate(($this->now)());
        $purchaseId = Uuid::v4();
        $purchase = [
            'id' => $purchaseId,
            'branchId' => $branchId,
            'purchaseNo' => sprintf('PUR-%06d', $this->repo->nextPurchaseNo($branchId)),
            'clientId' => $input['clientId'],
            'supplierId' => $supplier['id'],
            'userId' => $staff['id'],
            'createdAt' => $createdAt,
            'lines' => array_map(static fn (array $l, array $p) => [
                'productId' => $p['id'],
                'name' => $p['name'],
                'quantity' => $l['quantity'],
                'unitCost' => $l['unitCost'],
                'gross' => $l['gross'],
                'discountShare' => $l['discountShare'],
                'net' => $l['net'],
            ], $calc['lines'], $products),
            'subtotal' => $calc['subtotal'],
            'discount' => $calc['discount'],
            'total' => $calc['total'],
            'paid' => $calc['paid'],
            'credit' => $calc['credit'],
        ];
        if (!empty($input['supplierInvoiceNo'])) {
            $purchase['supplierInvoiceNo'] = $input['supplierInvoiceNo'];
        }
        if ($calc['paid'] > 0) {
            $purchase['paymentMethod'] = $input['paymentMethod'] ?? 'CASH';
        }
        if (!empty($input['note'])) {
            $purchase['note'] = $input['note'];
        }

        foreach ($calc['lines'] as $i => $line) {
            $product = $products[$i];
            $this->products->insertMovement(['id' => Uuid::v4(), 'branchId' => $branchId, 'productId' => $product['id'], 'quantity' => $line['quantity'], 'kind' => 'PURCHASE', 'createdAt' => $createdAt]);

            // The item now costs what this purchase really cost per unit (after the bill discount).
            $newCost = $line['effectiveUnitCost'];
            $newSale = array_key_exists('newSalePrice', $input['items'][$i]) ? (int) $input['items'][$i]['newSalePrice'] : $product['salePrice'];
            if ($newCost !== $product['costPrice'] || $newSale !== $product['salePrice']) {
                $this->products->updateProduct(['costPrice' => $newCost, 'salePrice' => $newSale] + $product);
                $this->products->insertPriceChange([
                    'id' => Uuid::v4(),
                    'branchId' => $branchId,
                    'productId' => $product['id'],
                    'oldCostPrice' => $product['costPrice'],
                    'newCostPrice' => $newCost,
                    'oldSalePrice' => $product['salePrice'],
                    'newSalePrice' => $newSale,
                    'changedBy' => $staff['id'],
                    'createdAt' => $createdAt,
                ]);
            }
        }

        $this->repo->insertPurchase($purchase);
        if ($calc['total'] > 0) {
            $this->repo->insertSupplierLedger(['id' => Uuid::v4(), 'branchId' => $branchId, 'supplierId' => $supplier['id'], 'type' => 'PURCHASE', 'amount' => $calc['total'], 'purchaseId' => $purchaseId, 'createdAt' => $createdAt]);
        }
        if ($calc['paid'] > 0) {
            $this->repo->insertSupplierLedger(['id' => Uuid::v4(), 'branchId' => $branchId, 'supplierId' => $supplier['id'], 'type' => 'PAYMENT', 'amount' => -$calc['paid'], 'purchaseId' => $purchaseId, 'method' => $purchase['paymentMethod'], 'createdAt' => $createdAt]);
        }
        return ['purchase' => $purchase, 'created' => true];
    }

    // ------------------------------------------------------------ returns to the supplier (maal wapsi)

    /**
     * Sends goods of one purchase back. Stock, the supplier statement and the return record are written in ONE
     * transaction. The purchase is locked, so two returns of it take turns and can never return more than was bought.
     *
     * @param array{id: string, branchId: string, role: string} $staff
     * @param array<string, mixed> $input
     * @return array{ret: array<string, mixed>, created: bool}
     */
    public function createPurchaseReturn(array $staff, string $purchaseId, array $input): array
    {
        $branchId = $staff['branchId'];
        $clientId = $input['clientId'] ?? '';
        if ($clientId === '') {
            throw new DomainError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']);
        }
        $replay = $this->repo->findPurchaseReturnByClientId($branchId, $clientId);
        if ($replay !== null) {
            return ['ret' => $replay, 'created' => false];
        }

        $this->validateReturnShape($input);

        try {
            return $this->db->transaction(fn () => $this->writeReturn($staff, $purchaseId, $input));
        } catch (UniqueViolation $e) {
            if ($e->constraint === 'purchase_returns_branch_client_uq') {
                $winner = $this->repo->findPurchaseReturnByClientId($branchId, $clientId);
                if ($winner !== null) {
                    return ['ret' => $winner, 'created' => false];
                }
            }
            throw $e;
        }
    }

    /** @return list<array<string, mixed>> */
    public function listPurchaseReturns(string $branchId, string $purchaseId): array
    {
        if ($this->repo->findPurchase($branchId, $purchaseId) === null) {
            throw new DomainError('NOT_FOUND');
        }
        return $this->repo->listPurchaseReturns($branchId, $purchaseId);
    }

    /** @param array<string, mixed> $input */
    private function validateReturnShape(array $input): void
    {
        $errors = [];
        $add = static function (string $code) use (&$errors): void {
            if (!in_array($code, $errors, true)) {
                $errors[] = $code;
            }
        };
        $items = $input['items'] ?? [];
        $items = is_array($items) ? $items : [];
        if ($items === []) {
            $add('EMPTY_RETURN');
        }
        $seen = [];
        foreach ($items as $item) {
            $q = $item['quantity'] ?? null;
            if (!Money::isFiniteNumber($q) || $q <= 0) {
                $add('QUANTITY_INVALID');
            }
            $lineNo = $item['lineNo'] ?? null;
            if (!Money::isWhole($lineNo) || $lineNo < 1) {
                $add('LINE_INVALID');
            } else {
                if (isset($seen[(int) $lineNo])) {
                    $add('LINE_REPEATED');
                }
                $seen[(int) $lineNo] = true;
            }
        }
        if (array_key_exists('refundReceived', $input) && !(Money::isWhole($input['refundReceived']) && $input['refundReceived'] >= 0)) {
            $add('REFUND_INVALID');
        }
        if (array_key_exists('refundMethod', $input) && !in_array($input['refundMethod'], CustomerService::PAYMENT_METHODS, true)) {
            $add('REFUND_METHOD_INVALID');
        }
        if (array_key_exists('reason', $input) && (!is_string($input['reason']) || mb_strlen($input['reason']) > 500)) {
            $add('REASON_INVALID');
        }
        if ($errors !== []) {
            throw new DomainError('VALIDATION_FAILED', $errors);
        }
    }

    /**
     * @param array{id: string, branchId: string, role: string} $staff
     * @param array<string, mixed> $input
     * @return array{ret: array<string, mixed>, created: bool}
     */
    private function writeReturn(array $staff, string $purchaseId, array $input): array
    {
        $branchId = $staff['branchId'];
        $purchase = $this->repo->findPurchaseForUpdate($branchId, $purchaseId);
        if ($purchase === null) {
            throw new DomainError('NOT_FOUND');
        }
        foreach ($input['items'] as $item) {
            if ($item['lineNo'] > count($purchase['lines'])) {
                throw new DomainError('VALIDATION_FAILED', ['LINE_INVALID']);
            }
        }
        // Same supplier row lock as purchases and payments, so the balance cannot change under us.
        $this->repo->findSupplierForUpdate($branchId, $purchase['supplierId']);

        // Whole pieces only for items sold by the piece.
        $products = [];
        foreach ($input['items'] as $item) {
            $product = $this->products->findProduct($branchId, $purchase['lines'][$item['lineNo'] - 1]['productId']);
            if ($product === null) {
                throw new DomainError('PRODUCT_NOT_FOUND');
            }
            if (!Inventory::isLooseUnit($product['unit']) && !Money::isWhole($item['quantity'])) {
                throw new DomainError('VALIDATION_FAILED', ['QUANTITY_INVALID']);
            }
            $products[] = $product;
        }

        $earlier = $this->repo->listPurchaseReturns($branchId, $purchase['id']);
        $returnable = ['lines' => array_map(static fn (array $l) => ['quantity' => $l['quantity'], 'net' => $l['net']], $purchase['lines'])];
        $history = PurchaseReturn::emptyHistory($returnable);
        foreach ($earlier as $ret) {
            foreach ($ret['lines'] as $l) {
                $h = &$history['lines'][$l['lineNo'] - 1];
                $h['quantity'] = (Money::jsRound($h['quantity'] * 1000) + Money::jsRound($l['quantity'] * 1000)) / 1000;
                $h['credit'] += $l['credit'];
                unset($h);
            }
        }
        $left = PurchaseReturn::remaining($returnable, $history);
        $tooMany = [];
        foreach ($input['items'] as $item) {
            if (Money::jsRound($item['quantity'] * 1000) > Money::jsRound($left[$item['lineNo'] - 1] * 1000)) {
                $tooMany[] = (string) $item['lineNo'];
            }
        }
        if ($tooMany !== []) {
            throw new DomainError('RETURN_EXCEEDS_BOUGHT', $tooMany);
        }

        // The goods must really be on the shelf to go back.
        $short = [];
        foreach ($input['items'] as $idx => $item) {
            $onHand = Inventory::stockOnHand($this->products->listMovements($branchId, $products[$idx]['id']));
            if (Money::jsRound($item['quantity'] * 1000) > Money::jsRound($onHand * 1000)) {
                $short[] = $products[$idx]['name'];
            }
        }
        if ($short !== []) {
            throw new DomainError('INSUFFICIENT_STOCK', $short);
        }

        $calc = PurchaseReturn::calculate($returnable, $history, array_map(static fn (array $i) => ['lineNo' => $i['lineNo'], 'quantity' => $i['quantity']], $input['items']));
        $refundReceived = (int) ($input['refundReceived'] ?? 0);
        if ($refundReceived > $calc['creditTotal']) {
            throw new DomainError('VALIDATION_FAILED', ['REFUND_TOO_BIG']);
        }

        $createdAt = Iso::fromDate(($this->now)());
        $ret = [
            'id' => Uuid::v4(),
            'branchId' => $branchId,
            'purchaseId' => $purchase['id'],
            'returnNo' => $purchase['purchaseNo'] . '-R' . (count($earlier) + 1),
            'clientId' => $input['clientId'],
            'userId' => $staff['id'],
            'createdAt' => $createdAt,
            'lines' => array_map(static fn (array $l) => [
                'lineNo' => $l['lineNo'],
                'productId' => $purchase['lines'][$l['lineNo'] - 1]['productId'],
                'name' => $purchase['lines'][$l['lineNo'] - 1]['name'],
                'quantity' => $l['quantity'],
                'credit' => $l['credit'],
            ], $calc['lines']),
            'creditTotal' => $calc['creditTotal'],
            'refundReceived' => $refundReceived,
        ];
        if (isset($input['reason']) && $input['reason'] !== '') {
            $ret['reason'] = $input['reason'];
        }
        if ($refundReceived > 0) {
            $ret['refundMethod'] = $input['refundMethod'] ?? 'CASH';
        }

        $this->repo->insertPurchaseReturn($ret);
        foreach ($ret['lines'] as $line) {
            $this->products->insertMovement(['id' => Uuid::v4(), 'branchId' => $branchId, 'productId' => $line['productId'], 'quantity' => -$line['quantity'], 'kind' => 'RETURN_TO_SUPPLIER', 'createdAt' => $createdAt]);
        }
        if ($ret['creditTotal'] > 0) {
            $this->repo->insertSupplierLedger(['id' => Uuid::v4(), 'branchId' => $branchId, 'supplierId' => $purchase['supplierId'], 'type' => 'RETURN', 'amount' => -$ret['creditTotal'], 'purchaseId' => $purchase['id'], 'createdAt' => $createdAt]);
        }
        if ($refundReceived > 0) {
            $this->repo->insertSupplierLedger(['id' => Uuid::v4(), 'branchId' => $branchId, 'supplierId' => $purchase['supplierId'], 'type' => 'REFUND', 'amount' => $refundReceived, 'purchaseId' => $purchase['id'], 'method' => $ret['refundMethod'], 'createdAt' => $createdAt]);
        }
        return ['ret' => $ret, 'created' => true];
    }

    /** @param array<string, mixed> $s @return array<string, mixed> */
    private function mustFindSupplier(string $branchId, string $id): array
    {
        return $this->repo->findSupplier($branchId, $id) ?? throw new DomainError('NOT_FOUND');
    }

    /** @param array<string, mixed> $s @return array<string, mixed> */
    private function view(array $s): array
    {
        return $s + ['payable' => $this->repo->payable($s['branchId'], $s['id'])];
    }
}
