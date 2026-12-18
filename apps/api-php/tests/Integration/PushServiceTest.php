<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Database;
use App\Domain\Customers\CustomerService;
use App\Domain\Push\PushService;
use App\Domain\Push\PushTokenRepository;
use PHPUnit\Framework\TestCase;
use Tests\Support\FakePushSender;
use Tests\Support\TestDatabase;

/** Port of apps/api/test/push.service.test.ts: PushService's registration and notification rules on MySQL/PHP. */
final class PushServiceTest extends TestCase
{
    private const BRANCH = 'b1';
    private static Database $db;
    private \stdClass $clock;
    private PushService $push;
    private FakePushSender $sender;
    private string $customerId;

    public static function setUpBeforeClass(): void
    {
        self::$db = TestDatabase::create();
    }

    protected function setUp(): void
    {
        TestDatabase::reset(self::$db);
        self::$db->run("INSERT INTO branches (id, name) VALUES ('b1', 'Main')");
        $this->clock = new \stdClass();
        $this->clock->now = new \DateTimeImmutable('2026-12-18T09:00:00Z');
        $customers = new CustomerService(self::$db, fn () => $this->clock->now);
        $this->customerId = $customers->createCustomer(self::BRANCH, ['name' => 'Kamran', 'phone' => '0300-1'])['id'];
        $this->sender = new FakePushSender();
        $this->push = new PushService(new PushTokenRepository(self::$db), $this->sender, fn () => $this->clock->now);
    }

    /** @param array<string, mixed> $over @return array<string, mixed> */
    private function order(array $over = []): array
    {
        return array_merge([
            'id' => 'o1',
            'branchId' => self::BRANCH,
            'orderNo' => 'ORD-000001',
            'customerId' => $this->customerId,
            'status' => 'ACCEPTED',
        ], $over);
    }

    public function testIgnoresABlankOrWhitespaceOnlyToken(): void
    {
        $this->push->registerToken(self::BRANCH, $this->customerId, '', 'android');
        $this->push->registerToken(self::BRANCH, $this->customerId, '   ', 'android');
        $this->push->notifyOrderStatus(self::BRANCH, $this->order());
        $this->assertCount(0, $this->sender->sent);
    }

    public function testTrimsSurroundingWhitespaceBeforeStoringTheToken(): void
    {
        $this->push->registerToken(self::BRANCH, $this->customerId, '  tok-1  ', 'ios');
        $this->push->notifyOrderStatus(self::BRANCH, $this->order());
        $this->assertSame(['tok-1'], $this->sender->sent[0]['tokens']);
    }

    public function testNeverThrowsEvenIfTheSenderItselfFails(): void
    {
        $failing = new class implements \App\Domain\Push\PushSender {
            public function send(array $tokens, array $message): void
            {
                throw new \RuntimeException('network down');
            }
        };
        $push = new PushService(new PushTokenRepository(self::$db), $failing, fn () => $this->clock->now);
        $push->registerToken(self::BRANCH, $this->customerId, 'tok-1', 'android');
        $push->notifyOrderStatus(self::BRANCH, $this->order()); // must not throw
        $this->addToAssertionCount(1);
    }

    public function testSendsNoMessageForAStatusWithNothingCustomerFacingToSay(): void
    {
        $this->push->registerToken(self::BRANCH, $this->customerId, 'tok-1', 'android');
        $this->push->notifyOrderStatus(self::BRANCH, $this->order(['status' => 'PENDING']));
        $this->push->notifyOrderStatus(self::BRANCH, $this->order(['status' => 'CANCELLED']));
        $this->assertCount(0, $this->sender->sent);
    }

    public function testPushesEveryDeviceTheCustomerHasRegistered(): void
    {
        $this->push->registerToken(self::BRANCH, $this->customerId, 'token-a', 'android');
        $this->push->registerToken(self::BRANCH, $this->customerId, 'token-b', 'ios');
        $this->push->notifyOrderStatus(self::BRANCH, $this->order());
        $tokens = $this->sender->sent[0]['tokens'];
        sort($tokens);
        $this->assertSame(['token-a', 'token-b'], $tokens);
    }

    public function testReRegisteringTheSameTokenJustUpdatesWhichCustomerItBelongsTo(): void
    {
        $customers = new CustomerService(self::$db, fn () => $this->clock->now);
        $other = $customers->createCustomer(self::BRANCH, ['name' => 'Other', 'phone' => '0300-2'])['id'];

        $this->push->registerToken(self::BRANCH, $this->customerId, 'shared-device', 'android');
        $this->push->registerToken(self::BRANCH, $other, 'shared-device', 'android'); // same phone, re-logged-in as a different customer

        $this->push->notifyOrderStatus(self::BRANCH, $this->order()); // order belongs to $this->customerId
        $this->assertCount(0, $this->sender->sent); // the device now belongs to $other
    }

    public function testTheOrderNumberAppearsInThePushBody(): void
    {
        $this->push->registerToken(self::BRANCH, $this->customerId, 'tok-1', 'android');
        $this->push->notifyOrderStatus(self::BRANCH, $this->order(['orderNo' => 'ORD-000042']));
        $this->assertStringContainsString('ORD-000042', $this->sender->sent[0]['body']);
    }
}
