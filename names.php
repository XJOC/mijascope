<?php
// Gives an entity, a category, a ticket and a technician names with & < >, the
// way a person would on screen. Arguments: ticket number, or "back".
require __DIR__ . '/glpi-boot.php';

function row(string $table, array $where): array
{
    global $DB;
    return $DB->request(['FROM' => $table, 'WHERE' => $where])->current();
}
function rename_item(string $class, array $where, array $input): void
{
    $id = row($class::getTable(), $where)['id'];
    if (!(new $class())->update(web(['id' => $id] + $input))) {
        throw new RuntimeException("GLPI did not rename a $class");
    }
}

if ($argv[1] === 'back') {
    rename_item(Entity::class, ['name' => ['LIKE', 'North%']], ['name' => 'North Branch']);
    exit;
}
rename_item(Entity::class, ['name' => 'North Branch'], ['name' => 'North & South <1>']);
rename_item(ITILCategory::class, ['name' => 'Hardware'], ['name' => 'Hardware & <Parts>']);
rename_item(Ticket::class, ['id' => (int) $argv[1]], ['name' => 'Mail & <calendar>']);
rename_item(User::class, ['name' => 'lokafor'], ['realname' => 'Okafor & Daughters']);
echo json_encode([
    'entity' => row('glpi_entities', ['name' => 'Warehouse'])['completename'],
    'category' => row('glpi_itilcategories', ['name' => 'Laptop'])['completename'],
    'ticket' => row('glpi_tickets', ['id' => (int) $argv[1]])['name'],
    'person' => row('glpi_users', ['name' => 'lokafor'])['realname'],
]), PHP_EOL;
