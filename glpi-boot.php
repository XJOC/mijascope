<?php
// Starts GLPI from the command line and signs in as its own super-admin.
require '/var/www/glpi/vendor/autoload.php';

$kernel = new \Glpi\Kernel\Kernel();
$kernel->boot();
Session::start();
function sign_in(): void
{
    $auth = new Auth();
    if (!$auth->login('glpi', 'glpi', true)) {
        throw new RuntimeException('GLPI refused the sign-in');
    }
    $_SESSION['glpilist_limit'] = 100000;
}
sign_in();
