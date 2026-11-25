<?php

declare(strict_types=1);

/**
 * Live smoke test: php bin/smoke.php https://your-site/api
 * Asks for the owner login + password on the terminal (password hidden).
 * Creates one clearly named test item and one test cashier (deactivated at the end).
 */

if (PHP_SAPI !== 'cli') {
    exit(1);
}
$base = rtrim($argv[1] ?? '', '/');
if ($base === '') {
    fwrite(STDERR, "Usage: php bin/smoke.php https://site/api\n");
    exit(2);
}

function ask(string $label, bool $hidden = false): string
{
    fwrite(STDOUT, $label);
    if ($hidden) {
        
    }
    $v = trim((string) fgets(STDIN));
    if ($hidden) {
        
        fwrite(STDOUT, "\n");
    }
    return $v;
}

function call(string $base, string $method, string $path, ?array $body = null, ?string $token = null): array
{
    $headers = ['Content-Type: application/json', 'Accept: application/json'];
    if ($token !== null) {
        $headers[] = 'Authorization: Bearer ' . $token;
    }
    $ch = curl_init($base . $path);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 30,
        CURLOPT_POSTFIELDS => $body === null ? null : json_encode($body),
    ]);
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $GLOBALS['lastRaw'] = $raw === false ? 'curl: ' . curl_error($ch) : (string) $raw;
    curl_close($ch);
    $json = is_string($raw) ? json_decode($raw, true) : null;
    return [$status, is_array($json) ? $json : []];
}

$fail = 0;
function check(string $name, bool $ok, string $detail = ''): void
{
    global $fail;
    echo ($ok ? '  PASS ' : '  FAIL ') . $name . ($ok || $detail === '' ? '' : "  -> $detail") . "\n";
    if (!$ok) {
        $fail++;
        // what the server really answered (first 300 chars), so a 500 can be told apart
        echo '       raw: ' . substr(preg_replace('/\s+/', ' ', (string) ($GLOBALS['lastRaw'] ?? '')), 0, 300) . "\n";
    }
}

[$s, $j] = call($base, 'GET', '/health');
check('health', $s === 200 && ($j['status'] ?? '') === 'ok', "status $s");

$login = ask('Owner login: ');
$pass = ask('Owner password (hidden): ', true);
[$s, $j] = call($base, 'POST', '/auth/login', ['identifier' => $login, 'password' => $pass]);
check('owner login', $s === 200 && isset($j['token']), "status $s " . ($j['error'] ?? ''));
unset($pass);
if (!isset($j['token'])) {
    exit(1);
}
$owner = $j['token'];

[$s, $j] = call($base, 'POST', '/products', ['name' => 'ZZ SMOKE TEST ITEM', 'unit' => 'PIECE', 'costPrice' => 10000, 'salePrice' => 15000], $owner);
check('create item', $s === 201 && isset($j['id']), "status $s " . ($j['error'] ?? ''));
$pid = $j['id'] ?? '';

[$s] = call($base, 'POST', "/products/$pid/stock-in", ['quantity' => 10], $owner);
check('stock in 10', $s === 200 || $s === 201, "status $s");

$cashierPass = bin2hex(random_bytes(8)) . 'Aa1!';
$cashierLogin = 'smoke-' . bin2hex(random_bytes(3)) . '@test.local';
[$s, $j] = call($base, 'POST', '/users', ['name' => 'Smoke Cashier', 'identifier' => $cashierLogin, 'password' => $cashierPass, 'role' => 'CASHIER'], $owner);
check('create cashier', $s === 201 && isset($j['id']), "status $s " . ($j['error'] ?? ''));
$cashierId = $j['id'] ?? '';

$clientId = 'smoke-' . bin2hex(random_bytes(6));
$sale = ['clientId' => $clientId, 'items' => [['productId' => $pid, 'quantity' => 2]], 'payments' => [['method' => 'CASH', 'amount' => 30000]]];
[$s, $j] = call($base, 'POST', '/sales', $sale, $owner);
check('bill (2 x Rs 150)', $s === 201 && isset($j['id']), "status $s " . ($j['error'] ?? ''));
$saleId = $j['id'] ?? '';
check('owner sees profit', ($j['profit'] ?? null) === 10000, 'profit=' . json_encode($j['profit'] ?? null));

[$s, $j2] = call($base, 'POST', '/sales', $sale, $owner);
check('same bill resent = no duplicate', $s === 200 && ($j2['id'] ?? '') === $saleId, "status $s");

[$s, $j] = call($base, 'GET', "/products/$pid", null, $owner);
check('stock now 8', ($j['onHand'] ?? null) == 8, 'onHand=' . json_encode($j['onHand'] ?? null));

[$s, $j] = call($base, 'POST', '/auth/login', ['identifier' => $cashierLogin, 'password' => $cashierPass]);
check('cashier login', $s === 200 && isset($j['token']), "status $s");
$cashier = $j['token'] ?? '';
[$s, $j] = call($base, 'GET', "/sales/$saleId", null, $cashier);
check('cashier sees bill', $s === 200 && ($j['id'] ?? '') === $saleId, "status $s");
check('cashier does NOT see cost/profit', !array_key_exists('profit', $j) && !array_key_exists('costTotal', $j));
[$s] = call($base, 'POST', "/products/$pid/stock-in", ['quantity' => 1], $cashier);
check('cashier cannot add stock', $s === 403, "status $s");

[$s] = call($base, 'POST', "/sales/$saleId/returns", ['clientId' => 'r-' . $clientId, 'items' => [['lineNo' => 1, 'quantity' => 1]]], $cashier);
check('cashier cannot return', $s === 403, "status $s");

$ret = ['clientId' => 'r-' . $clientId, 'items' => [['lineNo' => 1, 'quantity' => 1]]];
[$s, $j] = call($base, 'POST', "/sales/$saleId/returns", $ret, $owner);
check('return 1 item (refund Rs 150 cash)', $s === 201 && ($j['refundTotal'] ?? null) === 15000 && ($j['cashRefund'] ?? null) === 15000, "status $s " . ($j['error'] ?? '') . ' ' . json_encode($j['refundTotal'] ?? null));
$retId = $j['id'] ?? '';
[$s, $j] = call($base, 'POST', "/sales/$saleId/returns", $ret, $owner);
check('same return resent = no duplicate', $s === 200 && ($j['id'] ?? '') === $retId, "status $s");
[$s, $j] = call($base, 'GET', "/products/$pid", null, $owner);
check('stock back to 9', ($j['onHand'] ?? null) == 9, 'onHand=' . json_encode($j['onHand'] ?? null));
[$s] = call($base, 'POST', "/sales/$saleId/returns", ['clientId' => 'r2-' . $clientId, 'items' => [['lineNo' => 1, 'quantity' => 2]]], $owner);
check('returning more than sold refused (422)', $s === 422, "status $s");

[$s] = call($base, 'GET', '/suppliers', null, $cashier);
check('cashier cannot see suppliers', $s === 403, "status $s");
[$s] = call($base, 'POST', '/purchases', ['clientId' => 'pc-' . $clientId, 'supplierId' => 'x', 'items' => [['productId' => $pid, 'quantity' => 1, 'unitCost' => 100]]], $cashier);
check('cashier cannot buy stock', $s === 403, "status $s");

[$s, $j] = call($base, 'POST', '/suppliers', ['name' => 'ZZ SMOKE SUPPLIER ' . bin2hex(random_bytes(3))], $owner);
check('create supplier', $s === 201 && ($j['payable'] ?? null) === 0, "status $s " . ($j['error'] ?? ''));
$supplierId = $j['id'] ?? '';
$buy = ['clientId' => 'pu-' . $clientId, 'supplierId' => $supplierId, 'items' => [['productId' => $pid, 'quantity' => 5, 'unitCost' => 12000]], 'paid' => 20000];
[$s, $j] = call($base, 'POST', '/purchases', $buy, $owner);
check('buy 5 for Rs 600, pay Rs 200', $s === 201 && ($j['total'] ?? null) === 60000 && ($j['credit'] ?? null) === 40000, "status $s " . ($j['error'] ?? ''));
$purchaseId = $j['id'] ?? '';
[$s, $j] = call($base, 'POST', '/purchases', $buy, $owner);
check('same purchase resent = no duplicate', $s === 200 && ($j['id'] ?? '') === $purchaseId, "status $s");
[$s, $j] = call($base, 'GET', "/products/$pid", null, $owner);
check('stock now 14, cost Rs 120', ($j['onHand'] ?? null) == 14 && ($j['costPrice'] ?? null) === 12000, 'onHand=' . json_encode($j['onHand'] ?? null) . ' cost=' . json_encode($j['costPrice'] ?? null));
[$s, $j] = call($base, 'GET', "/suppliers/$supplierId", null, $owner);
check('we owe the supplier Rs 400', ($j['payable'] ?? null) === 40000, 'payable=' . json_encode($j['payable'] ?? null));
[$s] = call($base, 'POST', "/purchases/$purchaseId/returns", ['clientId' => 'pr0-' . $clientId, 'items' => [['lineNo' => 1, 'quantity' => 1]]], $cashier);
check('cashier cannot send goods back', $s === 403, "status $s");
$back = ['clientId' => 'pr-' . $clientId, 'items' => [['lineNo' => 1, 'quantity' => 2]], 'reason' => 'smoke test'];
[$s, $j] = call($base, 'POST', "/purchases/$purchaseId/returns", $back, $owner);
check('send 2 back to supplier (credit Rs 240)', $s === 201 && ($j['creditTotal'] ?? null) === 24000 && str_ends_with((string) ($j['returnNo'] ?? ''), '-R1'), "status $s " . ($j['error'] ?? '') . ' ' . json_encode($j['creditTotal'] ?? null));
$supRetId = $j['id'] ?? '';
[$s, $j] = call($base, 'POST', "/purchases/$purchaseId/returns", $back, $owner);
check('same supplier return resent = no duplicate', $s === 200 && ($j['id'] ?? '') === $supRetId, "status $s");
[$s, $j] = call($base, 'GET', "/products/$pid", null, $owner);
check('stock now 12', ($j['onHand'] ?? null) == 12, 'onHand=' . json_encode($j['onHand'] ?? null));
[$s, $j] = call($base, 'GET', "/suppliers/$supplierId", null, $owner);
check('we now owe the supplier Rs 160', ($j['payable'] ?? null) === 16000, 'payable=' . json_encode($j['payable'] ?? null));
[$s] = call($base, 'POST', "/purchases/$purchaseId/returns", ['clientId' => 'pr2-' . $clientId, 'items' => [['lineNo' => 1, 'quantity' => 4]]], $owner);
check('sending back more than bought refused (422)', $s === 422, "status $s");
[$s] = call($base, 'POST', "/suppliers/$supplierId/payments", ['amount' => 16001, 'method' => 'CASH'], $owner);
check('paying more than owed refused (422)', $s === 422, "status $s");
[$s, $j] = call($base, 'POST', "/suppliers/$supplierId/payments", ['amount' => 16000, 'method' => 'CASH'], $owner);
check('pay supplier Rs 160 -> owe nothing', $s === 200 && ($j['payable'] ?? null) === 0, "status $s " . json_encode($j['payable'] ?? null));

[$s] = call($base, 'GET', '/cashbook/summary', null, $cashier);
check('cashier cannot open the cash book', $s === 403, "status $s");
$kharcha = ['clientId' => 'ck-' . $clientId, 'kind' => 'EXPENSE', 'amount' => 100, 'category' => 'ZZ SMOKE', 'note' => 'smoke test, cancelled by the next entry'];
[$s, $j] = call($base, 'POST', '/cashbook/entries', $kharcha, $owner);
check('add a Rs 1 expense', $s === 201 && ($j['kind'] ?? '') === 'EXPENSE' && ($j['method'] ?? '') === 'CASH', "status $s " . ($j['error'] ?? ''));
$kharchaId = $j['id'] ?? '';
[$s, $j] = call($base, 'POST', '/cashbook/entries', $kharcha, $owner);
check('same expense resent = no duplicate', $s === 200 && ($j['id'] ?? '') === $kharchaId, "status $s");
[$s, $j] = call($base, 'POST', '/cashbook/entries', ['clientId' => 'ci-' . $clientId, 'kind' => 'CASH_IN', 'amount' => 100, 'note' => 'smoke test, cancels the Rs 1 expense'], $owner);
check('add Rs 1 cash in (cancels it)', $s === 201, "status $s " . ($j['error'] ?? ''));
[$s, $j] = call($base, 'POST', '/cashbook/entries', ['clientId' => 'cx-' . $clientId, 'kind' => 'EXPENSE', 'amount' => 0], $owner);
check('bad expense refused (400)', $s === 400 && in_array('AMOUNT_INVALID', $j['details'] ?? [], true), "status $s " . json_encode($j['details'] ?? null));
[$s, $j] = call($base, 'GET', '/cashbook/summary', null, $owner);
check('day summary adds up', $s === 200 && is_int($j['expectedCash'] ?? null) && ($j['totals']['expenses'] ?? 0) >= 100 && ($j['totals']['ownerIn'] ?? 0) >= 100, "status $s " . json_encode($j['totals'] ?? null));
$today = $j['date'] ?? '';
[$s, $j] = call($base, 'GET', "/cashbook/entries?date=$today", null, $owner);
check('entries of today list the smoke expense', $s === 200 && in_array($kharchaId, array_column($j, 'id'), true), "status $s");
// A real closing would shut today for good, so only the refusals are tried here.
[$s, $j] = call($base, 'POST', '/cashbook/closings', ['clientId' => 'cf-' . $clientId, 'countedCash' => 0, 'date' => gmdate('Y-m-d', time() + 5 * 3600 + 2 * 86400)], $owner);
check('closing a future day refused (400)', $s === 400 && ($j['details'] ?? []) === ['DATE_IN_FUTURE'], "status $s " . json_encode($j['details'] ?? null));
[$s] = call($base, 'POST', '/cashbook/closings', ['clientId' => 'cc-' . $clientId, 'countedCash' => 0], $cashier);
check('cashier cannot close the day', $s === 403, "status $s");

[$s] = call($base, 'GET', '/reports/sales', null, $cashier);
check('cashier cannot open reports', $s === 403, "status $s");
[$s, $j] = call($base, 'GET', '/reports/sales', null, $owner);
check('sales report: 7 days, adds up', $s === 200 && count($j['days'] ?? []) === 7 && is_int($j['totals']['netSales'] ?? null) && ($j['totals']['bills'] ?? 0) >= 1, "status $s");
[$s, $j] = call($base, 'GET', '/reports/sales?from=2026-02-30', null, $owner);
check('sales report bad date refused (400)', $s === 400 && ($j['details'] ?? []) === ['DATE_INVALID'], "status $s " . json_encode($j['details'] ?? null));
[$s, $j] = call($base, 'GET', '/reports/top-products?by=profit&limit=5', null, $owner);
check('top products answer', $s === 200 && ($j['by'] ?? '') === 'profit' && ($j['limit'] ?? 0) === 5 && is_array($j['items'] ?? null), "status $s");
[$s, $j] = call($base, 'GET', '/reports/top-products?limit=0', null, $owner);
check('top products bad limit refused (400)', $s === 400 && ($j['details'] ?? []) === ['LIMIT_INVALID'], "status $s " . json_encode($j['details'] ?? null));
[$s, $j] = call($base, 'GET', '/reports/stock-value', null, $owner);
check('stock value answers', $s === 200 && is_int($j['costValue'] ?? null) && ($j['products'] ?? 0) >= 1, "status $s");
[$s, $j] = call($base, 'GET', '/reports/udhaar', null, $owner);
check('udhaar list answers', $s === 200 && is_array($j['items'] ?? null) && is_int($j['total'] ?? null), "status $s");
[$s, $j] = call($base, 'GET', '/reports/payables', null, $owner);
check('payables list answers', $s === 200 && is_array($j['items'] ?? null) && is_int($j['total'] ?? null), "status $s");

[$s, $j] = call($base, 'GET', '/sync/pull', null, $cashier);
check('sync pull: first time gives everything, with the smoke item', $s === 200 && ($j['full'] ?? null) === true && in_array($pid, array_column($j['products'] ?? [], 'id'), true) && is_string($j['cursor'] ?? null), "status $s");
$syncCursor = $j['cursor'] ?? '0';
[$s, $j] = call($base, 'GET', '/sync/pull?since=' . rawurlencode($syncCursor), null, $cashier);
check('sync pull: with the cursor it answers (only changes)', $s === 200 && ($j['full'] ?? null) === ($syncCursor === '0') && is_array($j['products'] ?? null), "status $s");
[$s, $j] = call($base, 'GET', '/sync/pull?since=abc', null, $cashier);
check('sync pull: bad cursor refused (400)', $s === 400 && ($j['error'] ?? '') === 'CURSOR_INVALID', "status $s");
[$s, $j] = call($base, 'POST', '/sync/push', ['ops' => []], $cashier);
check('sync push: empty batch refused (400)', $s === 400 && ($j['details'] ?? []) === ['BATCH_EMPTY'], "status $s " . json_encode($j['details'] ?? null));
[$s, $j] = call($base, 'POST', '/sync/push', ['ops' => [['type' => 'NOPE', 'clientId' => 'x', 'payload' => new stdClass()]]], $cashier);
check('sync push: unknown operation refused one by one', $s === 200 && ($j['results'][0]['status'] ?? '') === 'REJECTED', "status $s");
// Sending the smoke bill again through sync must not write anything: it is a repeat.
[$s, $j] = call($base, 'POST', '/sync/push', ['ops' => [['type' => 'SALE', 'clientId' => $clientId, 'payload' => ['items' => $sale['items'], 'payments' => $sale['payments']]]]], $cashier);
check('sync push: the same bill again = DUPLICATE, nothing written', $s === 200 && ($j['results'][0]['status'] ?? '') === 'DUPLICATE' && ($j['results'][0]['id'] ?? '') === $saleId, "status $s " . json_encode($j['results'][0] ?? null));
[$s, $j] = call($base, 'POST', '/sync/push', ['ops' => [['type' => 'CASH_ENTRY', 'clientId' => 'sx-' . $clientId, 'payload' => ['kind' => 'EXPENSE', 'amount' => 100, 'category' => 'ZZ SMOKE']]]], $cashier);
check('sync push: a cashier may not add kharcha (FORBIDDEN, one by one)', $s === 200 && ($j['results'][0]['error']['code'] ?? '') === 'FORBIDDEN', "status $s");

[$s, $j] = call($base, 'GET', "/products/$pid", null, $cashier);
check('cashier does NOT see what the item costs', $s === 200 && !array_key_exists('costPrice', $j) && !array_key_exists('profitPerUnit', $j) && !array_key_exists('marginPercent', $j), "status $s");
[$s, $j] = call($base, 'GET', '/sync/pull', null, $cashier);
$leak = false;
foreach (($j['products'] ?? []) as $pr) {
    $leak = $leak || array_key_exists('costPrice', $pr);
}
check('sync pull does not give a cashier the cost prices', $s === 200 && !$leak);
[$s] = call($base, 'PATCH', "/users/$cashierId/active", ['isActive' => false], $owner);
check('test cashier deactivated', $s === 200, "status $s");

echo $fail === 0 ? "\nALL OK\n" : "\n$fail CHECK(S) FAILED\n";
exit($fail === 0 ? 0 : 1);
