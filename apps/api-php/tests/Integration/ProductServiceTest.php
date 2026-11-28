<?php
declare(strict_types=1);

namespace Tests\Integration;

use App\Db\Database;
use App\Domain\DomainError;
use App\Domain\Products\ProductService;
use PHPUnit\Framework\TestCase;
use Tests\Support\TestDatabase;

/** Port of apps/api/test/products.service.test.ts (the stock in/out part): same behaviour on MySQL/PHP. */
final class ProductServiceTest extends TestCase
{
    private const BRANCH = 'branch-1';
    private static Database $db;
    private ProductService $products;
    /** @var array<string, mixed> */
    private array $tapal;

    public static function setUpBeforeClass(): void
    {
        self::$db = TestDatabase::create();
    }

    protected function setUp(): void
    {
        TestDatabase::reset(self::$db);
        self::$db->run('INSERT INTO branches (id, name) VALUES (?, ?)', [self::BRANCH, self::BRANCH]);
        $this->products = new ProductService(self::$db, fn () => new \DateTimeImmutable('2026-11-01T10:00:00Z'));
        $this->tapal = $this->products->createProduct(self::BRANCH, ['name' => 'Tapal Danedar 100gm', 'unit' => 'PACK', 'costPrice' => 13800, 'salePrice' => 15000, 'openingStock' => 48]);
    }

    public function testDecreasesOnHandWhenStockGoesOut(): void
    {
        $after = $this->products->removeStock(self::BRANCH, $this->tapal['id'], 40, 'SALE');
        $this->assertSame(8, $after['onHand']);
    }

    public function testAllowsTakingOutExactlyWhatIsOnHand(): void
    {
        $after = $this->products->removeStock(self::BRANCH, $this->tapal['id'], 48, 'SALE');
        $this->assertSame(0, $after['onHand']);
    }

    public function testRefusesToTakeOutMoreThanIsOnHand(): void
    {
        try {
            $this->products->removeStock(self::BRANCH, $this->tapal['id'], 49, 'SALE');
            $this->fail('expected INSUFFICIENT_STOCK');
        } catch (DomainError $e) {
            $this->assertSame('INSUFFICIENT_STOCK', $e->errorCode);
        }
        $this->assertSame(48, $this->products->getProduct(self::BRANCH, $this->tapal['id'])['onHand']);
    }
}
