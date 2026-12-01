<?php
declare(strict_types=1);

// Adds real retail products to one existing branch. Additive only -- never touches other branches,
// never deletes or truncates anything (unlike bin/seed-test.php, which is test-database-only).
// Safe to re-run: a product whose barcode already exists in that branch is skipped, not duplicated.
//   BRANCH_ID="<uuid>" php bin/seed-products.php < products.json
require __DIR__ . '/_boot.php';

$branchId = trim((string) (getenv('BRANCH_ID') ?: ''));
if ($branchId === '') {
    fwrite(STDERR, "BRANCH_ID is missing\n");
    exit(2);
}

$db = boot_db($root);
$branch = $db->one('SELECT id FROM branches WHERE id = ?', [$branchId]);
if ($branch === null) {
    fwrite(STDERR, "No such branch: $branchId\n");
    exit(2);
}

$items = json_decode((string) stream_get_contents(STDIN), true, 512, JSON_THROW_ON_ERROR);
$products = new \App\Domain\Products\ProductService($db, static fn () => new \DateTimeImmutable('now', new \DateTimeZone('UTC')));

$added = 0;
$skipped = 0;
foreach ($items as $item) {
    $existing = $item['barcode'] ?? null;
    if ($existing !== null) {
        $row = $db->one('SELECT id FROM products WHERE branch_id = ? AND barcode = ?', [$branchId, $existing]);
        if ($row !== null) {
            fwrite(STDOUT, "skip (barcode exists): {$item['name']}\n");
            $skipped++;
            continue;
        }
    }
    try {
        $products->createProduct($branchId, $item);
        fwrite(STDOUT, "added: {$item['name']}\n");
        $added++;
    } catch (\App\Domain\DomainError $e) {
        fwrite(STDERR, "FAILED {$item['name']}: {$e->errorCode} " . implode(',', $e->details) . "\n");
    }
}
fwrite(STDOUT, "Done. Added $added, skipped $skipped.\n");
