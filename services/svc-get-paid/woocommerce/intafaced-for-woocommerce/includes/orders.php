<?php
/**
 * An order between the shop and INTAFACED: ask for its payment, follow it, end it.
 *
 * @package Intafaced
 */

namespace Intafaced;

defined( 'ABSPATH' ) || exit;

final class Orders {

	const NOT_FOUND = 'get_paid.not_found';
	/** Somebody has paid it or is paying it, so it can't be ended. */
	const TOO_LATE = 'get_paid.over';

	/**
	 * Asks for the payment, or finds the one asked for before. Gives the address the customer goes to. What it throws is written for the
	 * customer.
	 */
	public static function start( int $order_id, int $minutes, string $return_url ): string {
		try {
			return Store::locked(
				$order_id,
				20,
				static function () use ( $order_id, $minutes, $return_url ) {
					return self::start_locked( $order_id, $minutes, $return_url );
				}
			);
		} catch ( \RuntimeException $e ) {
			self::log( "Order $order_id could not be started: {$e->getMessage()}" );
		}
		throw new \Exception( esc_html__( 'The payment could not be started. This is not your fault, and nothing was charged. Please try again in a few minutes or choose another way to pay.', 'intafaced-for-woocommerce' ) );
	}

	private static function start_locked( int $order_id, int $minutes, string $return_url ): string {
		$order = Store::fresh( $order_id );
		if ( ! $order ) {
			throw new \RuntimeException( 'There is no such order.' );
		}
		if ( $order->is_paid() ) {
			return $return_url;
		}
		if ( Client::CURRENCY !== $order->get_currency() ) {
			/* translators: %s: currency */
			throw new \Exception( esc_html( sprintf( __( 'Prices in %s cannot be paid this way. Please choose another way to pay.', 'intafaced-for-woocommerce' ), $order->get_currency() ) ) );
		}
		$amount = Amount::clean( (string) $order->get_total( 'edit' ) );
		if ( null === $amount || '0' === $amount || Amount::places( $amount ) > 2 ) {
			throw new \Exception( esc_html__( 'This amount cannot be paid this way: it has to be in whole cents. Please choose another way to pay.', 'intafaced-for-woocommerce' ) );
		}

		$client  = Client::saved();
		$record  = Store::record( $order );
		$attempt = $record['attempt'] ?? 0;
		$earlier = $record['earlier'] ?? array();
		if ( $record && $record['amount'] !== $amount ) {
			self::retire( $client, $order, $record );
			$earlier += self::ended( $record );
			$record   = null;
		}
		// The second round is for an order whose time is over: the customer gets a new one.
		for ( $round = 0; $round < 2; $round++ ) {
			if ( ! $record ) {
				$record            = self::ask( $order, ++$attempt, $amount, $minutes, $return_url );
				$record['earlier'] = $earlier;
				Store::save( $order, $record );
			}
			$now = $client->create( $record['body'] );
			if ( 'over' === $now['state'] ) {
				$record['code'] = $now['code'];
				$earlier       += self::ended( $record );
				$record         = null;
				continue;
			}
			$record['code']   = $now['code'];
			$record['url']    = $client->page( $now['code'] );
			$record['before'] = $now['before'];
			Store::save( $order, $record, time() + 5 * MINUTE_IN_SECONDS );
			Hooks::schedule();
			if ( 'received' === $now['state'] || 'paid' === $now['state'] ) {
				// Somebody already paid it. Never send them to pay again.
				try {
					self::sync( $order_id );
				} catch ( \RuntimeException $e ) {
					self::log( "Order $order_id is paid but could not be updated yet: {$e->getMessage()}" );
				}
				return $return_url;
			}
			return $record['url'];
		}
		throw new \RuntimeException( 'Every new order is over at once.' );
	}

	/** What we are about to ask for. Stored before asking, so that a repeat asks for exactly the same. */
	private static function ask( \WC_Order $order, int $attempt, string $amount, int $minutes, string $return_url ): array {
		// The order's secret key is in it, so a shop whose order numbers start again never meets an old order.
		$reference = $order->get_id() . '-' . substr( hash( 'sha256', $order->get_order_key() ), 0, 8 ) . ( $attempt > 1 ? "-$attempt" : '' );
		/* translators: %s: order number */
		$title = mb_substr( sprintf( __( 'Order %s', 'intafaced-for-woocommerce' ), $order->get_order_number() ), 0, 60 );
		return array(
			'order'     => $order->get_id(),
			'attempt'   => $attempt,
			'reference' => $reference,
			'amount'    => $amount,
			'made'      => time(),
			'body'      => (string) wp_json_encode(
				array(
					'order'   => $reference,
					'title'   => $title,
					'amount'  => $amount,
					'minutes' => $minutes,
					'back'    => $return_url,
				)
			),
			'code'      => '',
			'url'       => '',
			'before'    => 0,
			'version'   => -1,
			'state'     => '',
			'received'  => '0',
			'returned'  => '0',
			'paid'      => false,
			'held_from' => '',
			'asked'     => false,
			'told'      => false,
			'lost'      => false,
		);
	}

	/** What we keep of a payment request that another one replaced. Somebody may still have paid it. */
	private static function ended( array $record ): array {
		$kept = array( 'amount', 'version', 'state', 'received', 'returned' );
		return '' === $record['code'] ? array() : array( $record['reference'] => array_intersect_key( $record, array_flip( $kept ) ) );
	}

	/** INTAFACED doesn't know this payment under our key. Tells a person, once. */
	private static function lost( \WC_Order $order, array $record ): array {
		if ( ! $record['lost'] ) {
			/* translators: %s: reference */
			$order->add_order_note( sprintf( __( 'INTAFACED does not know the payment request %s under the key saved here, so this order no longer hears about money for it. This happens when the shop was connected a second time. Look for it in INTAFACED by hand before you deliver or cancel.', 'intafaced-for-woocommerce' ), $record['reference'] ) );
			$record['lost'] = true;
		}
		return $record;
	}

	/** Ends it there. False when somebody has paid it or is paying it right now; `$now` is then how it stands. */
	private static function end( Client $client, array $record, ?array &$now = null ): bool {
		try {
			$now = $client->end( $record['reference'], $record['amount'] );
		} catch ( Refused $e ) {
			if ( self::TOO_LATE !== $e->why ) {
				throw $e;
			}
			$now = $client->read( $record['reference'], $record['amount'] );
		}
		return 'over' === $now['state'];
	}

	/** The price changed, so nobody may pay the earlier amount any more. */
	private static function retire( Client $client, \WC_Order $order, array $record ): void {
		try {
			if ( self::end( $client, $record ) ) {
				if ( '' !== $record['code'] ) {
					/* translators: %s: amount */
					$order->add_order_note( sprintf( __( 'The total changed. The earlier payment request over $%s was ended.', 'intafaced-for-woocommerce' ), Amount::dollars( $record['amount'] ) ) );
				}
				return;
			}
		} catch ( Refused $e ) {
			if ( self::NOT_FOUND !== $e->why ) {
				throw $e;
			}
			if ( '' !== $record['code'] ) {
				self::lost( $order, $record );
			}
			return;
		}
		/* translators: %s: amount */
		$order->add_order_note( sprintf( __( 'The customer wanted to pay again after the total changed, but the earlier total of $%s is paid or being paid. No second payment was started. Decide in INTAFACED.', 'intafaced-for-woocommerce' ), Amount::dollars( $record['amount'] ) ) );
		throw new \Exception( esc_html__( 'A payment for this order has already arrived or is on its way. Please do not pay again. The shop will contact you.', 'intafaced-for-woocommerce' ) );
	}

	/**
	 * Asks for the state of an order and applies it, if it is newer than what was applied before.
	 *
	 * @param int         $order_id  The WooCommerce order.
	 * @param string|null $reference The payment request: the one we wait for, or an earlier one of this order.
	 * @param int|null    $version   From a message: its number.
	 * @param int         $wait      Seconds to wait for another request that works on this order.
	 * @param int         $timeout   Seconds to wait for INTAFACED.
	 * @return string "applied", "known" or "not_ours".
	 */
	public static function sync( int $order_id, ?string $reference = null, ?int $version = null, int $wait = 8, int $timeout = 15 ): string {
		return Store::locked(
			$order_id,
			$wait,
			static function () use ( $order_id, $reference, $version, $timeout ) {
				$order     = Store::fresh( $order_id );
				$record    = $order ? Store::record( $order ) : null;
				$reference = $reference ?? $record['reference'] ?? '';
				$current   = $record && $reference === $record['reference'] && '' !== $record['code'];
				$known     = $current ? $record : ( $record['earlier'][ $reference ] ?? null );
				if ( ! $known ) {
					return 'not_ours';
				}
				if ( null !== $version && $version <= $known['version'] ) {
					return 'known';
				}
				try {
					$now = Client::saved( $timeout )->read( $reference, $known['amount'] );
				} catch ( Refused $e ) {
					if ( self::NOT_FOUND !== $e->why ) {
						throw $e;
					}
					if ( $current ) {
						Store::save( $order, self::lost( $order, $record ) );
					}
					return 'not_ours';
				}
				if ( null !== $version && $now['version'] < $version ) {
					throw new Unreachable( 'INTAFACED is behind its own message.' );
				}
				if ( $now['version'] <= $known['version'] ) {
					return 'known';
				}
				try {
					Store::all_or_nothing(
						static function () use ( $order, $record, $now, $current ) {
							Store::save( $order, $current ? Effects::apply( $order, $record, $now ) : Effects::earlier( $order, $record, $now ) );
						}
					);
				} finally {
					Store::forget( $order_id );
				}
				return 'applied';
			}
		);
	}

	/** WooCommerce cancelled an order. If this fails, the sweep tells INTAFACED. */
	public static function cancelled( $order_id ): void {
		$order_id = (int) $order_id;
		if ( Store::is_held( $order_id ) ) {
			return; // That was us: it is known there.
		}
		$order = wc_get_order( $order_id );
		if ( ! $order instanceof \WC_Order || ! Store::record( $order ) ) {
			return;
		}
		$order->update_meta_data( Store::NEXT, (string) time() );
		$order->save_meta_data();
		Hooks::schedule();
		static $down = false;
		if ( $down ) {
			return; // Many are cancelled at once, and it doesn't answer. Don't wait for each.
		}
		try {
			Store::locked(
				$order_id,
				3,
				static function () use ( $order_id ) {
					self::tell_cancelled( $order_id, 5 );
				}
			);
		} catch ( \RuntimeException $e ) {
			$down = $e instanceof Unreachable;
			self::log( "INTAFACED does not know yet that order $order_id was cancelled: {$e->getMessage()}" );
		}
	}

	/** Under the lock. Also ends the payment of an order that is being paid in another way. */
	private static function tell_cancelled( int $order_id, int $timeout ): void {
		$order  = Store::fresh( $order_id );
		$record = $order ? Store::record( $order ) : null;
		if ( ! $record || '' === $record['code'] || $record['told'] || 'over' === $record['state'] ) {
			return;
		}
		$cancelled = $order->has_status( 'cancelled' );
		if ( ! $cancelled && ( GATEWAY === $order->get_payment_method() || $record['paid'] ) ) {
			return;
		}
		$now = null;
		try {
			$ended = self::end( Client::saved( $timeout ), $record, $now );
		} catch ( Refused $e ) {
			if ( self::NOT_FOUND !== $e->why ) {
				throw $e;
			}
			$record = self::lost( $order, $record );
			$ended  = true;
		}
		if ( ! $ended && '0' === $now['received'] ) {
			return; // Somebody is paying right now. The sweep asks again.
		}
		if ( ! $ended && $cancelled ) {
			$order->add_order_note( __( 'This order was cancelled here, but money has arrived for it. Nothing was refunded. Decide: deliver after all, or refund it in INTAFACED.', 'intafaced-for-woocommerce' ) );
		}
		$record['told'] = true;
		Store::save( $order, $record );
	}

	/** Asks about the orders whose turn it is, a few at a time. One that fails goes to the end of the line and stops nobody. */
	public static function sweep(): void {
		$until = time() + 20;
		foreach ( Store::due( 20 ) as $order_id ) {
			if ( time() >= $until ) {
				return;
			}
			try {
				Store::locked(
					$order_id,
					0,
					static function () use ( $order_id ) {
						// First of all, so that even an order that ends this process has had its turn.
						Store::postpone( $order_id, 5 * MINUTE_IN_SECONDS );
						$order  = Store::fresh( $order_id );
						$record = $order ? Store::record( $order ) : null;
						$asked  = $record && ( '' !== $record['code'] || $record['earlier'] );
						if ( ! $asked || time() > max( $record['before'], $record['made'] ) + 30 * DAY_IN_SECONDS ) {
							Store::stop_asking( $order_id );
							return;
						}
						Store::postpone( $order_id, self::pause( $record ) );
						self::tell_cancelled( $order_id, 10 );
						foreach ( array( null, ...array_map( 'strval', array_keys( $record['earlier'] ) ) ) as $reference ) {
							self::sync( $order_id, $reference, null, 0, 10 );
						}
					}
				);
			} catch ( \Throwable $e ) {
				self::log( "Order $order_id could not be checked: {$e->getMessage()}" );
			}
		}
	}

	/** Often while a customer may be paying, then ever more rarely: by then this only catches a message that got lost. */
	private static function pause( array $record ): int {
		$age     = max( 5 * MINUTE_IN_SECONDS, time() - $record['made'] );
		$waiting = in_array( $record['state'], array( '', 'open', 'busy', 'received' ), true );
		return min( $age, $waiting ? 30 * MINUTE_IN_SECONDS : WEEK_IN_SECONDS );
	}

	/** A customer comes back to the shop. If the message is late or lost, ask now, so the page is right. */
	public static function buyer_is_back(): void {
		if ( ! is_order_received_page() ) {
			return;
		}
		$order = wc_get_order( absint( get_query_var( 'order-received' ) ) );
		$key   = isset( $_GET['key'] ) ? wc_clean( wp_unslash( $_GET['key'] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- The order's own key is checked.
		if ( ! $order instanceof \WC_Order || ! is_string( $key ) || ! hash_equals( $order->get_order_key(), $key ) || $order->is_paid() || ! Store::record( $order ) ) {
			return;
		}
		// Reloading the page must not make us ask without end.
		$turn = 'intafaced_asked_' . $order->get_id();
		if ( get_transient( $turn ) ) {
			return;
		}
		set_transient( $turn, 1, 5 );
		try {
			self::sync( $order->get_id(), null, null, 2, 5 );
		} catch ( \RuntimeException $e ) {
			self::log( "Order {$order->get_id()} could not be checked: {$e->getMessage()}" );
		}
	}

	public static function log( string $text ): void {
		wc_get_logger()->warning( $text, array( 'source' => 'intafaced' ) );
	}
}
