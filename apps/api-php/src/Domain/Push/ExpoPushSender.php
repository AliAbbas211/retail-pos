<?php
declare(strict_types=1);

namespace App\Domain\Push;

/**
 * Sends through Expo's push service (https://exp.host) -- works for any Expo app regardless of
 * platform, no Firebase/APNs setup of our own needed. Never throws: a delivery problem for one or
 * all tokens must not break the order-status change that triggered the push (see PushService).
 * Same behaviour as apps/api/src/push/expo-sender.ts.
 */
final class ExpoPushSender implements PushSender
{
    /** Expo's push API accepts up to 100 messages per request. */
    private const CHUNK_SIZE = 100;

    public function send(array $tokens, array $message): void
    {
        foreach (array_chunk($tokens, self::CHUNK_SIZE) as $batch) {
            $this->sendBatch($batch, $message);
        }
    }

    /** @param list<string> $batch @param array{title: string, body: string, data?: array<string, mixed>} $message */
    private function sendBatch(array $batch, array $message): void
    {
        $payload = array_map(
            static fn (string $token) => [
                'to' => $token,
                'title' => $message['title'],
                'body' => $message['body'],
                'data' => $message['data'] ?? (object) [],
            ],
            $batch,
        );

        $ch = curl_init('https://exp.host/--/api/v2/push/send');
        if ($ch === false) {
            return; // best-effort delivery; a missing curl handle is never the staff action's problem
        }
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode($payload),
            CURLOPT_HTTPHEADER => ['content-type: application/json', 'accept: application/json'],
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 10,
        ]);
        curl_exec($ch); // result/errors are ignored on purpose -- see the class docblock
        curl_close($ch);
    }
}
