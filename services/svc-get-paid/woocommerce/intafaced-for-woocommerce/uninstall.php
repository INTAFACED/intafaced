<?php
/**
 * Removes the settings and the key. What was written on orders stays: it is the shop's record of its payments.
 *
 * @package Intafaced
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

delete_option( 'woocommerce_intafaced_settings' );
delete_option( 'intafaced_key' );
delete_option( 'intafaced_last_message' );
