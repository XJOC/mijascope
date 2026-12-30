<?php
// Starts GLPI from the command line and signs in as its own super-admin.
require '/var/www/glpi/vendor/autoload.php';

if (class_exists(\Glpi\Kernel\Kernel::class)) {
    // GLPI itself reads the global $kernel.
    $kernel = new \Glpi\Kernel\Kernel();
    $kernel->boot();
    Session::start();
} else {
    define('GLPI_ROOT', '/var/www/glpi');
    include GLPI_ROOT . '/inc/includes.php';
}
// GLPI 10 cleans what its web pages and API receive; do the same here.
function web(array $input): array
{
    return class_exists(\Glpi\Kernel\Kernel::class) ? $input : \Glpi\Toolbox\Sanitizer::sanitize($input);
}
function sign_in(): void
{
    $auth = new Auth();
    if (!$auth->login('glpi', 'glpi', true)) {
        throw new RuntimeException('GLPI refused the sign-in');
    }
    $_SESSION['glpilist_limit'] = 100000;
}
sign_in();
