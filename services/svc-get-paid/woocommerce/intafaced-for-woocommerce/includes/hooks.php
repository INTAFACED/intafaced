<?php
/**
 * Where WordPress and WooCommerce call us, and the address for signed messages.
 *
 * @package Intafaced
 */

namespace Intafaced;

defined( 'ABSPATH' ) || exit;

final class Hooks {

	const LAST_MESSAGE = 'intafaced_last_message';

	public static function register(): void {
		add_filter(
			'woocommerce_payment_gateways',
			static function ( $gateways ) {
				$gateways[] = Gateway::class;
				return $gateways;
			}
		);
		add_action(
			'woocommerce_blocks_payment_method_type_registration',
			static function ( $registry ) {
				require_once __DIR__ . '/blocks.php';
				$registry->register( new Blocks() );
			}
		);
		add_action(
			'rest_api_init',
			static function () {
				register_rest_route(
					'intafaced/v1',
					'/message',
					array(
						'methods'             => 'POST',
						'permission_callback' => array( self::class, 'is_signed' ),
						'callback'            => array( self::class, 'message' ),
					)
				);
			}
		);
		add_action( 'woocommerce_order_status_cancelled', array( Orders::class, 'cancelled' ) );
		add_filter( 'woocommerce_cancel_unpaid_order', array( self::class, 'may_time_out' ), 10, 2 );
		add_action( 'template_redirect', array( Orders::class, 'buyer_is_back' ), 5 );
		add_action( 'woocommerce_thankyou_' . GATEWAY, array( self::class, 'thank_you' ) );
		add_action( 'woocommerce_admin_order_data_after_order_details', array( self::class, 'order_screen' ) );
		add_action( SWEEP, array( Orders::class, 'sweep' ) );
		add_action( 'action_scheduler_ensure_recurring_actions', array( self::class, 'schedule' ) );
	}

	/** WooCommerce gives up on a repeating action that failed several times, so this is called again now and then. */
	public static function schedule(): void {
		if ( ! as_has_scheduled_action( SWEEP ) ) {
			as_schedule_recurring_action( time() + MINUTE_IN_SECONDS, 5 * MINUTE_IN_SECONDS, SWEEP, array(), 'intafaced', true );
		}
	}

	/**
	 * `x-get-paid-signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`.
	 *
	 * @return true|\WP_Error
	 */
	public static function is_signed( \WP_REST_Request $request ) {
		$secret = Client::message_secret();
		$header = (string) $request->get_header( 'x-get-paid-signature' );
		$good   = '' !== $secret && preg_match( '/^t=(\d{1,12}),v1=([0-9a-f]{64})\z/', $header, $m )
			&& hash_equals( hash_hmac( 'sha256', $m[1] . '.' . $request->get_body(), $secret ), $m[2] )
			&& abs( time() - (int) $m[1] ) <= 300;
		return $good ? true : new \WP_Error( 'intafaced_bad_signature', 'The signature is wrong or too old.', array( 'status' => 401 ) );
	}

	/**
	 * The message is only a reason to look: what it says is never applied, the order is read from INTAFACED itself. Any answer but 200
	 * makes it come again.
	 */
	public static function message( \WP_REST_Request $request ): \WP_REST_Response {
		update_option( self::LAST_MESSAGE, time(), false );
		$body  = json_decode( $request->get_body(), true );
		$order = is_array( $body ) ? ( $body['order'] ?? null ) : null;
		if ( ! is_array( $order ) || ! is_string( $order['order'] ?? null ) || ! is_int( $order['version'] ?? null ) ) {
			return new \WP_REST_Response( array( 'result' => 'not_understood' ), 400 );
		}
		if ( ! preg_match( '/^(\d{1,18})-/', $order['order'], $m ) ) {
			return new \WP_REST_Response( array( 'result' => 'not_ours' ) );
		}
		try {
			return new \WP_REST_Response( array( 'result' => Orders::sync( (int) $m[1], $order['order'], $order['version'] ) ) );
		} catch ( \Throwable $e ) {
			Orders::log( "A message for order {$m[1]} could not be handled: {$e->getMessage()}" );
			return new \WP_REST_Response( array( 'result' => 'try_again' ), 503 );
		}
	}

	/** WooCommerce cancels unpaid orders after a while. Not while the customer may still pay, and never while a payment is on its way. */
	public static function may_time_out( $cancel, $order ) {
		$record = $order instanceof \WC_Order && GATEWAY === $order->get_payment_method() ? Store::record( $order ) : null;
		return $record && '' !== $record['code'] && ( '0' !== $record['received'] || time() < $record['before'] + HOUR_IN_SECONDS ) ? false : $cancel;
	}

	public static function thank_you( $order_id ): void {
		$order  = wc_get_order( $order_id );
		$record = $order instanceof \WC_Order ? Store::record( $order ) : null;
		if ( ! $record || $order->is_paid() ) {
			return;
		}
		if ( '0' !== $record['received'] && Amount::compare( $record['returned'], $record['received'] ) >= 0 ) {
			echo '<p>' . esc_html__( 'The shop has sent your payment back.', 'intafaced-for-woocommerce' ) . '</p>';
		} elseif ( '0' !== $record['received'] ) {
			$text = $order->has_status( 'on-hold' )
				? __( 'Your payment has arrived, and the shop is looking at it. Please do not pay again. The shop will contact you.', 'intafaced-for-woocommerce' )
				: __( 'Your payment has arrived. It is being confirmed, which takes a few minutes. You don’t have to do anything.', 'intafaced-for-woocommerce' );
			echo '<p>' . esc_html( $text ) . '</p>';
		} elseif ( $order->has_status( 'pending' ) && '' !== $record['url'] ) {
			echo '<p>' . esc_html__( 'We are waiting for your payment. If you have paid, it shows here within a few minutes.', 'intafaced-for-woocommerce' ) . ' <a href="' . esc_url( $record['url'] ) . '">' . esc_html__( 'Open the payment page', 'intafaced-for-woocommerce' ) . '</a></p>';
		}
	}

	/** On the order in the admin, where a refund button would be. */
	public static function order_screen( $order ): void {
		$record = $order instanceof \WC_Order ? Store::record( $order ) : null;
		if ( ! $record || ! current_user_can( 'edit_shop_orders' ) ) {
			return;
		}
		$settings = (array) get_option( 'woocommerce_' . GATEWAY . '_settings', array() );
		echo '<p class="form-field form-field-wide"><strong>INTAFACED</strong><br>';
		/* translators: 1: amount arrived, 2: amount asked for, 3: amount refunded */
		echo esc_html( sprintf( __( '$%1$s of $%2$s arrived, $%3$s refunded.', 'intafaced-for-woocommerce' ), Amount::dollars( $record['received'] ), Amount::dollars( $record['amount'] ), Amount::dollars( $record['returned'] ) ) ) . '<br>';
		echo esc_html__( 'You send refunds from your own wallet, in INTAFACED. They show up here by themselves.', 'intafaced-for-woocommerce' );
		echo ' <a href="' . esc_url( (string) ( $settings['address'] ?? '' ) . '/my/get-paid' ) . '" target="_blank" rel="noopener">' . esc_html__( 'Open INTAFACED', 'intafaced-for-woocommerce' ) . '</a></p>';
	}
}
