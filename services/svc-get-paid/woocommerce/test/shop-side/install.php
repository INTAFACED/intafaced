<?php
// Test only: installs WordPress and WooCommerce into the empty database and sets a small shop up. `php install.php <wordpress folder>`
error_reporting( E_ALL & ~E_DEPRECATED );
list( $host, $port ) = explode( ':', getenv( 'SHOP_DB' ) );
$db = new mysqli( $host, 'root', '', '', (int) $port );
$db->query( 'CREATE DATABASE shop CHARACTER SET utf8mb4' );
$db->close();

$_SERVER['HTTP_HOST']   = parse_url( getenv( 'SHOP_URL' ), PHP_URL_HOST ) . ':' . parse_url( getenv( 'SHOP_URL' ), PHP_URL_PORT );
$_SERVER['REQUEST_URI'] = '/';
define( 'WP_INSTALLING', true );
require $argv[1] . '/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/upgrade.php';
require_once ABSPATH . 'wp-admin/includes/plugin.php';
wp_install( 'Test shop', 'owner', 'owner@example.com', false, '', 'test-only-password' );

$ok = activate_plugin( 'woocommerce/woocommerce.php' );
if ( is_wp_error( $ok ) ) {
	exit( $ok->get_error_message() );
}
WC_Install::install();
WC_Install::create_pages();
$ok = activate_plugin( 'intafaced-for-woocommerce/intafaced-for-woocommerce.php' );
if ( is_wp_error( $ok ) ) {
	exit( $ok->get_error_message() );
}
$options = array(
	'permalink_structure'                          => '/%postname%/',
	'woocommerce_coming_soon'                      => 'no',
	'woocommerce_default_country'                  => 'US:NY',
	'woocommerce_currency'                         => 'USD',
	'woocommerce_enable_guest_checkout'            => 'yes',
	'woocommerce_task_list_hidden'                 => 'yes',
	'woocommerce_custom_orders_table_enabled'      => 'yes',
	'woocommerce_custom_orders_table_data_sync_enabled' => 'no',
	// Otherwise WooCommerce turns the new order tables on by itself when somebody first opens the admin.
	'woocommerce_newly_installed'                  => 'yes',
	'woocommerce_onboarding_profile'               => array( 'skipped' => true ),
);
foreach ( $options as $name => $value ) {
	update_option( $name, $value );
}
delete_transient( '_wc_activation_redirect' );
wp_insert_post(
	array(
		'post_type'    => 'page',
		'post_status'  => 'publish',
		'post_name'    => 'classic-checkout',
		'post_title'   => 'Classic checkout',
		'post_content' => '[woocommerce_checkout]',
	)
);
echo 'installed';

