<?php
// Creates six months of helpdesk work through GLPI's own classes. The clock GLPI
// reads ($_SESSION['glpi_currenttime']) is set before every step, so GLPI itself
// computes deadlines, waiting time and delays as if each step happened then.
require __DIR__ . '/glpi-boot.php';

mt_srand(20261230);
$now = time();

function clock(int $ts): string
{
    $at = date('Y-m-d H:i:s', $ts);
    $_SESSION['glpi_currenttime'] = $at;
    return $at;
}
function make(string $class, array $input): int
{
    $id = (new $class())->add(web($input));
    if (!$id) {
        throw new RuntimeException("GLPI did not add a $class: " . json_encode($input) . json_encode($_SESSION['MESSAGE_AFTER_REDIRECT'] ?? []));
    }
    return (int) $id;
}
function change(int $id, array $input, int $ts): void
{
    clock($ts);
    if (!(new Ticket())->update(web(['id' => $id] + $input))) {
        throw new RuntimeException("GLPI did not update ticket $id: " . json_encode($input));
    }
}
function between(int $low, int $high): int
{
    return mt_rand($low, max($low, $high));
}
function chance(int $percent): bool
{
    return mt_rand(1, 100) <= $percent;
}
function pick(array $list)
{
    return $list[mt_rand(0, count($list) - 1)];
}

clock($now - 200 * 86400);
$north = make(Entity::class, ['name' => 'North Branch', 'entities_id' => 0]);
$south = make(Entity::class, ['name' => 'South Branch', 'entities_id' => 0]);
$store = make(Entity::class, ['name' => 'Warehouse', 'entities_id' => $north]);
sign_in();
clock($now - 200 * 86400);

$categories = [];
foreach (['Hardware' => ['Laptop', 'Printer', 'Phone'], 'Software' => ['Email', 'Accounting', 'Office suite'],
    'Network' => ['VPN', 'Wi-Fi'], 'Accounts' => ['Password reset', 'New starter']] as $parent => $children) {
    $top = make(ITILCategory::class, ['name' => $parent, 'entities_id' => 0, 'is_recursive' => 1]);
    foreach ($children as $child) {
        $categories[] = make(ITILCategory::class, ['name' => $child, 'itilcategories_id' => $top, 'entities_id' => 0, 'is_recursive' => 1]);
    }
}

function person(string $login, string $first, string $last, int $profile): int
{
    return make(User::class, ['name' => $login, 'firstname' => $first, 'realname' => $last,
        'password' => 'Synthetic-only-1', 'password2' => 'Synthetic-only-1',
        '_profiles_id' => $profile, '_entities_id' => 0, '_is_recursive' => 1]);
}
$technicians = [];
foreach ([['lokafor', 'Lena', 'Okafor'], ['msilva', 'Marco', 'Silva'], ['pnair', 'Priya', 'Nair'],
    ['tbecker', 'Tom', 'Becker'], ['slind', 'Sara', 'Lind'], ['oncall', '', '']] as [$login, $first, $last]) {
    $technicians[] = person($login, $first, $last, 6);
}
$requesters = [];
foreach ([['anna', 'Anna', 'Berg'], ['ben', 'Ben', 'Cole'], ['cleo', 'Cleo', 'Dumont'], ['dan', 'Dan', 'Esser']] as [$login, $first, $last]) {
    $requesters[] = person($login, $first, $last, 1);
}
$desk = make(Group::class, ['name' => 'Service desk', 'entities_id' => 0, 'is_recursive' => 1]);
$field = make(Group::class, ['name' => 'Field support', 'entities_id' => 0, 'is_recursive' => 1]);

$slm = make(SLM::class, ['name' => 'Helpdesk agreement', 'entities_id' => 0, 'is_recursive' => 1, 'calendars_id' => 0]);
$levels = [];
foreach ([['Resolve in 8 hours', 8, 'hour', 8 * 3600], ['Resolve in 2 days', 2, 'day', 2 * 86400], ['Resolve in 5 days', 5, 'day', 5 * 86400]] as [$name, $n, $unit, $seconds]) {
    $levels[] = [make(SLA::class, ['name' => $name, 'slms_id' => $slm, 'entities_id' => 0, 'is_recursive' => 1,
        'type' => SLM::TTR, 'number_time' => $n, 'definition_time' => $unit]), $seconds];
}

$problems = ['Cannot sign in', 'Screen stays black', 'Printer does not print', 'Mail does not arrive', 'VPN drops',
    'Laptop is very slow', 'Needs a new phone', 'Spreadsheet closes by itself', 'No Wi-Fi in the meeting room', 'Account for a new colleague'];

// Opening times in order, so that ticket numbers grow with time.
$opened = [];
for ($i = 0; $i < 440; $i++) {
    $age = (mt_rand(0, 1000000) / 1000000) ** 1.25 * 182 * 86400;
    $opened[] = $now - (int) $age - 1800;
}
sort($opened);

$made = ['tickets' => 0, 'reopened' => 0, 'trashed' => 0, 'waited' => 0];
foreach ($opened as $n => $start) {
    $age = ($now - $start) / 86400;
    [$sla, $limit] = chance(80) ? pick($levels) : [0, 3 * 86400];
    $who = mt_rand(1, 100);
    if ($who <= 10 && $age > 8) {
        $who = 50;
    }
    $input = [
        'name' => pick($problems), 'content' => 'Invented text for a test.', 'date' => clock($start),
        'entities_id' => pick([0, 0, 0, 0, $north, $north, $south, $store]),
        'itilcategories_id' => chance(8) ? 0 : pick(array_merge($categories, [$categories[0], $categories[0], $categories[3]])),
        'priority' => pick([1, 2, 2, 3, 3, 3, 3, 4, 4, 5, 6]),
        '_users_id_requester' => pick($requesters), 'slas_id_ttr' => $sla,
    ];
    if ($who > 10 && $who <= 18) {
        $input['_groups_id_assign'] = pick([$desk, $field]);
    } elseif ($who > 18) {
        $first = mt_rand(0, 5);
        $input['_users_id_assign'] = $who <= 30 ? [$technicians[$first], $technicians[($first + 1) % 6]] : [$technicians[$first]];
        if ($who > 30 && $who <= 36) {
            $input['_groups_id_assign'] = $desk;
        }
    }
    $id = make(Ticket::class, $input);
    $made['tickets']++;

    $resolve = chance($age > 21 ? 98 : ($age > 6 ? 75 : 30));
    $solved = $start + (chance(62) ? between((int) ($limit * 0.1), (int) ($limit * 0.9)) : between((int) ($limit * 1.1), (int) ($limit * 2.8)));
    $resolve = $resolve && $solved < $now - 120 && $who > 10;
    $end = $resolve ? $solved : $now - 120;
    if ($resolve && chance(25) || !$resolve && chance(18) && $end - $start > 600) {
        $from = $start + (int) (($end - $start) * 0.2);
        change($id, ['status' => Ticket::WAITING], $from);
        $made['waited']++;
        if ($resolve) {
            change($id, ['status' => Ticket::ASSIGNED], $from + (int) (($end - $from) * 0.6));
        }
    } elseif (!$resolve && $who > 18 && chance(15)) {
        change($id, ['status' => Ticket::PLANNED], $start + (int) (($end - $start) * 0.3));
    }
    if ($resolve) {
        change($id, ['status' => Ticket::SOLVED], $solved);
        $last = $solved;
        if (chance(9) && $solved + 7200 < $now - 120) {
            $back = between($solved + 3600, min($solved + 2 * 86400, $now - 3600));
            change($id, ['status' => Ticket::ASSIGNED], $back);
            $made['reopened']++;
            $again = $back + between(3600, 3 * 86400);
            $last = 0;
            if ($again < $now - 120 && chance(70)) {
                change($id, ['status' => Ticket::SOLVED], $again);
                $last = $again;
            }
        }
        if ($last && $last < $now - 3 * 86400 && chance(70)) {
            change($id, ['status' => Ticket::CLOSED], $last + between(86400, 2 * 86400));
        }
    }
    if (chance(4)) {
        clock(min($now - 60, $start + 3600));
        (new Ticket())->delete(['id' => $id]);
        $made['trashed']++;
    }
}

global $DB;
foreach (['glpi_tickets', 'glpi_tickets_users', 'glpi_groups_tickets'] as $table) {
    $made[$table] = countElementsInTable($table);
}
echo json_encode($made), PHP_EOL;
