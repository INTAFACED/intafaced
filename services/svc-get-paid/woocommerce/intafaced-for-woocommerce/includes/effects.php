<?php
/**
 * What the state of a payment does to a WooCommerce order.
 *
 * @package Intafaced
 */

namespace Intafaced;

defined( 'ABSPATH' ) || exit;

/**
 * Always runs under the order's lock and in one transaction with the record it returns. It moves no money: it writes down what
 * INTAFACED says has already happened.
 */
final class Effects {

	/**
	 * @param \WC_Order $order  The order.
	 * @param array     $record What we remember of it.
	 * @param array     $now    What INTAFACED says now (Client::order).
	 * @return array The record afterwards.
	 */
	public static function apply( \WC_Order $order, array $record, array $now ): array {
		$changed = $record['state'] !== $now['state'] || $record['received'] !== $now['received'];
		$money   = '0' !== $now['received'];
		$by_hand = ! $record['paid'] && null !== $order->get_date_paid();

		if ( GATEWAY !== $order->get_payment_method() && ! $record['paid'] ) {
			// The customer changed to another way to pay. That one decides about the order.
			if ( $money && $changed ) {
				/* translators: %s: amount */
				$order->add_order_note( sprintf( __( '$%s arrived for this order, but the customer had changed to another way to pay. Check whether it was paid twice, and refund it in INTAFACED if so.', 'intafaced-for-woocommerce' ), Amount::dollars( $now['received'] ) ) );
			}
			return self::remember( $record, $now );
		}

		if ( 'paid' === $now['state'] ) {
			$record = self::paid( $order, $record, $now );
		} elseif ( $record['paid'] ) {
			$record = self::taken_back( $order, $record, $changed );
		} elseif ( $by_hand ) {
			// Somebody in the shop decided to deliver without us. We only say what we see.
			if ( $money && $changed ) {
				$order->add_order_note( self::arrived( $now ) );
			}
		} elseif ( 'over' === $now['state'] ) {
			if ( $order->has_status( array( 'pending', 'failed', 'on-hold' ) ) ) {
				self::status( $order, 'cancelled', __( 'The time to pay is over and no payment arrived.', 'intafaced-for-woocommerce' ) );
			}
		} elseif ( $changed && $money ) {
			$order->add_order_note( self::arrived( $now ) );
		} elseif ( '0' !== $record['received'] && ! $money ) {
			$order->add_order_note( __( 'The network reversed the payment that had arrived. Nothing is paid now.', 'intafaced-for-woocommerce' ) );
		}

		if ( $record['paid'] || ( $by_hand && $money ) ) {
			self::book_refund( $order, $record, $now );
		}
		return self::remember( $record, $now );
	}

	/**
	 * Money for a payment request that another one replaced, because the total had changed or its time was over. Whether it is the
	 * right money for this order is for a person to say.
	 */
	public static function earlier( \WC_Order $order, array $record, array $now ): array {
		$before = $record['earlier'][ $now['reference'] ];
		$news   = false;
		foreach ( array( 'version', 'state', 'received', 'returned' ) as $name ) {
			$news = $news || ( 'version' !== $name && $before[ $name ] !== $now[ $name ] );
			$record['earlier'][ $now['reference'] ][ $name ] = $now[ $name ];
		}
		if ( ! $news || ( '0' === $now['received'] && '0' === $before['received'] ) ) {
			return $record;
		}
		/* translators: 1: reference, 2: amount asked for, 3: amount arrived, 4: amount refunded */
		$note = sprintf( __( 'An earlier payment request for this order (%1$s, over $%2$s): $%3$s arrived, $%4$s was refunded.', 'intafaced-for-woocommerce' ), $now['reference'], Amount::dollars( $now['amount'] ), Amount::dollars( $now['received'] ), Amount::dollars( $now['returned'] ) ) . ' ';
		if ( Amount::compare( $now['returned'], $now['received'] ) >= 0 ) {
			$order->add_order_note( $note . __( 'Nothing of it is left. WooCommerce books no refund for it by itself.', 'intafaced-for-woocommerce' ) );
		} elseif ( null !== $order->get_date_paid() ) {
			$order->add_order_note( $note . __( 'This order already counts as paid. If the customer paid twice, refund this payment in INTAFACED.', 'intafaced-for-woocommerce' ) );
		} else {
			self::hold( $order, $note . __( 'Decide: deliver and set this order to "Processing", or refund it in INTAFACED.', 'intafaced-for-woocommerce' ) );
		}
		return $record;
	}

	private static function remember( array $record, array $now ): array {
		foreach ( array( 'version', 'state', 'received', 'returned' ) as $name ) {
			$record[ $name ] = $now[ $name ];
		}
		return $record;
	}

	private static function paid( \WC_Order $order, array $record, array $now ): array {
		if ( $record['paid'] ) {
			if ( '' !== $record['held_from'] && $order->has_status( 'on-hold' ) ) {
				self::status( $order, $record['held_from'], __( 'The payment is there again. The goods can go out.', 'intafaced-for-woocommerce' ) );
			}
			$record['held_from'] = '';
			return $record;
		}
		if ( null !== $order->get_date_paid() ) {
			wc_maybe_reduce_stock_levels( $order->get_id() );
			$order->add_order_note( self::arrived( $now ) );
			$record['paid'] = true;
			return $record;
		}

		$total = Amount::clean( (string) $order->get_total( 'edit' ) );
		$why   = '';
		if ( Amount::compare( $now['returned'], $now['received'] ) >= 0 ) {
			if ( $order->has_status( array( 'pending', 'failed', 'on-hold' ) ) ) {
				/* translators: %s: amount */
				self::status( $order, 'cancelled', sprintf( __( 'All of the $%s that arrived was refunded, so this order is over.', 'intafaced-for-woocommerce' ), Amount::dollars( $now['received'] ) ) );
			}
			return $record;
		}
		if ( null === $total || 0 !== Amount::compare( $total, $now['amount'] ) || Client::CURRENCY !== $order->get_currency() ) {
			/* translators: 1: amount paid, 2: amount and currency of the order now */
			$why = sprintf( __( 'The customer paid $%1$s, but this order now costs %2$s.', 'intafaced-for-woocommerce' ), $now['amount'], $total . ' ' . $order->get_currency() );
		} elseif ( $order->has_status( 'cancelled' ) && 'over' !== $record['state'] ) {
			$why = __( 'The payment arrived, but this order had been cancelled in the shop.', 'intafaced-for-woocommerce' );
		} elseif ( ! $order->has_status( array( 'pending', 'failed', 'on-hold', 'cancelled' ) ) ) {
			/* translators: %s: status of the order */
			$why = sprintf( __( 'The payment arrived, but this order has the status "%s".', 'intafaced-for-woocommerce' ), wc_get_order_status_name( $order->get_status() ) );
		}
		if ( '' !== $why || $record['asked'] ) {
			if ( ! $record['asked'] ) {
				/* translators: %s: amount */
				self::hold( $order, $why . ' ' . sprintf( __( '$%s is in your wallet. Decide: deliver and set this order to "Processing", or refund it in INTAFACED.', 'intafaced-for-woocommerce' ), Amount::dollars( $now['received'] ) ) );
			}
			$record['asked'] = true;
			return $record;
		}

		// This sets the paid date and the status, takes the goods out of stock and writes to the customer.
		if ( ! $order->payment_complete( '' === $now['transaction'] ? $now['reference'] : $now['transaction'] ) || null === $order->get_date_paid() ) {
			throw new \RuntimeException( 'WooCommerce did not complete the payment.' );
		}
		$record['paid'] = true;
		return $record;
	}

	/** We had said "paid", and now it isn't. */
	private static function taken_back( \WC_Order $order, array $record, bool $changed ): array {
		$note = __( 'The network reversed a payment that had already counted. Hold the goods. It usually comes again within minutes, and then this order goes on by itself.', 'intafaced-for-woocommerce' );
		if ( '' === $record['held_from'] && $order->has_status( wc_get_is_paid_statuses() ) ) {
			$record['held_from'] = $order->get_status();
			self::status( $order, 'on-hold', $note );
		} elseif ( $changed ) {
			$order->add_order_note( $note );
		}
		return $record;
	}

	private static function arrived( array $now ): string {
		return 'paid' === $now['state']
			/* translators: %s: amount */
			? sprintf( __( 'The payment of $%s is there for good.', 'intafaced-for-woocommerce' ), Amount::dollars( $now['received'] ) )
			/* translators: %s: amount */
			: sprintf( __( 'A payment of $%s has arrived. The network still has to confirm it. Don’t deliver yet: this order goes on by itself.', 'intafaced-for-woocommerce' ), Amount::dollars( $now['received'] ) );
	}

	/**
	 * `returned` is a running total. We book what is missing up to it, so the same message twice, or a lost one in between, books nothing
	 * twice and leaves nothing out. What a person already wrote down in WooCommerce counts.
	 */
	private static function book_refund( \WC_Order $order, array $record, array $now ): void {
		if ( Amount::compare( $now['returned'], $record['returned'] ) < 0 ) {
			/* translators: %s: amount */
			$order->add_order_note( sprintf( __( 'The network reversed a refund that had already counted: $%s is with the customer now. WooCommerce may show more as refunded. It usually comes again within minutes.', 'intafaced-for-woocommerce' ), Amount::dollars( $now['returned'] ) ) );
			return;
		}
		$total = Amount::clean( (string) $order->get_total( 'edit' ) );
		if ( null === $total || '0' === $now['returned'] ) {
			return;
		}
		$booked = '0';
		foreach ( $order->get_refunds() as $refund ) {
			$booked = Amount::add( $booked, Amount::clean( (string) $refund->get_amount( 'edit' ) ) ?? '0' );
		}
		// Paid twice, the second payment going back is no refund of the sale.
		$back    = Amount::subtract( $now['returned'], Amount::subtract( $now['received'], $now['amount'] ) );
		$missing = Amount::subtract( Amount::least( $back, $total ), $booked );
		if ( '0' === $missing ) {
			return;
		}
		$refund = wc_create_refund(
			array(
				'order_id'       => $order->get_id(),
				'amount'         => $missing,
				/* translators: %s: amount */
				'reason'         => sprintf( __( 'Refunded in INTAFACED, $%s in all so far.', 'intafaced-for-woocommerce' ), Amount::dollars( $now['returned'] ) ),
				// The money has already moved. This only writes it down.
				'refund_payment' => false,
				'restock_items'  => false,
			)
		);
		if ( is_wp_error( $refund ) ) {
			throw new \RuntimeException( 'WooCommerce did not book the refund: ' . esc_html( $refund->get_error_message() ) );
		}
	}

	private static function hold( \WC_Order $order, string $note ): void {
		if ( $order->has_status( array( 'pending', 'failed', 'cancelled' ) ) ) {
			self::status( $order, 'on-hold', $note );
		} else {
			$order->add_order_note( $note );
		}
	}

	private static function status( \WC_Order $order, string $to, string $note ): void {
		if ( ! $order->update_status( $to, $note ) ) {
			throw new \RuntimeException( 'WooCommerce did not change the status.' );
		}
	}
}
