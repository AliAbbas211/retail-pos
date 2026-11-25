<?php
declare(strict_types=1);

namespace App\Domain;

/** A business rule said no. `code` is part of the API (e.g. PURCHASE_LIMIT_EXCEEDED); `details` lists the specifics. */
final class DomainError extends \RuntimeException
{
    /** @param list<string> $details */
    public function __construct(public readonly string $errorCode, public readonly array $details = [])
    {
        parent::__construct($errorCode);
    }
}
