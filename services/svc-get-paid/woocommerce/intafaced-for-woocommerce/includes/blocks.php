<?php
/**
 * The same way to pay in the block checkout.
 *
 * @package Intafaced
 */

namespace Intafaced;

use Automattic\WooCommerce\Blocks\Payments\Integrations\AbstractPaymentMethodType;

defined( 'ABSPATH' ) || exit;

final class Blocks extends AbstractPaymentMethodType {

	protected $name = GATEWAY;

	public function initialize() {}

	public function is_active() {
		$gateway = WC()->payment_gateways()->payment_gateways()[ GATEWAY ] ?? null;
		return $gateway && $gateway->is_available();
	}

	public function get_payment_method_script_handles() {
		$handle = 'intafaced-blocks';
		wp_register_script( $handle, plugins_url( '../assets/blocks.js', __FILE__ ), array( 'wc-blocks-registry', 'wc-settings', 'wp-element' ), '0.1.0', true );
		return array( $handle );
	}

	public function get_payment_method_data() {
		return array(
			'title'       => Gateway::name(),
			'description' => Gateway::about(),
			'supports'    => $this->get_supported_features(),
		);
	}
}

