<?php
declare(strict_types=1);

namespace Tests\Support;

use App\Domain\Push\PushSender;

/** Records what would have been sent, so tests can assert on it directly instead of hitting
 * Expo's real push API. Same role as the fake sender in apps/api/test/fixtures.ts. */
final class FakePushSender implements PushSender
{
    /** @var list<array{tokens: list<string>, title: string, body: string, data?: array<string, mixed>}> */
    public array $sent = [];

    public function send(array $tokens, array $message): void
    {
        $this->sent[] = ['tokens' => $tokens, ...$message];
    }
}
