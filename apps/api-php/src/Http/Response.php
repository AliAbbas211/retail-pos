<?php
declare(strict_types=1);

namespace App\Http;

final class Response
{
    /** @param array<string, string> $headers */
    public function __construct(
        public readonly int $status,
        public readonly mixed $body = null,
        public readonly array $headers = [],
        /** Set for a body that is already bytes (a picture), which is sent as it is instead of as JSON. */
        public readonly ?string $contentType = null,
    ) {
    }

    public function json(): string
    {
        return json_encode($this->body, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    public function send(): void
    {
        http_response_code($this->status);
        header('Content-Type: ' . ($this->contentType ?? 'application/json; charset=utf-8'));
        header('Cache-Control: no-store');
        foreach ($this->headers as $k => $v) {
            header("$k: $v");
        }
        if ($this->contentType !== null) {
            echo (string) $this->body;
            return;
        }
        echo $this->body === null ? '' : $this->json();
    }
}
