<?php
declare(strict_types=1);

namespace App\Domain\Sales;

use App\Core\Inventory;
use App\Core\Loyalty;
use App\Core\Money;
use App\Core\SaleReturn;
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

/** Same behaviour as apps/api/src/sales/returns.ts. */
final class ReturnsService
{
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
     * Takes goods back from one bill. Stock, udhaar, points and the return record are written in ONE transaction.
     * The bill is locked, so two returns of the same bill take turns and can never return more than was sold.
     *
     * @param array{id: string, branchId: string, role: string} $staff
     * @param array<string, mixed> $input
     * @return array{ret: array<string, mixed>, created: bool}
     */
    public function createReturn(array $staff, string $saleId, array $input): array
    {
        $branchId = $staff['branchId'];
        $clientId = $input['clientId'] ?? '';
        if ($clientId === '') {
            throw new DomainError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']);
        }

        $replay = $this->sales->findReturnByClientId($branchId, $clientId);
        if ($replay !== null) {
            return ['ret' => $replay, 'created' => false];
        }

        $this->validateShape($input);

        try {
            return $this->db->transaction(fn () => $this->write($staff, $saleId, $input));
        } catch (UniqueViolation $e) {
            if ($e->constraint === 'sale_returns_branch_client_uq') {
                $winner = $this->sales->findReturnByClientId($branchId, $clientId);
                if ($winner !== null) {
                    return ['ret' => $winner, 'created' => false];
                }
            }
            throw $e;
        }
    }

    /** @return list<array<string, mixed>> */
    public function listReturns(string $branchId, string $saleId): array
    {
        if ($this->sales->findSale($branchId, $saleId) === null) {
            throw new DomainError('NOT_FOUND');
        }
        return $this->sales->listReturns($branchId, $saleId);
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
        $items = $input['items'] ?? [];
        if (!is_array($items) || $items === []) {
            $add('EMPTY_RETURN');
        }
        $seen = [];
        foreach (is_array($items) ? $items : [] as $item) {
            $q = $item['quantity'] ?? null;
            if (!Money::isFiniteNumber($q) || $q <= 0) {
                $add('QUANTITY_INVALID');
            }
            $lineNo = $item['lineNo'] ?? null;
            if (!Money::isWhole($lineNo) || $lineNo < 1) {
                $add('LINE_INVALID');
            } elseif (isset($seen[(int) $lineNo])) {
                $add('LINE_REPEATED');
            }
            if (Money::isWhole($lineNo)) {
                $seen[(int) $lineNo] = true;
            }
        }
        if (isset($input['refundMethod']) && !in_array($input['refundMethod'], CustomerService::PAYMENT_METHODS, true)) {
            $add('REFUND_METHOD_INVALID');
        }
        if (isset($input['reason']) && (!is_string($input['reason']) || mb_strlen($input['reason']) > 500)) {
            $add('REASON_INVALID');
        }
        if ($errors !== []) {
            throw new DomainError('VALIDATION_FAILED', $errors);
        }
    }

    /**
     * @param array<string, mixed> $sale
     * @return array<string, mixed>
     */
    private static function returnable(array $sale): array
    {
        return [
            'lines' => array_map(static fn (array $l) => ['quantity' => $l['quantity'], 'net' => $l['net'], 'cost' => $l['cost']], $sale['lines']),
            'netTotal' => $sale['netTotal'],
            'loyaltyRedeemed' => $sale['loyaltyRedeemed'],
            'loyaltyRedeemedAmount' => $sale['loyaltyRedeemedAmount'],
            'creditAmount' => $sale['creditAmount'],
            'loyaltyEarned' => $sale['loyaltyEarned'],
        ];
    }

    /**
     * Rebuilds "what already came back" from the stored returns of a bill.
     * @param array<string, mixed> $sale
     * @param list<array<string, mixed>> $returns
     * @return array<string, mixed>
     */
    private static function historyOf(array $sale, array $returns): array
    {
        $h = SaleReturn::emptyHistory(self::returnable($sale));
        foreach ($returns as $r) {
            foreach ($r['lines'] as $l) {
                $i = $l['lineNo'] - 1;
                $h['lines'][$i]['quantity'] = (Money::jsRound($h['lines'][$i]['quantity'] * 1000) + Money::jsRound($l['quantity'] * 1000)) / 1000;
                $h['lines'][$i]['base'] += $l['refundBase'];
                $h['lines'][$i]['cost'] += $l['cost'];
                $h['base'] += $l['refundBase'];
            }
            $h['refunded'] += $r['refundTotal'];
            $h['creditReversed'] += $r['creditReversed'];
            $h['pointsRestored'] += $r['pointsRestored'];
            $h['earnedPointsReversed'] += max(0, -$r['loyaltyAdjustment']);
        }
        return $h;
    }

    /**
     * @param array{id: string, branchId: string, role: string} $staff
     * @param array<string, mixed> $input
     * @return array{ret: array<string, mixed>, created: bool}
     */
    private function write(array $staff, string $saleId, array $input): array
    {
        $branchId = $staff['branchId'];
        $sale = $this->sales->findSaleForUpdate($branchId, $saleId);
        if ($sale === null) {
            throw new DomainError('NOT_FOUND');
        }
        $items = $input['items'];

        foreach ($items as $i) {
            if ($i['lineNo'] > count($sale['lines'])) {
                throw new DomainError('VALIDATION_FAILED', ['LINE_INVALID']);
            }
        }

        // Whole pieces only for items sold by the piece.
        foreach ($items as $i) {
            $line = $sale['lines'][(int) $i['lineNo'] - 1];
            $product = $this->products->findProduct($branchId, $line['productId']);
            if ($product === null || (!Inventory::isLooseUnit($product['unit']) && !Money::isWhole($i['quantity']))) {
                throw new DomainError('VALIDATION_FAILED', ['QUANTITY_INVALID']);
            }
        }

        $customer = isset($sale['customerId']) ? $this->customers->findCustomerForUpdate($branchId, $sale['customerId']) : null;

        $earlier = $this->sales->listReturns($branchId, $sale['id']);
        $history = self::historyOf($sale, $earlier);
        $left = SaleReturn::remaining(self::returnable($sale), $history);
        $tooMany = [];
        foreach ($items as $i) {
            if (Money::jsRound($i['quantity'] * 1000) > Money::jsRound($left[(int) $i['lineNo'] - 1] * 1000)) {
                $tooMany[] = (string) (int) $i['lineNo'];
            }
        }
        if ($tooMany !== []) {
            throw new DomainError('RETURN_EXCEEDS_SOLD', $tooMany);
        }

        $calc = SaleReturn::calculate(
            self::returnable($sale),
            $history,
            array_map(static fn (array $i) => ['lineNo' => $i['lineNo'], 'quantity' => $i['quantity']], $items),
        );

        $createdAt = Iso::fromDate(($this->now)());
        $restockOf = [];
        foreach ($items as $i) {
            $restockOf[(int) $i['lineNo']] = ($i['restock'] ?? true) !== false;
        }
        $config = $this->settings->getLoyalty($branchId);

        $ret = [
            'id' => Uuid::v4(),
            'branchId' => $branchId,
            'saleId' => $sale['id'],
            'returnNo' => $sale['receiptNo'] . '-R' . (count($earlier) + 1),
            'clientId' => $input['clientId'],
            'userId' => $staff['id'],
            'createdAt' => $createdAt,
            'lines' => array_map(static function (array $l) use ($sale, $restockOf) {
                $src = $sale['lines'][$l['lineNo'] - 1];
                return [
                    'lineNo' => $l['lineNo'],
                    'productId' => $src['productId'],
                    'name' => $src['name'],
                    'quantity' => $l['quantity'],
                    'refundBase' => $l['base'],
                    'cost' => $l['cost'],
                    'restocked' => $restockOf[$l['lineNo']] ?? true,
                ];
            }, $calc['lines']),
            'refundTotal' => $calc['refundTotal'],
            'creditReversed' => $calc['creditReversed'],
            'cashRefund' => $calc['cashRefund'],
            'refundMethod' => $input['refundMethod'] ?? 'CASH',
            'pointsRestored' => $calc['pointsRestored'],
            'loyaltyAdjustment' => 0,
            'costReturned' => $calc['costReturned'],
        ];
        if (isset($input['reason']) && $input['reason'] !== '') {
            $ret['reason'] = $input['reason'];
        }

        // Points: PER_BILL takes back a share of what the bill earned; MONTHLY re-checks the whole month.
        $adjustment = 0;
        if ($customer !== null) {
            if ($config['mode'] === 'PER_BILL') {
                $adjustment = -$calc['earnedPointsReversed'];
            } elseif ($config['enabled']) {
                $month = ShopTime::monthBounds(new \DateTimeImmutable($sale['soldAt']));
                $from = Iso::fromDate($month['start']);
                $to = Iso::fromDate($month['endExclusive']);
                $spend = $this->sales->customerSpendBetween($branchId, $customer['id'], $from, $to) - $ret['refundTotal'];
                $earned = $this->customers->pointsEarnedBetween($branchId, $customer['id'], $from, $to);
                $adjustment = Loyalty::reconcilePeriodPoints($spend, $earned, $config);
            }
        }
        $ret['loyaltyAdjustment'] = $adjustment;

        $this->sales->insertReturn($ret);

        foreach ($ret['lines'] as $line) {
            $this->products->insertMovement(['id' => Uuid::v4(), 'branchId' => $branchId, 'productId' => $line['productId'], 'quantity' => $line['quantity'], 'kind' => 'RETURN', 'createdAt' => $createdAt]);
            if (!$line['restocked']) {
                $this->products->insertMovement(['id' => Uuid::v4(), 'branchId' => $branchId, 'productId' => $line['productId'], 'quantity' => -$line['quantity'], 'kind' => 'DAMAGE', 'createdAt' => $createdAt]);
            }
        }

        if ($customer !== null) {
            if ($ret['creditReversed'] > 0) {
                $this->customers->insertLedger(['id' => Uuid::v4(), 'branchId' => $branchId, 'customerId' => $customer['id'], 'type' => 'RETURN', 'amount' => -$ret['creditReversed'], 'saleId' => $sale['id'], 'createdAt' => $createdAt]);
            }
            if ($ret['pointsRestored'] > 0) {
                $this->customers->insertLoyalty(['id' => Uuid::v4(), 'branchId' => $branchId, 'customerId' => $customer['id'], 'type' => 'RESTORE', 'points' => $ret['pointsRestored'], 'saleId' => $sale['id'], 'createdAt' => $createdAt]);
            }
            if ($adjustment !== 0) {
                $this->customers->insertLoyalty(['id' => Uuid::v4(), 'branchId' => $branchId, 'customerId' => $customer['id'], 'type' => 'REVERSAL', 'points' => $adjustment, 'saleId' => $sale['id'], 'createdAt' => $createdAt]);
            }
        }

        return ['ret' => $ret, 'created' => true];
    }
}
