<?php
/**
 * Test only, never part of the plugin. Kills or breaks a request at a chosen moment, counts what really happened, and lets the test
 * look into the shop.
 */

$shop_folder = getenv( 'SHOP_FOLDER' );

add_filter( 'action_scheduler_allow_async_request_runner', '__return_false' );

// The app of a walk stands on this machine, under a name that leads nowhere and with a certificate of its own.
if ( getenv( 'SHOP_APP_HOST' ) ) {
	add_action(
		'http_api_curl',
		static function ( $curl, $args, $url ) {
			if ( parse_url( $url, PHP_URL_HOST ) === getenv( 'SHOP_APP_HOST' ) ) {
				curl_setopt( $curl, CURLOPT_CONNECT_TO, array( '::' . getenv( 'SHOP_APP_DOOR' ) ) );
				curl_setopt( $curl, CURLOPT_SSL_VERIFYPEER, false );
				curl_setopt( $curl, CURLOPT_SSL_VERIFYHOST, 0 );
			}
		},
		10,
		3
	);
}

// No mail leaves this computer. Each one is written down instead.
add_filter(
	'pre_wp_mail',
	static function ( $sent, $mail ) use ( $shop_folder ) {
		file_put_contents( "$shop_folder/mail.log", $mail['subject'] . "\n", FILE_APPEND | LOCK_EX );
		return true;
	},
	10,
	2
);
add_filter(
	'woocommerce_logger_log_message',
	static function ( $message, $level, $context ) {
		if ( 'intafaced' === ( $context['source'] ?? '' ) || 'error' === $level || 'critical' === $level ) {
			error_log( "shop log: $message" );
		}
		return $message;
	},
	10,
	3
);
// When a message with a good signature reached the plugin, before it takes the order's lock. In milliseconds.
add_filter(
	'pre_update_option_intafaced_last_message',
	static function ( $value ) use ( $shop_folder ) {
		file_put_contents( "$shop_folder/arrived.log", (int) ( microtime( true ) * 1000 ) . "\n", FILE_APPEND | LOCK_EX );
		return $value;
	}
);
// Outside the database, so that a rollback can't hide that it ran twice.
add_action(
	'woocommerce_payment_complete',
	static function ( $order_id ) use ( $shop_folder ) {
		file_put_contents( "$shop_folder/payment_complete.log", "$order_id\n", FILE_APPEND | LOCK_EX );
	}
);

/*
 * trap.json: { "where": part of the address, "at": "write" | "query" | "before_http" | "after_http" | "hook", "match": text, "nth": 1,
 * "how": "kill" | "throw" }. Works once. "write" counts the changes made after the plugin has opened its transaction.
 */
$shop_trap = is_file( "$shop_folder/trap.json" ) ? json_decode( file_get_contents( "$shop_folder/trap.json" ), true ) : null;
if ( $shop_trap && false !== strpos( $_SERVER['REQUEST_URI'] ?? '', $shop_trap['where'] ) ) {
	$shop_spring = static function ( string $what ) use ( $shop_folder, $shop_trap ) {
		static $seen = 0;
		if ( ++$seen !== $shop_trap['nth'] ) {
			return;
		}
		rename( "$shop_folder/trap.json", "$shop_folder/sprung.json" );
		file_put_contents( "$shop_folder/sprung.log", substr( preg_replace( '/\s+/', ' ', $what ), 0, 150 ) . "\n", FILE_APPEND );
		if ( 'throw' === $shop_trap['how'] ) {
			throw new Error( 'broken by the test' );
		}
		// The process ends here, with nothing cleaned up.
		posix_kill( getmypid(), 9 );
	};
	switch ( $shop_trap['at'] ) {
		case 'write':
			add_filter(
				'query',
				static function ( $sql ) use ( $shop_spring ) {
					static $open = false;
					if ( $open && preg_match( '/^\s*(INSERT|UPDATE|DELETE|REPLACE|RELEASE SAVEPOINT|COMMIT)/i', $sql ) ) {
						$shop_spring( $sql );
					}
					$open = $open || 'SAVEPOINT intafaced' === $sql;
					return $sql;
				}
			);
			break;
		case 'query':
			add_filter(
				'query',
				static function ( $sql ) use ( $shop_spring, $shop_trap ) {
					if ( false !== strpos( $sql, $shop_trap['match'] ) ) {
						$shop_spring( $sql );
					}
					return $sql;
				}
			);
			break;
		case 'hook':
			add_action(
				$shop_trap['match'],
				static function () use ( $shop_spring, $shop_trap ) {
					$shop_spring( $shop_trap['match'] );
				},
				99
			);
			break;
		case 'before_http':
			add_filter(
				'pre_http_request',
				static function ( $answer, $args, $url ) use ( $shop_spring ) {
					$shop_spring( "before $url" );
					return $answer;
				},
				10,
				3
			);
			break;
		case 'after_http':
			add_filter(
				'http_response',
				static function ( $answer, $args, $url ) use ( $shop_spring ) {
					$shop_spring( "after $url" );
					return $answer;
				},
				10,
				3
			);
			break;
	}
}

$shop_ops = array(
	'add_product'  => static function ( $a ) {
		$product = new WC_Product_Simple();
		$product->set_name( $a['name'] );
		$product->set_regular_price( $a['price'] );
		$product->set_virtual( true );
		$product->set_manage_stock( true );
		$product->set_stock_quantity( $a['stock'] );
		return array( 'id' => $product->save() );
	},
	'stock'        => static function ( $a ) {
		global $wpdb;
		return array( 'stock' => (float) $wpdb->get_var( $wpdb->prepare( "SELECT meta_value FROM $wpdb->postmeta WHERE post_id = %d AND meta_key = '_stock'", $a['id'] ) ) );
	},
	'order'        => static function ( $a ) use ( $shop_folder ) {
		$order = wc_get_order( $a['id'] );
		$log   = is_file( "$shop_folder/payment_complete.log" ) ? file( "$shop_folder/payment_complete.log", FILE_IGNORE_NEW_LINES ) : array();
		$refunds = wc_get_orders( array( 'type' => 'shop_order_refund', 'parent' => $order->get_id(), 'return' => 'ids', 'limit' => -1 ) );
		sort( $refunds );
		return array(
			'status'          => $order->get_status(),
			'total'           => $order->get_total(),
			'currency'        => $order->get_currency(),
			'paid'            => null !== $order->get_date_paid(),
			'transactionId'   => $order->get_transaction_id(),
			'stockReduced'    => (bool) $order->get_data_store()->get_stock_reduced( $order->get_id() ),
			'notes'           => array_map(
				static function ( $note ) {
					return $note->content;
				},
				array_reverse( wc_get_order_notes( array( 'order_id' => $order->get_id() ) ) )
			),
			// In the order they were booked. WooCommerce sorts by the second, and several fall into one.
			'refunds'         => array_map(
				static function ( $id ) {
					return wc_format_decimal( wc_get_order( $id )->get_amount(), 2 );
				},
				$refunds
			),
			'record'          => $order->get_meta( '_intafaced' ),
			'next'            => $order->get_meta( '_intafaced_next' ),
			'paymentComplete' => count( array_keys( $log, (string) $order->get_id(), true ) ),
		);
	},
	'status'       => static function ( $a ) {
		return array( 'ok' => wc_get_order( $a['id'] )->update_status( $a['status'] ) );
	},
	'add_fee'      => static function ( $a ) {
		$order = wc_get_order( $a['id'] );
		$fee   = new WC_Order_Item_Fee();
		$fee->set_name( 'Extra' );
		$fee->set_total( $a['amount'] );
		$fee->set_tax_status( 'none' );
		$order->add_item( $fee );
		$order->calculate_totals( false );
		return array( 'total' => $order->get_total() );
	},
	'set_total'    => static function ( $a ) {
		$order = wc_get_order( $a['id'] );
		$order->set_total( $a['total'] );
		$order->save();
		return array( 'total' => $order->get_total() );
	},
	/** The gateway alone, as another plugin or the classic page for paying an order calls it. */
	'process_payment' => static function ( $a ) {
		try {
			return WC()->payment_gateways()->payment_gateways()['intafaced']->process_payment( $a['id'] );
		} catch ( Exception $e ) {
			return array( 'error' => $e->getMessage() );
		}
	},
	'method'       => static function ( $a ) {
		$order = wc_get_order( $a['id'] );
		$order->set_payment_method( $a['method'] );
		$order->save();
		return array();
	},
	'manual_refund' => static function ( $a ) {
		$refund = wc_create_refund( array( 'order_id' => $a['id'], 'amount' => $a['amount'] ) );
		return array( 'ok' => ! is_wp_error( $refund ) );
	},
	'option'       => static function ( $a ) {
		update_option( $a['name'], $a['value'] );
		return array();
	},
	'get_option'   => static function ( $a ) {
		return array( 'value' => get_option( $a['name'] ) );
	},
	/** Makes it the turn of these orders, before all others, or of a number that is no order at all. */
	'make_due'     => static function ( $a ) {
		global $wpdb;
		foreach ( $a['ids'] as $i => $id ) {
			$wpdb->delete( $wpdb->prefix . 'wc_orders_meta', array( 'order_id' => $id, 'meta_key' => '_intafaced_next' ) );
			$wpdb->delete( $wpdb->postmeta, array( 'post_id' => $id, 'meta_key' => '_intafaced_next' ) );
			$legacy = ! Automattic\WooCommerce\Utilities\OrderUtil::custom_orders_table_usage_is_enabled();
			$wpdb->insert( $legacy ? $wpdb->postmeta : $wpdb->prefix . 'wc_orders_meta', array( $legacy ? 'post_id' : 'order_id' => $id, 'meta_key' => '_intafaced_next', 'meta_value' => (string) ( time() - MONTH_IN_SECONDS + $i ) ) );
		}
		return array();
	},
	/** As Action Scheduler runs it. Gives how the action ended. */
	'sweep'        => static function () {
		$id = as_enqueue_async_action( 'intafaced_sweep', array(), 'test' );
		ActionScheduler_QueueRunner::instance()->process_action( $id, 'test' );
		return array( 'status' => ActionScheduler::store()->get_status( $id ) );
	},
	'scheduled'    => static function () {
		return array( 'yes' => as_has_scheduled_action( 'intafaced_sweep' ) );
	},
	/** WooCommerce's own cancelling of unpaid orders, as if they were `minutes` old. */
	'time_out'     => static function ( $a ) {
		global $wpdb;
		foreach ( $a['ids'] as $id ) {
			$old = gmdate( 'Y-m-d H:i:s', time() - 2 * HOUR_IN_SECONDS );
			$wpdb->update( $wpdb->prefix . 'wc_orders', array( 'date_updated_gmt' => $old ), array( 'id' => $id ) );
			$wpdb->update( $wpdb->posts, array( 'post_modified' => $old, 'post_modified_gmt' => $old ), array( 'ID' => $id ) );
		}
		wc_cancel_unpaid_orders();
		return array();
	},
	/** Pretends the time to pay ended long ago. */
	'payment_over' => static function ( $a ) {
		$order            = wc_get_order( $a['id'] );
		$record           = $order->get_meta( '_intafaced' );
		$record['before'] = time() - 2 * HOUR_IN_SECONDS;
		$order->update_meta_data( '_intafaced', $record );
		$order->save_meta_data();
		return array();
	},
	/** As if the customer had last reloaded the page a while ago. */
	'ask_again'    => static function ( $a ) {
		delete_transient( 'intafaced_asked_' . $a['id'] );
		return array();
	},
	/** Another customer's request that sits on the product's stock until the test lets go. */
	'hold_stock'   => static function ( $a ) use ( $shop_folder ) {
		global $wpdb;
		$wpdb->query( 'START TRANSACTION' );
		$wpdb->query( $wpdb->prepare( "UPDATE $wpdb->postmeta SET meta_value = meta_value + 0 WHERE post_id = %d AND meta_key = '_stock'", $a['id'] ) );
		touch( "$shop_folder/holding" );
		for ( $i = 0; $i < 300 && ! is_file( "$shop_folder/let-go" ); $i++ ) {
			clearstatcache();
			usleep( 100000 );
		}
		$wpdb->query( 'ROLLBACK' );
		return array();
	},
	'uninstall'    => static function () {
		require_once ABSPATH . 'wp-admin/includes/plugin.php';
		require_once ABSPATH . 'wp-admin/includes/file.php';
		$plugin = 'intafaced-for-woocommerce/intafaced-for-woocommerce.php';
		deactivate_plugins( $plugin );
		$scheduled = as_has_scheduled_action( 'intafaced_sweep' );
		uninstall_plugin( $plugin );
		return array(
			'scheduled' => $scheduled,
			'left'      => array_filter( array( get_option( 'intafaced_key' ), get_option( 'woocommerce_intafaced_settings' ) ) ),
		);
	},
	'features'     => static function () {
		$plugin = 'intafaced-for-woocommerce/intafaced-for-woocommerce.php';
		$all    = Automattic\WooCommerce\Utilities\FeaturesUtil::get_compatible_features_for_plugin( $plugin );
		return array(
			'compatible' => $all['compatible'],
			'hpos'       => Automattic\WooCommerce\Utilities\OrderUtil::custom_orders_table_usage_is_enabled(),
		);
	},
);

add_action(
	'rest_api_init',
	static function () use ( $shop_ops ) {
		foreach ( $shop_ops as $name => $work ) {
			register_rest_route(
				'shop-test/v1',
				"/$name",
				array(
					'methods'             => 'POST',
					'permission_callback' => static function ( $request ) {
						return hash_equals( getenv( 'SHOP_TOKEN' ), (string) $request->get_header( 'x-test-token' ) );
					},
					'callback'            => static function ( $request ) use ( $work ) {
						return (object) $work( (array) $request->get_json_params() );
					},
				)
			);
		}
	}
);

