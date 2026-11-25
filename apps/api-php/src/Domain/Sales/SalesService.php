<?php
declare(strict_types=1);

namespace App\Domain\Sales;

use App\Core\Discount;
use App\Core\Inventory;
use App\Core\Loyalty;
use App\Core\Money;
use App\Core\Permissions;
use App\Core\Sale;
use App\Core\ShopTime;
use App\Db\Database;
use App\Db\UniqueViolation;
use App\Domain\Customers\CustomerRepository;
use App\Domain\Customers\CustomerService;
use App\Domain\DomainError;
use App\Domain\Products\ProductRepository;
use App\Domain\Settings\SettingsService;
use App\Support\Iso;
use App\Support\Uuid;

final class SalesService
{
    /** A device clock may run a little fast; anything further ahead than this is rejected. */
    private const FUTURE_TOLERANCE_SECONDS = 300;

    public function __construct(
        private readonly Database $db,
        private readonly \Closure $now,
        private readonly ProductRepository $products,
        private readonly CustomerRepository $customers,
        private readonly SaleRepository $sales,
        private readonly SettingsService $settings,
    ) {
    }

    public static function create(Database $db, \Closure $now): self
    {
        return new self($db, $now, new ProductRepository($db), new CustomerRepository($db), new SaleRepository($db), new SettingsService($db));
    }

    /**
     * Saves a bill. Everything (bill, stock, udhaar, points, receipt number) is written in ONE database
     * transaction: either the whole bill exists or nothing does.
     *
     * @param array{id: string, branchId: string, role: string, maxDiscountPercent?: float} $staff
     * @param array<string, mixed> $input
     * @return array{sale: array<string, mixed>, created: bool}
     */
    public function createSale(array $staff, array $input): array
    {
        $branchId = $staff['branchId'];
        $clientId = $input['clientId'] ?? '';
        if ($clientId === '') {
            throw new DomainError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']);
        }

        // A retry from an offline device must not sell the same goods twice.
        $replay = $this->sales->findByClientId($branchId, $clientId);
        if ($replay !== null) {
            return ['sale' => $replay, 'created' => false];
        }

        $soldAt = $this->parseSoldAt($input['soldAt'] ?? null);
        $this->validateShape($input);

        try {
            return $this->db->transaction(fn () => $this->writeSale($staff, $input, $soldAt));
        } catch (UniqueViolation $e) {
            // Two devices sent the same bill at the same moment: the database let only one through.
            if ($e->constraint === 'sales_branch_client_uq') {
                $winner = $this->sales->findByClientId($branchId, $clientId);
                if ($winner !== null) {
                    return ['sale' => $winner, 'created' => false];
                }
            }
            throw $e;
        }
    }

    /** @return array<string, mixed> */
    public function getSale(string $branchId, string $id): array
    {
        $sale = $this->sales->findSale($branchId, $id);
        if ($sale === null) {
            throw new DomainError('NOT_FOUND');
        }
        return $sale;
    }

    /** @return list<array<string, mixed>> */
    /** The newest bills, optionally only those whose receipt number OR customer name has `search` in it. */
    public function listSales(string $branchId, ?int $limit = null, ?string $search = null): array
    {
        $customerIds = [];
        $needle = $search === null ? '' : mb_strtolower(trim($search));
        if ($needle !== '') {
            foreach ($this->customers->listCustomers($branchId) as $c) {
                if (str_contains(mb_strtolower($c['name']), $needle)) {
                    $customerIds[] = $c['id'];
                }
            }
        }
        return $this->sales->listSales($branchId, $limit, $search, $customerIds);
    }

    /** Cost and profit are for managers and owners; cashiers must not see what the shop pays. @param array<string, mixed> $sale @return array<string, mixed> */
    public static function view(array $sale, string $role): array
    {
        if (Permissions::can($role, 'reports.view')) {
            return $sale;
        }
        unset($sale['costTotal'], $sale['profit']);
        $sale['lines'] = array_map(static function (array $l) {
            unset($l['cost']);
            return $l;
        }, $sale['lines']);
        return $sale;
    }

    /**
     * @param array<string, mixed> $staff
     * @param array<string, mixed> $input
     * @return array{sale: array<string, mixed>, created: bool}
     */
    private function writeSale(array $staff, array $input, \DateTimeImmutable $soldAt): array
    {
        $branchId = $staff['branchId'];
        $creditAmount = (int) ($input['creditAmount'] ?? 0);
        $redeemPoints = (int) ($input['redeemPoints'] ?? 0);
        $customerId = $input['customerId'] ?? null;
        if (($creditAmount > 0 || $redeemPoints > 0) && $customerId === null) {
            throw new DomainError('CUSTOMER_REQUIRED');
        }

        // The customer row is locked until the bill is saved, so two bills for the same person at once
        // cannot both pass the udhaar limit or the per-day purchase limit.
        $customer = $customerId !== null ? $this->customers->findCustomerForUpdate($branchId, $customerId) : null;
        if ($customerId !== null && $customer === null) {
            throw new DomainError('CUSTOMER_NOT_FOUND');
        }

        $productList = [];
        $missing = [];
        foreach ($input['items'] as $item) {
            $p = $this->products->findProduct($branchId, $item['productId']);
            if ($p === null) {
                $missing[] = $item['productId'];
            }
            $productList[] = $p;
        }
        if ($missing !== []) {
            throw new DomainError('PRODUCT_NOT_FOUND', $missing);
        }
        foreach ($productList as $idx => $p) {
            if (!Inventory::isLooseUnit($p['unit']) && !Money::isWhole($input['items'][$idx]['quantity'])) {
                throw new DomainError('VALIDATION_FAILED', ['QUANTITY_INVALID']);
            }
        }

        $calcItems = [];
        foreach ($input['items'] as $idx => $item) {
            $calc = [
                'productId' => $item['productId'],
                'name' => $productList[$idx]['name'],
                'unitPrice' => $productList[$idx]['salePrice'],
                'costPrice' => $productList[$idx]['costPrice'],
                'quantity' => $item['quantity'],
            ];
            if (isset($item['discount'])) {
                $calc['discount'] = $item['discount'];
            }
            $calcItems[] = $calc;
        }

        if ($staff['role'] === 'CASHIER') {
            $this->assertCashierLimit($staff, $input, $calcItems);
        }
        // Managers and owners may sell above a limit; cashiers may not.
        if (!Permissions::can($staff['role'], 'products.manage')) {
            $this->assertPurchaseLimits($branchId, $customer['id'] ?? null, $input, $productList, $soldAt);
        }

        $config = $this->settings->getLoyalty($branchId);
        $calcInput = ['items' => $calcItems];
        if (isset($input['billDiscount'])) {
            $calcInput['billDiscount'] = $input['billDiscount'];
        }
        if ($customer !== null) {
            $loyalty = ['redeemPoints' => $redeemPoints, 'balance' => $this->customers->pointsBalance($branchId, $customer['id']), 'config' => $config];
            if ($config['mode'] === 'MONTHLY') {
                $month = ShopTime::monthBounds($soldAt);
                $from = Iso::fromDate($month['start']);
                $to = Iso::fromDate($month['endExclusive']);
                $loyalty['period'] = [
                    'spendBefore' => $this->sales->customerSpendBetween($branchId, $customer['id'], $from, $to),
                    'pointsEarnedInPeriod' => $this->customers->pointsEarnedBetween($branchId, $customer['id'], $from, $to),
                ];
            }
            $calcInput['loyalty'] = $loyalty;
        }

        $calc = Sale::calculate($calcInput);

        $paid = array_sum(array_column($input['payments'], 'amount'));
        if ($paid + $creditAmount !== $calc['netTotal']) {
            throw new DomainError('PAYMENT_MISMATCH');
        }

        if ($customer !== null && $creditAmount > 0 && isset($customer['creditLimit'])) {
            $owed = $this->customers->udhaarBalance($branchId, $customer['id']);
            if ($owed + $creditAmount > $customer['creditLimit']) {
                throw new DomainError('CREDIT_LIMIT_EXCEEDED');
            }
        }

        // Everything is valid: write.
        $soldAtIso = Iso::fromDate($soldAt);
        $sale = [
            'id' => Uuid::v4(),
            'branchId' => $branchId,
            'receiptNo' => str_pad((string) $this->sales->nextReceiptNo($branchId), 6, '0', STR_PAD_LEFT),
            'clientId' => $input['clientId'],
            'cashierId' => $staff['id'],
            'soldAt' => $soldAtIso,
            'createdAt' => Iso::fromDate(($this->now)()),
            'lines' => array_map(static fn (array $l) => array_intersect_key($l, array_flip(['productId', 'name', 'quantity', 'unitPrice', 'gross', 'discountAmount', 'net', 'cost'])), $calc['lines']),
            'subtotal' => $calc['subtotal'],
            'itemDiscountTotal' => $calc['itemDiscountTotal'],
            'billDiscount' => $calc['billDiscount'],
            'loyaltyRedeemed' => $calc['loyaltyRedeemed'],
            'loyaltyRedeemedAmount' => $calc['loyaltyRedeemedAmount'],
            'netTotal' => $calc['netTotal'],
            'costTotal' => $calc['costTotal'],
            'profit' => $calc['profit'],
            'loyaltyEarned' => $calc['loyaltyEarned'],
            'payments' => array_map(static fn (array $p) => ['method' => $p['method'], 'amount' => (int) $p['amount']], $input['payments']),
            'creditAmount' => $creditAmount,
            'warnings' => $calc['warnings'],
            'status' => 'COMPLETED',
        ];
        if ($customer !== null) {
            $sale['customerId'] = $customer['id'];
        }
        $this->sales->insertSale($sale);

        foreach ($sale['lines'] as $line) {
            $this->products->insertMovement([
                'id' => Uuid::v4(),
                'branchId' => $branchId,
                'productId' => $line['productId'],
                'quantity' => -$line['quantity'],
                'kind' => 'SALE',
                'createdAt' => $soldAtIso,
            ]);
        }

        if ($customer !== null) {
            if ($creditAmount > 0) {
                $this->customers->insertLedger(['id' => Uuid::v4(), 'branchId' => $branchId, 'customerId' => $customer['id'], 'type' => 'SALE', 'amount' => $creditAmount, 'saleId' => $sale['id'], 'createdAt' => $soldAtIso]);
            }
            if ($calc['loyaltyRedeemed'] > 0) {
                $this->customers->insertLoyalty(['id' => Uuid::v4(), 'branchId' => $branchId, 'customerId' => $customer['id'], 'type' => 'REDEEM', 'points' => -$calc['loyaltyRedeemed'], 'saleId' => $sale['id'], 'createdAt' => $soldAtIso]);
            }
            if ($calc['loyaltyEarned'] > 0) {
                $this->customers->insertLoyalty(['id' => Uuid::v4(), 'branchId' => $branchId, 'customerId' => $customer['id'], 'type' => 'EARN', 'points' => $calc['loyaltyEarned'], 'saleId' => $sale['id'], 'createdAt' => $soldAtIso]);
            }
        }

        return ['sale' => $sale, 'created' => true];
    }

    /**
     * @param array<string, mixed> $input
     * @param list<array<string, mixed>> $productList
     */
    private function assertPurchaseLimits(string $branchId, ?string $customerId, array $input, array $productList, \DateTimeImmutable $soldAt): void
    {
        $requested = [];
        foreach ($input['items'] as $item) {
            $requested[$item['productId']] = ($requested[$item['productId']] ?? 0) + $item['quantity'];
        }
        $byId = [];
        foreach ($productList as $p) {
            $byId[$p['id']] = $p;
        }

        $day = ShopTime::dayBounds($soldAt);
        $violations = [];
        foreach ($requested as $productId => $quantity) {
            $limit = $byId[$productId]['purchaseLimit'] ?? null;
            if ($limit === null) {
                continue;
            }
            $alreadyBought = 0;
            if ($limit['period'] === 'PER_DAY' && $customerId !== null) {
                $alreadyBought = $this->sales->customerQuantityBetween($branchId, $customerId, (string) $productId, Iso::fromDate($day['start']), Iso::fromDate($day['endExclusive']));
            }
            if (Money::jsRound($quantity * 1000) > Money::jsRound(Inventory::remainingAllowance($limit, $alreadyBought) * 1000)) {
                $violations[] = (string) $productId;
            }
        }
        if ($violations !== []) {
            throw new DomainError('PURCHASE_LIMIT_EXCEEDED', $violations);
        }
    }

    private function parseSoldAt(mixed $value): \DateTimeImmutable
    {
        $now = ($this->now)();
        if ($value === null) {
            return $now;
        }
        $d = self::parseIso((string) $value);
        if ($d === null || $d->getTimestamp() > $now->getTimestamp() + self::FUTURE_TOLERANCE_SECONDS) {
            throw new DomainError('VALIDATION_FAILED', ['SOLD_AT_INVALID']);
        }
        return $d;
    }

    /**
     * Only real ISO-8601 dates count. PHP's own parser also accepts words such as "yesterday" or "+1 day",
     * which JavaScript (and so the Node version and the apps) reject; impossible dates like 31 February too.
     */
    private static function parseIso(string $text): ?\DateTimeImmutable
    {
        if (preg_match('/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i', trim($text)) !== 1) {
            return null;
        }
        try {
            $d = new \DateTimeImmutable(trim($text), new \DateTimeZone('UTC'));
        } catch (\Exception) {
            return null;
        }
        $errors = \DateTimeImmutable::getLastErrors();
        return $errors !== false && ($errors['warning_count'] > 0 || $errors['error_count'] > 0) ? null : $d;
    }

    /** @param array<string, mixed> $input */
    private function validateShape(array $input): void
    {
        $errors = [];
        if ($input['items'] === []) {
            $errors['EMPTY_CART'] = true;
        }
        $discountOk = static function (?array $d): bool {
            if ($d === null) {
                return true;
            }
            try {
                Discount::apply(1_000_000, $d);
                return true;
            } catch (\InvalidArgumentException) {
                return false;
            }
        };
        foreach ($input['items'] as $item) {
            if (!Money::isFiniteNumber($item['quantity']) || $item['quantity'] <= 0) {
                $errors['QUANTITY_INVALID'] = true;
            }
            if (!$discountOk($item['discount'] ?? null)) {
                $errors['DISCOUNT_INVALID'] = true;
            }
        }
        if (!$discountOk($input['billDiscount'] ?? null)) {
            $errors['DISCOUNT_INVALID'] = true;
        }
        foreach ($input['payments'] as $p) {
            if (!in_array($p['method'], CustomerService::PAYMENT_METHODS, true) || !Money::isWhole($p['amount']) || $p['amount'] < 0) {
                $errors['PAYMENT_INVALID'] = true;
            }
        }
        if (isset($input['creditAmount']) && !(Money::isWhole($input['creditAmount']) && $input['creditAmount'] >= 0)) {
            $errors['PAYMENT_INVALID'] = true;
        }
        if (isset($input['redeemPoints']) && !(Money::isWhole($input['redeemPoints']) && $input['redeemPoints'] >= 0)) {
            $errors['REDEEM_INVALID'] = true;
        }
        if ($errors !== []) {
            throw new DomainError('VALIDATION_FAILED', array_keys($errors));
        }
    }

    /**
     * @param array<string, mixed> $staff
     * @param array<string, mixed> $input
     * @param list<array<string, mixed>> $items
     */
    private function assertCashierLimit(array $staff, array $input, array $items): void
    {
        $limit = $staff['maxDiscountPercent'] ?? 0;
        $nets = [];
        foreach ($items as $item) {
            $gross = Money::jsRound($item['unitPrice'] * $item['quantity']);
            if (Discount::exceedsCashierLimit($item['discount'] ?? null, $gross, $limit)) {
                throw new DomainError('DISCOUNT_LIMIT_EXCEEDED');
            }
            $nets[] = Discount::apply($gross, $item['discount'] ?? null)['net'];
        }
        if (Discount::exceedsCashierLimit($input['billDiscount'] ?? null, array_sum($nets), $limit)) {
            throw new DomainError('DISCOUNT_LIMIT_EXCEEDED');
        }
    }
}
