<?php
/**
 * Plugin Name: INTAFACED for WooCommerce
 * Description: Customers pay in digital dollars, straight into your own wallet. The order turns to paid by itself. No fee.
 * Version: 0.1.0
 * Requires at least: 7.1
 * Requires PHP: 7.4
 * Requires Plugins: woocommerce
 * WC requires at least: 11.4
 * WC tested up to: 11.4
 * Text Domain: intafaced-for-woocommerce
 *
 * @package Intafaced
 */

namespace Intafaced;

defined( 'ABSPATH' ) || exit;

const GATEWAY = 'intafaced';
/** The one key. Apart from the settings, because WooCommerce shows those on its page and in its API. */
const SECRET = 'intafaced_key';
const SWEEP  = 'intafaced_sweep';

add_action(
	'before_woocommerce_init',
	static function () {
		foreach ( array( 'custom_order_tables', 'cart_checkout_blocks' ) as $feature ) {
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( $feature, __FILE__, true );
		}
	}
);

add_action(
	'plugins_loaded',
	static function () {
		if ( ! class_exists( 'WooCommerce' ) ) {
			return;
		}
		foreach ( array( 'amount', 'client', 'store', 'effects', 'orders', 'gateway', 'hooks' ) as $file ) {
			require_once __DIR__ . '/includes/' . $file . '.php';
		}
		Hooks::register();
	}
);

register_deactivation_hook(
	__FILE__,
	static function () {
		if ( function_exists( 'as_unschedule_all_actions' ) ) {
			as_unschedule_all_actions( SWEEP );
		}
	}
);
