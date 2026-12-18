<?php
declare(strict_types=1);

namespace App\Domain\Push;

/** Whatever actually delivers the push (Expo's push API in production, a fake that just records
 * calls in tests). Must never throw -- a dead/uninstalled-app token is routine, not an error, and
 * a push failure must never be allowed to undo or block the staff action that triggered it. */
interface PushSender
{
    /**
     * @param list<string> $tokens
     * @param array{title: string, body: string, data?: array<string, mixed>} $message
     */
    public function send(array $tokens, array $message): void;
}
