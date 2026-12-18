<?php
declare(strict_types=1);

namespace App\Http;

use App\Domain\Customers\CustomerService;

/** Request shapes shared by the HTTP routes and by sync push, so both check an operation the same way (see apps/api/src/schemas.ts). */
final class Schemas
{
    /** @return array<string, mixed> */
    private static function discount(): array
    {
        return ['type' => 'object', 'required' => ['type', 'value'], 'properties' => ['type' => ['type' => 'string', 'enum' => ['percent', 'fixed']], 'value' => ['type' => 'number']]];
    }

    /** @return array<string, mixed> */
    public static function sale(): array
    {
        $num = ['type' => 'number'];
        $str = ['type' => 'string'];
        $payment = ['type' => 'object', 'required' => ['method', 'amount'], 'properties' => ['method' => ['type' => 'string', 'enum' => CustomerService::PAYMENT_METHODS], 'amount' => $num]];
        return [
            'type' => 'object',
            'required' => ['clientId', 'items', 'payments'],
            'properties' => [
                'clientId' => $str,
                'customerId' => $str,
                'items' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['productId', 'quantity'], 'properties' => ['productId' => $str, 'quantity' => $num, 'discount' => self::discount()]]],
                'billDiscount' => self::discount(),
                'redeemPoints' => $num,
                'payments' => ['type' => 'array', 'items' => $payment],
                'creditAmount' => $num,
                'soldAt' => $str,
            ],
        ];
    }

    /** Staff marks a READY order picked up/delivered: the payment actually collected for it (same
     * shape as an in-store bill), so the order turns into a real, stock-deducting sale. */
    public static function orderComplete(): array
    {
        $num = ['type' => 'number'];
        $payment = ['type' => 'object', 'required' => ['method', 'amount'], 'properties' => ['method' => ['type' => 'string', 'enum' => CustomerService::PAYMENT_METHODS], 'amount' => $num]];
        return [
            'type' => 'object',
            'required' => ['payments'],
            'properties' => [
                'payments' => ['type' => 'array', 'items' => $payment],
                'creditAmount' => $num,
            ],
        ];
    }

    /** @return array<string, mixed> */
    public static function saleReturn(): array
    {
        $num = ['type' => 'number'];
        $str = ['type' => 'string'];
        return [
            'type' => 'object',
            'required' => ['clientId', 'items'],
            'properties' => [
                'clientId' => $str,
                'items' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['lineNo', 'quantity'], 'properties' => ['lineNo' => $num, 'quantity' => $num, 'restock' => ['type' => 'boolean']]]],
                'refundMethod' => ['type' => 'string', 'enum' => CustomerService::PAYMENT_METHODS],
                'reason' => $str,
            ],
        ];
    }

    /** @return array<string, mixed> */
    public static function cashEntry(): array
    {
        $num = ['type' => 'number'];
        $str = ['type' => 'string'];
        return ['type' => 'object', 'required' => ['clientId', 'kind', 'amount'], 'properties' => ['clientId' => $str, 'kind' => $str, 'amount' => $num, 'method' => $str, 'category' => $str, 'note' => $str]];
    }

    /** @return array<string, mixed> */
    public static function customerPayment(): array
    {
        return ['type' => 'object', 'required' => ['amount', 'method'], 'properties' => ['amount' => ['type' => 'number'], 'method' => ['type' => 'string', 'enum' => CustomerService::PAYMENT_METHODS], 'clientId' => ['type' => 'string']]];
    }

    /** @return array<string, mixed> */
    public static function customerRegister(): array
    {
        $str = ['type' => 'string'];
        return ['type' => 'object', 'required' => ['branchId', 'name', 'phone', 'password'], 'properties' => ['branchId' => $str, 'name' => $str, 'phone' => $str, 'password' => $str]];
    }

    /** @return array<string, mixed> */
    public static function customerLogin(): array
    {
        $str = ['type' => 'string'];
        return ['type' => 'object', 'required' => ['phone', 'password'], 'properties' => ['phone' => $str, 'password' => $str]];
    }

    /** @return array<string, mixed> */
    public static function pushToken(): array
    {
        return [
            'type' => 'object',
            'required' => ['token', 'platform'],
            'properties' => [
                'token' => ['type' => 'string', 'minLength' => 1],
                'platform' => ['type' => 'string', 'enum' => ['ios', 'android', 'web']],
            ],
        ];
    }

    /** @return array<string, mixed> */
    public static function order(): array
    {
        $num = ['type' => 'number'];
        $str = ['type' => 'string'];
        return [
            'type' => 'object',
            'required' => ['clientId', 'items'],
            'properties' => [
                'clientId' => $str,
                'items' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['productId', 'quantity'], 'properties' => ['productId' => $str, 'quantity' => $num]]],
                'note' => $str,
            ],
        ];
    }
}
