<?php
declare(strict_types=1);

// FOR TESTS ONLY: empties the database and creates the given branches and users (JSON on stdin).
// It refuses to run unless the database name ends in "_test" or starts with "t_", so it can never wipe a real shop.
require __DIR__ . '/_boot.php';

$db = boot_db($root);
$name = (string) $db->value('SELECT DATABASE()');
if (!preg_match('/(_test$|^t_)/', $name)) {
    fwrite(STDERR, "refusing to wipe database '$name'\n");
    exit(3);
}
$seed = json_decode((string) stream_get_contents(STDIN), true, 512, JSON_THROW_ON_ERROR);

$pdo = $db->pdo();
$pdo->exec('SET FOREIGN_KEY_CHECKS=0');
foreach ($db->all("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name <> 'schema_migrations'") as $row) {
    $pdo->exec('TRUNCATE TABLE `' . $row['t'] . '`');
}
$pdo->exec('SET FOREIGN_KEY_CHECKS=1');

foreach ($seed['branches'] as $id) {
    $db->run('INSERT INTO branches (id, name) VALUES (?, ?)', [$id, "Shop $id"]);
}
$auth = new \App\Domain\Auth\AuthService($db, static fn () => new \DateTimeImmutable('now', new \DateTimeZone('UTC')));
foreach ($seed['users'] as $u) {
    $auth->createUser($u['branchId'], ['name' => $u['name'], 'identifier' => $u['identifier'], 'password' => $u['password'], 'role' => $u['role']]);
}
