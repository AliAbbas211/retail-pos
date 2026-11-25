<?php
declare(strict_types=1);

namespace App\Domain\Sync;

use App\Core\Permissions;
use App\Core\Sync;
use App\Db\Database;
use App\Domain\Cashbook\CashbookService;
use App\Domain\Customers\CustomerService;
use App\Domain\DomainError;
use App\Domain\Products\ProductService;
use App\Domain\Sales\ReturnsService;
use App\Domain\Sales\SaleRepository;
use App\Domain\Sales\SalesService;
use App\Domain\Settings\SettingsService;
use App\Http\Schemas;
use App\Http\Validator;
use App\Support\Iso;

/**
 * Offline sync (port of apps/api/src/sync/service.ts).
 *
 * push statuses: CREATED (saved now), DUPLICATE (this clientId was saved before; nothing changed),
 * REJECTED (a business rule said no; sending it again will not help), RETRY (a temporary server problem; send it again later).
 */
final class SyncService
{
    private const PERMISSION_OF = [
        'SALE' => 'sales.create',
        'SALE_RETURN' => 'sales.refund',
        'CUSTOMER_PAYMENT' => 'sales.create',
        'CASH_ENTRY' => 'cashbook.manage',
    ];

    /** @param \Closure(): \DateTimeImmutable $now */
    public function __construct(
        private readonly Database $db,
        private readonly \Closure $now,
        private readonly ProductService $products,
        private readonly CustomerService $customers,
        private readonly SalesService $sales,
        private readonly ReturnsService $returns,
        private readonly CashbookService $cashbook,
        private readonly SettingsService $settings,
        private readonly SaleRepository $saleRepo,
        private readonly JournalRepository $journal,
    ) {
    }

    /**
     * Takes what a phone did while offline. Each operation is saved on its own, in the order sent, so one refused bill
     * never blocks the rest. Safe to send again: every operation carries the phone's clientId.
     * @param array<string, mixed> $staff
     * @return array{results: list<array<string, mixed>>, serverTime: string}
     */
    public function push(array $staff, mixed $ops): array
    {
        $problem = Sync::validateBatch($ops);
        if ($problem !== null) {
            throw new DomainError('VALIDATION_FAILED', [$problem]);
        }
        $results = [];
        foreach ($ops as $op) {
            $problem = Sync::validateOp($op);
            if ($problem !== null) {
                $o = is_array($op) ? $op : [];
                $results[] = [
                    'clientId' => is_string($o['clientId'] ?? null) ? $o['clientId'] : '',
                    'type' => is_string($o['type'] ?? null) ? $o['type'] : '',
                    'status' => 'REJECTED',
                    'error' => ['code' => 'VALIDATION_FAILED', 'details' => [$problem]],
                ];
                continue;
            }
            $results[] = $this->applyOne($staff, $op);
        }
        return ['results' => $results, 'serverTime' => Iso::fromDate(($this->now)())];
    }

    /** @param array<string, mixed> $staff @param array<string, mixed> $op @return array<string, mixed> */
    private function applyOne(array $staff, array $op): array
    {
        $base = ['clientId' => $op['clientId'], 'type' => $op['type']];
        $rejected = static fn (string $code, array $details = []): array => $base + ['status' => 'REJECTED', 'error' => ['code' => $code, 'details' => $details]];
        $status = static fn (bool $created): string => $created ? 'CREATED' : 'DUPLICATE';
        if (!Permissions::can($staff['role'], self::PERMISSION_OF[$op['type']])) {
            return $rejected('FORBIDDEN');
        }
        $payload = $op['payload'];

        try {
            switch ($op['type']) {
                case 'SALE':
                    $input = ['clientId' => $op['clientId']] + $payload;
                    $input['clientId'] = $op['clientId'];
                    if (($bad = Validator::check($input, Schemas::sale(), 'payload')) !== null) {
                        return $rejected('VALIDATION_FAILED', [$bad]);
                    }
                    ['sale' => $sale, 'created' => $created] = $this->sales->createSale($staff, $input);
                    return $base + [
                        'status' => $status($created),
                        'id' => $sale['id'],
                        'receiptNo' => $sale['receiptNo'],
                        'loyaltyRedeemed' => $sale['loyaltyRedeemed'],
                        'loyaltyRedeemedAmount' => $sale['loyaltyRedeemedAmount'],
                        'loyaltyEarned' => $sale['loyaltyEarned'],
                    ];

                case 'SALE_RETURN':
                    $saleClientId = $payload['saleClientId'] ?? null;
                    if (!is_string($saleClientId) || $saleClientId === '') {
                        return $rejected('VALIDATION_FAILED', ['SALE_CLIENT_ID_REQUIRED']);
                    }
                    unset($payload['saleClientId']);
                    $input = $payload;
                    $input['clientId'] = $op['clientId'];
                    if (($bad = Validator::check($input, Schemas::saleReturn(), 'payload')) !== null) {
                        return $rejected('VALIDATION_FAILED', [$bad]);
                    }
                    $sale = $this->saleRepo->findByClientId($staff['branchId'], $saleClientId);
                    // The bill this return belongs to never reached the server (or was refused): send the bill first.
                    if ($sale === null) {
                        return $rejected('SALE_NOT_SYNCED', [$saleClientId]);
                    }
                    ['ret' => $ret, 'created' => $created] = $this->returns->createReturn($staff, $sale['id'], $input);
                    return $base + ['status' => $status($created), 'id' => $ret['id'], 'saleId' => $sale['id']];

                case 'CUSTOMER_PAYMENT':
                    $input = $payload;
                    $input['clientId'] = $op['clientId'];
                    $bad = Validator::check($input, Schemas::customerPayment(), 'payload');
                    if ($bad === null && !(is_string($input['customerId'] ?? null) && $input['customerId'] !== '')) {
                        $bad = "payload must have required property 'customerId'";
                    }
                    if ($bad !== null) {
                        return $rejected('VALIDATION_FAILED', [$bad]);
                    }
                    ['customer' => $customer, 'created' => $created] = $this->customers->takePayment($staff['branchId'], $input['customerId'], $input['amount'], $input['method'], $op['clientId']);
                    return $base + ['status' => $status($created), 'id' => $customer['id'], 'udhaarBalance' => $customer['udhaarBalance']];

                case 'CASH_ENTRY':
                    $input = $payload;
                    $input['clientId'] = $op['clientId'];
                    if (($bad = Validator::check($input, Schemas::cashEntry(), 'payload')) !== null) {
                        return $rejected('VALIDATION_FAILED', [$bad]);
                    }
                    ['entry' => $entry, 'created' => $created] = $this->cashbook->addEntry($staff, $input);
                    return $base + ['status' => $status($created), 'id' => $entry['id']];
            }
        } catch (DomainError $e) {
            return $rejected($e->errorCode, $e->details);
        } catch (\Throwable $e) {
            error_log(sprintf('[pos-api] sync op %s failed: %s: %s', $op['type'], $e::class, $e->getMessage()));
            return $base + ['status' => 'RETRY', 'error' => ['code' => 'INTERNAL_ERROR', 'details' => []]];
        }
        return $rejected('OP_TYPE_INVALID');
    }

    /**
     * Everything (no `since`) or only what changed after the cursor.
     * @return array{cursor: string, full: bool, serverTime: string, products: list<array<string, mixed>>, customers: list<array<string, mixed>>, loyalty: array<string, mixed>}
     */
    public function pull(string $branchId, mixed $rawSince, ?string $role = null): array
    {
        $since = Sync::parseCursor($rawSince);
        if ($since === null) {
            throw new DomainError('CURSOR_INVALID', ['CURSOR_MALFORMED']);
        }
        // Read the newest seq first: a change that lands while we read the rest is simply sent again next time.
        $maxSeq = $this->journal->maxSeq($branchId);
        // A cursor from the future cannot be ours (database restored, wrong server): the phone must start over.
        if ($since > $maxSeq) {
            throw new DomainError('CURSOR_INVALID', ['CURSOR_AHEAD_OF_SERVER']);
        }
        $fresh = $this->journal->freshSeqs($branchId, $since, Sync::SETTLE_MS);
        $full = $since === 0;
        $changes = $full ? [] : $this->journal->changedSince($branchId, $since);
        $ids = static fn (string $entity): array => array_values(array_map(
            static fn (array $c) => $c['entityId'],
            array_filter($changes, static fn (array $c) => $c['entity'] === $entity),
        ));
        return [
            'cursor' => Sync::formatCursor(Sync::safeCursor($since, $maxSeq, $fresh)),
            'full' => $full,
            'serverTime' => Iso::fromDate(($this->now)()),
            'products' => array_map(
                static fn (array $v) => $role === null ? $v : ProductService::forRole($v, $role),
                $this->products->viewsOf($branchId, $full ? null : $ids('PRODUCT')),
            ),
            'customers' => $this->customers->viewsOf($branchId, $full ? null : $ids('CUSTOMER')),
            'loyalty' => $this->settings->getLoyalty($branchId),
        ];
    }
}
