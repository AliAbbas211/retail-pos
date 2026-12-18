<?php
declare(strict_types=1);

namespace App\Http;

use App\Core\Permissions;
use App\Db\Database;
use App\Domain\Auth\AuthService;
use App\Domain\Cashbook\CashbookService;
use App\Domain\CustomerAuth\CustomerAuthService;
use App\Domain\Customers\CustomerService;
use App\Domain\DomainError;
use App\Domain\Orders\OrderService;
use App\Domain\Products\ProductService;
use App\Domain\Push\ExpoPushSender;
use App\Domain\Push\PushSender;
use App\Domain\Push\PushService;
use App\Domain\Push\PushTokenRepository;
use App\Domain\Purchasing\PurchasingService;
use App\Domain\Reports\ReportsService;
use App\Domain\Sales\ReturnsService;
use App\Domain\Sales\SalesService;
use App\Domain\Sales\SaleRepository;
use App\Domain\Settings\SettingsService;
use App\Domain\Sync\JournalRepository;
use App\Domain\Sync\SyncService;

/**
 * The whole HTTP API. `handle()` turns a Request into a Response without touching PHP's globals,
 * so tests can call it directly and the real server (public/index.php) is a three-line wrapper.
 * Routes, bodies and status codes are the same as the Node version (apps/api/src/app.ts).
 */
final class App
{
    private const UNITS = ['PIECE', 'KG', 'GRAM', 'LITRE', 'METRE', 'DOZEN', 'PACK', 'CARTON'];
    private const STATUSES = ['OK', 'LOW', 'OUT'];
    private const REASONS = ['SALE', 'DAMAGE', 'ADJUSTMENT', 'RETURN_TO_SUPPLIER'];
    private const ROLES = ['OWNER', 'MANAGER', 'CASHIER'];
    private const ORDER_STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED', 'READY', 'COMPLETED', 'CANCELLED'];
    /** Same list minus COMPLETED: reaching COMPLETED through the generic status route would skip
     * payment collection, so that route only accepts these; POST /staff/orders/:id/complete is the
     * only way to COMPLETED. */
    private const ORDER_STATUSES_VIA_STATUS_ROUTE = ['PENDING', 'ACCEPTED', 'REJECTED', 'READY', 'CANCELLED'];

    private const STATUS_BY_CODE = [
        'VALIDATION_FAILED' => 400,
        'QUANTITY_INVALID' => 400,
        'BARCODE_TAKEN' => 409,
        'IDENTIFIER_TAKEN' => 409,
        'NOT_FOUND' => 404,
        'INVALID_CREDENTIALS' => 401,
        'ACCOUNT_LOCKED' => 423,
        'PRODUCT_NOT_FOUND' => 404,
        'CUSTOMER_NOT_FOUND' => 404,
        'CUSTOMER_REQUIRED' => 400,
        'PAYMENT_INVALID' => 400,
        'PHONE_TAKEN' => 409,
        'BRANCH_NOT_FOUND' => 404,
        'TOO_MANY_ATTEMPTS' => 429,
        'DISCOUNT_LIMIT_EXCEEDED' => 403,
        'PURCHASE_LIMIT_EXCEEDED' => 422,
        'PAYMENT_MISMATCH' => 422,
        'CREDIT_LIMIT_EXCEEDED' => 422,
        'PAYMENT_EXCEEDS_BALANCE' => 422,
        'RETURN_EXCEEDS_SOLD' => 422,
        'RETURN_EXCEEDS_BOUGHT' => 422,
        'DAY_ALREADY_CLOSED' => 409,
        'INSUFFICIENT_STOCK' => 422,
        'NAME_TAKEN' => 409,
        'SUPPLIER_NOT_FOUND' => 404,
        'CURSOR_INVALID' => 400,
        'TRANSITION_INVALID' => 409,
    ];

    private readonly Router $router;
    private readonly AuthService $auth;
    private readonly ProductService $products;
    private readonly CustomerService $customers;
    private readonly SettingsService $settings;
    private readonly SalesService $sales;
    private readonly ReturnsService $returns;
    private readonly PurchasingService $purchasing;
    private readonly CashbookService $cashbook;
    private readonly ReportsService $reports;
    private readonly SyncService $sync;
    private readonly OrderService $orders;
    private readonly CustomerAuthService $customerAuth;
    private readonly PushService $push;
    /** @var \Closure(): \DateTimeImmutable */
    private readonly \Closure $now;

    /**
     * @param \Closure(): \DateTimeImmutable|null $now clock, replaceable in tests
     * @param \Closure(\Throwable): void|null $onError where unexpected errors are reported (default: PHP's error log plus the error file)
     * @param string|null $errorLog file that gets one line per unexpected error (default: error.log in the program folder).
     *                              Shared hosting often has no readable PHP log, so this is how a 500 is diagnosed.
     */
    public function __construct(
        private readonly Database $db,
        private readonly string $jwtSecret,
        private readonly int $tokenHours = 12,
        ?\Closure $now = null,
        private readonly ?\Closure $onError = null,
        private readonly ?string $errorLog = null,
        /** Actually delivers push notifications; defaults to the real Expo sender so production
         * (public/index.php, which doesn't pass this) needs no wiring. Tests pass a fake. */
        ?PushSender $pushSender = null,
    ) {
        $this->now = $now ?? static fn () => new \DateTimeImmutable('now', new \DateTimeZone('UTC'));
        $this->auth = new AuthService($db, $this->now);
        $this->products = new ProductService($db, $this->now);
        $this->customers = new CustomerService($db, $this->now);
        $this->settings = new SettingsService($db);
        $this->sales = SalesService::create($db, $this->now);
        $this->returns = ReturnsService::create($db, $this->now);
        $this->purchasing = PurchasingService::create($db, $this->now);
        $this->cashbook = CashbookService::create($db, $this->now);
        $this->reports = ReportsService::create($db, $this->now);
        $this->sync = new SyncService($db, $this->now, $this->products, $this->customers, $this->sales, $this->returns, $this->cashbook, $this->settings, new SaleRepository($db), new JournalRepository($db));
        $this->push = new PushService(new PushTokenRepository($db), $pushSender ?? new ExpoPushSender(), $this->now);
        $this->orders = OrderService::create($db, $this->now, $this->sales, $this->push);
        $this->customerAuth = new CustomerAuthService($db, $this->now);
        $this->router = new Router();
        $this->routes();
    }

    public function handle(Request $req): Response
    {
        try {
            $match = $this->router->match($req->method, $req->path);
            if ($match === 'NOT_FOUND') {
                return new Response(404, ['error' => 'NOT_FOUND']);
            }
            if ($match === 'METHOD_NOT_ALLOWED') {
                return new Response(405, ['error' => 'METHOD_NOT_ALLOWED']);
            }
            [$route, $params] = $match;

            $staff = null;
            $customer = null;
            if ($route['auth'] === 'customer') {
                $customer = $this->authenticateCustomer($req);
                if ($customer === null) {
                    return new Response(401, ['error' => 'UNAUTHORIZED']);
                }
            } elseif ($route['auth'] !== null) {
                $staff = $this->authenticate($req);
                if ($staff === null) {
                    return new Response(401, ['error' => 'UNAUTHORIZED']);
                }
                if ($route['auth'] !== 'any' && !Permissions::can($staff['role'], $route['auth'])) {
                    return new Response(403, ['error' => 'FORBIDDEN']);
                }
            }

            $body = null;
            if ($route['body'] !== null) {
                $decoded = $req->rawBody === '' ? null : json_decode($req->rawBody, true);
                if ($req->rawBody !== '' && json_last_error() !== JSON_ERROR_NONE) {
                    return new Response(400, ['error' => 'BAD_REQUEST', 'message' => 'body is not valid JSON']);
                }
                if (($err = Validator::check($decoded, $route['body'])) !== null) {
                    return new Response(400, ['error' => 'BAD_REQUEST', 'message' => $err]);
                }
                $body = $decoded;
            }
            if ($route['query'] !== null && ($err = Validator::check($req->query, ['type' => 'object'] + $route['query'], 'querystring')) !== null) {
                return new Response(400, ['error' => 'BAD_REQUEST', 'message' => $err]);
            }

            $result = ($route['handler'])($req, $params, $staff, $body, $customer);
            return $result instanceof Response ? $result : new Response(200, $result);
        } catch (DomainError $e) {
            return new Response(self::STATUS_BY_CODE[$e->errorCode] ?? 400, ['error' => $e->errorCode, 'details' => $e->details]);
        } catch (\Throwable $e) {
            if ($this->onError !== null) {
                ($this->onError)($e);
            } else {
                error_log(sprintf('[pos-api] %s: %s in %s:%d', $e::class, $e->getMessage(), $e->getFile(), $e->getLine()));
                $this->writeErrorFile($req, $e);
            }
            return new Response(500, ['error' => 'INTERNAL_ERROR']);
        }
    }

    /** One line per unexpected error: time, request line (no headers, no body, no token), exception, place. Never throws. */
    private function writeErrorFile(Request $req, \Throwable $e): void
    {
        $file = $this->errorLog ?? dirname(__DIR__, 2) . '/error.log';
        $line = sprintf(
            "%s %s %s | %s: %s | %s:%d\n",
            gmdate('Y-m-d\TH:i:s\Z'),
            $req->method,
            $req->path,
            $e::class,
            preg_replace('/\s+/', ' ', $e->getMessage()),
            basename($e->getFile()),
            $e->getLine(),
        );
        @file_put_contents($file, $line, FILE_APPEND | LOCK_EX);
    }

    /** Checks the token, loads the user fresh (so deactivation is immediate). The branch always comes from the user. @return array<string, mixed>|null */
    private function authenticate(Request $req): ?array
    {
        $token = $req->bearerToken();
        if ($token === null) {
            return null;
        }
        $claims = Jwt::verify($token, $this->jwtSecret, ($this->now)()->getTimestamp());
        if ($claims === null || !isset($claims['sub']) || !is_string($claims['sub'])) {
            return null;
        }
        return $this->auth->findActive($claims['sub']);
    }

    /** Same idea as authenticate(), but for the customer app's own token — a customer never reaches a staff route or vice versa, since each looks the id up in a different table. @return array<string, mixed>|null */
    private function authenticateCustomer(Request $req): ?array
    {
        $token = $req->bearerToken();
        if ($token === null) {
            return null;
        }
        $claims = Jwt::verify($token, $this->jwtSecret, ($this->now)()->getTimestamp());
        if ($claims === null || !isset($claims['sub']) || !is_string($claims['sub'])) {
            return null;
        }
        return $this->customerAuth->findById($claims['sub']);
    }

    /**
     * @param string|null $auth null = open, 'any' = signed in, 'customer' = the customer app's own token, otherwise the permission the role needs
     * @param array<string, mixed>|null $body JSON-schema-like description of the body
     * @param array<string, mixed>|null $query description of the query string ('properties' => ...)
     */
    private function route(string $method, string $pattern, ?string $auth, callable $handler, ?array $body = null, ?array $query = null): void
    {
        $this->router->add($method, $pattern, ['auth' => $auth, 'handler' => $handler, 'body' => $body, 'query' => $query]);
    }

    private function routes(): void
    {
        $num = ['type' => 'number'];
        $str = ['type' => 'string'];
        $discount = ['type' => 'object', 'required' => ['type', 'value'], 'properties' => ['type' => ['type' => 'string', 'enum' => ['percent', 'fixed']], 'value' => $num]];
        $payment = ['type' => 'object', 'required' => ['method', 'amount'], 'properties' => ['method' => ['type' => 'string', 'enum' => CustomerService::PAYMENT_METHODS], 'amount' => $num]];
        $limit = ['type' => 'object', 'required' => ['quantity', 'period'], 'properties' => ['quantity' => $num, 'period' => $str]];
        $productBody = [
            'type' => 'object',
            'required' => ['name', 'unit', 'costPrice', 'salePrice'],
            'properties' => ['name' => $str, 'barcode' => $str, 'unit' => ['type' => 'string', 'enum' => self::UNITS], 'costPrice' => $num, 'salePrice' => $num, 'openingStock' => $num, 'reorderLevel' => $num, 'purchaseLimit' => $limit],
        ];
        $saleBody = Schemas::sale();

        $this->route('GET', '/health', null, function () {
            try {
                $this->db->value('SELECT 1');
                return ['status' => 'ok'];
            } catch (\Throwable $e) {
                error_log('[pos-api] health check failed: ' . $e->getMessage());
                return new Response(503, ['status' => 'down']);
            }
        });

        $this->route('POST', '/auth/login', null, function ($req, $p, $s, $b) {
            $user = $this->auth->login($b['identifier'], $b['password'], $req->ip);
            $token = Jwt::sign(['sub' => $user['id'], 'branchId' => $user['branchId'], 'role' => $user['role']], $this->jwtSecret, $this->tokenHours * 3600, ($this->now)()->getTimestamp());
            return ['token' => $token, 'user' => $user];
        }, ['type' => 'object', 'required' => ['identifier', 'password'], 'properties' => ['identifier' => $str, 'password' => $str]]);

        $this->route('GET', '/auth/me', 'any', fn ($r, $p, $s) => $s + ['permissions' => Permissions::forRole($s['role'])]);

        $this->route('POST', '/users', 'users.manage', fn ($r, $p, $s, $b) => new Response(201, $this->auth->createUser($s['branchId'], $b)), [
            'type' => 'object',
            'required' => ['name', 'identifier', 'password', 'role'],
            'properties' => ['name' => $str, 'identifier' => $str, 'password' => $str, 'role' => ['type' => 'string', 'enum' => self::ROLES], 'maxDiscountPercent' => $num],
        ]);
        $this->route('GET', '/users', 'users.manage', fn ($r, $p, $s) => $this->auth->listUsers($s['branchId']));
        $this->route('PATCH', '/users/:id/active', 'users.manage', function ($r, $p, $s, $b) {
            if ($p['id'] === $s['id'] && !$b['isActive']) {
                return new Response(400, ['error' => 'CANNOT_DEACTIVATE_SELF']);
            }
            return $this->auth->setActive($s['branchId'], $p['id'], $b['isActive']);
        }, ['type' => 'object', 'required' => ['isActive'], 'properties' => ['isActive' => ['type' => 'boolean']]]);

        $this->route('POST', '/products', 'products.manage', fn ($r, $p, $s, $b) => new Response(201, $this->products->createProduct($s['branchId'], $b)), $productBody);
        $this->route('GET', '/products', 'products.view', function ($r, $p, $s) {
            $filter = [];
            foreach (['search', 'status'] as $k) {
                if (isset($r->query[$k])) {
                    $filter[$k] = $r->query[$k];
                }
            }
            return array_map(static fn (array $v) => ProductService::forRole($v, $s['role']), $this->products->listProducts($s['branchId'], $filter));
        }, null, ['properties' => ['search' => $str, 'status' => ['type' => 'string', 'enum' => self::STATUSES]]]);
        $this->route('GET', '/products/:id', 'products.view', fn ($r, $p, $s) => ProductService::forRole($this->products->getProduct($s['branchId'], $p['id']), $s['role']));
        $this->route('PUT', '/products/:id/image', 'products.manage', fn ($r, $p, $s, $b) => $this->products->setImage($s['branchId'], $p['id'], $b['mime'], $b['data']), ['type' => 'object', 'required' => ['mime', 'data'], 'properties' => ['mime' => $str, 'data' => $str]]);
        // Open to everyone: pictures are not secret, and the customer app shows them too. The `?v=` in the address makes a new picture a new address.
        $this->route('GET', '/products/:id/image', null, function ($r, $p) {
            $image = $this->products->getImage($p['id']);
            return new Response(200, $image['data'], ['Cache-Control' => 'public, max-age=31536000, immutable', 'X-Content-Type-Options' => 'nosniff'], $image['mime']);
        });
        $this->route('PATCH', '/products/:id', 'products.manage', fn ($r, $p, $s, $b) => $this->products->updateDetails($s['branchId'], $p['id'], $b), ['type' => 'object', 'properties' => ['name' => $str, 'barcode' => $str]]);
        $this->route('PATCH', '/products/:id/prices', 'products.manage', fn ($r, $p, $s, $b) => $this->products->updatePrices($s['branchId'], $p['id'], $b, $s['id']), ['type' => 'object', 'properties' => ['costPrice' => $num, 'salePrice' => $num]]);
        $this->route('PUT', '/products/:id/purchase-limit', 'products.manage', fn ($r, $p, $s, $b) => $this->products->setPurchaseLimit($s['branchId'], $p['id'], $b), $limit);
        $this->route('DELETE', '/products/:id/purchase-limit', 'products.manage', fn ($r, $p, $s) => $this->products->setPurchaseLimit($s['branchId'], $p['id'], null));
        $this->route('GET', '/products/:id/price-history', 'products.manage', fn ($r, $p, $s) => $this->products->priceHistory($s['branchId'], $p['id']));
        $this->route('POST', '/products/:id/stock-in', 'stock.adjust', fn ($r, $p, $s, $b) => $this->products->receiveStock($s['branchId'], $p['id'], $b['quantity']), ['type' => 'object', 'required' => ['quantity'], 'properties' => ['quantity' => $num]]);
        $this->route('POST', '/products/:id/stock-out', 'stock.adjust', fn ($r, $p, $s, $b) => $this->products->removeStock($s['branchId'], $p['id'], $b['quantity'], $b['reason']), ['type' => 'object', 'required' => ['quantity', 'reason'], 'properties' => ['quantity' => $num, 'reason' => ['type' => 'string', 'enum' => self::REASONS]]]);
        $this->route('GET', '/products/:id/stock-history', 'products.view', fn ($r, $p, $s) => $this->products->stockHistory($s['branchId'], $p['id']));

        $this->route('POST', '/customers', 'sales.create', fn ($r, $p, $s, $b) => new Response(201, $this->customers->createCustomer($s['branchId'], $b)), ['type' => 'object', 'required' => ['name', 'phone'], 'properties' => ['name' => $str, 'phone' => $str, 'creditLimit' => $num]]);
        $this->route('GET', '/customers', 'sales.create', function ($r, $p, $s) {
            $filter = isset($r->query['search']) ? ['search' => (string) $r->query['search']] : [];
            return $this->customers->listCustomers($s['branchId'], $filter);
        });
        $this->route('GET', '/customers/:id', 'sales.create', fn ($r, $p, $s) => $this->customers->getCustomer($s['branchId'], $p['id']));
        $this->route('GET', '/customers/:id/ledger', 'sales.create', fn ($r, $p, $s) => $this->customers->ledger($s['branchId'], $p['id']));
        $this->route('POST', '/customers/:id/payments', 'sales.create', fn ($r, $p, $s, $b) => $this->customers->receivePayment($s['branchId'], $p['id'], $b['amount'], $b['method'], $b['clientId'] ?? null), Schemas::customerPayment());

        $this->route('POST', '/sales', 'sales.create', function ($r, $p, $s, $b) {
            ['sale' => $sale, 'created' => $created] = $this->sales->createSale($s, $b);
            return new Response($created ? 201 : 200, SalesService::view($sale, $s['role']));
        }, $saleBody);
        $this->route('GET', '/sales', 'sales.create', function ($r, $p, $s) {
            $raw = isset($r->query['limit']) ? (string) $r->query['limit'] : '50';
            if (preg_match('/^[0-9]+$/', $raw) !== 1 || (int) $raw < 1 || (int) $raw > 200) {
                throw new DomainError('VALIDATION_FAILED', ['LIMIT_INVALID']);
            }
            $search = isset($r->query['search']) ? (string) $r->query['search'] : null;
            return array_map(static fn ($x) => SalesService::view($x, $s['role']), $this->sales->listSales($s['branchId'], (int) $raw, $search));
        });
        $this->route('GET', '/sales/:id', 'sales.create', fn ($r, $p, $s) => SalesService::view($this->sales->getSale($s['branchId'], $p['id']), $s['role']));

        $this->route('POST', '/sales/:id/returns', 'sales.refund', function ($r, $p, $s, $b) {
            ['ret' => $ret, 'created' => $created] = $this->returns->createReturn($s, $p['id'], $b);
            return new Response($created ? 201 : 200, $ret);
        }, Schemas::saleReturn());
        $this->route('GET', '/sales/:id/returns', 'sales.refund', fn ($r, $p, $s) => $this->returns->listReturns($s['branchId'], $p['id']));

        $this->route('POST', '/suppliers', 'purchases.manage', fn ($r, $p, $s, $b) => new Response(201, $this->purchasing->createSupplier($s['branchId'], $b)), ['type' => 'object', 'required' => ['name'], 'properties' => ['name' => $str, 'phone' => $str, 'address' => $str]]);
        $this->route('GET', '/suppliers', 'purchases.manage', function ($r, $p, $s) {
            $q = $r->query['search'] ?? null;
            return $this->purchasing->listSuppliers($s['branchId'], is_string($q) ? ['search' => $q] : []);
        });
        $this->route('GET', '/suppliers/:id', 'purchases.manage', fn ($r, $p, $s) => $this->purchasing->getSupplier($s['branchId'], $p['id']));
        $this->route('GET', '/suppliers/:id/ledger', 'purchases.manage', fn ($r, $p, $s) => $this->purchasing->ledger($s['branchId'], $p['id']));
        $this->route('POST', '/suppliers/:id/payments', 'purchases.manage', fn ($r, $p, $s, $b) => $this->purchasing->paySupplier($s['branchId'], $p['id'], $b), ['type' => 'object', 'required' => ['amount', 'method'], 'properties' => ['amount' => $num, 'method' => $str, 'note' => $str]]);

        $purchaseBody = [
            'type' => 'object',
            'required' => ['clientId', 'supplierId', 'items'],
            'properties' => [
                'clientId' => $str,
                'supplierId' => $str,
                'supplierInvoiceNo' => $str,
                'items' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['productId', 'quantity', 'unitCost'], 'properties' => ['productId' => $str, 'quantity' => $num, 'unitCost' => $num, 'newSalePrice' => $num]]],
                'discount' => $num,
                'paid' => $num,
                'paymentMethod' => $str,
                'note' => $str,
            ],
        ];
        $this->route('POST', '/purchases', 'purchases.manage', function ($r, $p, $s, $b) {
            ['purchase' => $purchase, 'created' => $created] = $this->purchasing->createPurchase($s, $b);
            return new Response($created ? 201 : 200, $purchase);
        }, $purchaseBody);
        $this->route('GET', '/purchases', 'purchases.manage', function ($r, $p, $s) {
            $q = $r->query['supplierId'] ?? null;
            return $this->purchasing->listPurchases($s['branchId'], is_string($q) ? ['supplierId' => $q] : []);
        });
        $this->route('GET', '/purchases/:id', 'purchases.manage', fn ($r, $p, $s) => $this->purchasing->getPurchase($s['branchId'], $p['id']));
        $this->route('POST', '/purchases/:id/returns', 'purchases.manage', function ($r, $p, $s, $b) {
            ['ret' => $ret, 'created' => $created] = $this->purchasing->createPurchaseReturn($s, $p['id'], $b);
            return new Response($created ? 201 : 200, $ret);
        }, [
            'type' => 'object',
            'required' => ['clientId', 'items'],
            'properties' => [
                'clientId' => $str,
                'items' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['lineNo', 'quantity'], 'properties' => ['lineNo' => $num, 'quantity' => $num]]],
                'refundReceived' => $num,
                'refundMethod' => ['type' => 'string', 'enum' => CustomerService::PAYMENT_METHODS],
                'reason' => $str,
            ],
        ]);
        $this->route('GET', '/purchases/:id/returns', 'purchases.manage', fn ($r, $p, $s) => $this->purchasing->listPurchaseReturns($s['branchId'], $p['id']));

        $this->route('POST', '/cashbook/entries', 'cashbook.manage', function ($r, $p, $s, $b) {
            ['entry' => $entry, 'created' => $created] = $this->cashbook->addEntry($s, $b);
            return new Response($created ? 201 : 200, $entry);
        }, Schemas::cashEntry());
        $this->route('GET', '/cashbook/entries', 'cashbook.manage', function ($r, $p, $s) {
            $d = $r->query['date'] ?? null;
            return $this->cashbook->listEntries($s['branchId'], is_string($d) ? $d : null);
        });
        $this->route('GET', '/cashbook/summary', 'cashbook.manage', function ($r, $p, $s) {
            $d = $r->query['date'] ?? null;
            return $this->cashbook->daySummary($s['branchId'], is_string($d) ? $d : null);
        });
        $this->route('POST', '/cashbook/closings', 'cashbook.manage', function ($r, $p, $s, $b) {
            ['closing' => $closing, 'created' => $created] = $this->cashbook->closeDay($s, $b);
            return new Response($created ? 201 : 200, $closing);
        }, ['type' => 'object', 'required' => ['clientId', 'countedCash'], 'properties' => ['clientId' => $str, 'date' => $str, 'countedCash' => $num, 'note' => $str]]);
        $this->route('GET', '/cashbook/closings', 'cashbook.manage', fn ($r, $p, $s) => $this->cashbook->listClosings($s['branchId']));

        $rangeOf = static function ($r): array {
            $range = [];
            foreach (['from', 'to'] as $k) {
                if (isset($r->query[$k]) && is_string($r->query[$k])) {
                    $range[$k] = $r->query[$k];
                }
            }
            return $range;
        };
        $this->route('GET', '/reports/sales', 'reports.view', fn ($r, $p, $s) => $this->reports->salesReport($s['branchId'], $rangeOf($r)));
        $this->route('GET', '/reports/top-products', 'reports.view', function ($r, $p, $s) use ($rangeOf) {
            $input = $rangeOf($r);
            if (isset($r->query['by'])) {
                $input['by'] = $r->query['by'];
            }
            if (isset($r->query['limit'])) {
                // The query string is text: a number is turned into one, anything else stays text and is refused.
                $input['limit'] = is_numeric($r->query['limit']) ? $r->query['limit'] + 0 : $r->query['limit'];
            }
            return $this->reports->topProducts($s['branchId'], $input);
        });
        $this->route('GET', '/reports/stock-value', 'reports.view', fn ($r, $p, $s) => $this->reports->stockValue($s['branchId']));
        $this->route('GET', '/reports/udhaar', 'reports.view', fn ($r, $p, $s) => $this->reports->udhaar($s['branchId']));
        $this->route('GET', '/reports/payables', 'reports.view', fn ($r, $p, $s) => $this->reports->payables($s['branchId']));
        $this->route('GET', '/reports/activity-log', 'reports.view', fn ($r, $p, $s) => $this->reports->activityLog($s['branchId'], $rangeOf($r)));

        $this->route('POST', '/sync/push', 'sales.create', fn ($r, $p, $s, $b) => $this->sync->push($s, $b['ops']), ['type' => 'object', 'required' => ['ops'], 'properties' => ['ops' => ['type' => 'array']]]);
        $this->route('GET', '/sync/pull', 'sales.create', function ($r, $p, $s) {
            $since = $r->query['since'] ?? null;
            return $this->sync->pull($s['branchId'], is_string($since) ? $since : null, $s['role']);
        });

        $this->route('GET', '/settings/loyalty', 'any', fn ($r, $p, $s) => $this->settings->getLoyalty($s['branchId']));
        $this->route('PUT', '/settings/loyalty', 'settings.manage', fn ($r, $p, $s, $b) => $this->settings->setLoyalty($s['branchId'], $b), [
            'type' => 'object',
            'required' => ['enabled', 'mode', 'minBillAmount', 'unitAmount', 'pointsPerUnit', 'redeemValuePerPoint'],
            'properties' => ['enabled' => ['type' => 'boolean'], 'mode' => $str, 'minBillAmount' => $num, 'unitAmount' => $num, 'pointsPerUnit' => $num, 'redeemValuePerPoint' => $num],
        ]);

        // ---------------------------------------------------------------- customer app: self-service login
        // Open to everyone (no account yet): lets the registration screen show a shop picker
        // instead of asking a brand-new customer to type a branch ID they have no way of knowing.
        $this->route('GET', '/branches', null, fn () => $this->db->all('SELECT id, name FROM branches ORDER BY name'));

        $this->route('POST', '/customer-auth/register', null, function ($r, $p, $s, $b) {
            $account = $this->customerAuth->register($b['branchId'], $b);
            $token = Jwt::sign(['sub' => $account['id']], $this->jwtSecret, $this->tokenHours * 3600, ($this->now)()->getTimestamp());
            return new Response(201, ['token' => $token, 'account' => $account]);
        }, Schemas::customerRegister());

        $this->route('POST', '/customer-auth/login', null, function ($r, $p, $s, $b) {
            $account = $this->customerAuth->login($b['phone'], $b['password'], $r->ip);
            $token = Jwt::sign(['sub' => $account['id']], $this->jwtSecret, $this->tokenHours * 3600, ($this->now)()->getTimestamp());
            return ['token' => $token, 'account' => $account];
        }, Schemas::customerLogin());

        $this->route('GET', '/customer-auth/me', 'customer', fn ($r, $p, $s, $b, $c) => $c);

        // The customer app calls this once it has an Expo push token (after login / on app start),
        // so staff accepting/readying/completing/rejecting this customer's orders can reach their phone.
        $this->route('POST', '/customer/push-token', 'customer', function ($r, $p, $s, $b, $c) {
            $this->push->registerToken($c['branchId'], $c['customerId'], $b['token'], $b['platform']);
            return new Response(204, null);
        }, Schemas::pushToken());

        // ---------------------------------------------------------------- customer app: catalog (read-only, no cost/profit, no exact stock count)
        $this->route('GET', '/catalog', 'customer', function ($r, $p, $s, $b, $c) {
            $filter = [];
            foreach (['search', 'status'] as $k) {
                if (isset($r->query[$k])) {
                    $filter[$k] = $r->query[$k];
                }
            }
            return array_map([ProductService::class, 'forCustomer'], $this->products->listProducts($c['branchId'], $filter));
        }, null, ['properties' => ['search' => $str, 'status' => ['type' => 'string', 'enum' => self::STATUSES]]]);
        $this->route('GET', '/catalog/:id', 'customer', fn ($r, $p, $s, $b, $c) => ProductService::forCustomer($this->products->getProduct($c['branchId'], $p['id'])));

        // ---------------------------------------------------------------- customer app: placing & tracking orders
        $this->route('POST', '/orders', 'customer', function ($r, $p, $s, $b, $c) {
            ['order' => $order, 'created' => $created] = $this->orders->placeOrder($c['branchId'], $c['customerId'], $b);
            return new Response($created ? 201 : 200, $order);
        }, Schemas::order());
        $this->route('GET', '/orders', 'customer', fn ($r, $p, $s, $b, $c) => $this->orders->listMyOrders($c['branchId'], $c['customerId']));
        $this->route('GET', '/orders/:id', 'customer', fn ($r, $p, $s, $b, $c) => $this->orders->getOrder($c['branchId'], $p['id'], $c['customerId']));
        // A customer may only cancel -- never accept/ready/complete their own order; ownership is checked by scoping getOrder first.
        $this->route('POST', '/orders/:id/cancel', 'customer', function ($r, $p, $s, $b, $c) {
            $this->orders->getOrder($c['branchId'], $p['id'], $c['customerId']);
            return $this->orders->setStatus($c['branchId'], $p['id'], 'CANCELLED');
        });

        // ---------------------------------------------------------------- staff: working the online-order queue
        $this->route('GET', '/staff/orders', 'orders.manage', function ($r, $p, $s) {
            $status = $r->query['status'] ?? null;
            return $this->orders->listOrders($s['branchId'], is_string($status) ? $status : null);
        }, null, ['properties' => ['status' => ['type' => 'string', 'enum' => self::ORDER_STATUSES]]]);
        $this->route('GET', '/staff/orders/:id', 'orders.manage', fn ($r, $p, $s) => $this->orders->getOrder($s['branchId'], $p['id']));
        $this->route('PATCH', '/staff/orders/:id/status', 'orders.manage', fn ($r, $p, $s, $b) => $this->orders->setStatus($s['branchId'], $p['id'], $b['status']), [
            'type' => 'object',
            'required' => ['status'],
            'properties' => ['status' => ['type' => 'string', 'enum' => self::ORDER_STATUSES_VIA_STATUS_ROUTE]],
        ]);
        $this->route('POST', '/staff/orders/:id/complete', 'orders.manage', fn ($r, $p, $s, $b) => $this->orders->complete($s['branchId'], $s, $p['id'], $b), Schemas::orderComplete());
    }
}
