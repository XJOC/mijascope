<?php
// What GLPI itself counts, with its search engine and dashboard cards.
// Arguments: first day, day after the last one, entity name (may be empty),
// first day and day after the last one that the weekly chart shows.
require __DIR__ . '/glpi-boot.php';

[, $first, $next, $entity, $chartFirst, $chart] = $argv;
global $DB;
if ($entity !== '') {
    $found = $DB->request(['FROM' => 'glpi_entities', 'WHERE' => ['name' => $entity]])->current();
    Session::changeActiveEntities((int) $found['id'], true);
} else {
    Session::changeActiveEntities('all');
}

function search(array $criteria): array
{
    $params = Search::manageParams(Ticket::class, ['criteria' => $criteria, 'is_deleted' => 0, 'reset' => 'reset'], false);
    return Search::getDatas(Ticket::class, $params)['data'];
}
function count_of(array ...$criteria): int
{
    return (int) search($criteria)['totalcount'];
}
function is(int $field, $value): array
{
    return ['link' => 'AND', 'field' => $field, 'searchtype' => 'equals', 'value' => $value];
}
function inside(int $field, string $from, string $to): array
{
    return [
        ['link' => 'AND', 'field' => $field, 'searchtype' => 'morethan', 'value' => "$from 00:00"],
        ['link' => 'AND', 'field' => $field, 'searchtype' => 'lessthan', 'value' => "$to 00:00"],
    ];
}

$open = is(12, 'notold');
$done = is(12, 'old');
$opened = inside(15, $first, $next);
$solved = array_merge([$done], inside(17, $first, $next));
$out = [
    'version' => GLPI_VERSION,
    'open' => count_of($open),
    'open_card' => (int) \Glpi\Dashboard\Provider::nbTicketsGeneric('notold')['number'],
    'late' => array_values(array_map(fn ($row) => (int) ($row['id'] ?? $row['raw']['id']), search([$open, is(82, 1)])['rows'] ?? [])),
    'late_card' => (int) \Glpi\Dashboard\Provider::nbTicketsGeneric('late')['number'],
    'opened' => count_of(...$opened),
    'solved' => count_of(...$solved),
    'solved_due' => count_of(...array_merge($solved, [['link' => 'AND', 'field' => 18, 'searchtype' => 'morethan', 'value' => '2000-01-01 00:00']])),
    'solved_late' => count_of(...array_merge($solved, [is(82, 1)])),
    'status' => [], 'priority' => [], 'technician' => [], 'category' => [], 'weeks' => [],
];
foreach ([Ticket::INCOMING, 10, Ticket::ASSIGNED, Ticket::PLANNED, Ticket::WAITING] as $status) {
    $out['status'][Ticket::getStatus($status)] = count_of(is(12, $status));
}
for ($priority = 1; $priority <= 6; $priority++) {
    $out['priority'][Ticket::getPriorityName($priority)] = count_of($open, is(3, $priority));
}
foreach ($DB->request(['FROM' => 'glpi_users']) as $user) {
    $name = trim($user['realname'] . ' ' . $user['firstname']) ?: $user['name'];
    $out['technician'][$name] = [count_of($open, is(5, $user['id'])), count_of($open, is(5, $user['id']), is(82, 1))];
}
foreach ($DB->request(['FROM' => 'glpi_itilcategories']) as $category) {
    $out['category'][$category['completename']] = count_of(is(7, $category['id']), ...$opened);
}
for ($week = strtotime('monday this week', strtotime($chartFirst)); $week < strtotime($chart); $week = strtotime('+7 days', $week)) {
    $from = max($chartFirst, date('Y-m-d', $week));
    $to = min($chart, date('Y-m-d', strtotime('+7 days', $week)));
    $out['weeks'][date('Y-m-d', $week)] = [
        count_of(...inside(15, $from, $to)),
        count_of($done, ...inside(17, $from, $to)),
    ];
}
echo json_encode($out), PHP_EOL;
