<?php
declare(strict_types=1);

namespace App\Db;

/** A UNIQUE rule of the database was broken; `constraint` names the rule, e.g. users_identifier_uq. */
final class UniqueViolation extends \RuntimeException
{
    public function __construct(public readonly string $constraint, ?\Throwable $previous = null)
    {
        parent::__construct("unique rule broken: $constraint", 0, $previous);
    }
}
