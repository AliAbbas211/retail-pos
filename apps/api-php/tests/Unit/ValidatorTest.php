<?php
declare(strict_types=1);

namespace Tests\Unit;

use App\Http\Validator;
use PHPUnit\Framework\TestCase;

final class ValidatorTest extends TestCase
{
    private const SCHEMA = [
        'type' => 'object',
        'required' => ['name', 'unit'],
        'properties' => [
            'name' => ['type' => 'string'],
            'unit' => ['type' => 'string', 'enum' => ['PIECE', 'KG']],
            'price' => ['type' => 'number'],
            'on' => ['type' => 'boolean'],
            'limit' => ['type' => 'object', 'required' => ['quantity'], 'properties' => ['quantity' => ['type' => 'number']]],
            'items' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['id'], 'properties' => ['id' => ['type' => 'string']]]],
        ],
    ];

    public function testAcceptsAValidBody(): void
    {
        $this->assertNull(Validator::check(['name' => 'Tapal', 'unit' => 'KG', 'price' => 12.5, 'on' => true, 'items' => [['id' => 'a']]], self::SCHEMA));
    }

    public function testReportsMissingRequiredFieldsWrongTypesAndBadEnums(): void
    {
        $this->assertNotNull(Validator::check(['name' => 'x'], self::SCHEMA));
        $this->assertNotNull(Validator::check(['name' => 5, 'unit' => 'KG'], self::SCHEMA));
        $this->assertNotNull(Validator::check(['name' => 'x', 'unit' => 'BAG'], self::SCHEMA));
        $this->assertNotNull(Validator::check(['name' => 'x', 'unit' => 'KG', 'price' => '12'], self::SCHEMA));
        $this->assertNotNull(Validator::check(['name' => 'x', 'unit' => 'KG', 'on' => 'yes'], self::SCHEMA));
    }

    public function testChecksNestedObjectsAndArrays(): void
    {
        $this->assertNotNull(Validator::check(['name' => 'x', 'unit' => 'KG', 'limit' => []], self::SCHEMA));
        $this->assertNotNull(Validator::check(['name' => 'x', 'unit' => 'KG', 'items' => [['nope' => 1]]], self::SCHEMA));
        $this->assertNotNull(Validator::check(['name' => 'x', 'unit' => 'KG', 'items' => 'a'], self::SCHEMA));
    }

    public function testABodyThatIsNotAnObjectIsRefused(): void
    {
        $this->assertNotNull(Validator::check(null, self::SCHEMA));
        $this->assertNotNull(Validator::check([1, 2], self::SCHEMA));
        $this->assertNotNull(Validator::check('text', self::SCHEMA));
    }

    public function testAnEmptyObjectIsAnObjectButNotAList(): void
    {
        $this->assertNull(Validator::check([], ['type' => 'object', 'properties' => []]));
    }
}
