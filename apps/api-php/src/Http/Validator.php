<?php
declare(strict_types=1);

namespace App\Http;

/**
 * Checks a decoded JSON body against a small JSON-Schema-like array
 * (type, required, properties, enum, items). Returns null when fine, else a short message.
 * Note: PHP cannot tell `{}` from `[]` after decoding, so an empty array counts as an empty object.
 */
final class Validator
{
    /** @param array<string, mixed> $schema */
    public static function check(mixed $value, array $schema, string $path = 'body'): ?string
    {
        $type = $schema['type'] ?? null;

        if ($type === 'object') {
            if (!is_array($value) || ($value !== [] && array_is_list($value))) {
                return "$path must be an object";
            }
            foreach ($schema['required'] ?? [] as $key) {
                if (!array_key_exists($key, $value)) {
                    return "$path must have required property '$key'";
                }
            }
            foreach ($schema['properties'] ?? [] as $key => $sub) {
                if (array_key_exists($key, $value) && ($err = self::check($value[$key], $sub, "$path.$key")) !== null) {
                    return $err;
                }
            }
            return null;
        }
        if ($type === 'array') {
            if (!is_array($value) || !array_is_list($value)) {
                return "$path must be an array";
            }
            foreach ($value as $i => $item) {
                if (isset($schema['items']) && ($err = self::check($item, $schema['items'], "{$path}[$i]")) !== null) {
                    return $err;
                }
            }
            return null;
        }

        $ok = match ($type) {
            'string' => is_string($value),
            'number' => (is_int($value) || is_float($value)) && is_finite((float) $value),
            'boolean' => is_bool($value),
            default => true,
        };
        if (!$ok) {
            return "$path must be $type";
        }
        if (isset($schema['enum']) && !in_array($value, $schema['enum'], true)) {
            return "$path must be one of " . implode(', ', $schema['enum']);
        }
        return null;
    }
}
