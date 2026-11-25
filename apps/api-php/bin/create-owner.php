<?php
declare(strict_types=1);

// Creates the shop (branch) and its owner login, once.
//   BRANCH_NAME="Ali General Store" OWNER_NAME="Ali" OWNER_LOGIN="ali@shop.pk" OWNER_PASSWORD="..." php bin/create-owner.php
require __DIR__ . '/_boot.php';

$get = static fn (string $k): string => trim((string) (getenv($k) ?: ''));
foreach (['BRANCH_NAME', 'OWNER_NAME', 'OWNER_LOGIN', 'OWNER_PASSWORD'] as $k) {
    if ($get($k) === '') {
        fwrite(STDERR, "$k is missing\n");
        exit(2);
    }
}
$db = boot_db($root);
$branchId = \App\Support\Uuid::v4();
try {
    $db->transaction(function () use ($db, $branchId, $get) {
        $db->run('INSERT INTO branches (id, name) VALUES (?, ?)', [$branchId, $get('BRANCH_NAME')]);
        (new \App\Domain\Auth\AuthService($db, static fn () => new \DateTimeImmutable('now', new \DateTimeZone('UTC'))))
            ->createUser($branchId, ['name' => $get('OWNER_NAME'), 'identifier' => $get('OWNER_LOGIN'), 'password' => $get('OWNER_PASSWORD'), 'role' => 'OWNER']);
    });
} catch (\App\Domain\DomainError $e) {
    fwrite(STDERR, 'Not created: ' . $e->errorCode . ($e->details ? ' (' . implode(', ', $e->details) . ')' : '') . "\n");
    exit(1);
}
fwrite(STDOUT, "Created shop and owner '{$get('OWNER_LOGIN')}'.\n");
