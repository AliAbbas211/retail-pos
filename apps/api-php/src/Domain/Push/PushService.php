<?php
declare(strict_types=1);

namespace App\Domain\Push;

use App\Support\Iso;
use App\Support\Uuid;

/** Same behaviour as apps/api/src/push/service.ts. */
final class PushService
{
    /** Only these customer-visible transitions are worth a push; PENDING is the order being placed
     * (the customer just did that themselves) and CANCELLED is usually the customer's own action too. */
    private const STATUS_MESSAGE = [
        'ACCEPTED' => ['title' => 'Order qubool ho gaya', 'body' => 'Aap ka order %s qubool kar liya gaya hai.'],
        'READY' => ['title' => 'Order taiyaar hai', 'body' => 'Aap ka order %s taiyaar hai!'],
        'COMPLETED' => ['title' => 'Order mukammal', 'body' => 'Aap ka order %s mukammal ho gaya. Shukriya!'],
        'REJECTED' => ['title' => 'Order reject ho gaya', 'body' => 'Maazrat, aap ka order %s reject kar diya gaya hai.'],
    ];

    /** @param \Closure(): \DateTimeImmutable $now */
    public function __construct(
        private readonly PushTokenRepository $repo,
        private readonly PushSender $sender,
        private readonly \Closure $now,
    ) {
    }

    /** Called by the customer app once it has an Expo push token (after login / on app start). */
    public function registerToken(string $branchId, string $customerId, string $token, string $platform): void
    {
        $trimmed = trim($token);
        if ($trimmed === '') {
            return;
        }
        $existing = $this->repo->listByCustomer($branchId, $customerId);
        $prior = null;
        foreach ($existing as $t) {
            if ($t['token'] === $trimmed) {
                $prior = $t;
                break;
            }
        }
        $nowIso = Iso::fromDate(($this->now)());
        $this->repo->upsert([
            'id' => $prior['id'] ?? Uuid::v4(),
            'branchId' => $branchId,
            'customerId' => $customerId,
            'token' => $trimmed,
            'platform' => $platform,
            'createdAt' => $prior['createdAt'] ?? $nowIso,
            'updatedAt' => $nowIso,
        ]);
    }

    /** Fire-and-forget: call this AFTER the order's own transaction has committed, never from inside
     * it -- a push is a side effect, not part of the order's own consistency guarantee. Never throws.
     * @param array<string, mixed> $order */
    public function notifyOrderStatus(string $branchId, array $order): void
    {
        $msg = self::STATUS_MESSAGE[$order['status']] ?? null;
        if ($msg === null) {
            return;
        }
        try {
            $tokens = $this->repo->listByCustomer($branchId, $order['customerId']);
            if ($tokens === []) {
                return;
            }
            $this->sender->send(
                array_map(static fn (array $t) => $t['token'], $tokens),
                ['title' => $msg['title'], 'body' => sprintf($msg['body'], $order['orderNo']), 'data' => ['orderId' => $order['id']]],
            );
        } catch (\Throwable) {
            // Never let a push-delivery problem surface to the staff action that triggered it.
        }
    }
}
