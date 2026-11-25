<?php
declare(strict_types=1);

namespace App\Domain\Orders;

use App\Core\Money;
use App\Core\Order;
use App\Core\ShopTime;
use App\Db\Database;
use App\Db\UniqueViolation;
use App\Domain\Customers\CustomerRepository;
use App\Domain\DomainError;
use App\Domain\Products\ProductRepository;
use App\Support\Iso;
use App\Support\Uuid;

/**
 * Online orders placed by customers through the customer app. Same behaviour as
 * apps/api/src/orders/service.ts: prices come from the server, never the app; idempotent by
 * `clientId`; purchase limits re-checked the same way the in-store cashier flow checks them.
 */
final class OrderService
{
    /** @param \Closure(): \DateTimeImmutable $now */
    public function __construct(
        private readonly Database $db,
        private readonly \Closure $now,
        private readonly OrderRepository $repo,
        private readonly ProductRepository $products,
        private readonly CustomerRepository $customers,
    ) {
    }

    /** @param \Closure(): \DateTimeImmutable $now */
    public static function create(Database $db, \Closure $now): self
    {
        return new self($db, $now, new OrderRepository($db), new ProductRepository($db), new CustomerRepository($db));
    }

    /**
     * @param array<string, mixed> $input clientId, items (productId, quantity), optional note
     * @return array{order: array<string, mixed>, created: bool}
     */
    public function placeOrder(string $branchId, string $customerId, array $input): array
    {
        $clientId = $input['clientId'] ?? '';
        if ($clientId === '') {
            throw new DomainError('VALIDATION_FAILED', ['CLIENT_ID_REQUIRED']);
        }
        $replay = $this->repo->findOrderByClientId($branchId, $clientId);
        if ($replay !== null) {
            return ['order' => $replay, 'created' => false];
        }

        $this->validateShape($input);

        try {
            return $this->db->transaction(fn () => $this->write($branchId, $customerId, $input));
        } catch (UniqueViolation $e) {
            if ($e->constraint === 'orders_branch_client_uq') {
                $winner = $this->repo->findOrderByClientId($branchId, $clientId);
                if ($winner !== null) {
                    return ['order' => $winner, 'created' => false];
                }
            }
            throw $e;
        }
    }

    /** `customerId` scopes the lookup to that customer's own order when given (customer app); omit it for staff. @return array<string, mixed> */
    public function getOrder(string $branchId, string $id, ?string $customerId = null): array
    {
        $order = $this->repo->findOrder($branchId, $id);
        if ($order === null || ($customerId !== null && $order['customerId'] !== $customerId)) {
            throw new DomainError('NOT_FOUND');
        }
        return $order;
    }

    /** @return list<array<string, mixed>> */
    public function listMyOrders(string $branchId, string $customerId): array
    {
        return $this->repo->listOrdersByCustomer($branchId, $customerId);
    }

    /** Staff's order queue, optionally filtered to one status. @return list<array<string, mixed>> */
    public function listOrders(string $branchId, ?string $status = null): array
    {
        return $this->repo->listOrders($branchId, $status);
    }

    /** @return array<string, mixed> */
    public function setStatus(string $branchId, string $id, string $to): array
    {
        $order = $this->repo->findOrder($branchId, $id) ?? throw new DomainError('NOT_FOUND');
        if (!Order::canTransition($order['status'], $to)) {
            throw new DomainError('TRANSITION_INVALID', [$order['status'] . '->' . $to]);
        }
        $updated = $order;
        $updated['status'] = $to;
        $updated['updatedAt'] = Iso::fromDate(($this->now)());
        $this->repo->updateOrder($updated);
        return $updated;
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
        $items = is_array($items) ? $items : [];
        if ($items === []) {
            $add('EMPTY_ORDER');
        }
        $seen = [];
        foreach ($items as $item) {
            $pid = $item['productId'] ?? null;
            if (!$pid) {
                $add('PRODUCT_ID_REQUIRED');
            }
            $q = $item['quantity'] ?? null;
            if (!Money::isFiniteNumber($q) || $q <= 0) {
                $add('QUANTITY_INVALID');
            }
            if ($pid) {
                if (isset($seen[$pid])) {
                    $add('PRODUCT_REPEATED');
                }
                $seen[$pid] = true;
            }
        }
        if (array_key_exists('note', $input) && (!is_string($input['note']) || mb_strlen($input['note']) > 500)) {
            $add('NOTE_INVALID');
        }
        if ($errors !== []) {
            throw new DomainError('VALIDATION_FAILED', $errors);
        }
    }

    /**
     * @param array<string, mixed> $input
     * @return array{order: array<string, mixed>, created: bool}
     */
    private function write(string $branchId, string $customerId, array $input): array
    {
        $customer = $this->customers->findCustomerForUpdate($branchId, $customerId);
        if ($customer === null) {
            throw new DomainError('CUSTOMER_NOT_FOUND');
        }

        $products = [];
        foreach ($input['items'] as $item) {
            $product = $this->products->findProduct($branchId, $item['productId']);
            if ($product === null) {
                throw new DomainError('PRODUCT_NOT_FOUND', [$item['productId']]);
            }
            $products[$item['productId']] = $product;
        }

        $this->assertPurchaseLimits($branchId, $customerId, $input, $products);

        $calc = Order::calculate(array_map(
            static fn (array $item) => [
                'productId' => $item['productId'],
                'name' => $products[$item['productId']]['name'],
                'unitPrice' => $products[$item['productId']]['salePrice'],
                'quantity' => $item['quantity'],
            ],
            $input['items'],
        ));

        $createdAt = Iso::fromDate(($this->now)());
        $order = [
            'id' => Uuid::v4(),
            'branchId' => $branchId,
            'orderNo' => 'ORD-' . str_pad((string) $this->repo->nextOrderNo($branchId), 6, '0', STR_PAD_LEFT),
            'clientId' => $input['clientId'],
            'customerId' => $customerId,
            'status' => 'PENDING',
            'lines' => $calc['lines'],
            'itemCount' => $calc['itemCount'],
            'subtotal' => $calc['subtotal'],
            'createdAt' => $createdAt,
            'updatedAt' => $createdAt,
        ];
        if (!empty($input['note'])) {
            $order['note'] = $input['note'];
        }

        $this->repo->insertOrder($order);
        return ['order' => $order, 'created' => true];
    }

    /**
     * Same PER_DAY purchase-limit rule as in-store billing (SalesService), counted against this
     * customer's own orders of the shop day.
     * @param array<string, mixed> $input
     * @param array<string, array<string, mixed>> $products keyed by productId
     */
    private function assertPurchaseLimits(string $branchId, string $customerId, array $input, array $products): void
    {
        $requested = [];
        foreach ($input['items'] as $item) {
            $requested[$item['productId']] = ($requested[$item['productId']] ?? 0) + $item['quantity'];
        }

        $todaysOrders = null;
        $violations = [];

        foreach ($requested as $productId => $quantity) {
            $limit = $products[$productId]['purchaseLimit'] ?? null;
            if ($limit === null) {
                continue;
            }

            $alreadyBought = 0;
            if ($limit['period'] === 'PER_DAY') {
                if ($todaysOrders === null) {
                    $bounds = ShopTime::dayBounds(($this->now)());
                    $start = $bounds['start'];
                    $endExclusive = $bounds['endExclusive'];
                    $todaysOrders = array_filter(
                        $this->repo->listOrdersByCustomer($branchId, $customerId),
                        static function (array $o) use ($start, $endExclusive) {
                            if (in_array($o['status'], ['REJECTED', 'CANCELLED'], true)) {
                                return false;
                            }
                            $createdAt = new \DateTimeImmutable($o['createdAt']);
                            return $createdAt >= $start && $createdAt < $endExclusive;
                        },
                    );
                }
                foreach ($todaysOrders as $o) {
                    foreach ($o['lines'] as $l) {
                        if ($l['productId'] === $productId) {
                            $alreadyBought += $l['quantity'];
                        }
                    }
                }
            }

            $allowed = \App\Core\Inventory::remainingAllowance($limit, $alreadyBought);
            if (!is_infinite($allowed) && round($quantity * 1000) > round($allowed * 1000)) {
                $violations[] = $productId;
            } elseif (is_infinite($allowed)) {
                // unlimited: never a violation
                continue;
            }
        }

        if ($violations !== []) {
            throw new DomainError('PURCHASE_LIMIT_EXCEEDED', $violations);
        }
    }
}
